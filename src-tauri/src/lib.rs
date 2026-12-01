pub mod arw_fast;
pub mod cache;
pub mod commands;
pub mod creative;
pub mod db;
pub mod drives;
pub mod editor_export;
pub mod exporter;
pub mod hif_video;
mod io_scheduler;
pub mod jpeg_meta;
pub mod models;
pub mod os_transfer;
pub mod paths;
pub mod protocol;
pub mod raw_decode;
pub mod scanner;
pub mod xmp;

use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use tauri::{WebviewUrl, WebviewWindowBuilder};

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
    let db = Arc::new(Database::open(&paths.db_path).expect("Failed to open Koma SQLite DB"));

    // Restore persisted custom cache dir, cache limit, and FFmpeg path on startup
    let startup_settings = db.get_settings().unwrap_or_default();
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

    let state = AppState {
        paths,
        db,
        registry,
        exporting: AtomicBool::new(false),
        export_cancel: Arc::new(AtomicBool::new(false)),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .manage(scheduler.clone())
        .register_asynchronous_uri_scheme_protocol("photoview", move |_ctx, request, responder| {
            scheduler.dispatch(request, responder);
        })
        .setup(move |app| {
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
            if (initial_zoom - 1.0).abs() > 0.001 {
                let _ = win.set_zoom(initial_zoom);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_drives,
            commands::get_io_metrics,
            commands::scan_folder,
            commands::prefetch_assets,
            commands::cancel_queued_thumbs,
            commands::promote_queued_thumbs,
            commands::video_details,
            commands::set_assets_flag,
            commands::set_assets_rating,
            commands::save_assets_edit_recipe,
            commands::start_batch_export,
            commands::cancel_batch_export,
            commands::reveal_in_explorer,
            commands::open_in_external_editor,
            commands::get_app_settings,
            commands::save_app_settings,
            commands::reset_app_settings,
            commands::clear_recent_folders,
            commands::clear_export_history,
            commands::get_cache_stats,
            commands::clear_image_cache,
            commands::clear_cache_category,
            commands::enforce_cache_limit,
            commands::check_ffmpeg_status,
            commands::detect_external_editors,
            commands::copy_assets_to_clipboard,
            commands::start_drag_assets,
            commands::preview_creative,
            commands::render_and_save_creative,
            commands::save_rendered_creative_jpeg,
            commands::list_creative_assets,
            commands::delete_creative_asset,
            commands::get_creative_output_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Koma");
}
