use std::fs;
use std::io::{Cursor, Write};
use std::num::NonZeroUsize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;
use std::{collections::HashMap, hash::Hash};

use fast_image_resize::{images::Image as ResizeImage, Resizer};
use image::codecs::jpeg::JpegEncoder;
use image::{ColorType, DynamicImage, ImageEncoder};
use lru::LruCache;

use crate::arw_fast::{extract_arw_with_io, extract_jpg_mpf_preview};
use crate::hif_video::{decode_hif_to_jpeg, extract_video_thumbnail_jpeg};
use crate::io_scheduler::{is_mechanical, scheduler, Priority, PrioritySignal, Request};
use crate::models::{AssetKind, MediaAsset};
use crate::paths::AppPaths;
use crate::raw_decode::decode_arw_full_resolution;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ImageTier {
    Thumb,   // ~440px grid thumbnail
    Preview, // ~2048px fast loupe / ARW embedded preview
    Full,    // 100% full-res (triggers rawler on RAW-only ARW)
}

impl ImageTier {
    pub fn as_str(&self) -> &'static str {
        match self {
            ImageTier::Thumb => "thumb",
            ImageTier::Preview => "preview",
            ImageTier::Full => "full",
        }
    }
}

type Image = (Arc<Vec<u8>>, bool);

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum SourceKind {
    ArwEmbedded,
    JpgMpf,
    FullJpeg,
    HifDecoded,
}

#[derive(Clone)]
struct Source {
    bytes: Arc<Vec<u8>>,
    orientation: u16,
}

#[derive(Clone, PartialEq, Eq, Hash)]
enum CacheKey {
    Tier(ImageTier, String, String),
    Source(SourceKind, String, PathBuf),
}

impl CacheKey {
    fn is_source(&self) -> bool {
        matches!(self, Self::Source(..))
    }
}

#[derive(Clone)]
enum Cached {
    Image(Image),
    Source(Source),
}

impl Cached {
    fn len(&self) -> usize {
        match self {
            Self::Image((bytes, _)) => bytes.len(),
            Self::Source(source) => source.bytes.len(),
        }
    }
}

const MEMORY_LIMIT: usize = 64 * 1024 * 1024;
const SOURCE_LIMIT: usize = 16 * 1024 * 1024;

struct MemoryCache {
    entries: LruCache<CacheKey, Cached>,
    bytes: usize,
    source_bytes: usize,
}

impl Default for MemoryCache {
    fn default() -> Self {
        Self {
            entries: LruCache::new(NonZeroUsize::new(192).unwrap()),
            bytes: 0,
            source_bytes: 0,
        }
    }
}

impl MemoryCache {
    fn put(&mut self, key: CacheKey, value: Cached) {
        let size = value.len();
        let source = key.is_source();
        if size > if source { SOURCE_LIMIT } else { MEMORY_LIMIT } {
            return;
        }
        if let Some((old_key, old_value)) = self.entries.push(key, value) {
            self.subtract(&old_key, &old_value);
        }
        self.bytes += size;
        self.source_bytes += if source { size } else { 0 };
        while self.source_bytes > SOURCE_LIMIT {
            let oldest = self
                .entries
                .iter()
                .rev()
                .find(|(key, _)| key.is_source())
                .map(|(key, _)| key.clone())
                .unwrap();
            let value = self.entries.pop(&oldest).unwrap();
            self.subtract(&oldest, &value);
        }
        while self.bytes > MEMORY_LIMIT {
            let (key, value) = self.entries.pop_lru().unwrap();
            self.subtract(&key, &value);
        }
    }

    fn subtract(&mut self, key: &CacheKey, value: &Cached) {
        self.bytes -= value.len();
        if key.is_source() {
            self.source_bytes -= value.len();
        }
    }
}

struct Flight<T> {
    priority: Arc<PrioritySignal>,
    result: Mutex<Option<Result<T, String>>>,
    ready: Condvar,
}

impl<T: Clone> Flight<T> {
    fn wait(&self, request: &Request<'_>) -> Result<T, String> {
        request.link(&self.priority);
        let mut result = self.result.lock().unwrap();
        loop {
            request.check().map_err(|e| e.to_string())?;
            if let Some(value) = result.as_ref() {
                return value.clone();
            }
            result = self
                .ready
                .wait_timeout(result, Duration::from_millis(20))
                .unwrap()
                .0;
        }
    }
}

