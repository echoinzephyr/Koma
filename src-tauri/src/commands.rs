use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Emitter, State};

use crate::cache::ImageTier;
use crate::camera_studio::{
    self, AttachCameraPhotoInput, CameraModelSpec, CameraPackImportResult,
    CustomCameraInput, StudioDraft,
};
use crate::db::{AssetChange, Database};
use crate::drives::list_drives;

use crate::exporter::run_batch_export;
use crate::hif_video::{probe_ffmpeg_status, set_custom_ffmpeg_path};
use crate::io_scheduler::{scheduler, Priority, Request};
use crate::models::{
    AppSettings, AssetHashResult, CacheStats, ColorLabel, DetectedEditor, EditRecipe,
    EjectDriveResult, ExifFrameSaveResult, ExportConfig, ExportSummary,
    FfmpegStatus, FileHashEntry, McpStatusInfo, MediaAsset, PickFlag, ScanResult, StartupTarget,
    StorageVolumeProfile,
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
    pub allowed_blocker_pids: Mutex<HashSet<u32>>,
}

#[tauri::command]
pub fn get_startup_path() -> Option<StartupTarget> {
    crate::platform::parse_startup_target(std::env::args_os()).map(|(folder, stem)| StartupTarget {
        folder_path: folder.to_string_lossy().to_string(),
        file_stem: stem,
    })
}

#[tauri::command]
pub fn get_drives(app: AppHandle, state: State<'_, AppState>) -> crate::drives::DriveRound {
    list_drives(app, Arc::clone(&state.paths))
}

#[tauri::command]
pub async fn eject_drive(
    mount_path: String,
    protocol: State<'_, Arc<crate::protocol::ProtocolScheduler>>,
    mcp: State<'_, crate::mcp::desktop::DesktopMcp>,
    state: State<'_, AppState>,
) -> Result<EjectDriveResult, String> {
    if state.exporting.load(Ordering::Acquire) {
        return Err("正在执行批量归档导出，请等待完成或先中止导出后再安全弹出".into());
    }
    let norm = crate::io_scheduler::normalize_mount_key(&mount_path);
    if norm.is_empty() || norm == "unknown" {
        return Err("无效的磁盘路径".into());
    }

    let sibling_mounts = crate::storage_device::same_physical_mounts(&norm);
    let probe = crate::storage_device::probe_detail(&norm);
    let external = crate::storage_device::is_external_ejectable_probe(
        &probe.drive_type,
        &probe.bus_type,
        probe.hardware_kind,
    );
    let protected = crate::eject::collect_protected_mounts(&state.paths);
    crate::eject::check_eject_guardrails(&sibling_mounts, external, &protected)?;

    // Release any Koma-held handles on this physical disk (scans, thumbs, prefetch, MCP, CWD)
    let affects_active_gallery = state
        .registry
        .assets
        .read()
        .map(|map| {
            map.values()
                .any(|asset| crate::eject::path_matches_mounts(&asset.folder, &sibling_mounts))
        })
        .unwrap_or(false);
    if affects_active_gallery {
        let _publication = state
            .registry
            .scan_publication
            .lock()
            .map_err(|e| e.to_string())?;
        state.registry.scan_epoch.fetch_add(1, Ordering::AcqRel);
        mcp.gallery.clear();
        protocol.cancel_for_folder_switch();
        state.registry.replace_assets(&[]);
    } else {
        state.registry.cancel_prefetch();
    }

    let paths = Arc::clone(&state.paths);
    let mounts_for_drain = sibling_mounts.clone();
    let result = tokio::task::spawn_blocking(move || {
        crate::eject::ensure_cwd_off_mounts(&mounts_for_drain, &paths.data_root);
        let _ = scheduler()
            .wait_idle_and_invalidate(&mounts_for_drain, std::time::Duration::from_millis(1200));
        crate::eject::eject_volume(&norm, &paths)
    })
    .await
    .map_err(|e| format!("安全弹出任务异常: {e}"))??;

    update_allowed_blocker_pids(&state.allowed_blocker_pids, &result);
    Ok(result)
}

fn update_allowed_blocker_pids(allowed: &Mutex<HashSet<u32>>, result: &EjectDriveResult) {
    let mut guard = allowed.lock().unwrap_or_else(|e| e.into_inner());
    guard.clear();
    if !result.ejected {
        for blocker in &result.blockers {
            if blocker.can_close_gently && blocker.pid > 0 {
                guard.insert(blocker.pid);
            }
        }
    }
}

fn is_blocker_pid_allowed(allowed: &Mutex<HashSet<u32>>, pid: u32) -> bool {
    allowed
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .contains(&pid)
}

#[tauri::command]
pub async fn close_explorer_windows_for_drive(mount_path: String) -> Result<usize, String> {
    let norm = crate::io_scheduler::normalize_mount_key(&mount_path);
    if norm.is_empty() || norm == "unknown" {
        return Err("无效的磁盘路径".into());
    }
    let mounts = crate::storage_device::same_physical_mounts(&norm);
    tokio::task::spawn_blocking(move || crate::eject::close_explorer_windows_for_mounts(&mounts))
        .await
        .map_err(|e| format!("关闭资源管理器窗口失败: {e}"))?
}

