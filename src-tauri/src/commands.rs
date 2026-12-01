use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::cache::{encode_jpeg, resize_max_edge, ImageTier};
use crate::creative::{
    build_creative_media_asset, creative_mode_key, decode_base64, execute_creative_pipeline,
    generate_creative_preview, save_creative_jpeg_to_disk,
};
use crate::db::{AssetChange, Database};
use crate::drives::list_drives;
use crate::exporter::run_batch_export;
use crate::hif_video::{probe_ffmpeg_status, set_custom_ffmpeg_path};
use crate::io_scheduler::{scheduler, Priority, Request};
use crate::models::{
    AppSettings, CacheStats, CreativePreviewResult, CreativeRequest, CreativeSaveResult,
    DetectedEditor, EditRecipe, ExportConfig, ExportSummary, FfmpegStatus, MediaAsset, PickFlag,
    ScanResult,
};
use crate::os_transfer::{
    copy_files_to_clipboard, resolve_transfer_paths, start_native_drag_out, TransferFormat,
    TransferResult,
};
use crate::paths::AppPaths;
use crate::protocol::MediaRegistry;
use crate::scanner::scan_progressively;

pub struct AppState {
    pub paths: Arc<AppPaths>,
    pub db: Arc<Database>,
    pub registry: Arc<MediaRegistry>,
    pub exporting: AtomicBool,
    pub export_cancel: Arc<AtomicBool>,
}

#[tauri::command]
pub fn get_drives(app: AppHandle) -> crate::drives::DriveRound {
    list_drives(app)
}

#[tauri::command]
pub fn get_io_metrics() -> std::collections::HashMap<String, crate::io_scheduler::VolumeMetrics> {
    scheduler().metrics()
}