type Flights<T> = Mutex<HashMap<CacheKey, Arc<Flight<T>>>>;

fn single_flight<T: Clone + Send>(
    flights: &Flights<T>,
    key: &CacheKey,
    request: &Request<'_>,
    run: impl FnOnce(&Request<'_>) -> Result<T, String>,
) -> Result<T, String> {
    loop {
        let (flight, owner) = {
            let mut flights = flights.lock().unwrap();
            if let Some(active) = flights.get(key) {
                (active.clone(), false)
            } else {
                let flight = Arc::new(Flight {
                    priority: request.new_priority(),
                    result: Mutex::default(),
                    ready: Condvar::new(),
                });
                flights.insert(key.clone(), flight.clone());
                (flight, true)
            }
        };
        if !owner {
            let result = flight.wait(request);
            if result
                .as_ref()
                .is_err_and(|err| err.contains("Read cancelled"))
                && request.check().is_ok()
            {
                continue;
            }
            return result;
        }

        let cancelled = || request.check().is_err() && Arc::strong_count(&flight) <= 2;
        let result = run(&request.shared(flight.priority.clone(), &cancelled));
        *flight.result.lock().unwrap() = Some(result.clone());
        flights.lock().unwrap().remove(key);
        flight.ready.notify_all();
        return result;
    }
}

pub struct ImageCache {
    pub(crate) paths: Arc<AppPaths>,
    memory: Mutex<MemoryCache>,
    tier_flights: Flights<Image>,
    source_flights: Flights<Source>,
    limit_mb: AtomicU64,
    write_counter: AtomicU64,
    trimming: Arc<std::sync::atomic::AtomicBool>,
}

impl ImageCache {
    pub fn new(paths: Arc<AppPaths>, limit_mb: u64) -> Self {
        Self {
            paths,
            memory: Mutex::default(),
            tier_flights: Mutex::default(),
            source_flights: Mutex::default(),
            limit_mb: AtomicU64::new(limit_mb),
            write_counter: AtomicU64::new(0),
            trimming: Default::default(),
        }
    }

    pub fn set_limit_mb(&self, limit_mb: u64) {
        self.limit_mb.store(limit_mb, Ordering::Relaxed);
    }

    pub fn clear_memory(&self) {
        *self.memory.lock().unwrap() = MemoryCache::default();
    }

    fn disk_path(&self, fingerprint: &str, tier: ImageTier) -> PathBuf {
        let dir = match tier {
            ImageTier::Thumb => self.paths.thumbs_dir(),
            ImageTier::Preview => self.paths.previews_dir(),
            ImageTier::Full => self.paths.full_dir(),
        };
        let suffix = match tier {
            ImageTier::Thumb => ".thumb-v2.jpg",
            ImageTier::Preview => ".preview-v4.jpg",
            ImageTier::Full => ".full-v3.jpg",
        };
        dir.join(format!("{fingerprint}{suffix}"))
    }

    pub fn get_or_generate(&self, asset: &MediaAsset, tier: ImageTier) -> Result<Image, String> {
        self.generate(asset, tier, &Request::new(Priority::Interactive, &|| false))
    }

    pub fn generate(
        &self,
        asset: &MediaAsset,
        tier: ImageTier,
        request: &Request<'_>,
    ) -> Result<Image, String> {
        request.check().map_err(|e| e.to_string())?;
        let key = CacheKey::Tier(tier, asset.fingerprint.clone(), asset.id.clone());
        let disk = self.disk_path(&asset.fingerprint, tier);
        let path = Path::new(asset.primary_preview_source().unwrap_or(&asset.folder));
        if let Some(hit) = self.cached_image(&key, tier, &disk, path, request) {
            return Ok(hit);
        }
        single_flight(&self.tier_flights, &key, request, |io| {
            if let Some(hit) = self.cached_image(&key, tier, &disk, path, io) {
                return Ok(hit);
            }
            let (bytes, true_full) = self.render(asset, tier, io)?;
            if tier != ImageTier::Full || true_full {
                let stored = if tier != ImageTier::Full && is_mechanical(&disk) {
                    bytes.len() <= 2 * 1024 * 1024 && queue_cache_write(CacheWrite {
                        disk: disk.clone(), bytes: bytes.clone(), paths: self.paths.clone(), epoch: self.paths.cache_epoch(),
                    })
                } else {
                    persist_cache(&disk, &bytes, io)
                };
                if stored {
                    let n = self.write_counter.fetch_add(1, Ordering::Relaxed) + 1;
                    let limit = self.limit_mb.load(Ordering::Relaxed);
                    if limit > 0 && n.is_multiple_of(64) && !self.trimming.swap(true, Ordering::AcqRel) {
                        let trimming = self.trimming.clone();
                        let paths = self.paths.clone();
                        std::thread::spawn(move || {
                            let _ = paths.enforce_cache_limit(limit);
                            trimming.store(false, Ordering::Release);
                        });
                    }
                }
            }
            let image = (bytes, true_full);
            if tier != ImageTier::Full {
                self.memory
                    .lock()
                    .unwrap()
                    .put(key.clone(), Cached::Image(image.clone()));
            }
            Ok(image)
        })
    }

    fn cached_image(
        &self,
        key: &CacheKey,
        tier: ImageTier,
        disk: &Path,
        path: &Path,
        io: &Request<'_>,
    ) -> Option<Image> {
        if let Some(Cached::Image(hit)) = self.memory.lock().unwrap().entries.get(key) {
            scheduler().cache_hit(path);
            return Some(hit.clone());
        }
        let bytes = if is_mechanical(disk) { io.read(disk) } else { fs::read(disk) }
            .ok().filter(|bytes| bytes.len() > 64)?;
        let hit = (Arc::new(bytes), true);
        if tier != ImageTier::Full {
            self.memory
                .lock()
                .unwrap()
                .put(key.clone(), Cached::Image(hit.clone()));
        }
        scheduler().cache_hit(path);
        Some(hit)
    }

    fn cached_source(&self, key: &CacheKey) -> Option<Source> {
        match self.memory.lock().unwrap().entries.get(key) {
            Some(Cached::Source(source)) => Some(source.clone()),
            _ => None,
        }
    }

    fn existing_full_jpeg(
        &self,
        asset: &MediaAsset,
        path: &Path,
        io: &Request<'_>,
    ) -> Option<Source> {
        let key = CacheKey::Source(
            SourceKind::FullJpeg,
            asset.fingerprint.clone(),
            path.to_path_buf(),
        );
        let pending = self.source_flights.lock().unwrap().get(&key).cloned();
        let source = self
            .cached_source(&key)
            .or_else(|| pending?.wait(io).ok())?;
        scheduler().preview_reuse(path);
        Some(source)
    }

    fn source(
        &self,
        asset: &MediaAsset,
        path: &Path,
        kind: SourceKind,
        request: &Request<'_>,
    ) -> Result<Source, String> {
        let key = CacheKey::Source(kind, asset.fingerprint.clone(), path.to_path_buf());
        let load = |io: &Request<'_>| {
            if let Some(hit) = self.cached_source(&key) {
                return Ok(hit);
            }
            let source = match kind {
                SourceKind::ArwEmbedded => {
                    let preview = extract_arw_with_io(path, io)?;
                    Source {
                        bytes: Arc::new(preview.jpeg_bytes),
                        orientation: preview.orientation,
                    }
                }
                SourceKind::JpgMpf => Source {
                    bytes: Arc::new(extract_jpg_mpf_preview(path, io)?),
                    orientation: asset.exif.orientation,
                },
                SourceKind::FullJpeg => Source {
                    bytes: Arc::new(io.read(path).map_err(|e| e.to_string())?),
                    orientation: asset.exif.orientation,
                },
                SourceKind::HifDecoded => Source {
                    bytes: Arc::new(decode_hif_to_jpeg(path, Some(2048), 88, io)?),
                    orientation: 1,
                },
            };
            scheduler().source_load(path);
            self.memory
                .lock()
                .unwrap()
                .put(key.clone(), Cached::Source(source.clone()));
            Ok(source)
        };
        if let Some(source) = self.cached_source(&key) {
            scheduler().preview_reuse(path);
            return Ok(source);
        }
        let mut loaded = false;
        let source = single_flight(&self.source_flights, &key, request, |io| {
            loaded = true;
            load(io)
        })?;
        if !loaded {
            scheduler().preview_reuse(path);
        }
        Ok(source)
    }

    fn render(
        &self,
        asset: &MediaAsset,
        tier: ImageTier,
        io: &Request<'_>,
    ) -> Result<Image, String> {
        let raw = asset.raw_path.as_deref().map(Path::new);
        let required = |value: Option<&str>| {
            value
                .map(PathBuf::from)
                .ok_or_else(|| "Missing media path".to_string())
        };
        let orientation = asset.exif.orientation;
        if asset.kind == AssetKind::Video {
            let path = required(asset.video_path.as_deref())?;
            let edge = if tier == ImageTier::Thumb { 440 } else { 1280 };
            return Ok((
                Arc::new(extract_video_thumbnail_jpeg(&path, edge, io)?),
                true,
            ));
        }
        if tier == ImageTier::Full {
            return match asset.kind {
                AssetKind::RawOnly => {
                    let (img, full) = decode_arw_full_resolution(
                        &required(asset.raw_path.as_deref())?,
                        orientation,
                        io,
                    )?;
                    Ok((Arc::new(encode_jpeg(&img, 94)?), full))
                }
                AssetKind::HifOnly | AssetKind::PairedRawHif => {
                    let path = required(asset.hif_path.as_deref())?;
                    Ok((Arc::new(decode_hif_to_jpeg(&path, None, 94, io)?), true))
                }
                _ => {
                    let path = required(asset.jpg_path.as_deref())?;
                    let source = self.source(asset, &path, SourceKind::FullJpeg, io)?;
                    if orientation <= 1 && is_browser_native_image(&source.bytes) {
                        Ok((source.bytes, true))
                    } else {
                        render_source(source, orientation, None, 96).map(|bytes| (bytes, true))
                    }
                }
            };
        }
        let embedded =
            || raw.and_then(|path| self.source(asset, path, SourceKind::ArwEmbedded, io).ok());
        let (source, kind) = match asset.kind {
            AssetKind::RawOnly => {
                let path = required(asset.raw_path.as_deref())?;
                (
                    self.source(asset, &path, SourceKind::ArwEmbedded, io)?,
                    SourceKind::ArwEmbedded,
                )
            }
            AssetKind::HifOnly | AssetKind::PairedRawHif => match embedded() {
                Some(source) => (source, SourceKind::ArwEmbedded),
                None => {
                    let path = required(asset.hif_path.as_deref())?;
                    (
                        self.source(asset, &path, SourceKind::HifDecoded, io)?,
                        SourceKind::HifDecoded,
                    )
                }
            },
            _ => {
                let path = required(asset.jpg_path.as_deref())?;
                let full = self.existing_full_jpeg(asset, &path, io);
                if let Some(source) = full {
                    (source, SourceKind::FullJpeg)
                } else if let Some(source) = embedded() {
                    (source, SourceKind::ArwEmbedded)
                } else if tier == ImageTier::Thumb && is_jpeg_extension(&path) {
                    match self.source(asset, &path, SourceKind::JpgMpf, io) {
                        Ok(source) => (source, SourceKind::JpgMpf),
                        Err(_) => (
                            self.source(asset, &path, SourceKind::FullJpeg, io)?,
                            SourceKind::FullJpeg,
                        ),
                    }
                } else {
                    (
                        self.source(asset, &path, SourceKind::FullJpeg, io)?,
                        SourceKind::FullJpeg,
                    )
                }
            }
        };
        let orient = if kind == SourceKind::HifDecoded {
            1
        } else if source.orientation > 1 {
            source.orientation
        } else {
            orientation
        };
        if tier == ImageTier::Preview && kind != SourceKind::FullJpeg && orient <= 1 {
            return Ok((source.bytes, kind == SourceKind::HifDecoded));
        }
        let jpeg = matches!(asset.kind, AssetKind::JpgOnly | AssetKind::PairedRawJpg);
        let (edge, quality) = match tier {
            ImageTier::Thumb if jpeg => (Some(420), 80),
            ImageTier::Thumb => (Some(440), 82),
            _ if kind == SourceKind::FullJpeg => (Some(2048), 88),
            _ => (None, 88),
        };
        render_source(source, orient, edge, quality).map(|bytes| {
            (
                bytes,
                kind != SourceKind::ArwEmbedded || tier == ImageTier::Thumb,
            )
        })
    }
}