#[tauri::command]
pub async fn request_close_blocker_process(
    pid: u32,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    if !is_blocker_pid_allowed(&state.allowed_blocker_pids, pid) {
        return Err("拒绝关闭：该进程不在当前安全弹出阻塞列表中".into());
    }
    tokio::task::spawn_blocking(move || crate::eject::request_close_process_gently(pid))
        .await
        .map_err(|e| format!("请求关闭占用程序失败: {e}"))?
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
    mcp: State<'_, crate::mcp::desktop::DesktopMcp>,
    watcher: State<'_, crate::watcher::FolderWatcher>,
    state: State<'_, AppState>,
) -> Result<ScanResult, String> {
    watcher.watch(Some(PathBuf::from(&path)));
    let first_page = first_page.map(|id| id.channel_on(webview));
    let db = state.db.clone();
    let registry = state.registry.clone();
    let ticket = {
        let _publication = registry
            .scan_publication
            .lock()
            .map_err(|e| e.to_string())?;
        let epoch = registry.scan_epoch.fetch_add(1, Ordering::AcqRel) + 1;
        mcp.gallery.publish_root(epoch, PathBuf::from(&path));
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
                AssetChange::ColorLabel(c) => a.color_label = *c,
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
pub fn set_assets_color_label(
    asset_ids: Vec<String>,
    color_label: ColorLabel,
    state: State<'_, AppState>,
) -> Result<(), String> {
    update_assets(&state, asset_ids, AssetChange::ColorLabel(color_label))
}

#[tauri::command]
pub async fn trash_assets(
    asset_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<crate::file_ops::TrashAssetsResult, String> {
    let assets: Vec<MediaAsset> = {
        let map = state.registry.assets.read().map_err(|e| e.to_string())?;
        asset_ids
            .iter()
            .filter_map(|id| map.get(id).cloned())
            .collect()
    };
    let result = tokio::task::spawn_blocking(move || crate::file_ops::trash_local_assets(&assets))
        .await
        .map_err(|e| format!("移入回收站任务失败: {e}"))??;

    if !result.removed_ids.is_empty() {
        let mut map = state.registry.assets.write().map_err(|e| e.to_string())?;
        for id in &result.removed_ids {
            map.remove(id);
        }
    }
    Ok(result)
}

#[tauri::command]
pub async fn batch_rename_assets(
    asset_ids: Vec<String>,
    pattern: String,
    start_index: Option<usize>,
    state: State<'_, AppState>,
) -> Result<crate::file_ops::RenameAssetsResult, String> {
    let assets: Vec<MediaAsset> = {
        let map = state.registry.assets.read().map_err(|e| e.to_string())?;
        asset_ids
            .iter()
            .filter_map(|id| map.get(id).cloned())
            .collect()
    };
    let start = start_index.unwrap_or(1).max(1);
    tokio::task::spawn_blocking(move || {
        crate::file_ops::batch_rename_local_assets(&assets, &pattern, start)
    })
    .await
    .map_err(|e| format!("批量重命名任务失败: {e}"))?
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
pub fn save_selection_recipes(
    mut recipes: std::collections::HashMap<String, Option<EditRecipe>>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let _edits = state.registry.edits.lock().map_err(|e| e.to_string())?;
    let mut assets = state.registry.assets.write().map_err(|e| e.to_string())?;
    let mut updates = Vec::with_capacity(recipes.len());
    for (id, recipe) in &mut recipes {
        let asset = assets.get(id).ok_or("选区已改变，请重新选择照片")?;
        if asset.kind == crate::models::AssetKind::Video {
            return Err("视频不支持照片调色".into());
        }
        if recipe.as_ref().is_some_and(EditRecipe::is_identity) {
            *recipe = None;
        }
        updates.push((asset.fingerprint.as_str(), &*recipe));
    }
    state.db.save_recipes(&updates)?;
    for (id, recipe) in recipes {
        if let Some(asset) = assets.get_mut(&id) {
            asset.edit_recipe = recipe;
        }
    }
    Ok(())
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
    crate::platform::reveal_in_file_manager(Path::new(&path))
}

#[tauri::command]
pub fn open_in_external_editor(
    asset_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<usize, String> {
    if asset_ids.is_empty() {
        return Err("没有选中的照片资源".to_string());
    }
    let settings = state.db.get_settings()?;
    let assets: Vec<MediaAsset> = {
        let map = state.registry.assets.read().map_err(|e| e.to_string())?;
        asset_ids
            .iter()
            .filter_map(|id| map.get(id).cloned())
            .collect()
    };
    if assets.is_empty() {
        return Err("找不到选中的照片资源".to_string());
    }

    let mut file_paths = Vec::with_capacity(assets.len());
    for asset in &assets {
        let resolved = if settings.external_editor_prefer == "jpg" {
            asset
                .jpg_path
                .as_deref()
                .or(asset.hif_path.as_deref())
                .or(asset.raw_path.as_deref())
                .or(asset.video_path.as_deref())
        } else {
            asset.external_editor_source()
        };
        if let Some(path) = resolved {
            if !file_paths
                .iter()
                .any(|existing: &String| existing.eq_ignore_ascii_case(path))
            {
                file_paths.push(path.to_string());
            }
        }
    }
    if file_paths.is_empty() {
        return Err("选中资源缺少可用原片路径".to_string());
    }

    let opened = file_paths.len();
    if !settings.external_editor_path.trim().is_empty()
        && Path::new(&settings.external_editor_path).exists()
    {
        Command::new(&settings.external_editor_path)
            .args(&file_paths)
            .spawn()
            .map_err(|e| format!("启动外部修图软件失败: {e}"))?;
    } else {
        if file_paths.len() > 8 {
            return Err(
                "未配置外部修图软件时最多一次打开 8 张照片，请先在「设置 → 工具与 MCP」中指定 PhotoCraft / Lightroom / Photoshop".to_string(),
            );
        }
        for file_path in &file_paths {
            crate::platform::open_with_default_app(Path::new(file_path))?;
        }
    }
    Ok(opened)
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
    mcp: State<'_, crate::mcp::desktop::DesktopMcp>,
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
    mcp.gallery.set_enabled(settings.mcp_gallery_enabled);
    scheduler().set_volume_overrides(
        &settings.mechanical_volumes,
        &settings.volume_profile_overrides,
    );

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
    mcp: State<'_, crate::mcp::desktop::DesktopMcp>,
) -> Result<AppSettings, String> {
    let defaults = state.db.reset_settings()?;
    mcp.gallery.set_enabled(defaults.mcp_gallery_enabled);
    scheduler().set_volume_overrides(
        &defaults.mechanical_volumes,
        &defaults.volume_profile_overrides,
    );
    state.paths.set_custom_cache_dir("")?;
    state.registry.cache.set_limit_mb(defaults.cache_limit_mb);
    set_custom_ffmpeg_path("");
    let _ = window.set_zoom(defaults.ui_zoom.clamp(0.9, 1.5));
    Ok(defaults)
}

#[tauri::command]
pub fn get_system_accent_color() -> Option<String> {
    read_windows_system_accent_color()
}

#[tauri::command]
pub fn get_system_prefers_dark() -> Option<bool> {
    read_windows_system_prefers_dark()
}

fn parse_apps_use_light_theme(dword: u32) -> bool {
    dword == 0
}

fn parse_dwm_abgr(dword: u32) -> String {
    let r = (dword & 0xff) as u8;
    let g = ((dword >> 8) & 0xff) as u8;
    let b = ((dword >> 16) & 0xff) as u8;
    format!("#{r:02X}{g:02X}{b:02X}")
}

fn parse_dwm_argb(dword: u32) -> String {
    let r = ((dword >> 16) & 0xff) as u8;
    let g = ((dword >> 8) & 0xff) as u8;
    let b = (dword & 0xff) as u8;
    format!("#{r:02X}{g:02X}{b:02X}")
}

#[cfg(windows)]
fn read_hkcu_dword(subkey_path: &str, value_name: &str) -> Option<u32> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::System::Registry::{
        RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD,
    };

    let subkey: Vec<u16> = OsStr::new(subkey_path)
        .encode_wide()
        .chain([0])
        .collect();
    let value: Vec<u16> = OsStr::new(value_name)
        .encode_wide()
        .chain([0])
        .collect();
    let mut data: u32 = 0;
    let mut size: u32 = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_DWORD,
            std::ptr::null_mut(),
            (&mut data as *mut u32).cast(),
            &mut size,
        )
    };
    (status == 0 && size == 4).then_some(data)
}

#[cfg(windows)]
fn read_windows_system_accent_color() -> Option<String> {
    if let Some(abgr) = read_hkcu_dword(r"Software\Microsoft\Windows\DWM", "AccentColor") {
        return Some(parse_dwm_abgr(abgr));
    }
    read_hkcu_dword(r"Software\Microsoft\Windows\DWM", "ColorizationColor").map(parse_dwm_argb)
}

#[cfg(not(windows))]
fn read_windows_system_accent_color() -> Option<String> {
    None
}

#[cfg(windows)]
fn read_windows_system_prefers_dark() -> Option<bool> {
    read_hkcu_dword(
        r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
        "AppsUseLightTheme",
    )
    .map(parse_apps_use_light_theme)
}

#[cfg(not(windows))]
fn read_windows_system_prefers_dark() -> Option<bool> {
    None
}

fn serialize_settings_backup(settings: &AppSettings) -> Result<String, String> {
    serde_json::to_string_pretty(settings).map_err(|e| format!("序列化设置失败: {e}"))
}

fn parse_settings_backup(raw: &str) -> Result<AppSettings, String> {
    let mut parsed: AppSettings =
        serde_json::from_str(raw).map_err(|e| format!("设置文件格式无效: {e}"))?;
    parsed.ui_zoom = parsed.ui_zoom.clamp(0.9, 1.5);
    parsed.default_grid_cols = parsed.default_grid_cols.clamp(3, 9);
    parsed.share_jpeg_quality = parsed.share_jpeg_quality.clamp(75, 100);
    parsed.frame_default_quality = parsed.frame_default_quality.clamp(60, 100);
    if !matches!(parsed.frame_default_format.as_str(), "jpg" | "png" | "webp") {
        parsed.frame_default_format = "jpg".to_string();
    }
    Ok(parsed)
}

#[tauri::command]
pub fn export_settings_to_file(path: String, state: State<'_, AppState>) -> Result<String, String> {
    let settings = state.db.get_settings()?;
    let json = serialize_settings_backup(&settings)?;
    let dst = PathBuf::from(&path);
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("无法创建目标目录: {e}"))?;
    }
    std::fs::write(&dst, json.as_bytes())
        .map_err(|e| format!("写入设置文件失败: {e}"))?;
    Ok(path)
}

