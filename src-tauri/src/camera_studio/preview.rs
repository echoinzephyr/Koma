use super::{
    assets::Body,
    document::{Document, Rect},
    render::{encode, resize_crop, Scene},
    source::{self, Stamp},
    *,
};
use crate::{io_scheduler::Priority, media_registry::MediaRegistry};
use image::RgbImage;
use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Instant,
};

pub struct Camera {
    pub spec: Option<CameraModelSpec>,
    pub body: Option<Arc<Body>>,
    pub fallback: bool,
}
impl Camera {
    pub fn resolve(
        root: &Path,
        db: &Database,
        models: &[CameraModelSpec],
        matched: &CameraMatchResult,
        doc: &Document,
    ) -> Self {
        let spec = if doc.manual_camera {
            models.iter().find(|c| c.id == doc.camera_id).cloned()
        } else {
            (matched.confidence == "exact").then(|| matched.matched.clone())
        };
        Self::load(root, db, spec, doc)
    }
    pub fn load(
        root: &Path,
        db: &Database,
        mut spec: Option<CameraModelSpec>,
        doc: &Document,
    ) -> Self {
        let body = spec.as_ref().and_then(|c| {
            let finish = c
                .colorways
                .iter()
                .find(|cw| doc.manual_camera && cw.id == doc.colorway_id)
                .or_else(|| c.colorways.first())?;
            Body::load(root, db, c, &finish.id)
        });
        let fallback = spec.as_ref().map_or(doc.manual_camera, |c| {
            c.custom_image_path.is_some() && body.as_ref().is_none_or(|b| b.bundled)
        });
        if fallback {
            if let Some(c) = &spec {
                if let Some(original) = built_in_camera_models().into_iter().find(|m| m.id == c.id)
                {
                    spec = Some(original)
                }
            }
        }
        Self {
            spec,
            body,
            fallback,
        }
    }
    pub fn normalize(&self, d: &mut Document) {
        if let Some(c) = &self.spec {
            if !d.manual_camera || !c.colorways.iter().any(|cw| cw.id == d.colorway_id) {
                if let Some(cw) = c.colorways.first() {
                    d.colorway_id = cw.id.clone()
                }
            }
        }
        d.show_camera_body &= self.spec.is_some();
    }
}
pub fn palette(pixels: &RgbImage) -> Vec<String> {
    let small =
        image::imageops::thumbnail(pixels, 120.min(pixels.width()), 120.min(pixels.height()));
    extract_palette_from_image(&DynamicImage::ImageRgb8(small), 5)
}
pub fn packet(meta: impl Serialize, bytes: Vec<u8>) -> Result<tauri::ipc::Response, String> {
    let json = serde_json::to_vec(&meta).map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(4 + json.len() + bytes.len());
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend(json);
    out.extend(bytes);
    Ok(tauri::ipc::Response::new(out))
}

