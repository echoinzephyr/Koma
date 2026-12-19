pub mod albums;
mod archive;
pub mod arw_fast;
mod burst;
pub mod cache;
pub mod camera_studio;
pub mod color_mgmt;
pub mod commands;
pub mod db;
pub mod drives;
pub mod editor_export;
pub mod eject;
pub mod exif_frame;
pub mod exporter;
pub mod file_ops;
pub mod hif_video;
mod io_scheduler;
pub mod jpeg_meta;
pub mod media_registry;
pub mod mcp;
pub mod models;
pub mod os_transfer;
pub mod paths;
pub mod platform;
pub mod profiles;
pub mod protocol;
pub mod raw_decode;
pub mod scanner;
mod storage_device;
pub mod updater;
pub mod watcher;
pub mod xmp;

use std::collections::HashSet;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

use crate::cache::ImageCache;
use crate::commands::AppState;
use crate::db::Database;
use crate::hif_video::set_custom_ffmpeg_path;
use crate::paths::AppPaths;
use crate::protocol::{MediaRegistry, ProtocolScheduler};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let paths = Arc::new(
        AppPaths::resolve().expect("Failed to resolve portable Koma data directories"),
    );
    if updater::startup(&paths.updates_dir()) {
        return;
    }
    let _update_guard = updater::instance_guard(&paths.updates_dir());
    let db = Arc::new(Database::open(&paths.db_path).expect("Failed to open Koma SQLite DB"));
    let _ = profiles::init_profiles(paths.profiles_dir());

    if let Err(error) = db.migrate_archive_colors() {
        eprintln!("Color migration skipped: {error}");
    }

    // Restore persisted custom cache dir, cache limit, volume overrides, and FFmpeg path on startup
    let startup_settings = db.get_settings().unwrap_or_default();
    io_scheduler::scheduler().set_volume_overrides(
        &startup_settings.mechanical_volumes,
        &startup_settings.volume_profile_overrides,
    );
    if !startup_settings.custom_cache_dir.trim().is_empty() {
        let _ = paths.set_custom_cache_dir(&startup_settings.custom_cache_dir);
    }
    if !startup_settings.ffmpeg_path.trim().is_empty() {
        set_custom_ffmpeg_path(&startup_settings.ffmpeg_path);
    }
    if startup_settings.cache_limit_mb > 0 {
        let p = Arc::clone(&paths);
        let limit = startup_settings.cache_limit_mb;
        std::thread::spawn(move || {
            let _ = p.enforce_cache_limit(limit);
        });
    }

    let cache = Arc::new(ImageCache::new(
        Arc::clone(&paths),
        startup_settings.cache_limit_mb,
    ));
    let registry = Arc::new(MediaRegistry::new(cache));
    registry.start_prefetch();
    let scheduler = Arc::new(ProtocolScheduler::new(Arc::clone(&registry)));
    let webview2_dir = paths.webview2_dir.clone();
    let initial_zoom = startup_settings.ui_zoom.clamp(0.9, 1.5);
    let mcp = mcp::desktop::DesktopMcp::new(paths.clone(), db.clone(), registry.clone());

    let state = AppState {
        paths,
        db,
        registry,
        exporting: AtomicBool::new(false),
        export_cancel: Arc::new(AtomicBool::new(false)),
        allowed_blocker_pids: Mutex::new(HashSet::new()),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .manage(Arc::new(updater::UpdaterState::default()))
        .manage(camera_studio::commands::Service::default())
        .manage(camera_studio::frame::Frames::default())
        .manage(camera_studio::inspect::Inspector::default())
        .manage(mcp)
        .manage(scheduler.clone())
        .register_asynchronous_uri_scheme_protocol("photoview", move |_ctx, request, responder| {
            scheduler.dispatch(request, responder);
        })
        .setup(move |app| {
            let watcher = watcher::FolderWatcher::start(app.handle().clone());
            app.manage(watcher);

            let builder =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("Koma 拾帧")
                    .inner_size(1440.0, 900.0)
                    .min_inner_size(1024.0, 680.0)
                    .center()
                    .decorations(false)
                    .shadow(true)
                    .transparent(false)
                    .zoom_hotkeys_enabled(false)
                    .data_directory(webview2_dir.clone());

            let win = builder.build()?;
            let updates = app.state::<AppState>().paths.updates_dir();
            std::thread::spawn(move || updater::confirm(&updates));
            #[cfg(windows)]
            win.on_window_event(|event| {
                if matches!(
                    event,
                    tauri::WindowEvent::CloseRequested { .. }
                        | tauri::WindowEvent::Destroyed
                        | tauri::WindowEvent::Resized(_)
                        | tauri::WindowEvent::Focused(false)
                ) {
                    camera_studio::gpu::surface::clear();
                }
            });
            if (initial_zoom - 1.0).abs() > 0.001 {
                let _ = win.set_zoom(initial_zoom);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_startup_path,
            commands::get_drives,
            commands::eject_drive,
            commands::close_explorer_windows_for_drive,
            commands::request_close_blocker_process,
            commands::get_io_metrics,
            commands::get_storage_profiles,
            commands::get_mcp_status,
            commands::compute_asset_hashes,
            commands::scan_folder,
            commands::prefetch_assets,
            commands::cancel_queued_thumbs,
            commands::promote_queued_thumbs,
            commands::video_details,
            commands::set_assets_flag,
            commands::set_assets_rating,
            commands::set_assets_color_label,
            commands::save_assets_edit_recipe,
            commands::save_selection_recipes,
            commands::trash_assets,
            commands::batch_rename_assets,
            commands::start_batch_export,
            commands::cancel_batch_export,
            commands::reveal_in_explorer,
            commands::open_in_external_editor,
            archive::previous_colors,
            archive::get_welcome_cover,
            archive::import_welcome_cover,
            archive::set_builtin_welcome_cover,
            archive::reset_welcome_cover,
            commands::get_app_settings,
            commands::save_app_settings,
            commands::reset_app_settings,
            commands::get_camera_profiles_summary,
            commands::reload_camera_profiles,
            commands::open_profiles_dir,
            commands::export_sample_profile,
            commands::list_albums,
            commands::create_album,
            commands::update_album,
            commands::delete_album,
            commands::reorder_albums,
            commands::add_assets_to_album,
            commands::remove_assets_from_album,
            commands::open_album,
            commands::save_album_photobook_prefs,
            commands::reorder_album_items,
            commands::update_album_item_meta,
            commands::save_photobook_export_file,
            commands::save_photobook_export_batch,
            commands::get_system_accent_color,
            commands::get_system_prefers_dark,
            updater::get_update_environment,
            updater::check_for_updates,
            updater::download_update_asset,
            updater::cancel_update_download,
            updater::defer_update,
            updater::install_downloaded_update,
            commands::export_settings_to_file,
            commands::import_settings_from_file,
            commands::clear_recent_folders,
            commands::clear_export_history,
            commands::get_cache_stats,
            commands::clear_image_cache,
            commands::clear_cache_category,
            commands::enforce_cache_limit,
            commands::check_ffmpeg_status,
            commands::detect_external_editors,
            commands::copy_assets_to_clipboard,
            commands::copy_file_path_to_clipboard,
            commands::start_drag_assets,
            commands::get_frame_output_dir,
            camera_studio::frame::native_frame_preview,
            camera_studio::frame::native_frame_save,
            camera_studio::frame::close_native_frame,
            camera_studio::inspect::inspect_photo,
            camera_studio::inspect::close_inspector,
            camera_studio::inspect::adjust_crop,
            burst::burst_groups,
            camera_studio::commands::studio_open_session,
            camera_studio::commands::studio_apply_edit,
            camera_studio::commands::studio_write_draft,
            camera_studio::commands::studio_preview,
            #[cfg(windows)]
            camera_studio::commands::studio_present,
            #[cfg(windows)]
            camera_studio::commands::studio_hide_surface,
            camera_studio::commands::studio_start_export,
            camera_studio::commands::studio_job_status,
            camera_studio::commands::studio_cancel_job,
            camera_studio::commands::studio_close_session,
            camera_studio::commands::studio_prepare_camera_photo,
            camera_studio::commands::studio_camera_thumbnail,
            camera_studio::commands::studio_calibrate,
            commands::studio_attach_camera_photo,
            commands::studio_clear_camera_photo,
            commands::studio_import_camera_pack,
            commands::studio_import_custom_camera,
            commands::studio_delete_custom_camera,
            commands::studio_list_drafts,
            commands::studio_delete_draft,
            mcp::desktop::set_mcp_gallery_selection,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Koma")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                updater::on_exit(app);
            }
        });
}