#[tauri::command]
pub fn import_settings_from_file(
    path: String,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    let raw = std::fs::read_to_string(&path).map_err(|e| format!("读取设置文件失败: {e}"))?;
    let mut settings = parse_settings_backup(&raw)?;
    settings.mcp_gallery_enabled = state.db.get_settings()?.mcp_gallery_enabled;
    state
        .paths
        .set_custom_cache_dir(&settings.custom_cache_dir)?;
    state.registry.cache.set_limit_mb(settings.cache_limit_mb);
    set_custom_ffmpeg_path(&settings.ffmpeg_path);
    let _ = window.set_zoom(settings.ui_zoom.clamp(0.9, 1.5));
    state.db.save_settings(&settings)?;
    scheduler().set_volume_overrides(
        &settings.mechanical_volumes,
        &settings.volume_profile_overrides,
    );
    Ok(settings)
}

#[cfg(windows)]
fn collect_storage_profiles(
    legacy_mechanical: &[String],
    overrides: &std::collections::HashMap<String, String>,
    refresh: bool,
) -> Vec<StorageVolumeProfile> {
    use windows_sys::Win32::Storage::FileSystem::{
        GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW,
    };

    let mask = unsafe { GetLogicalDrives() };
    let mut profiles = Vec::new();
    for i in 0..26u8 {
        if mask & (1 << i) == 0 {
            continue;
        }
        let letter = format!("{}:", char::from(b'A' + i));
        let mount_path = format!("{letter}\\");
        let wide: Vec<u16> = mount_path.encode_utf16().chain([0]).collect();
        let dtype = unsafe { GetDriveTypeW(wide.as_ptr()) };
        if dtype == 5 || dtype == 0 || dtype == 1 {
            // Skip optical / unknown / no-root-dir
            continue;
        }

        let mut label_buf = [0u16; 261];
        let present = unsafe {
            GetVolumeInformationW(
                wide.as_ptr(),
                label_buf.as_mut_ptr(),
                label_buf.len() as u32,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                0,
            )
        } != 0;
        if !present && dtype == 2 {
            // Empty card reader slot
            continue;
        }
        let end = label_buf
            .iter()
            .position(|&v| v == 0)
            .unwrap_or(label_buf.len());
        let raw_label = String::from_utf16_lossy(&label_buf[..end]).trim().to_string();
        let label = if !raw_label.is_empty() {
            raw_label
        } else {
            match dtype {
                2 => "存储卡".to_string(),
                3 => "本地磁盘".to_string(),
                4 => "网络磁盘".to_string(),
                _ => "磁盘".to_string(),
            }
        };

        let mut free_bytes = 0u64;
        let mut total_bytes = 0u64;
        if present {
            unsafe {
                GetDiskFreeSpaceExW(
                    wide.as_ptr(),
                    &mut free_bytes,
                    &mut total_bytes,
                    std::ptr::null_mut(),
                );
            }
        }

        let (probe, effective_media, override_mode, read_concurrency, export_streams) =
            scheduler().inspect_mount(&mount_path, legacy_mechanical, overrides, refresh);
        let card_probe = if dtype == 2 {
            Some(crate::drives::probe_camera_card_structure(Path::new(&mount_path)))
        } else {
            None
        };
        let is_sony_card = card_probe.as_ref().is_some_and(|p| p.is_sony_card());
        let camera_brand = card_probe.and_then(|p| p.brand_id);

        profiles.push(StorageVolumeProfile {
            letter,
            mount_path,
            label,
            physical_key: probe.physical_key,
            drive_type: probe.drive_type,
            bus_type: probe.bus_type,
            detected_kind: probe.hardware_kind,
            effective_media,
            override_mode,
            read_concurrency,
            export_streams,
            is_sony_card,
            camera_brand,
            total_bytes,
            free_bytes,
        });
    }
    profiles
}