fn is_browser_native_image(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xff, 0xd8])
        || bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || (bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP")
}

fn is_jpeg_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("jpg") || ext.eq_ignore_ascii_case("jpeg"))
}

fn render_source(
    source: Source,
    orient: u16,
    edge: Option<u32>,
    quality: u8,
) -> Result<Arc<Vec<u8>>, String> {
    let (pixels, _) = crate::color_mgmt::decode_srgb(&source.bytes, orient)?;
    let image = DynamicImage::ImageRgb8(pixels);
    let resized = edge.map(|edge| resize_max_edge(&image, edge));
    encode_jpeg(resized.as_ref().unwrap_or(&image), quality).map(Arc::new)
}

struct CacheWrite {
    disk: PathBuf,
    bytes: Arc<Vec<u8>>,
    pub(crate) paths: Arc<AppPaths>,
    epoch: u64,
}

fn queue_cache_write(task: CacheWrite) -> bool {
    use std::sync::{mpsc, OnceLock};
    static QUEUE: OnceLock<mpsc::SyncSender<CacheWrite>> = OnceLock::new();
    QUEUE.get_or_init(|| {
        let (sender, receiver) = mpsc::sync_channel::<CacheWrite>(32);
        std::thread::spawn(move || {
            while let Ok(task) = receiver.recv() {
                let cancelled = || task.epoch != task.paths.cache_epoch();
                if cancelled() { continue; }
                let request = Request::new(Priority::Background, &cancelled);
                persist_cache(&task.disk, &task.bytes, &request);
            }
        });
        sender
    }).try_send(task).is_ok()
}