#[tauri::command]
pub async fn scan_folder(
    path: String,
    first_page: Option<tauri::ipc::JavaScriptChannelId>,
    webview: tauri::Webview,
    protocol: State<'_, Arc<crate::protocol::ProtocolScheduler>>,
    state: State<'_, AppState>,
) -> Result<ScanResult, String> {
    let first_page = first_page.map(|id| id.channel_on(webview));
    let db = state.db.clone();
    let registry = state.registry.clone();
    let ticket = {
        let _publication = registry
            .scan_publication
            .lock()
            .map_err(|e| e.to_string())?;
        let epoch = registry.scan_epoch.fetch_add(1, Ordering::AcqRel) + 1;
        protocol.cancel_for_folder_switch();
        epoch
    };
    let result = tokio::task::spawn_blocking(move || {
        let publish = |rows: &[crate::models::MediaAsset]| -> Result<(), String> {
            let _publication = registry
                .scan_publication
                .lock()
                .map_err(|e| e.to_string())?;
            if registry.epoch() != ticket {
                return Err("已切换目录".into());
            }
            registry.replace_assets(rows);
            if let Some(channel) = &first_page {
                channel.send(rows.to_vec()).map_err(|e| e.to_string())?
            }
            Ok(())
        };
        let mut res = scan_progressively(
            &path,
            &db,
            first_page
                .as_ref()
                .map(|_| &publish as &dyn Fn(&[_]) -> Result<(), String>),
            &|| registry.epoch() != ticket,
        )?;
        let _publication = registry
            .scan_publication
            .lock()
            .map_err(|e| e.to_string())?;
        if registry.epoch() != ticket {
            return Err("已切换目录".into());
        }
        let _edits = registry.edits.lock().map_err(|e| e.to_string())?;
        if first_page.is_some() && res.assets.len() > 64 {
            let mut map = registry.assets.write().map_err(|e| e.to_string())?;
            for row in &mut res.assets {
                if let Some(old) = map.get(&row.id) {
                    if old.fingerprint == row.fingerprint {
                        row.flag = old.flag;
                        row.rating = old.rating;
                        row.edit_recipe = old.edit_recipe.clone();
                        row.exported_before = old.exported_before;
                    }
                }
                map.insert(row.id.clone(), row.clone());
            }
            registry.published_epoch.store(ticket, Ordering::Release);
        } else {
            registry.replace_assets(&res.assets)
        }
        // Hydrate persisted creative outputs associated with this folder/card into the registry
        if let Ok(records) = db.list_creative_outputs(Some(&res.root_path)) {
            let mut creative_assets = Vec::new();
            for rec in &records {
                if let Some(asset) = build_creative_media_asset(rec, None, &db) {
                    registry.insert_asset(asset.clone());
                    creative_assets.push(asset);
                }
            }
            res.creative_assets = creative_assets;
        }
        let _ = db.push_recent_folder(&res.root_path);
        Ok::<_, String>(res)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(result)
}

#[tauri::command]
pub async fn video_details(
    ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Vec<(String, String, crate::models::ExifSummary)>, String> {
    let registry = state.registry.clone();
    let epoch = registry.epoch();
    tokio::task::spawn_blocking(move || {
        let cancelled = || registry.epoch() != epoch;
        let io = Request::new(Priority::Background, &cancelled);
        let mut details = Vec::new();
        for id in ids {
            if cancelled() {
                break;
            }
            let Some(a) = registry.get_visible_asset(&id, epoch) else {
                continue;
            };
            let Some(path) = a.video_path.as_deref() else {
                continue;
            };
            if let Some(v) = crate::hif_video::probe_video_metadata(Path::new(path), &io) {
                let _publication = registry
                    .scan_publication
                    .lock()
                    .map_err(|e| e.to_string())?;
                if cancelled() {
                    break;
                }
                let mut map = registry.assets.write().map_err(|e| e.to_string())?;
                if let Some(row) = map.get_mut(&id).filter(|r| r.fingerprint == a.fingerprint) {
                    row.exif.width = v.width;
                    row.exif.height = v.height;
                    row.exif.fps = v.fps;
                    row.exif.duration_secs = v.duration_secs;
                    row.exif.video_codec = v.codec;
                    details.push((id, a.fingerprint, row.exif.clone()));
                }
            }
        }
        Ok(details)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn cancel_queued_thumbs(
    tickets: std::collections::HashSet<String>,
    scheduler: State<'_, Arc<crate::protocol::ProtocolScheduler>>,
) {
    scheduler.cancel_queued_thumbs(tickets)
}

#[tauri::command]
pub fn promote_queued_thumbs(
    tickets: std::collections::HashSet<String>,
    scheduler: State<'_, Arc<crate::protocol::ProtocolScheduler>>,
) {
    scheduler.promote_queued_thumbs(tickets)
}

#[tauri::command]
pub fn prefetch_assets(asset_ids: Vec<String>, tier: String, state: State<'_, AppState>) {
    let tier_enum = match tier.as_str() {
        "full" => ImageTier::Full,
        "thumb" => ImageTier::Thumb,
        _ => ImageTier::Preview,
    };
    state.registry.prefetch(asset_ids, tier_enum);
}

fn update_assets(state: &AppState, ids: Vec<String>, change: AssetChange) -> Result<(), String> {
    let _edits = state.registry.edits.lock().map_err(|e| e.to_string())?;
    let entries = {
        let map = state.registry.assets.read().map_err(|e| e.to_string())?;
        ids.into_iter()
            .filter_map(|id| map.get(&id).map(|a| (id, a.fingerprint.clone())))
            .collect::<Vec<_>>()
    };
    state.db.update_assets(
        &entries.iter().map(|(_, fp)| fp.clone()).collect::<Vec<_>>(),
        &change,
    )?;
    let mut map = state.registry.assets.write().map_err(|e| e.to_string())?;
    for (id, fp) in entries {
        if let Some(a) = map.get_mut(&id).filter(|a| a.fingerprint == fp) {
            match &change {
                AssetChange::Flag(f) => a.flag = *f,
                AssetChange::Rating(r) => a.rating = *r,
                AssetChange::Recipe(r) => a.edit_recipe = r.clone(),
            }
        }
    }
    Ok(())
}
#[tauri::command]
pub fn set_assets_flag(
    asset_ids: Vec<String>,
    flag: PickFlag,
    state: State<'_, AppState>,
) -> Result<(), String> {
    update_assets(&state, asset_ids, AssetChange::Flag(flag))
}
#[tauri::command]
pub fn set_assets_rating(
    asset_ids: Vec<String>,
    rating: u8,
    state: State<'_, AppState>,
) -> Result<(), String> {
    update_assets(&state, asset_ids, AssetChange::Rating(rating.min(5)))
}
#[tauri::command]
pub fn save_assets_edit_recipe(
    asset_ids: Vec<String>,
    recipe: Option<EditRecipe>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    update_assets(
        &state,
        asset_ids,
        AssetChange::Recipe(recipe.filter(|r| !r.is_identity())),
    )
}

#[tauri::command]
pub async fn start_batch_export(
    config: ExportConfig,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ExportSummary, String> {
    let assets = {
        let map = state.registry.assets.read().map_err(|e| e.to_string())?;
        config
            .asset_ids
            .iter()
            .filter_map(|id| map.get(id).cloned())
            .collect::<Vec<_>>()
    };

    if assets.is_empty() {
        return Err("没有选中可导出的照片或视频".into());
    }

    if state.exporting.swap(true, Ordering::AcqRel) {
        return Err("已有导出任务正在运行".into());
    }
    struct ResetBusy<'a>(&'a AtomicBool);
    impl Drop for ResetBusy<'_> {
        fn drop(&mut self) {
            self.0.store(false, Ordering::Release);
        }
    }
    let _busy = ResetBusy(&state.exporting);
    state.export_cancel.store(false, Ordering::Relaxed);
    let cancel_flag = Arc::clone(&state.export_cancel);
    let db = Arc::clone(&state.db);
    let registry = Arc::clone(&state.registry);
    let exported_ids = config.asset_ids.clone();

    let summary = tokio::task::spawn_blocking(move || {
        run_batch_export(assets, &config, &db, cancel_flag, |progress| {
            let _ = app.emit("export-progress", &progress);
        })
    })
    .await
    .map_err(|e| format!("Export worker error: {e}"))??;

    if !summary.cancelled && summary.exported_assets > 0 {
        if let Ok(mut map) = registry.assets.write() {
            for id in exported_ids {
                if let Some(a) = map.get_mut(&id) {
                    if state.db.has_exported(&a.fingerprint).unwrap_or(false) {
                        a.exported_before = true;
                    }
                }
            }
        }
    }

    Ok(summary)
}

#[tauri::command]
pub fn cancel_batch_export(state: State<'_, AppState>) {
    state.export_cancel.store(true, Ordering::Relaxed);
    scheduler().wake_all();
}

#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("文件不存在: {path}"));
    }
    #[cfg(windows)]
    {
        if p.is_dir() {
            Command::new("explorer.exe")
                .arg(&path)
                .spawn()
                .map_err(|e| format!("无法打开资源管理器: {e}"))?;
        } else {
            Command::new("explorer.exe")
                .arg(format!("/select,{path}"))
                .spawn()
                .map_err(|e| format!("无法定位文件: {e}"))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn open_in_external_editor(asset_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let asset = state
        .registry
        .get_asset(&asset_id)
        .ok_or_else(|| "找不到该照片资源".to_string())?;
    let settings = state.db.get_settings()?;

    let file_path = if settings.external_editor_prefer == "jpg" {
        asset
            .jpg_path
            .as_deref()
            .or(asset.hif_path.as_deref())
            .or(asset.raw_path.as_deref())
            .or(asset.video_path.as_deref())
    } else {
        asset.external_editor_source()
    }
    .ok_or_else(|| "该资源缺少可用原片路径".to_string())?
    .to_string();

    if !settings.external_editor_path.trim().is_empty()
        && Path::new(&settings.external_editor_path).exists()
    {
        Command::new(&settings.external_editor_path)
            .arg(&file_path)
            .spawn()
            .map_err(|e| format!("启动外部修图软件失败: {e}"))?;
    } else {
        #[cfg(windows)]
        {
            Command::new("cmd")
                .args(["/C", "start", "", &file_path])
                .spawn()
                .map_err(|e| format!("调用默认程序打开失败: {e}"))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn get_app_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.db.get_settings()
}

#[tauri::command]
pub fn save_app_settings(
    settings: AppSettings,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    // Apply live runtime effects for custom cache directory, cache limit, FFmpeg path, and native WebView2 zoom
    state
        .paths
        .set_custom_cache_dir(&settings.custom_cache_dir)?;
    state.registry.cache.set_limit_mb(settings.cache_limit_mb);
    set_custom_ffmpeg_path(&settings.ffmpeg_path);

    let zoom = settings.ui_zoom.clamp(0.9, 1.5);
    let _ = window.set_zoom(zoom);

    state.db.save_settings(&settings)?;

    if settings.cache_limit_mb > 0 {
        let p = Arc::clone(&state.paths);
        let limit = settings.cache_limit_mb;
        std::thread::spawn(move || {
            let _ = p.enforce_cache_limit(limit);
        });
    }

    Ok(settings)
}

#[tauri::command]
pub fn reset_app_settings(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    let defaults = state.db.reset_settings()?;
    state.paths.set_custom_cache_dir("")?;
    state.registry.cache.set_limit_mb(defaults.cache_limit_mb);
    set_custom_ffmpeg_path("");
    let _ = window.set_zoom(defaults.ui_zoom.clamp(0.9, 1.5));
    Ok(defaults)
}

#[tauri::command]
pub fn clear_recent_folders(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.db.clear_recent_folders()
}

#[tauri::command]
pub fn clear_export_history(state: State<'_, AppState>) -> Result<usize, String> {
    let removed = state.db.clear_export_history()?;
    if let Ok(mut map) = state.registry.assets.write() {
        for a in map.values_mut() {
            a.exported_before = false;
        }
    }
    Ok(removed)
}

#[tauri::command]
pub fn get_cache_stats(state: State<'_, AppState>) -> CacheStats {
    state.paths.cache_stats()
}

#[tauri::command]
pub fn clear_image_cache(state: State<'_, AppState>) -> Result<CacheStats, String> {
    state.registry.cache.clear_memory();
    state.paths.clear_cache_category("all")
}

#[tauri::command]
pub fn clear_cache_category(
    category: String,
    state: State<'_, AppState>,
) -> Result<CacheStats, String> {
    state.registry.cache.clear_memory();
    state.paths.clear_cache_category(&category)
}

#[tauri::command]
pub fn enforce_cache_limit(state: State<'_, AppState>) -> Result<(u64, u64, CacheStats), String> {
    let settings = state.db.get_settings()?;
    state.paths.enforce_cache_limit(settings.cache_limit_mb)
}

#[tauri::command]
pub async fn check_ffmpeg_status(
    custom_path: Option<String>,
    force_refresh: Option<bool>,
) -> Result<FfmpegStatus, String> {
    tokio::task::spawn_blocking(move || {
        probe_ffmpeg_status(custom_path.as_deref(), force_refresh.unwrap_or(true))
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn detect_external_editors() -> Vec<DetectedEditor> {
    let mut found = Vec::new();
    #[cfg(windows)]
    {
        let roots = [
            PathBuf::from(r"C:\Program Files"),
            PathBuf::from(r"D:\Program Files"),
            PathBuf::from(r"E:\Program Files"),
            PathBuf::from(r"C:\Program Files (x86)"),
            PathBuf::from(r"D:\Adobe"),
        ];

        // Scan Adobe & Capture One & popular photo editors cleanly
        for root in &roots {
            if !root.exists() {
                continue;
            }
            let adobe = root.join("Adobe");
            if let Ok(rd) = std::fs::read_dir(&adobe) {
                for entry in rd.flatten() {
                    let p = entry.path();
                    if !p.is_dir() {
                        continue;
                    }
                    let dir_name = entry.file_name().to_string_lossy().to_string();
                    for (exe, label) in [
                        ("Lightroom.exe", "Adobe Lightroom Classic"),
                        ("lightroom.exe", "Adobe Lightroom"),
                        ("Photoshop.exe", "Adobe Photoshop"),
                        ("Bridge.exe", "Adobe Bridge"),
                    ] {
                        let candidate = p.join(exe);
                        if candidate.exists() {
                            let s = candidate.to_string_lossy().to_string();
                            if !found
                                .iter()
                                .any(|e: &DetectedEditor| e.path.eq_ignore_ascii_case(&s))
                            {
                                found.push(DetectedEditor {
                                    name: format!("{label} ({dir_name})"),
                                    path: s,
                                });
                            }
                        }
                    }
                }
            }

            // Capture One / DxO / Affinity / RawTherapee / darktable
            let direct = [
                ("Capture One\\Capture One\\CaptureOne.exe", "Capture One"),
                ("Phase One\\Capture One\\CaptureOne.exe", "Capture One"),
                ("DxO\\DxO PhotoLab 8\\DxO.PhotoLab.exe", "DxO PhotoLab 8"),
                ("DxO\\DxO PhotoLab 7\\DxO.PhotoLab.exe", "DxO PhotoLab 7"),
                ("Affinity\\Photo 2\\Photo.exe", "Affinity Photo 2"),
                ("darktable\\bin\\darktable.exe", "darktable"),
                ("RawTherapee\\rawtherapee.exe", "RawTherapee"),
            ];
            for (rel, label) in direct {
                let candidate = root.join(rel);
                if candidate.exists() {
                    let s = candidate.to_string_lossy().to_string();
                    if !found.iter().any(|e| e.path.eq_ignore_ascii_case(&s)) {
                        found.push(DetectedEditor {
                            name: label.to_string(),
                            path: s,
                        });
                    }
                }
            }
        }
    }
    found
}

#[tauri::command]
pub async fn copy_assets_to_clipboard(
    asset_ids: Vec<String>,
    format: TransferFormat,
    state: State<'_, AppState>,
) -> Result<TransferResult, String> {
    let assets = {
        let map = state.registry.assets.read().map_err(|e| e.to_string())?;
        asset_ids
            .iter()
            .filter_map(|id| map.get(id).cloned())
            .collect::<Vec<_>>()
    };
    if assets.is_empty() {
        return Err("没有选中的照片或视频".into());
    }
    let settings = state.db.get_settings()?;
    let paths_cfg = Arc::clone(&state.paths);
    tokio::task::spawn_blocking(move || {
        let resolved = resolve_transfer_paths(
            &assets,
            format,
            &paths_cfg,
            settings.share_jpeg_quality,
            settings.share_max_long_edge,
        )?;
        copy_files_to_clipboard(&resolved)?;
        Ok(TransferResult {
            file_count: resolved.len(),
            paths: resolved
                .iter()
                .map(|p| p.to_string_lossy().to_string())
                .collect(),
        })
    })
    .await
    .map_err(|e| format!("复制文件任务异常: {e}"))?
}

#[tauri::command]
pub async fn start_drag_assets(
    asset_ids: Vec<String>,
    format: TransferFormat,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<usize, String> {
    let assets = {
        let map = state.registry.assets.read().map_err(|e| e.to_string())?;
        asset_ids
            .iter()
            .filter_map(|id| map.get(id).cloned())
            .collect::<Vec<_>>()
    };
    if assets.is_empty() {
        return Err("没有可拖出的照片或视频".into());
    }

    let settings = state.db.get_settings()?;
    let paths_cfg = Arc::clone(&state.paths);
    let registry = Arc::clone(&state.registry);
    let first_asset = assets[0].clone();

    let (resolved, icon_bytes) = tokio::task::spawn_blocking(move || {
        let resolved = resolve_transfer_paths(
            &assets,
            format,
            &paths_cfg,
            settings.share_jpeg_quality,
            settings.share_max_long_edge,
        )?;
        let icon = registry
            .cache
            .get_or_generate(&first_asset, ImageTier::Thumb)
            .map(|(b, _)| b.as_ref().clone())
            .unwrap_or_default();
        Ok::<_, String>((resolved, icon))
    })
    .await
    .map_err(|e| format!("准备拖拽文件失败: {e}"))??;

    let count = resolved.len();
    start_native_drag_out(&window, resolved, icon_bytes)?;
    Ok(count)
}

#[tauri::command]
pub fn get_creative_output_dir(state: State<'_, AppState>) -> Result<String, String> {
    let settings = state.db.get_settings()?;
    let dir = state.paths.resolve_creative_output_dir(&settings, None)?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn preview_creative(
    req: CreativeRequest,
    state: State<'_, AppState>,
) -> Result<CreativePreviewResult, String> {
    let assets = {
        let map = state.registry.assets.read().map_err(|e| e.to_string())?;
        req.asset_ids
            .iter()
            .filter_map(|id| map.get(id).cloned())
            .collect::<Vec<_>>()
    };
    if assets.is_empty() {
        return Err("没有找到参与合成的源照片".into());
    }
    let cache = Arc::clone(&state.registry.cache);
    tokio::task::spawn_blocking(move || generate_creative_preview(&req, &assets, &cache))
        .await
        .map_err(|e| format!("预览合成任务异常: {e}"))?
}

#[tauri::command]
pub async fn render_and_save_creative(
    req: CreativeRequest,
    copy_to_clipboard: bool,
    state: State<'_, AppState>,
) -> Result<CreativeSaveResult, String> {
    let assets = {
        let map = state.registry.assets.read().map_err(|e| e.to_string())?;
        req.asset_ids
            .iter()
            .filter_map(|id| map.get(id).cloned())
            .collect::<Vec<_>>()
    };
    if assets.is_empty() {
        return Err("没有找到参与合成的源照片".into());
    }
    let settings = state.db.get_settings()?;
    let paths_cfg = Arc::clone(&state.paths);
    let db = Arc::clone(&state.db);
    let registry = Arc::clone(&state.registry);

    tokio::task::spawn_blocking(move || {
        let start = std::time::Instant::now();
        let output_dir = paths_cfg
            .resolve_creative_output_dir(&settings, req.output_dir_override.as_deref())?;
        let (rgb, _shifts) = execute_creative_pipeline(&req, &assets, &registry.cache, None)?;
        let dyn_img = image::DynamicImage::ImageRgb8(rgb);
        let final_img = match req.max_long_edge {
            Some(edge) if edge >= 640 => resize_max_edge(&dyn_img, edge),
            _ => dyn_img,
        };
        let quality = req.jpeg_quality.clamp(75, 100);
        let jpeg_bytes = encode_jpeg(&final_img, quality)?;

        let mode_key = creative_mode_key(&req.tool, &req.blend_mode);
        let stems: Vec<String> = assets.iter().map(|a| a.stem.clone()).collect();
        let (asset, dst_path) = save_creative_jpeg_to_disk(
            jpeg_bytes,
            assets.first(),
            &output_dir,
            &mode_key,
            &req.source_root,
            &stems,
            &db,
        )?;
        registry.insert_asset(asset.clone());

        let mut copied = false;
        if copy_to_clipboard {
            copy_files_to_clipboard(std::slice::from_ref(&dst_path))?;
            copied = true;
        }

        Ok(CreativeSaveResult {
            asset,
            output_path: dst_path.to_string_lossy().to_string(),
            output_dir: output_dir.to_string_lossy().to_string(),
            copied_to_clipboard: copied,
            elapsed_ms: start.elapsed().as_millis() as u64,
        })
    })
    .await
    .map_err(|e| format!("创意渲染保存失败: {e}"))?
}

#[tauri::command]
pub async fn save_rendered_creative_jpeg(
    jpeg_base64: String,
    primary_asset_id: Option<String>,
    mode_key: String,
    source_root: String,
    source_stems: Vec<String>,
    output_dir_override: Option<String>,
    copy_to_clipboard: bool,
    state: State<'_, AppState>,
) -> Result<CreativeSaveResult, String> {
    let primary_asset = primary_asset_id.and_then(|id| state.registry.get_asset(&id));
    let settings = state.db.get_settings()?;
    let paths_cfg = Arc::clone(&state.paths);
    let db = Arc::clone(&state.db);
    let registry = Arc::clone(&state.registry);

    tokio::task::spawn_blocking(move || {
        let start = std::time::Instant::now();
        let output_dir =
            paths_cfg.resolve_creative_output_dir(&settings, output_dir_override.as_deref())?;
        let raw_b64 = jpeg_base64
            .split_once(',')
            .map(|(_, b)| b)
            .unwrap_or(&jpeg_base64);
        let jpeg_bytes = decode_base64(raw_b64)?;

        let (asset, dst_path) = save_creative_jpeg_to_disk(
            jpeg_bytes,
            primary_asset.as_ref(),
            &output_dir,
            &mode_key,
            &source_root,
            &source_stems,
            &db,
        )?;
        registry.insert_asset(asset.clone());

        let mut copied = false;
        if copy_to_clipboard {
            copy_files_to_clipboard(std::slice::from_ref(&dst_path))?;
            copied = true;
        }

        Ok(CreativeSaveResult {
            asset,
            output_path: dst_path.to_string_lossy().to_string(),
            output_dir: output_dir.to_string_lossy().to_string(),
            copied_to_clipboard: copied,
            elapsed_ms: start.elapsed().as_millis() as u64,
        })
    })
    .await
    .map_err(|e| format!("保存创意作品失败: {e}"))?
}

#[tauri::command]
pub fn list_creative_assets(
    source_root: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<MediaAsset>, String> {
    let records = state.db.list_creative_outputs(source_root.as_deref())?;
    let mut out = Vec::new();
    for rec in &records {
        if let Some(asset) = build_creative_media_asset(rec, None, &state.db) {
            state.registry.insert_asset(asset.clone());
            out.push(asset);
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn delete_creative_asset(
    asset_id: String,
    delete_file: bool,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let removed_path = state.db.delete_creative_output(&asset_id)?;
    state.registry.remove_asset(&asset_id);
    if delete_file {
        if let Some(p) = removed_path {
            let path = Path::new(&p);
            if path.is_file() {
                let _ = std::fs::remove_file(path);
            }
        }
    }
    Ok(true)
}