#[cfg(not(windows))]
fn collect_storage_profiles(
    legacy_mechanical: &[String],
    overrides: &std::collections::HashMap<String, String>,
    refresh: bool,
) -> Vec<StorageVolumeProfile> {
    let (probe, effective_media, override_mode, read_concurrency, export_streams) =
        scheduler().inspect_mount("/", legacy_mechanical, overrides, refresh);
    vec![StorageVolumeProfile {
        letter: "/".to_string(),
        mount_path: "/".to_string(),
        label: "Root".to_string(),
        physical_key: probe.physical_key,
        drive_type: probe.drive_type,
        bus_type: probe.bus_type,
        detected_kind: probe.hardware_kind,
        effective_media,
        override_mode,
        read_concurrency,
        export_streams,
        is_sony_card: false,
        camera_brand: None,
        total_bytes: 0,
        free_bytes: 0,
    }]
}

#[tauri::command]
pub async fn get_storage_profiles(
    refresh: Option<bool>,
    state: State<'_, AppState>,
) -> Result<Vec<StorageVolumeProfile>, String> {
    let settings = state.db.get_settings()?;
    let legacy = settings.mechanical_volumes;
    let overrides = settings.volume_profile_overrides;
    let refresh = refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        collect_storage_profiles(&legacy, &overrides, refresh)
    })
    .await
    .map_err(|e| format!("检测磁盘介质状态失败: {e}"))
}

#[tauri::command]
pub fn get_mcp_status(state: State<'_, AppState>) -> Result<McpStatusInfo, String> {
    let settings = state.db.get_settings()?;
    let bin_name = if cfg!(windows) {
        "koma-mcp.exe"
    } else {
        "koma-mcp"
    };
    let candidate = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join(bin_name)))
        .unwrap_or_else(|| PathBuf::from(bin_name));
    let binary_available = candidate.is_file();
    Ok(McpStatusInfo {
        gallery_enabled: settings.mcp_gallery_enabled,
        pipe_name: crate::mcp::desktop::pipe_name(&state.paths),
        binary_available,
        binary_path: candidate.to_string_lossy().to_string(),
        data_root: state.paths.data_root.to_string_lossy().to_string(),
        tools_count: 5,
    })
}

/// Minimal FIPS 180-4 streaming SHA-256 implementation (zero extra crate dependencies).
pub(crate) struct Sha256Hasher {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_bytes: u64,
}

impl Sha256Hasher {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];

    pub(crate) fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_bytes: 0,
        }
    }

    fn compress(state: &mut [u32; 8], block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = *state;
        for (constant, word) in Self::K.into_iter().zip(w) {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(constant)
                .wrapping_add(word);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(h);
    }

    pub(crate) fn update(&mut self, mut data: &[u8]) {
        self.total_bytes = self.total_bytes.wrapping_add(data.len() as u64);
        if self.buf_len > 0 {
            let take = (64 - self.buf_len).min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                let block = self.buf;
                Self::compress(&mut self.state, &block);
                self.buf_len = 0;
            }
        }
        while data.len() >= 64 {
            let block: &[u8; 64] = data[..64].try_into().unwrap();
            Self::compress(&mut self.state, block);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.buf[..data.len()].copy_from_slice(data);
            self.buf_len = data.len();
        }
    }

    pub(crate) fn finish_hex(mut self) -> String {
        let bit_len = self.total_bytes.wrapping_mul(8);
        let mut pad = [0u8; 128];
        pad[0] = 0x80;
        let pad_len = if self.buf_len < 56 {
            56 - self.buf_len
        } else {
            120 - self.buf_len
        };
        pad[pad_len..pad_len + 8].copy_from_slice(&bit_len.to_be_bytes());
        self.update(&pad[..pad_len + 8]);
        let mut out = String::with_capacity(64);
        for word in self.state {
            use std::fmt::Write;
            let _ = write!(&mut out, "{word:08x}");
        }
        out
    }
}

fn hash_file_streaming(path: &Path) -> Result<(u64, String, String), String> {
    use std::io::Read;
    let io = Request::new(Priority::Interactive, &|| false);
    io.with_file(path, |file| {
        let mut sha = Sha256Hasher::new();
        let mut b3 = blake3::Hasher::new();
        let mut buf = vec![0u8; 256 * 1024];
        let mut total = 0u64;
        loop {
            let n = file.read(&mut buf)?;
            if n == 0 {
                break;
            }
            sha.update(&buf[..n]);
            b3.update(&buf[..n]);
            total += n as u64;
        }
        Ok((total, sha.finish_hex(), b3.finalize().to_hex().to_string()))
    })
    .map_err(|e| format!("读取文件计算哈希失败 ({}): {e}", path.display()))
}