fn persist_cache(path: &Path, bytes: &[u8], io: &Request<'_>) -> bool {
    let Some(parent) = path.parent() else { return false };
    if path.is_file() { return true; }
    let Ok(mut temp) = tempfile::NamedTempFile::new_in(parent) else { return false; };
    if is_mechanical(path) {
        if io.write(path, &mut temp, bytes).is_err() { return false; }
    } else if temp.write_all(bytes).is_err() {
        return false;
    }
    io.check().is_ok() && match temp.persist_noclobber(path) {
        Ok(_) => true,
        Err(err) => err.error.kind() == std::io::ErrorKind::AlreadyExists,
    }
}

pub fn resize_max_edge(img: &DynamicImage, max_edge: u32) -> DynamicImage {
    let (w, h) = (img.width(), img.height());
    let longest = w.max(h);
    if longest <= max_edge || w == 0 || h == 0 {
        return img.clone();
    }
    let scale = max_edge as f64 / longest as f64;
    let nw = ((w as f64 * scale).round() as u32).max(1);
    let nh = ((h as f64 * scale).round() as u32).max(1);

    let rgb = img.to_rgb8();
    let src =
        match ResizeImage::from_vec_u8(w, h, rgb.into_raw(), fast_image_resize::PixelType::U8x3) {
            Ok(i) => i,
            Err(_) => return img.resize(nw, nh, image::imageops::FilterType::Triangle),
        };
    let mut dst = ResizeImage::new(nw, nh, fast_image_resize::PixelType::U8x3);
    let mut resizer = Resizer::new();
    if resizer.resize(&src, &mut dst, None).is_ok() {
        if let Some(buf) = image::RgbImage::from_raw(nw, nh, dst.into_vec()) {
            return DynamicImage::ImageRgb8(buf);
        }
    }
    img.resize(nw, nh, image::imageops::FilterType::Triangle)
}