struct Working {
    timings: source::Timings,
    id: String,
    stamp: Stamp,
    recipe: Option<crate::models::EditRecipe>,
    proof: bool,
    matched: CameraMatchResult,
    pixels: RgbImage,
    original: (u32, u32),
    full: bool,
    warning: Option<String>,
}
#[derive(Default)]
pub struct Cache {
    #[cfg(windows)]
    live: Option<Arc<gpu::Live>>,
    sources: VecDeque<Arc<Working>>,
    layers: Option<render::Layers>,
    camera: Option<(String, Camera)>,
}
impl Cache {
    #[cfg(windows)]
    pub fn live(
        &self,
        asset: &MediaAsset,
        doc: &mut Document,
        edge: u32,
    ) -> Option<Arc<gpu::Live>> {
        let work = self.sources.front()?;
        if work.id != asset.id || work.recipe != asset.edit_recipe {
            return None;
        }
        self.camera.as_ref()?.1.normalize(doc);
        self.live
            .as_ref()
            .filter(|live| live.matches(doc, edge))
            .cloned()
    }
    pub fn sample(&self, id: &str) -> Option<RgbImage> {
        let src = &self.sources.iter().find(|w| w.id == id)?.pixels;
        Some(
            image::DynamicImage::ImageRgb8(src.clone())
                .resize(640, 640, image::imageops::FilterType::Triangle)
                .into_rgb8(),
        )
    }
    fn get(
        &mut self,
        a: &MediaAsset,
        models: &[CameraModelSpec],
        proof: bool,
        io: &Request<'_>,
    ) -> Result<(Arc<Working>, bool), String> {
        let stamp = source::stamp(a)?;
        if let Some(i) = self.sources.iter().position(|w| {
            w.id == a.id && w.stamp == stamp && w.recipe == a.edit_recipe && w.proof == proof
        }) {
            if i != 0 {
                self.layers = None;
                #[cfg(windows)]
                {
                    self.live = None;
                }
            }
            let w = self.sources.remove(i).unwrap();
            self.sources.push_front(w.clone());
            return Ok((w, true));
        }
        let _budget = super::memory::reserve(a, io)?;
        let src = source::load(a, !proof, io)?;
        let mut matched = identify(a, models, io);
        matched.palette_colors = palette(&src.pixels);
        let original = src.pixels.dimensions();
        let (w, h) = (original.0 as f32, original.1 as f32);
        let scale = if proof { 3200. } else { 1800. } / w.max(h);
        let pixels = if scale >= 1. {
            src.pixels
        } else {
            resize_crop(
                &src.pixels,
                Rect::new(0., 0., w, h),
                (w * scale).round() as u32,
                (h * scale).round() as u32,
                false,
            )?
        };
        io.check().map_err(|e| e.to_string())?;
        if source::stamp(a)? != stamp {
            return Err("照片已在读取期间变更".into());
        }
        let work = Arc::new(Working {
            timings: src.timings,
            id: a.id.clone(),
            stamp,
            recipe: a.edit_recipe.clone(),
            proof,
            matched,
            pixels,
            original,
            full: src.full,
            warning: src.warning,
        });
        self.sources.push_front(work.clone());
        while self.sources.len() > 12
            || self
                .sources
                .iter()
                .map(|s| s.pixels.as_raw().len())
                .sum::<usize>()
                > 96 * 1024 * 1024
        {
            self.sources.pop_back();
        }
        Ok((work, false))
    }
}
pub struct Input {
    pub registry: Arc<MediaRegistry>,
    pub epoch: u64,
    pub ticket: Arc<AtomicU64>,
    pub request: u64,
    pub cache: Arc<Mutex<Cache>>,
    pub root: PathBuf,
    pub db: Arc<Database>,
    pub models: Arc<Vec<CameraModelSpec>>,
    pub asset: MediaAsset,
    pub document: Document,
    pub fast: bool,
    pub proof: bool,
    pub edge: u32,
    pub prepare_surface: bool,
    pub export_edge: u32,
}
pub type Geometry = ((u32, u32), f32, u32);
impl Input {
    pub fn render(mut self) -> Result<(tauri::ipc::Response, Geometry, Stamp), String> {
        let start = Instant::now();
        let cancel = || {
            self.registry.epoch() != self.epoch
                || self.ticket.load(Ordering::Acquire) != self.request
        };
        let io = Request::new(Priority::Interactive, &cancel);
        let check = || io.check().map_err(|e| e.to_string());
        let mut cache = self.cache.lock().map_err(|e| e.to_string())?;
        check()?;
        let queued = start.elapsed();
        let (work, hit) = cache.get(&self.asset, &self.models, self.proof, &io)?;
        if !hit {
            cache.layers = None;
            #[cfg(windows)]
            {
                cache.live = None;
            }
        }
        let d = &mut self.document;
        let id = if d.manual_camera {
            d.camera_id.clone()
        } else if work.matched.confidence == "exact" {
            work.matched.matched.id.clone()
        } else {
            String::new()
        };
        let key = format!("{}:{id}:{}", d.manual_camera, d.colorway_id);
        if cache.camera.as_ref().is_none_or(|(k, _)| k != &key) {
            let cam = Camera::resolve(&self.root, &self.db, &self.models, &work.matched, d);
            cache.camera = Some((key, cam));
        }
        let Cache {
            camera,
            layers,
            #[cfg(windows)]
            live,
            ..
        } = &mut *cache;
        let camera = &camera.as_ref().unwrap().1;
        camera.normalize(d);
        let loaded = start.elapsed();
        check()?;
        let edge = self.edge.clamp(320, 2048);
        let scene = Scene {
            document: d,
            asset: &self.asset,
            source: &work.pixels,
            camera: camera.spec.as_ref(),
            body: camera.body.as_deref(),
            palette: &work.matched.palette_colors,
        };
        let mut render = || {
            let (image, plan) = scene.compose(edge, self.fast, Some(layers))?;
            let rendered = start.elapsed();
            check()?;
            let jpeg = encode(image, ExifFrameFormat::Jpg, if self.fast { 84 } else { 95 })?;
            Ok::<_, String>((jpeg, plan, rendered, start.elapsed() - rendered))
        };
        #[cfg(windows)]
        let (result, surface_ready) = {
            if live.as_ref().is_some_and(|l| !l.matches(d, edge)) {
                *live = None;
            }
            let result = if self.prepare_surface && !self.fast && live.is_none() {
                let (result, prepared) = rayon::join(render, || gpu::Live::prepare(&scene, edge));
                *live = prepared.map(Arc::new);
                result
            } else {
                render()
            };
            (result, live.is_some())
        };
        #[cfg(not(windows))]
        let (result, surface_ready) = (render(), false);
        let (jpeg, plan, rendered, encoded) = result?;
        check()?;
        let mut warnings: Vec<&str> = work.warning.as_deref().into_iter().collect();
        if !work.full {
            warnings.push(if self.proof {
                "RAW 无法完整解码，当前仅可预览"
            } else {
                "RAW 快速预览"
            })
        }
        if camera.fallback {
            warnings.push("机身素材已失效，使用可用的替代外观")
        }
        let aspect = camera.body.as_ref().map_or_else(
            || camera.spec.as_ref().map_or(1.5, |c| c.aspect_ratio),
            |b| b.aspect,
        );
        let timings = if hit {
            source::Timings::default()
        } else {
            work.timings
        };
        let meta = serde_json::json!({
        "surfaceReady":surface_ready,
        "layout": plan,
        "matchResult": work.matched,
        "camera": camera.spec,
        "photographic": camera.body.is_some(),
        "credit": camera.body.as_ref().filter(|b| b.bundled)
            .and_then(|_| super::assets::credit(id.as_str(), &d.colorway_id)),
        "bundled": camera.body.as_ref().is_some_and(|b|b.bundled),
            "warnings": warnings,
        "exportDims": d.dimensions(work.original,self.export_edge),
        "timings": {
        "hit": hit,
        "read": timings.read,
        "decodeSource": timings.decode,
        "adjust": timings.adjust,
        "queue": queued.as_micros(),
        "load": (loaded-queued).as_micros(),
        "render": (rendered-loaded).as_micros(),
        "encode": encoded.as_micros()
        }
        });
        Ok((
            packet(meta, jpeg)?,
            (work.pixels.dimensions(), aspect, edge),
            work.stamp,
        ))
    }
}