#[tauri::command]
pub async fn compute_asset_hashes(
    asset_id: String,
    state: State<'_, AppState>,
) -> Result<AssetHashResult, String> {
    let asset = state
        .registry
        .get_asset(&asset_id)
        .ok_or_else(|| "找不到该照片资源".to_string())?;
    let mut targets: Vec<(&'static str, &'static str, String)> = Vec::new();
    if let Some(p) = asset.raw_path {
        targets.push(("raw", "ARW 原片", p));
    }
    if let Some(p) = asset.jpg_path {
        targets.push(("jpg", "JPG 直出", p));
    }
    if let Some(p) = asset.hif_path {
        targets.push(("hif", "10-bit HIF", p));
    }
    if let Some(p) = asset.video_path {
        targets.push(("video", "视频原片", p));
    }
    if let Some(p) = asset.sidecar_xml {
        targets.push(("xml", "XML 伴随", p));
    }
    if targets.is_empty() {
        return Err("该素材没有可校验的本地文件".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let start = std::time::Instant::now();
        let mut files = Vec::with_capacity(targets.len());
        for (role, label, raw_path) in targets {
            let path = PathBuf::from(&raw_path);
            let file_name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(&raw_path)
                .to_string();
            let (size_bytes, sha256, blake3) = hash_file_streaming(&path)?;
            files.push(FileHashEntry {
                role: role.to_string(),
                label: label.to_string(),
                file_name,
                size_bytes,
                sha256,
                blake3,
            });
        }
        Ok(AssetHashResult {
            asset_id,
            files,
            elapsed_ms: start.elapsed().as_millis() as u64,
        })
    })
    .await
    .map_err(|e| format!("计算文件哈希失败: {e}"))?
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
        let mut push_editor = |label: &str, candidate: PathBuf| {
            if candidate.is_file() {
                let s = candidate.to_string_lossy().to_string();
                if !found
                    .iter()
                    .any(|e: &DetectedEditor| e.path.eq_ignore_ascii_case(&s))
                {
                    found.push(DetectedEditor {
                        name: label.to_string(),
                        path: s,
                    });
                }
            }
        };

        // 1. Check PATH & user-local install directories first (PhotoCraft / LightCraft)
        if let Some(path_var) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&path_var) {
                for (exe, label) in [
                    ("photocraft.exe", "PhotoCraft"),
                    ("PhotoCraft.exe", "PhotoCraft"),
                    ("lightcraft.exe", "LightCraft"),
                    ("LightCraft.exe", "LightCraft"),
                ] {
                    push_editor(label, dir.join(exe));
                }
            }
        }
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
            for (rel, label) in [
                (r"Programs\PhotoCraft\PhotoCraft.exe", "PhotoCraft"),
                (r"Programs\PhotoCraft\photocraft.exe", "PhotoCraft"),
                (r"PhotoCraft\PhotoCraft.exe", "PhotoCraft"),
                (r"PhotoCraft\photocraft.exe", "PhotoCraft"),
                (r"ArtCraft\apps\photocraft\photocraft.exe", "PhotoCraft"),
                (r"ArtCraft\PhotoCraft\PhotoCraft.exe", "PhotoCraft"),
                (r"Programs\LightCraft\LightCraft.exe", "LightCraft"),
                (r"Programs\LightCraft\lightcraft.exe", "LightCraft"),
                (r"LightCraft\LightCraft.exe", "LightCraft"),
                (r"ArtCraft\apps\lightcraft\lightcraft.exe", "LightCraft"),
            ] {
                push_editor(label, local_app_data.join(rel));
            }
        }
        if let Some(user_profile) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
            for (rel, label) in [
                (r".cargo\bin\photocraft.exe", "PhotoCraft"),
                (r".cargo\bin\lightcraft.exe", "LightCraft"),
                (r"scoop\shims\photocraft.exe", "PhotoCraft"),
                (r"scoop\shims\lightcraft.exe", "LightCraft"),
            ] {
                push_editor(label, user_profile.join(rel));
            }
        }

        let roots = [
            PathBuf::from(r"C:\Program Files"),
            PathBuf::from(r"D:\Program Files"),
            PathBuf::from(r"E:\Program Files"),
            PathBuf::from(r"C:\Program Files (x86)"),
            PathBuf::from(r"D:\Adobe"),
        ];

        // 2. Scan PhotoCraft / LightCraft / Adobe / Capture One & popular photo editors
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
                        push_editor(&format!("{label} ({dir_name})"), p.join(exe));
                    }
                }
            }

            // PhotoCraft / LightCraft / Capture One / DxO / Affinity / RawTherapee / darktable
            let direct = [
                ("PhotoCraft\\PhotoCraft.exe", "PhotoCraft"),
                ("PhotoCraft\\photocraft.exe", "PhotoCraft"),
                ("LightCraft\\LightCraft.exe", "LightCraft"),
                ("LightCraft\\lightcraft.exe", "LightCraft"),
                ("Capture One\\Capture One\\CaptureOne.exe", "Capture One"),
                ("Phase One\\Capture One\\CaptureOne.exe", "Capture One"),
                ("DxO\\DxO PhotoLab 8\\DxO.PhotoLab.exe", "DxO PhotoLab 8"),
                ("DxO\\DxO PhotoLab 7\\DxO.PhotoLab.exe", "DxO PhotoLab 7"),
                ("Affinity\\Photo 2\\Photo.exe", "Affinity Photo 2"),
                ("darktable\\bin\\darktable.exe", "darktable"),
                ("RawTherapee\\rawtherapee.exe", "RawTherapee"),
                ("ART\\ART.exe", "ART"),
                ("GIMP 3\\bin\\gimp-3.exe", "GIMP 3"),
                ("GIMP 2\\bin\\gimp-2.10.exe", "GIMP 2"),
                ("digiKam\\digikam.exe", "digiKam"),
                ("Krita (x64)\\bin\\krita.exe", "Krita"),
            ];
            for (rel, label) in direct {
                push_editor(label, root.join(rel));
            }
        }
    }
    #[cfg(not(windows))]
    {
        found.extend(crate::platform::detect_external_editors_unix());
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
pub fn get_frame_output_dir(state: State<'_, AppState>) -> Result<String, String> {
    let settings = state.db.get_settings()?;
    let dir = state.paths.resolve_frame_output_dir(&settings, None)?;
    Ok(dir.to_string_lossy().to_string())
}

pub(crate) fn finish_frame_save(
    path: &Path,
    output_dir: &Path,
    copy: impl FnOnce(&Path) -> Result<bool, String>,
    start: std::time::Instant,
) -> ExifFrameSaveResult {
    let (copied_to_clipboard, clipboard_error) = match copy(path) {
        Ok(copied) => (copied, None),
        Err(err) => (false, Some(err)),
    };
    ExifFrameSaveResult {
        output_path: path.to_string_lossy().into_owned(),
        output_dir: output_dir.to_string_lossy().into_owned(),
        copied_to_clipboard,
        clipboard_error,
        elapsed_ms: start.elapsed().as_millis() as u64,
    }
}

pub(crate) fn copy_frame_path(path: &Path, requested: bool) -> Result<bool, String> {
    if requested {
        copy_files_to_clipboard(&[path.to_path_buf()])?;
    }
    Ok(requested)
}

#[tauri::command]
pub async fn studio_attach_camera_photo(
    input: AttachCameraPhotoInput,
    state: State<'_, AppState>,
) -> Result<CameraModelSpec, String> {
    let paths = Arc::clone(&state.paths);
    let db = Arc::clone(&state.db);
    tokio::task::spawn_blocking(move || {
        camera_studio::attach_camera_photo(&paths.data_root, &db, input)
    })
    .await
    .map_err(|e| format!("绑定相机图片失败: {e}"))?
}

#[tauri::command]
pub async fn studio_clear_camera_photo(
    camera_id: String,
    state: State<'_, AppState>,
) -> Result<CameraModelSpec, String> {
    let paths = Arc::clone(&state.paths);
    let db = Arc::clone(&state.db);
    tokio::task::spawn_blocking(move || {
        camera_studio::clear_camera_photo(&paths.data_root, &db, &camera_id)
    })
    .await
    .map_err(|e| format!("还原内置相机图片失败: {e}"))?
}

#[tauri::command]
pub async fn studio_import_camera_pack(
    folder_path: String,
    auto_remove_bg: Option<bool>,
    state: State<'_, AppState>,
) -> Result<CameraPackImportResult, String> {
    let paths = Arc::clone(&state.paths);
    let db = Arc::clone(&state.db);
    tokio::task::spawn_blocking(move || {
        camera_studio::import_camera_pack(
            &paths.data_root,
            &db,
            Path::new(&folder_path),
            auto_remove_bg.unwrap_or(true),
        )
    })
    .await
    .map_err(|e| format!("导入相机素材包失败: {e}"))?
}

#[tauri::command]
pub async fn studio_import_custom_camera(
    input: CustomCameraInput,
    state: State<'_, AppState>,
) -> Result<CameraModelSpec, String> {
    let paths = Arc::clone(&state.paths);
    let db = Arc::clone(&state.db);
    tokio::task::spawn_blocking(move || {
        camera_studio::import_custom_camera(&paths.data_root, &db, input)
    })
    .await
    .map_err(|e| format!("导入自定义相机失败: {e}"))?
}

#[tauri::command]
pub fn studio_delete_custom_camera(
    camera_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    camera_studio::delete_custom_camera(&state.paths.data_root, &state.db, &camera_id)
}

#[tauri::command]
pub fn studio_list_drafts(state: State<'_, AppState>) -> Result<Vec<StudioDraft>, String> {
    state.db.list_studio_drafts()
}

#[tauri::command]
pub fn studio_delete_draft(draft_id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.db.delete_studio_draft(&draft_id)
}

#[tauri::command]
pub fn copy_file_path_to_clipboard(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.is_file() {
        return Err(format!("找不到文件: {path}"));
    }
    copy_files_to_clipboard(&[target])
}

#[tauri::command]
pub fn get_camera_profiles_summary() -> crate::profiles::ProfilesSummary {
    crate::profiles::profiles_summary()
}

#[tauri::command]
pub fn reload_camera_profiles(
    state: State<'_, AppState>,
) -> crate::profiles::ProfilesSummary {
    crate::profiles::reload_profiles(&state.paths.profiles_dir())
}

#[tauri::command]
pub fn open_profiles_dir(state: State<'_, AppState>) -> Result<String, String> {
    let dir = state.paths.profiles_dir();
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("无法创建配置目录 {}: {e}", dir.display()))?;
    crate::platform::open_with_default_app(&dir)?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn export_sample_profile(
    brand_id: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let dst = crate::profiles::export_sample_profile(&state.paths.profiles_dir(), &brand_id)?;
    let _ = crate::profiles::reload_profiles(&state.paths.profiles_dir());
    Ok(dst.to_string_lossy().to_string())
}

#[tauri::command]
pub fn list_albums(state: State<'_, AppState>) -> Result<Vec<crate::albums::AlbumSummary>, String> {
    let records = state.db.list_album_records()?;
    Ok(records
        .into_iter()
        .map(|rec| crate::albums::record_to_summary(&state.paths, rec))
        .collect())
}

#[tauri::command]
pub async fn create_album(
    title: String,
    subtitle: String,
    asset_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<crate::albums::AlbumSummary, String> {
    let clean_title = title.trim().to_string();
    if clean_title.is_empty() {
        return Err("请输入影集名称".into());
    }
    let clean_subtitle = subtitle.trim().to_string();
    let mut selected_assets = Vec::with_capacity(asset_ids.len());
    for id in &asset_ids {
        if let Some(asset) = state.registry.get_asset(id) {
            selected_assets.push(asset);
        }
    }

    let paths = Arc::clone(&state.paths);
    let db = Arc::clone(&state.db);
    let cache = Arc::clone(&state.registry.cache);

    tokio::task::spawn_blocking(move || {
        let album_id = crate::albums::generate_album_id(&clean_title);
        let serial_num = db.next_album_serial_number()?;
        let serial_code = format!("KM-{serial_num:04}");
        let cover_asset = selected_assets.first().cloned();
        let cover_fp = cover_asset.as_ref().map(|a| a.fingerprint.clone());
        let cover_file = if let Some(asset) = cover_asset.as_ref() {
            crate::albums::materialize_album_cover(&paths, &cache, &album_id, asset).ok()
        } else {
            None
        };
        let rec = db.create_album_record(
            &album_id,
            &clean_title,
            &clean_subtitle,
            &serial_code,
            cover_fp.as_deref(),
            cover_file.as_deref(),
            &selected_assets,
        )?;
        Ok(crate::albums::record_to_summary(&paths, rec))
    })
    .await
    .map_err(|e| format!("创建影集任务失败: {e}"))?
}

#[tauri::command]
pub async fn update_album(
    album_id: String,
    title: Option<String>,
    subtitle: Option<String>,
    cover_asset_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<crate::albums::AlbumSummary, String> {
    let cover_asset = cover_asset_id
        .as_deref()
        .and_then(|id| state.registry.get_asset(id));
    let paths = Arc::clone(&state.paths);
    let db = Arc::clone(&state.db);
    let cache = Arc::clone(&state.registry.cache);

    tokio::task::spawn_blocking(move || {
        let clean_title = title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let clean_subtitle = subtitle.as_deref().map(|s| s.trim().to_string());

        let (cover_fp_opt, cover_file_opt) = if let Some(asset) = cover_asset.as_ref() {
            let file = crate::albums::materialize_album_cover(&paths, &cache, &album_id, asset)?;
            (Some(Some(asset.fingerprint.clone())), Some(Some(file)))
        } else {
            (None, None)
        };

        let rec = db.update_album_record(
            &album_id,
            clean_title.as_deref(),
            clean_subtitle.as_deref(),
            cover_fp_opt.as_ref().map(|o| o.as_deref()),
            cover_file_opt.as_ref().map(|o| o.as_deref()),
        )?;
        Ok(crate::albums::record_to_summary(&paths, rec))
    })
    .await
    .map_err(|e| format!("更新影集任务失败: {e}"))?
}

#[tauri::command]
pub fn delete_album(album_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let _ = state.db.delete_album_record(&album_id)?;
    crate::albums::remove_album_cover_file(&state.paths, &album_id);
    Ok(())
}

#[tauri::command]
pub fn reorder_albums(
    album_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Vec<crate::albums::AlbumSummary>, String> {
    state.db.reorder_albums(&album_ids)?;
    let records = state.db.list_album_records()?;
    Ok(records
        .into_iter()
        .map(|rec| crate::albums::record_to_summary(&state.paths, rec))
        .collect())
}

#[tauri::command]
pub async fn add_assets_to_album(
    album_id: String,
    asset_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<crate::albums::AlbumSummary, String> {
    let mut selected_assets = Vec::with_capacity(asset_ids.len());
    for id in &asset_ids {
        if let Some(asset) = state.registry.get_asset(id) {
            selected_assets.push(asset);
        }
    }
    let paths = Arc::clone(&state.paths);
    let db = Arc::clone(&state.db);
    let cache = Arc::clone(&state.registry.cache);

    tokio::task::spawn_blocking(move || {
        let _ = db.add_album_items(&album_id, &selected_assets)?;
        let existing = db
            .get_album_record(&album_id)?
            .ok_or_else(|| format!("影集不存在: {album_id}"))?;
        if existing.cover_cache_file.is_none() {
            if let Some(first) = selected_assets.first() {
                if let Ok(file) =
                    crate::albums::materialize_album_cover(&paths, &cache, &album_id, first)
                {
                    let updated = db.update_album_record(
                        &album_id,
                        None,
                        None,
                        Some(Some(first.fingerprint.as_str())),
                        Some(Some(file.as_str())),
                    )?;
                    return Ok(crate::albums::record_to_summary(&paths, updated));
                }
            }
        }
        Ok(crate::albums::record_to_summary(&paths, existing))
    })
    .await
    .map_err(|e| format!("添加影集素材任务失败: {e}"))?
}

#[tauri::command]
pub fn remove_assets_from_album(
    album_id: String,
    fingerprints: Vec<String>,
    state: State<'_, AppState>,
) -> Result<crate::albums::AlbumSummary, String> {
    let _ = state.db.remove_album_items(&album_id, &fingerprints)?;
    let rec = state
        .db
        .get_album_record(&album_id)?
        .ok_or_else(|| format!("影集不存在: {album_id}"))?;
    Ok(crate::albums::record_to_summary(&state.paths, rec))
}

#[tauri::command]
pub fn save_album_photobook_prefs(
    album_id: String,
    book_style: Option<String>,
    cover_layout: Option<u8>,
    paper_tone: Option<String>,
    cloth_color: Option<String>,
    clear_cloth_color: Option<bool>,
    chapters_json: Option<String>,
    state: State<'_, AppState>,
) -> Result<crate::albums::AlbumSummary, String> {
    let cloth_opt = if clear_cloth_color.unwrap_or(false) {
        Some(None)
    } else {
        cloth_color.as_deref().map(Some)
    };
    let chapters_opt = chapters_json.as_deref().map(|s| {
        if s.trim().is_empty() {
            None
        } else {
            Some(s)
        }
    });
    let rec = state.db.update_album_book_prefs(
        &album_id,
        book_style.as_deref(),
        cover_layout.map(i64::from),
        paper_tone.as_deref(),
        cloth_opt,
        chapters_opt,
    )?;
    Ok(crate::albums::record_to_summary(&state.paths, rec))
}

#[tauri::command]
pub fn reorder_album_items(
    album_id: String,
    fingerprints: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.db.reorder_album_items(&album_id, &fingerprints)
}

#[tauri::command]
pub fn update_album_item_meta(
    album_id: String,
    fingerprint: String,
    caption: Option<String>,
    clear_caption: Option<bool>,
    focal_x: Option<f64>,
    focal_y: Option<f64>,
    clear_focal: Option<bool>,
    fit_mode: Option<String>,
    clear_fit_mode: Option<bool>,
    state: State<'_, AppState>,
) -> Result<crate::db::AlbumItemMeta, String> {
    let caption_opt = if clear_caption.unwrap_or(false) {
        Some(None)
    } else {
        caption.as_deref().map(Some)
    };
    let focal_x_opt = if clear_focal.unwrap_or(false) {
        Some(None)
    } else {
        focal_x.map(Some)
    };
    let focal_y_opt = if clear_focal.unwrap_or(false) {
        Some(None)
    } else {
        focal_y.map(Some)
    };
    let fit_opt = if clear_fit_mode.unwrap_or(false) {
        Some(None)
    } else {
        fit_mode.as_deref().map(Some)
    };
    state.db.update_album_item_meta(
        &album_id,
        &fingerprint,
        caption_opt,
        focal_x_opt,
        focal_y_opt,
        fit_opt,
    )
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotobookExportFileEntry {
    pub file_name: String,
    pub bytes: Vec<u8>,
}

fn sanitize_export_filename(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.contains(':')
    {
        return Err(format!("非法导出文件名: {name}"));
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub async fn save_photobook_export_file(
    target_path: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let dst = PathBuf::from(&target_path);
        if let Some(parent) = dst.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("无法创建导出目录 {}: {e}", parent.display()))?;
        }
        let tmp = dst.with_extension("koma_tmp");
        std::fs::write(&tmp, &bytes).map_err(|e| format!("写入导出文件失败: {e}"))?;
        if let Err(err) = std::fs::rename(&tmp, &dst) {
            let _ = std::fs::remove_file(&dst);
            std::fs::rename(&tmp, &dst).map_err(|_| format!("保存导出文件失败: {err}"))?;
        }
        Ok(dst.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("导出任务失败: {e}"))?
}

#[tauri::command]
pub async fn save_photobook_export_batch(
    target_dir: String,
    files: Vec<PhotobookExportFileEntry>,
) -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(move || {
        let dir = PathBuf::from(&target_dir);
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("无法创建导出目录 {}: {e}", dir.display()))?;
        let mut saved = Vec::with_capacity(files.len());
        for entry in files {
            let clean = sanitize_export_filename(&entry.file_name)?;
            let dst = dir.join(&clean);
            let tmp = dir.join(format!("{clean}.koma_tmp"));
            std::fs::write(&tmp, &entry.bytes)
                .map_err(|e| format!("写入 {} 失败: {e}", dst.display()))?;
            if let Err(err) = std::fs::rename(&tmp, &dst) {
                let _ = std::fs::remove_file(&dst);
                std::fs::rename(&tmp, &dst)
                    .map_err(|_| format!("保存 {} 失败: {err}", dst.display()))?;
            }
            saved.push(dst.to_string_lossy().to_string());
        }
        Ok(saved)
    })
    .await
    .map_err(|e| format!("批量导出任务失败: {e}"))?
}

#[tauri::command]
pub async fn open_album(
    album_id: String,
    protocol: State<'_, Arc<crate::protocol::ProtocolScheduler>>,
    mcp: State<'_, crate::mcp::desktop::DesktopMcp>,
    watcher: State<'_, crate::watcher::FolderWatcher>,
    state: State<'_, AppState>,
) -> Result<crate::albums::OpenAlbumResult, String> {
    watcher.watch(None);
    let paths = Arc::clone(&state.paths);
    let db = Arc::clone(&state.db);
    let registry = Arc::clone(&state.registry);
    let ticket = {
        let _publication = registry
            .scan_publication
            .lock()
            .map_err(|e| e.to_string())?;
        let epoch = registry.scan_epoch.fetch_add(1, Ordering::AcqRel) + 1;
        mcp.gallery.clear();
        protocol.cancel_for_folder_switch();
        epoch
    };

    tokio::task::spawn_blocking(move || {
        let opened = crate::albums::resolve_album_scan(&paths, &db, &album_id)?;
        let _publication = registry
            .scan_publication
            .lock()
            .map_err(|e| e.to_string())?;
        if registry.epoch() != ticket {
            return Err("已切换目录".into());
        }
        registry.replace_assets(&opened.scan.assets);
        Ok(opened)
    })
    .await
    .map_err(|e| format!("打开影集失败: {e}"))?
}

#[cfg(test)]
mod command_tests {
    use super::*;

    #[test]
    fn clipboard_failure_preserves_saved_exif_frame() {
        let root = tempfile::tempdir().unwrap();
        let jpeg = crate::cache::encode_jpeg(&image::DynamicImage::new_rgb8(16, 12), 94).unwrap();
        let path = crate::exif_frame::save_exif_frame_to_disk(jpeg,crate::models::ExifFrameFormat::Jpg,None,root.path()).unwrap();
        let result = finish_frame_save(&path,root.path(),|_| Err("clipboard busy".into()),std::time::Instant::now());
        assert_eq!(result.clipboard_error.as_deref(), Some("clipboard busy"));
        assert!(!result.copied_to_clipboard);
        assert!(Path::new(&result.output_path).is_file());
    }

    #[test]
    fn parses_windows_dwm_accent_colors_and_settings_backup_roundtrip() {
        // DWM AccentColor is 0xAABBGGRR
        assert_eq!(parse_dwm_abgr(0xff_f8_bd_38), "#38BDF8");
        // DWM ColorizationColor is 0xAARRGGBB
        assert_eq!(parse_dwm_argb(0xff_38_bd_f8), "#38BDF8");
        // Windows Personalize AppsUseLightTheme: 0 = dark, 1 = light
        assert!(parse_apps_use_light_theme(0));
        assert!(!parse_apps_use_light_theme(1));

        let settings = AppSettings {
            surface_tone: "system".into(),
            accent_theme: "custom".into(),
            custom_accent_color: "#FF5A26".into(),
            focus_peaking_color: "red".into(),
            frame_default_format: "webp".into(),
            frame_default_quality: 100,
            ..AppSettings::default()
        };
        let json = serialize_settings_backup(&settings).unwrap();
        let restored = parse_settings_backup(&json).unwrap();
        assert_eq!(restored.accent_theme, "custom");
        assert_eq!(restored.custom_accent_color, "#FF5A26");
        assert_eq!(restored.focus_peaking_color, "red");
        assert_eq!(restored.frame_default_format, "webp");
        assert!(parse_settings_backup("{bad json").is_err());
    }

    #[test]
    fn sha256_and_blake3_match_standard_vectors_and_streaming_file() {
        let h_empty = Sha256Hasher::new();
        assert_eq!(
            h_empty.finish_hex(),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        let mut h_abc = Sha256Hasher::new();
        h_abc.update(b"abc");
        assert_eq!(
            h_abc.finish_hex(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let msg = b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
        let mut h_multi = Sha256Hasher::new();
        h_multi.update(&msg[..17]);
        h_multi.update(&msg[17..]);
        assert_eq!(
            h_multi.finish_hex(),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );

        let dir = tempfile::tempdir().unwrap();
        let file_path = dir.path().join("sample.bin");
        let payload = vec![0x5au8; 300 * 1024 + 13];
        std::fs::write(&file_path, &payload).unwrap();
        let (size, sha256, b3) = hash_file_streaming(&file_path).unwrap();
        assert_eq!(size, payload.len() as u64);
        assert_eq!(sha256.len(), 64);
        assert_eq!(b3, blake3::hash(&payload).to_hex().to_string());
    }

    #[test]
    fn blocker_pid_allowlist_only_permits_verified_closeable_blockers() {
        use crate::models::EjectBlocker;

        let allowed = Mutex::new(HashSet::new());
        assert!(!is_blocker_pid_allowed(&allowed, 1234));

        let blocked = EjectDriveResult {
            ejected: false,
            letter: "E:".into(),
            mount_path: "E:\\".into(),
            ejected_letters: vec![],
            method: "veto".into(),
            message: "busy".into(),
            veto_reason: None,
            blockers: vec![
                EjectBlocker {
                    pid: 4242,
                    process_name: "Lightroom.exe".into(),
                    exe_path: None,
                    sample_paths: vec![],
                    is_explorer: false,
                    explorer_window_count: 0,
                    can_close_gently: true,
                },
                EjectBlocker {
                    pid: 4,
                    process_name: "System".into(),
                    exe_path: None,
                    sample_paths: vec![],
                    is_explorer: false,
                    explorer_window_count: 0,
                    can_close_gently: false,
                },
            ],
        };
        update_allowed_blocker_pids(&allowed, &blocked);
        assert!(is_blocker_pid_allowed(&allowed, 4242));
        assert!(!is_blocker_pid_allowed(&allowed, 4));
        assert!(!is_blocker_pid_allowed(&allowed, 9999));

        let succeeded = EjectDriveResult {
            ejected: true,
            blockers: vec![],
            ..blocked
        };
        update_allowed_blocker_pids(&allowed, &succeeded);
        assert!(!is_blocker_pid_allowed(&allowed, 4242));
    }
}
