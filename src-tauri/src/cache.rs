use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Cursor;
use std::num::NonZeroUsize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use fast_image_resize::{images::Image, Resizer};
use image::codecs::jpeg::JpegEncoder;
use image::{ColorType, DynamicImage, ImageEncoder};
use lru::LruCache;

use crate::arw_fast::{extract_arw_embedded_preview, extract_jpg_mpf_preview};
use crate::hif_video::{decode_hif_to_jpeg, extract_video_thumbnail_jpeg};
use crate::models::{AssetKind, MediaAsset};
use crate::paths::AppPaths;
use crate::raw_decode::{apply_orientation, decode_arw_full_resolution};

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

pub struct ImageCache {
    paths: Arc<AppPaths>,
    /// Small bounded in-memory LRU cache (keeps WebView & Rust RAM low)
    mem_lru: Mutex<LruCache<String, Arc<Vec<u8>>>>,
    /// Per-key decode locks to prevent duplicate work when multiple requests hit the same image
    in_flight: [Mutex<()>; 64],
    /// Configured disk cache limit in MB (0 = unlimited)
    limit_mb: AtomicU64,
    write_counter: AtomicU64,
    trimming: Arc<std::sync::atomic::AtomicBool>,
}

impl ImageCache {
    pub fn new(paths: Arc<AppPaths>, limit_mb: u64) -> Self {
        Self {
            paths,
            mem_lru: Mutex::new(LruCache::new(NonZeroUsize::new(96).unwrap())),
            in_flight: std::array::from_fn(|_| Mutex::new(())),
            limit_mb: AtomicU64::new(limit_mb),
            write_counter: AtomicU64::new(0),
            trimming: Default::default(),
        }
    }

    pub fn set_limit_mb(&self, limit_mb: u64) {
        self.limit_mb.store(limit_mb, Ordering::Relaxed);
    }

    fn remember(lru: &mut LruCache<String, Arc<Vec<u8>>>, key: String, bytes: Arc<Vec<u8>>) {
        const LIMIT: usize = 64 * 1024 * 1024;
        if bytes.len() > LIMIT {
            return;
        }
        lru.put(key, bytes);
        let mut size: usize = lru.iter().map(|(_, v)| v.len()).sum();
        while size > LIMIT {
            if let Some((_, v)) = lru.pop_lru() {
                size -= v.len()
            } else {
                break;
            }
        }
    }
    pub fn clear_memory(&self) {
        if let Ok(mut lru) = self.mem_lru.lock() {
            lru.clear();
        }
    }

    fn disk_path(&self, fingerprint: &str, tier: ImageTier) -> PathBuf {
        let dir = match tier {
            ImageTier::Thumb => self.paths.thumbs_dir(),
            ImageTier::Preview => self.paths.previews_dir(),
            ImageTier::Full => self.paths.full_dir(),
        };
        let suffix = match tier {
            ImageTier::Thumb => ".jpg",
            ImageTier::Preview => ".preview-v2.jpg",
            ImageTier::Full => ".full-v2.jpg",
        };
        dir.join(format!("{fingerprint}{suffix}"))
    }

    /// Returns JPEG bytes for the requested tier, using RAM LRU -> SSD disk cache -> on-demand decode.
    pub fn get_or_generate(
        &self,
        asset: &MediaAsset,
        tier: ImageTier,
    ) -> Result<(Arc<Vec<u8>>, bool), String> {
        let cache_key = format!("{}:{}", tier.as_str(), asset.fingerprint);

        // 1. RAM LRU hit
        if let Ok(mut lru) = self.mem_lru.lock() {
            if let Some(hit) = lru.get(&cache_key) {
                return Ok((Arc::clone(hit), true));
            }
        }

        // 2. SSD disk cache hit
        let disk_file = self.disk_path(&asset.fingerprint, tier);
        if disk_file.exists() {
            if let Ok(bytes) = fs::read(&disk_file) {
                if bytes.len() > 64 {
                    let arc = Arc::new(bytes);
                    if tier != ImageTier::Full {
                        if let Ok(mut lru) = self.mem_lru.lock() {
                            Self::remember(&mut lru, cache_key, Arc::clone(&arc));
                        }
                    }
                    return Ok((arc, true));
                }
            }
        }

        // 3. Deduplicate concurrent generation for the same key
        let mut hash = DefaultHasher::new();
        cache_key.hash(&mut hash);
        let _guard = self.in_flight[(hash.finish() as usize) % self.in_flight.len()]
            .lock()
            .map_err(|e| e.to_string())?;

        // Re-check disk after acquiring per-key lock
        if disk_file.exists() {
            if let Ok(bytes) = fs::read(&disk_file) {
                if bytes.len() > 64 {
                    return Ok((Arc::new(bytes), true));
                }
            }
        }

        let (bytes, is_true_full) = generate_tier_jpeg(asset, tier)?;

        if tier == ImageTier::Full && !is_true_full {
            return Ok((Arc::new(bytes), false));
        }

        // Atomically write to SSD cache
        let tmp_file = disk_file.with_extension("jpg.tmp");
        if fs::write(&tmp_file, &bytes).is_ok() {
            let _ = fs::rename(&tmp_file, &disk_file);
            // Periodically enforce disk cache LRU limit in background
            let n = self.write_counter.fetch_add(1, Ordering::Relaxed) + 1;
            let limit = self.limit_mb.load(Ordering::Relaxed);
            if limit > 0 && n % 64 == 0 && !self.trimming.swap(true, Ordering::AcqRel) {
                let trimming = self.trimming.clone();
                let p = Arc::clone(&self.paths);
                std::thread::spawn(move || {
                    let _ = p.enforce_cache_limit(limit);
                    trimming.store(false, Ordering::Release);
                });
            }
        }

        let arc = Arc::new(bytes);
        if tier != ImageTier::Full {
            if let Ok(mut lru) = self.mem_lru.lock() {
                Self::remember(&mut lru, cache_key, Arc::clone(&arc));
            }
        }

        Ok((arc, is_true_full))
    }
}