pub fn encode_jpeg(img: &DynamicImage, quality: u8) -> Result<Vec<u8>, String> {
    let rgb = img.to_rgb8();
    let mut out = Cursor::new(Vec::with_capacity(
        (rgb.width() * rgb.height() / 6) as usize,
    ));
    let encoder = JpegEncoder::new_with_quality(&mut out, quality.clamp(60, 100));
    encoder
        .write_image(
            rgb.as_raw(),
            rgb.width(),
            rgb.height(),
            ColorType::Rgb8.into(),
        )
        .map_err(|e| format!("JPEG encode failed: {e}"))?;
    Ok(out.into_inner())
}

#[cfg(test)]
mod cache_tests {
    use super::*;
    fn create_asset(root: &Path, filename: &str, bytes: &[u8]) -> (ImageCache, MediaAsset) {
        let photos = root.join("photos");
        fs::create_dir(&photos).unwrap();
        fs::write(photos.join(filename), bytes).unwrap();
        let db = crate::db::Database::open(&root.join("test.sqlite")).unwrap();
        let asset = crate::scanner::scan_directory(photos.to_str().unwrap(), &db)
            .unwrap()
            .assets
            .remove(0);
        let paths = Arc::new(AppPaths::from_root(root.join("data")).unwrap());
        (ImageCache::new(paths, 100), asset)
    }

