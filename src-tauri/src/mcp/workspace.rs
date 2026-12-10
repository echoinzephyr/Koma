use crate::{
    cache::ImageCache, db::Database, media_registry::MediaRegistry, models::MediaAsset,
    paths::AppPaths, scanner::scan_progressively,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

#[derive(Default)]
pub struct Gallery {
    root: Mutex<Option<(u64, PathBuf)>>,
    selection: Mutex<Vec<String>>,
    enabled: std::sync::atomic::AtomicBool,
    online: std::sync::atomic::AtomicBool,
}

impl Gallery {
    pub fn set_online(&self) {
        self.online
            .store(true, std::sync::atomic::Ordering::Release);
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.enabled
            .store(enabled, std::sync::atomic::Ordering::Release);
    }

    pub fn publish_root(&self, epoch: u64, path: PathBuf) {
        *self.root.lock().unwrap() = Some((epoch, path));
        self.selection.lock().unwrap().clear();
    }

    pub fn select(&self, root: Option<&str>, ids: Vec<String>) {
        if root.is_none() {
            self.clear();
            return;
        }
        let current = self.root.lock().unwrap();
        let mut selection = self.selection.lock().unwrap();
        *selection = if current
            .as_ref()
            .is_some_and(|(_, path)| root.is_some_and(|r| Path::new(r) == path))
        {
            ids
        } else {
            Vec::new()
        };
    }

    pub fn clear(&self) {
        *self.root.lock().unwrap() = None;
        self.selection.lock().unwrap().clear();
    }
}

pub enum Mode {
    Directory {
        root: PathBuf,
        source_key: String,
        scan: tokio::sync::OnceCell<Arc<Snapshot>>,
    },
    Gallery {
        view: Arc<Gallery>,
    },
}

pub struct Workspace {
    pub paths: Arc<AppPaths>,
    pub db: Arc<Database>,
    pub registry: Arc<MediaRegistry>,
    pub mode: Mode,
}

pub struct Snapshot {
    pub root: PathBuf,
    pub source_key: String,
    pub revision: String,
    pub epoch: Option<u64>,
    pub assets: HashMap<String, MediaAsset>,
}

impl Snapshot {
    pub fn id(&self, asset: &MediaAsset) -> String {
        format!("{}:{}", self.revision, asset.id)
    }

    pub fn get(&self, id: &str) -> Option<&MediaAsset> {
        let (revision, native) = id.split_once(':')?;
        (revision == self.revision)
            .then(|| self.assets.get(native))
            .flatten()
    }
}

impl Workspace {
    pub fn directory(paths: Arc<AppPaths>, root: PathBuf) -> Result<Arc<Self>, String> {
        let root = canonical_directory(&root)?;
        let source_key = display_path(&root);
        let db = Arc::new(Database::open(&paths.db_path)?);
        let settings = db.get_settings()?;
        if !settings.custom_cache_dir.trim().is_empty() {
            paths.set_custom_cache_dir(&settings.custom_cache_dir)?;
        }
        crate::hif_video::set_custom_ffmpeg_path(&settings.ffmpeg_path);
        crate::io_scheduler::scheduler().set_volume_overrides(
            &settings.mechanical_volumes,
            &settings.volume_profile_overrides,
        );
        let registry = Arc::new(MediaRegistry::new(Arc::new(ImageCache::new(
            paths.clone(),
            settings.cache_limit_mb,
        ))));
        Ok(Arc::new(Self {
            paths,
            db,
            registry,
            mode: Mode::Directory {
                root,
                source_key,
                scan: tokio::sync::OnceCell::new(),
            },
        }))
    }

    pub fn mode(&self) -> &'static str {
        match &self.mode {
            Mode::Directory { .. } => "directory",
            Mode::Gallery { .. } => "gallery",
        }
    }

    pub fn gallery_enabled(&self) -> Result<bool, String> {
        Ok(matches!(&self.mode, Mode::Gallery { view }
            if view.enabled.load(std::sync::atomic::Ordering::Acquire)))
    }

    pub fn prefer_jpg_for_editor(&self) -> bool {
        self.db
            .get_settings()
            .is_ok_and(|s| s.external_editor_prefer == "jpg")
    }

    pub async fn snapshot(
        &self,
        cancelled: Arc<std::sync::atomic::AtomicBool>,
    ) -> Result<Arc<Snapshot>, String> {
        match &self.mode {
            Mode::Directory {
                root,
                source_key,
                scan,
            } => {
                let initial = scan
                    .get_or_try_init(|| async {
                        let db = self.db.clone();
                        let root = root.clone();
                        let source_key = source_key.clone();
                        tokio::task::spawn_blocking(move || {
                            let scanned =
                                scan_progressively(&root.to_string_lossy(), &db, None, &|| {
                                    cancelled.load(std::sync::atomic::Ordering::Acquire)
                                })?;
                            let revision = blake3::hash(root.to_string_lossy().as_bytes()).to_hex()
                                [..20]
                                .to_string();
                            let assets = scanned
                                .assets
                                .into_iter()
                                .filter(|asset| {
                                    asset_paths(asset).all(|p| {
                                        fs::canonicalize(p).is_ok_and(|p| p.starts_with(&root))
                                    })
                                })
                                .map(|asset| (asset.id.clone(), asset))
                                .collect();
                            Ok::<_, String>(Arc::new(Snapshot {
                                root,
                                source_key,
                                revision,
                                epoch: None,
                                assets,
                            }))
                        })
                        .await
                        .map_err(|e| e.to_string())?
                    })
                    .await?;
                Ok(initial.clone())
            }
            Mode::Gallery { view } => {
                if !view.online.load(std::sync::atomic::Ordering::Acquire) {
                    return Err("请先启动 PhotoView 并重新连接 MCP 画廊".into());
                }
                if !self.gallery_enabled()? {
                    return Err("请在 PhotoView 设置中开启 MCP 画廊联动".into());
                }
                let (epoch, root) = view
                    .root
                    .lock()
                    .unwrap()
                    .clone()
                    .ok_or("请先在 PhotoView 中打开一个照片来源")?;
                if self.registry.epoch() != epoch
                    || self
                        .registry
                        .published_epoch
                        .load(std::sync::atomic::Ordering::Acquire)
                        != epoch
                {
                    return Err("正在切换画廊来源，请稍后重试".into());
                }
                let source_key = root.to_string_lossy().into_owned();
                let root = canonical_directory(&root)?;
                let assets = self
                    .registry
                    .assets
                    .read()
                    .map_err(|e| e.to_string())?
                    .iter()
                    .map(|(id, a)| (id.clone(), a.clone()))
                    .collect();
                if self.registry.epoch() != epoch {
                    return Err("画廊来源已切换".into());
                }
                Ok(Arc::new(Snapshot {
                    root,
                    source_key,
                    revision: format!("g{epoch}"),
                    epoch: Some(epoch),
                    assets,
                }))
            }
        }
    }

    pub fn selected(&self, snapshot: &Snapshot) -> Result<Vec<Value>, String> {
        let Mode::Gallery { view } = &self.mode else {
            return Err("指定目录模式请先用 search_photos 查找素材 ID".into());
        };
        let prefer_jpg = self.prefer_jpg_for_editor();
        let ids = view.selection.lock().unwrap();
        Ok(ids
            .iter()
            .filter_map(|id| snapshot.assets.get(id))
            .map(|a| photo(snapshot, a, prefer_jpg))
            .collect())
    }

    pub fn edits(&self, assets: &mut [MediaAsset]) -> Result<(), String> {
        if matches!(self.mode, Mode::Gallery { .. }) {
            let map = self.registry.assets.read().map_err(|e| e.to_string())?;
            for asset in assets {
                let current = map
                    .get(&asset.id)
                    .filter(|current| current.fingerprint == asset.fingerprint)
                    .ok_or("素材已变化，请重新查找")?;
                *asset = current.clone();
            }
            return Ok(());
        }
        let keys: Vec<_> = assets.iter().map(|a| a.fingerprint.clone()).collect();
        let (states, exported) = self.db.load_asset_states(&keys)?;
        for asset in assets {
            if let Some(state) = states.get(&asset.fingerprint) {
                asset.rating = state.rating;
                asset.flag = state.flag;
                asset.edit_recipe = state.edit_recipe.clone();
            } else {
                asset.rating = 0;
                asset.flag = crate::models::PickFlag::None;
                asset.edit_recipe = None;
            }
            asset.exported_before = exported.contains(&asset.fingerprint);
        }
        Ok(())
    }

    pub fn snapshot_valid(&self, epoch: Option<u64>) -> bool {
        epoch.is_none_or(|epoch| match &self.mode {
            Mode::Gallery { view } => {
                self.registry.epoch() == epoch
                    && self.gallery_enabled().unwrap_or(false)
                    && view
                        .root
                        .lock()
                        .unwrap()
                        .as_ref()
                        .is_some_and(|(current, _)| *current == epoch)
            }
            Mode::Directory { .. } => false,
        })
    }
}

