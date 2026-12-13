use super::{
    document::Document,
    preview::{palette, Camera},
    render::Scene,
    source::{self, Stamp},
    *,
};
use crate::{
    commands::{copy_frame_path, finish_frame_save},
    io_scheduler::Priority,
    media_registry::MediaRegistry,
    models::ExifFrameSaveResult,
};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Instant,
};

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    pub ids: Vec<String>,
    pub output_format: ExifFrameFormat,
    pub edge: u32,
    pub quality: u8,
    pub include_source_metadata: bool,
    pub copy_to_clipboard: bool,
    pub output_dir_override: Option<String>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultRow {
    pub id: String,
    pub saved: Option<ExifFrameSaveResult>,
    pub error: Option<String>,
    pub warning: Option<String>,
    pub timings: Option<serde_json::Value>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub id: String,
    pub total: usize,
    pub current: Option<String>,
    pub done: bool,
    pub cancelled: bool,
    pub remaining: Vec<String>,
    pub results: Vec<ResultRow>,
}
pub struct Job {
    pub status: Mutex<Status>,
    pub cancel: AtomicBool,
}
pub struct Item {
    pub asset: MediaAsset,
    pub doc: Document,
    pub stamp: Result<Stamp, String>,
}
pub struct Batch {
    pub items: Vec<Item>,
    pub options: Options,
    pub root: PathBuf,
    pub dir: PathBuf,
    pub db: Arc<Database>,
    pub registry: Arc<MediaRegistry>,
    pub epoch: u64,
    pub models: Arc<Vec<CameraModelSpec>>,
}
impl Job {
    pub fn new(total: usize) -> Self {
        Self {
            status: Mutex::new(Status {
                id: Uuid::new_v4().to_string(),
                total,
                current: None,
                done: false,
                cancelled: false,
                remaining: Vec::new(),
                results: Vec::new(),
            }),
            cancel: AtomicBool::new(false),
        }
    }
    pub fn run(&self, batch: &Batch) {
        let cancelled = || self.cancel.load(Ordering::Acquire);
        let io = Request::new(Priority::Background, &cancelled);
        let mut cameras = std::collections::HashMap::new();
        // Resolve and retain immutable camera images before dispatching the first full-size file.
        let frozen = batch
            .items
            .iter()
            .map(|item| {
                if cancelled() {
                    return None;
                }
                let m = identify(&item.asset, &batch.models, &io);
                let key = if item.doc.manual_camera {
                    format!("manual:{}:{}", item.doc.camera_id, item.doc.colorway_id)
                } else {
                    format!("{}:{}", m.confidence, m.matched.id)
                };
                let camera = cameras.entry(key).or_insert_with(|| {
                    Arc::new(Camera::resolve(
                        &batch.root,
                        &batch.db,
                        &batch.models,
                        &m,
                        &item.doc,
                    ))
                });
                Some(camera.clone())
            })
            .collect::<Vec<_>>();
        for (item, camera) in batch.items.iter().zip(frozen) {
            if cancelled() {
                break;
            }
            let Some(camera) = camera else { break };
            let id = item.asset.id.clone();
            self.status.lock().unwrap().current = Some(id.clone());
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                batch.export(item, &camera, &io)
            }))
            .unwrap_or_else(|_| Err("图片处理异常".into()));
            if cancelled() && result.is_err() {
                break;
            }
            let (saved, error, warning, timings) = match result {
                Ok((saved, warning, timings)) => (Some(saved), None, warning, Some(timings)),
                Err(e) => (None, Some(e), None, None),
            };
            self.status.lock().unwrap().results.push(ResultRow {
                id,
                saved,
                error,
                warning,
                timings,
            });
        }
        let mut status = self.status.lock().unwrap();
        status.done = true;
        status.current = None;
        status.cancelled = cancelled() && status.results.len() < status.total;
        if status.cancelled {
            status.remaining = batch.items[status.results.len()..]
                .iter()
                .map(|item| item.asset.id.clone())
                .collect();
        }
    }
}
impl Batch {
    fn export(
        &self,
        item: &Item,
        camera: &Camera,
        io: &Request<'_>,
    ) -> Result<(ExifFrameSaveResult, Option<String>, serde_json::Value), String> {
        let start = Instant::now();
        let a = &item.asset;
        let stamp = item.stamp.clone()?;
        let check = || {
            io.check().map_err(|e| e.to_string())?;
            if self
                .registry
                .get_visible_asset(&a.id, self.epoch)
                .is_none_or(|v| v.fingerprint != a.fingerprint)
                || source::stamp(a)? != stamp
            {
                return Err("图库或原片已变更，已停止写入该照片".to_string());
            }
            Ok(())
        };
        check()?;
        let _guard = output::EXPORT.lock().unwrap_or_else(|e| e.into_inner());
        let _budget = super::memory::reserve(a, io)?;
        let queued = start.elapsed().as_micros();
        let src = source::load(a, false, io)?;
        if !src.full {
            return Err("RAW 仅有内嵌预览，无法高清导出".into());
        }
        check()?;
        let mut doc = item.doc.clone();
        camera.normalize(&mut doc);
        let loaded = start.elapsed().as_micros();
        let (image, _) = Scene {
            document: &doc,
            source: &src.pixels,
            asset: a,
            camera: camera.spec.as_ref(),
            body: camera.body.as_deref(),
            palette: &palette(&src.pixels),
        }
        .render(self.options.edge, false)?;
        drop(src.pixels);
        check()?;
        let render = start.elapsed().as_micros() - loaded;
        let output = output::Output {
            dir: &self.dir,
            prefix: "Koma_Studio",
            format: self.options.output_format,
            quality: self.options.quality,
            metadata: self.options.include_source_metadata,
        };
        let (path, encoded, written) = output.save(image, a, io, check)?;
        let timings = serde_json::json!({
        "queued": queued,
        "read": src.timings.read,
        "decode": src.timings.decode,
        "adjust": src.timings.adjust,
        "render": render,
        "encode": encoded,
        "write": written
        });
        let saved = finish_frame_save(
            &path,
            &self.dir,
            |p| copy_frame_path(p, self.options.copy_to_clipboard && self.items.len() == 1),
            start,
        );
        Ok((
            saved,
            src.warning
                .or_else(|| camera.fallback.then(|| "使用了替代机身".to_string())),
            timings,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::super::render::encode;
    use super::*;
    use crate::{cache::ImageCache, paths::AppPaths};
    use image::RgbImage;
    use std::fs;
    #[test]
    fn twenty_photos_with_bad_inputs_cancel_retry_and_changed_files() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let paths = Arc::new(AppPaths::from_root(root.join("data")).unwrap());
        let db = Arc::new(Database::open(&paths.db_path).unwrap());
        let registry = Arc::new(MediaRegistry::new(Arc::new(ImageCache::new(paths, 32))));
        let mut items = vec![];
        for n in 0..22 {
            let p = root.join(format!("photo{n}.jpg"));
            if n == 20 {
                fs::write(&p, b"invalid").unwrap()
            } else {
                let (w, h) = if n % 2 == 0 { (600, 400) } else { (300, 450) };
                RgbImage::from_fn(w, h, |x, y| image::Rgb([x as u8, y as u8, n * 8]))
                    .save(&p)
                    .unwrap();
            }
            let mut asset = super::super::tests::source_asset(Some(&p), None);
            asset.id = n.to_string();
            if n % 3 == 0 {
                asset.exif.camera_model = Some("ILCE-6700".into())
            }
            registry.insert_asset(asset.clone());
            items.push(Item {
                stamp: source::stamp(&asset),
                asset,
                doc: Default::default(),
            });
        }
        fs::write(root.join("photo21.jpg"), b"changed").unwrap();
        let options = Options {
            ids: vec![],
            output_format: ExifFrameFormat::Jpg,
            edge: 480,
            quality: 92,
            include_source_metadata: false,
            copy_to_clipboard: false,
            output_dir_override: None,
        };
        let mut batch = Batch {
            items,
            options,
            dir: root.join("out"),
            registry,
            db,
            root: root.to_owned(),
            epoch: 0,
            models: Arc::new(built_in_camera_models()),
        };
        // The same model may use a bundled photograph or an illustration
        // within one frozen batch. Check the second against a single-item export.
        for (item, finish) in batch.items.iter_mut().zip(["black", "silver-black"]) {
            item.doc.manual_camera = true;
            item.doc.camera_id = "sony-a6000".into();
            item.doc.colorway_id = finish.into();
        }
        let job = Job::new(22);
        job.cancel.store(true, Ordering::Release);
        job.run(&batch);
        assert!(job.status.lock().unwrap().cancelled);
        assert_eq!(job.status.lock().unwrap().remaining.len(), 22);
        assert!(!batch.dir.exists());
        let job = Job::new(22);
        job.run(&batch);
        let status = job.status.lock().unwrap();
        assert_eq!(status.results.len(), 22);
        for (i, r) in status.results.iter().enumerate() {
            if i >= 20 {
                assert!(r.error.is_some());
                continue;
            }
            let p = &r
                .saved
                .as_ref()
                .unwrap_or_else(|| panic!("{:?}", r.error))
                .output_path;
            assert_eq!(image::image_dimensions(p).unwrap(), (360, 480));
        }
        let second = fs::read(&status.results[1].saved.as_ref().unwrap().output_path).unwrap();
        batch.items = batch.items.drain(1..2).collect();
        let again = Job::new(1);
        again.run(&batch);
        assert_eq!(
            second,
            fs::read(
                &again.status.lock().unwrap().results[0]
                    .saved
                    .as_ref()
                    .unwrap()
                    .output_path
            )
            .unwrap()
        );
        batch.registry.scan_epoch.store(1, Ordering::Release);
        let changed = Job::new(1);
        changed.run(&batch);
        assert!(changed.status.lock().unwrap().results[0].error.is_some());
        assert_eq!(fs::read_dir(&batch.dir).unwrap().count(), 21);
    }
    #[test]
    fn read_back_formats_and_webp_quality() {
        let pixels = RgbImage::from_fn(177, 111, |x, y| {
            image::Rgb([(x * y) as u8, y as u8, x as u8])
        });
        for format in [
            ExifFrameFormat::Jpg,
            ExifFrameFormat::Png,
            ExifFrameFormat::Webp,
        ] {
            let bytes = encode(pixels.clone(), format, 94).unwrap();
            let out = image::load_from_memory(&bytes).unwrap().into_rgb8();
            assert_eq!(out.dimensions(), pixels.dimensions());
            if format == ExifFrameFormat::Png {
                assert_eq!(out, pixels)
            } else {
                assert_ne!(bytes, encode(pixels.clone(), format, 50).unwrap());
            }
        }
    }
}