    fn tiff_header(entries: &[(u16, u16, u32, u32)]) -> Vec<u8> {
        let mut data = b"II".to_vec();
        data.extend(42u16.to_le_bytes());
        data.extend(8u32.to_le_bytes());
        data.extend((entries.len() as u16).to_le_bytes());
        for &(tag, field, count, value) in entries {
            data.extend(tag.to_le_bytes());
            data.extend(field.to_le_bytes());
            data.extend(count.to_le_bytes());
            data.extend(value.to_le_bytes());
        }
        data.extend(0u32.to_le_bytes());
        data
    }

    #[test]
    fn concurrent_raw_tiers_use_a_single_embedded_source() {
        let root = tempfile::tempdir().unwrap();
        let jpeg = encode_jpeg(&DynamicImage::new_rgb8(1000, 800), 90).unwrap();
        let mut raw = tiff_header(&[(0x201, 4, 1, 38), (0x202, 4, 1, jpeg.len() as u32)]);
        raw.extend(jpeg);
        let (cache, asset) = create_asset(root.path(), "test.arw", &raw);
        let start = std::sync::Barrier::new(2);
        let (thumb, preview) = std::thread::scope(|threads| {
            let thumb = threads.spawn(|| {
                start.wait();
                cache.get_or_generate(&asset, ImageTier::Thumb).unwrap()
            });
            start.wait();
            let preview = cache.get_or_generate(&asset, ImageTier::Preview).unwrap();
            (thumb.join().unwrap(), preview)
        });
        assert_eq!(image::load_from_memory(&thumb.0).unwrap().width(), 440);
        assert_eq!(image::load_from_memory(&preview.0).unwrap().width(), 1000);
        let key = CacheKey::Source(
            SourceKind::ArwEmbedded,
            asset.fingerprint.clone(),
            PathBuf::from(asset.raw_path.unwrap()),
        );
        assert!(Arc::ptr_eq(
            &cache.cached_source(&key).unwrap().bytes,
            &preview.0
        ));
    }

    #[test]
    fn mpf_stays_at_thumbnail_tier() {
        let root = tempfile::tempdir().unwrap();
        let mut main = encode_jpeg(&DynamicImage::new_rgb8(2400, 800), 90).unwrap();
        let mut preview = encode_jpeg(&DynamicImage::new_rgb8(400, 300), 90).unwrap();
        let mut comment = vec![0xff, 0xfe, 0x10, 0x02];
        comment.resize(4100, 0);
        preview.splice(2..2, comment);
        let mut mpf = tiff_header(&[(0xB001, 4, 1, 2), (0xB002, 7, 32, 38)]);
        mpf.resize(70, 0);
        let segment_len = (mpf.len() + 6) as u16;
        let tiff_base = 2 + 2 + 2 + 4; // SOI, APP2 marker, length, MPF signature
        let offset = main.len() + usize::from(segment_len) + 2 - tiff_base;
        mpf[58..62].copy_from_slice(&(preview.len() as u32).to_le_bytes());
        mpf[62..66].copy_from_slice(&(offset as u32).to_le_bytes());
        let mut segment = vec![0xff, 0xe2];
        segment.extend(segment_len.to_be_bytes());
        segment.extend(b"MPF\0");
        segment.extend(mpf);
        main.splice(2..2, segment);
        main.extend(preview);

        let (cache, asset) = create_asset(root.path(), "test.jpg", &main);
        let io = Request::new(Priority::Visible, &|| false);
        let embedded =
            extract_jpg_mpf_preview(Path::new(asset.jpg_path.as_deref().unwrap()), &io).unwrap();
        assert_eq!(image::load_from_memory(&embedded).unwrap().width(), 400);
        let thumb = cache.get_or_generate(&asset, ImageTier::Thumb).unwrap();
        let large = cache.get_or_generate(&asset, ImageTier::Preview).unwrap();
        assert_eq!(image::load_from_memory(&thumb.0).unwrap().width(), 400);
        assert_eq!(image::load_from_memory(&large.0).unwrap().width(), 2048);
    }