pub fn canonical_directory(path: &Path) -> Result<PathBuf, String> {
    let path =
        fs::canonicalize(path).map_err(|e| format!("无法访问目录 {}: {e}", path.display()))?;
    if !path.is_dir() {
        return Err(format!("路径不是目录: {}", path.display()));
    }
    Ok(path)
}

pub fn display_path(path: &Path) -> String {
    let value = path.to_string_lossy();
    if let Some(unc) = value.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else {
        value.strip_prefix(r"\\?\").unwrap_or(&value).to_owned()
    }
}

pub fn asset_paths(asset: &MediaAsset) -> impl Iterator<Item = &Path> {
    [
        asset.raw_path.as_deref(),
        asset.jpg_path.as_deref(),
        asset.hif_path.as_deref(),
        asset.video_path.as_deref(),
        asset.sidecar_xml.as_deref(),
    ]
    .into_iter()
    .flatten()
    .map(Path::new)
}

fn clean_file_path(path: Option<&str>) -> Option<String> {
    path.map(|p| {
        fs::canonicalize(p)
            .map(|c| display_path(&c))
            .unwrap_or_else(|_| p.to_string())
    })
}

pub fn preferred_edit_path(asset: &MediaAsset, prefer_jpg: bool) -> Option<String> {
    let raw = if prefer_jpg {
        asset
            .jpg_path
            .as_deref()
            .or(asset.hif_path.as_deref())
            .or(asset.raw_path.as_deref())
            .or(asset.video_path.as_deref())
    } else {
        asset.external_editor_source()
    };
    clean_file_path(raw)
}

pub fn photo(snapshot: &Snapshot, a: &MediaAsset, prefer_jpg: bool) -> Value {
    json!({
        "assetId": snapshot.id(a),
        "fileName": a.stem,
        "format": a.kind,
        "capturedAt": a.captured_at,
        "rating": a.rating,
        "flag": a.flag,
        "camera": a.exif.camera_model,
        "lens": a.exif.lens_model,
        "preferredEditPath": preferred_edit_path(a, prefer_jpg),
    })
}

pub fn photo_paths_json(a: &MediaAsset) -> Value {
    json!({
        "raw": clean_file_path(a.raw_path.as_deref()),
        "jpg": clean_file_path(a.jpg_path.as_deref()),
        "hif": clean_file_path(a.hif_path.as_deref()),
        "video": clean_file_path(a.video_path.as_deref()),
        "sidecarXml": clean_file_path(a.sidecar_xml.as_deref()),
    })
}

pub fn data_paths(argument: Option<PathBuf>) -> Result<Arc<AppPaths>, String> {
    argument
        .map_or_else(AppPaths::resolve, AppPaths::from_root)
        .map(Arc::new)
}
