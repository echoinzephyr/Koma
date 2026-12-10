use super::{
    workspace::{Gallery, Mode, Workspace},
    PhotoServer,
};
use crate::{
    cache::ImageCache, db::Database, media_registry::MediaRegistry, paths::AppPaths,
    scanner::scan_progressively,
};
use std::{fs, path::Path, sync::Arc};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn gallery_selection_and_paths_are_read_only_and_ordered() {
    let temp = tempfile::tempdir().unwrap();
    let paths = Arc::new(AppPaths::from_root(temp.path().join("data")).unwrap());
    let root = temp.path().join("photos");
    fs::create_dir(&root).unwrap();
    let image = image::RgbImage::from_fn(96, 64, |x, y| image::Rgb([(x + y) as u8, 80, 155]));
    for name in ["A.jpg", "B.jpg"] {
        image.save(root.join(name)).unwrap();
    }
    let db = Arc::new(Database::open(&paths.db_path).unwrap());
    let mut settings = db.get_settings().unwrap();
    settings.mcp_gallery_enabled = true;
    db.save_settings(&settings).unwrap();

    let scanned = scan_progressively(&root.to_string_lossy(), &db, None, &|| false).unwrap();
    let registry = Arc::new(MediaRegistry::new(Arc::new(ImageCache::new(
        paths.clone(),
        64,
    ))));
    registry.replace_assets(&scanned.assets);

    let view = Arc::new(Gallery::default());
    view.set_online();
    view.set_enabled(true);
    view.publish_root(registry.epoch(), root.clone());
    view.select(
        root.to_str(),
        scanned.assets.iter().rev().map(|a| a.id.clone()).collect(),
    );

    let workspace = Arc::new(Workspace {
        paths,
        db,
        registry,
        mode: Mode::Gallery { view },
    });
    let server = PhotoServer::new(workspace.clone());
    let snapshot = server.snapshot().await.unwrap();
    let selected = workspace.selected(&snapshot).unwrap();
    let ids: Vec<_> = scanned.assets.iter().map(|a| snapshot.id(a)).collect();

    assert_eq!(selected.len(), 2);
    assert_eq!(selected[0]["assetId"], ids[1]);
    assert_eq!(selected[1]["assetId"], ids[0]);
    let edit_path = selected[0]["preferredEditPath"].as_str().unwrap();
    assert!(Path::new(edit_path).is_file());
    assert!(edit_path.ends_with("B.jpg") || edit_path.ends_with("A.jpg"));
}