fn generate_tier_jpeg(asset: &MediaAsset, tier: ImageTier) -> Result<(Vec<u8>, bool), String> {
    let orient = asset.exif.orientation;

    match asset.kind {
        AssetKind::Video => {
            let vp = asset
                .video_path
                .as_deref()
                .ok_or_else(|| "Missing video path".to_string())?;
            let max_edge = match tier {
                ImageTier::Thumb => 440,
                ImageTier::Preview | ImageTier::Full => 1280,
            };
            let bytes = extract_video_thumbnail_jpeg(Path::new(vp), max_edge)?;
            Ok((bytes, true))
        }
        AssetKind::PairedRawJpg | AssetKind::JpgOnly => {
            let jp = asset
                .jpg_path
                .as_deref()
                .ok_or_else(|| "Missing JPG path".to_string())?;
            match tier {
                ImageTier::Full => {
                    if orient <= 1 {
                        let raw = fs::read(jp).map_err(|e| e.to_string())?;
                        Ok((raw, true))
                    } else {
                        let img = image::open(jp).map_err(|e| e.to_string())?;
                        let rotated = apply_orientation(img, orient);
                        Ok((encode_jpeg(&rotated, 94)?, true))
                    }
                }
                ImageTier::Preview => {
                    // ULTRA-FAST Preview path (2ms seek-only ~180KB instead of 20MB full JPG decode!):
                    // 1) Sibling ARW embedded preview (1616x1080 crisp JPEG)
                    // 2) Sony JPG MPF embedded preview
                    // 3) Fallback to full JPG resize only if neither exists
                    let fast_preview = asset
                        .raw_path
                        .as_deref()
                        .and_then(|rp| {
                            extract_arw_embedded_preview(Path::new(rp))
                                .ok()
                                .map(|p| (p.jpeg_bytes, p.orientation))
                        })
                        .or_else(|| {
                            extract_jpg_mpf_preview(Path::new(jp))
                                .ok()
                                .map(|b| (b, orient))
                        });

                    if let Some((preview_bytes, p_orient)) = fast_preview {
                        let o = if p_orient > 1 { p_orient } else { orient };
                        if o <= 1 {
                            return Ok((preview_bytes, false));
                        }
                        if let Ok(img) = image::load_from_memory(&preview_bytes) {
                            let rotated = apply_orientation(img, o);
                            return Ok((encode_jpeg(&rotated, 88)?, false));
                        }
                    }

                    let img = image::open(jp).map_err(|e| e.to_string())?;
                    let rotated = apply_orientation(img, orient);
                    let resized = resize_max_edge(&rotated, 2048);
                    Ok((encode_jpeg(&resized, 88)?, true))
                }
                ImageTier::Thumb => {
                    // ULTRA-FAST PATH (50x less SD card I/O!):
                    // 1) Try sibling ARW embedded preview (~180KB seek-only)
                    // 2) Try Sony JPG MPF embedded 1616x1080 preview (~180KB seek-only)
                    // 3) Only fallback to decoding full 20MB+ JPG if neither preview exists
                    let fast_preview = asset
                        .raw_path
                        .as_deref()
                        .and_then(|rp| {
                            extract_arw_embedded_preview(Path::new(rp))
                                .ok()
                                .map(|p| (p.jpeg_bytes, p.orientation))
                        })
                        .or_else(|| {
                            extract_jpg_mpf_preview(Path::new(jp))
                                .ok()
                                .map(|b| (b, orient))
                        });

                    if let Some((preview_bytes, p_orient)) = fast_preview {
                        if let Ok(img) = image::load_from_memory(&preview_bytes) {
                            let o = if p_orient > 1 { p_orient } else { orient };
                            let rotated = apply_orientation(img, o);
                            let resized = resize_max_edge(&rotated, 420);
                            return Ok((encode_jpeg(&resized, 80)?, true));
                        }
                    }

                    let img = image::open(jp).map_err(|e| e.to_string())?;
                    let rotated = apply_orientation(img, orient);
                    let resized = resize_max_edge(&rotated, 420);
                    Ok((encode_jpeg(&resized, 80)?, true))
                }
            }
        }
        AssetKind::PairedRawHif | AssetKind::HifOnly => {
            let hp = asset
                .hif_path
                .as_deref()
                .ok_or_else(|| "Missing HIF path".to_string())?;
            match tier {
                ImageTier::Thumb => {
                    // For PairedRawHif, Sony ARW embedded preview is much faster than invoking ffmpeg!
                    if let Some(rp) = asset.raw_path.as_deref() {
                        if let Ok(preview) = extract_arw_embedded_preview(Path::new(rp)) {
                            if let Ok(img) = image::load_from_memory(&preview.jpeg_bytes) {
                                let o = if preview.orientation > 1 {
                                    preview.orientation
                                } else {
                                    orient
                                };
                                let rotated = apply_orientation(img, o);
                                let resized = resize_max_edge(&rotated, 440);
                                return Ok((encode_jpeg(&resized, 82)?, true));
                            }
                        }
                    }
                    Ok((decode_hif_to_jpeg(Path::new(hp), Some(440), 82)?, true))
                }
                ImageTier::Preview => {
                    if let Some(rp) = asset.raw_path.as_deref() {
                        if let Ok(preview) = extract_arw_embedded_preview(Path::new(rp)) {
                            if preview.orientation <= 1 && orient <= 1 {
                                return Ok((preview.jpeg_bytes, true));
                            }
                            if let Ok(img) = image::load_from_memory(&preview.jpeg_bytes) {
                                let o = if preview.orientation > 1 {
                                    preview.orientation
                                } else {
                                    orient
                                };
                                let rotated = apply_orientation(img, o);
                                return Ok((encode_jpeg(&rotated, 88)?, true));
                            }
                        }
                    }
                    Ok((decode_hif_to_jpeg(Path::new(hp), Some(2048), 88)?, true))
                }
                ImageTier::Full => Ok((decode_hif_to_jpeg(Path::new(hp), None, 94)?, true)),
            }
        }
        AssetKind::RawOnly => {
            let rp = asset
                .raw_path
                .as_deref()
                .ok_or_else(|| "Missing ARW path".to_string())?;
            let path = Path::new(rp);
            match tier {
                ImageTier::Thumb => {
                    let preview = extract_arw_embedded_preview(path)?;
                    let img = image::load_from_memory(&preview.jpeg_bytes)
                        .map_err(|e| format!("Failed to decode ARW preview JPEG: {e}"))?;
                    let o = if preview.orientation > 1 {
                        preview.orientation
                    } else {
                        orient
                    };
                    let rotated = apply_orientation(img, o);
                    let resized = resize_max_edge(&rotated, 440);
                    Ok((encode_jpeg(&resized, 82)?, true))
                }
                ImageTier::Preview => {
                    let preview = extract_arw_embedded_preview(path)?;
                    let o = if preview.orientation > 1 {
                        preview.orientation
                    } else {
                        orient
                    };
                    if o <= 1 {
                        // Zero-reencode fast path!
                        Ok((preview.jpeg_bytes, false))
                    } else {
                        let img = image::load_from_memory(&preview.jpeg_bytes)
                            .map_err(|e| format!("Failed to decode ARW preview JPEG: {e}"))?;
                        let rotated = apply_orientation(img, o);
                        Ok((encode_jpeg(&rotated, 88)?, false))
                    }
                }
                ImageTier::Full => {
                    let (img, is_true_raw) = decode_arw_full_resolution(path, orient)?;
                    Ok((encode_jpeg(&img, 94)?, is_true_raw))
                }
            }
        }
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
    let src = match Image::from_vec_u8(w, h, rgb.into_raw(), fast_image_resize::PixelType::U8x3) {
        Ok(i) => i,
        Err(_) => return img.resize(nw, nh, image::imageops::FilterType::Triangle),
    };
    let mut dst = Image::new(nw, nh, fast_image_resize::PixelType::U8x3);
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
