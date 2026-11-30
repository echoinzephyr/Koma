use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::cache::ImageTier;
use crate::db::{AssetChange, Database};
use crate::drives::list_drives;
use crate::exporter::run_batch_export;
use crate::hif_video::{probe_ffmpeg_status, set_custom_ffmpeg_path};
use crate::models::{
    AppSettings, CacheStats, DetectedEditor, DriveInfo, EditRecipe, ExportConfig, ExportSummary,
    FfmpegStatus, PickFlag, ScanResult,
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
pub fn get_drives() -> Vec<DriveInfo> {
    list_drives()
}

#[tauri::command]
pub async fn scan_folder(
    path: String,
    first_page: Option<tauri::ipc::JavaScriptChannelId>,
    webview: tauri::Webview,
    state: State<'_, AppState>,
) -> Result<ScanResult, String> {
    let first_page = first_page.map(|id| id.channel_on(webview));
    let db = state.db.clone();
    let registry = state.registry.clone();
    let ticket = {
        let mut epoch = registry.scan_epoch.lock().map_err(|e| e.to_string())?;
        *epoch += 1;
        *epoch
    };
    let result = tokio::task::spawn_blocking(move || {
        let publish = |rows: &[crate::models::MediaAsset]| -> Result<(), String> {
            let epoch = registry.scan_epoch.lock().map_err(|e| e.to_string())?;
            if *epoch != ticket {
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
        )?;
        let epoch = registry.scan_epoch.lock().map_err(|e| e.to_string())?;
        if *epoch != ticket {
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
        } else {
            registry.replace_assets(&res.assets)
        }
        Ok::<_, String>(res)
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = state.db.push_recent_folder(&result.root_path);
    Ok(result)
}

#[tauri::command]
pub async fn video_details(
    ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Vec<(String, String, crate::models::ExifSummary)>, String> {
    let registry = state.registry.clone();
    tokio::task::spawn_blocking(move || {
        let mut details = Vec::new();
        for id in ids {
            let Some(a) = registry.get_asset(&id) else {
                continue;
            };
            let Some(path) = a.video_path.as_deref() else {
                continue;
            };
            if let Some(v) = crate::hif_video::probe_video_metadata(Path::new(path)) {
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
pub fn check_ffmpeg_status(custom_path: Option<String>) -> FfmpegStatus {
    probe_ffmpeg_status(custom_path.as_deref())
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