    #[test]
    fn memory_subquota_and_total_include_both_image_types() {
        let mut memory = MemoryCache::default();
        let bytes = Arc::new(vec![0; 8 * 1024 * 1024]);
        for i in 0..4 {
            memory.put(
                CacheKey::Source(SourceKind::FullJpeg, i.to_string(), PathBuf::new()),
                Cached::Source(Source {
                    bytes: bytes.clone(),
                    orientation: 1,
                }),
            );
        }
        assert_eq!(memory.source_bytes, SOURCE_LIMIT);
        for i in 0..8 {
            memory.put(
                CacheKey::Tier(ImageTier::Preview, i.to_string(), i.to_string()),
                Cached::Image((bytes.clone(), true)),
            );
        }
        assert_eq!(memory.bytes, MEMORY_LIMIT);
        assert_eq!(memory.source_bytes, 0);
        memory.put(
            CacheKey::Source(SourceKind::FullJpeg, "oversized".into(), PathBuf::new()),
            Cached::Source(Source {
                bytes: Arc::new(vec![0; SOURCE_LIMIT + 1]),
                orientation: 1,
            }),
        );
        assert_eq!(memory.source_bytes, 0);
        assert_eq!(memory.bytes, MEMORY_LIMIT);
    }

    #[test]
    fn fallback_full_never_becomes_true_on_disk() {
        let root = tempfile::tempdir().unwrap();
        let photo = root.path().join("card");
        fs::create_dir(&photo).unwrap();
        let raw = photo.join("shot.arw");
        let mut jpg = encode_jpeg(&DynamicImage::new_rgb8(12, 8), 90).unwrap();
        let mut comment = vec![0xff, 0xfe, 0x08, 0x02];
        comment.resize(2052, 0);
        jpg.splice(2..2, comment);
        let mut tif = b"II".to_vec();
        tif.extend(42u16.to_le_bytes());
        tif.extend(8u32.to_le_bytes());
        tif.extend(2u16.to_le_bytes());
        for (t, v) in [(0x201u16, 38u32), (0x202, jpg.len() as u32)] {
            tif.extend(t.to_le_bytes());
            tif.extend(4u16.to_le_bytes());
            tif.extend(1u32.to_le_bytes());
            tif.extend(v.to_le_bytes());
        }
        tif.extend(0u32.to_le_bytes());
        tif.extend(jpg);
        fs::write(raw, tif).unwrap();
        let db = crate::db::Database::open(&root.path().join("test.sqlite")).unwrap();
        let asset = crate::scanner::scan_directory(photo.to_str().unwrap(), &db)
            .unwrap()
            .assets
            .remove(0);
        let paths = Arc::new(AppPaths::from_root(root.path().join("data")).unwrap());
        fs::write(
            paths.full_dir().join(format!("{}.jpg", asset.fingerprint)),
            vec![1; 200],
        )
        .unwrap();
        for _ in 0..2 {
            let cache = ImageCache::new(paths.clone(), 100);
            let (bytes, is_full) = cache.get_or_generate(&asset, ImageTier::Full).unwrap();
            assert!(!is_full);
            assert!(image::load_from_memory(&bytes).is_ok());
            assert!(!cache
                .disk_path(&asset.fingerprint, ImageTier::Full)
                .exists());
        }
    }
}
