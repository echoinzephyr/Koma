use std::collections::{BTreeMap, HashMap};
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::time::{Instant, SystemTime};

use chrono::{DateTime, Local, NaiveDateTime, TimeZone};
use rayon::prelude::*;
use walkdir::WalkDir;

use crate::db::Database;
use crate::drives::probe_camera_card_structure;
use crate::hif_video::ffmpeg_available;
use crate::io_scheduler::{is_constrained, is_mechanical, scheduler, Priority, Request};
use crate::models::{
    AssetKind, DateBucket, ExifSummary, MediaAsset, PickFlag, ScanResult, ScanStats,
};

#[derive(Default)]
struct RawGroupEntry {
    stem: String,
    folder: String,
    raw_path: Option<PathBuf>,
    jpg_path: Option<PathBuf>,
    hif_path: Option<PathBuf>,
    video_path: Option<PathBuf>,
    sidecar_xml: Option<PathBuf>,
    raw_size: u64,
    jpg_size: u64,
    other_size: u64,
    mtime_secs: i64,
    files: Vec<(PathBuf, u64, u128, u128)>,
}

type FirstPageCallback<'a> = dyn Fn(&[MediaAsset]) -> Result<(), String> + 'a;

/// Scans a folder or Sony SD card root and groups ARW + JPG/HIF + Video + Sidecar XML.
#[cfg(test)]
pub fn scan_directory(root_str: &str, db: &Database) -> Result<ScanResult, String> {
    scan_progressively(root_str, db, None, &|| false)
}
pub fn scan_progressively(
    root_str: &str,
    db: &Database,
    on_first: Option<&FirstPageCallback<'_>>,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<ScanResult, String> {
    let start = Instant::now();
    let root = PathBuf::from(root_str);
    let foreground = Request::new(Priority::Visible, cancelled);
    let background = Request::new(Priority::Background, cancelled);
    let check = || foreground.check().map_err(|_| "已切换目录".to_string());
    let card_probe = {
        let _permit = foreground.acquire(&root).map_err(|_| "已切换目录")?;
        if !root.is_dir() {
            return Err(format!("目录不存在或无法访问: {root_str}"));
        }
        probe_camera_card_structure(&root)
    };
    let is_camera_card = card_probe.is_camera_card();
    let is_sony_card = card_probe.is_sony_card();
    let has_dcim = card_probe.has_dcim;
    check()?;
    if is_camera_card {
        scheduler().mark_sony(&root);
    }

    // If user selected a camera card root (Sony, Nikon, or custom profile), scan only DCIM
    // and profile-declared extra clip folders to skip System Volume Information and unrelated DB files.
    let mut scan_roots: Vec<PathBuf> = Vec::new();
    if is_camera_card || (has_dcim && root.parent().is_none()) {
        if has_dcim {
            scan_roots.push(root.join("DCIM"));
        }
        for rel in &card_probe.extra_scan_dirs {
            let dir = root.join(rel);
            if dir.is_dir() {
                scan_roots.push(dir);
            }
        }
    }
    if scan_roots.is_empty() {
        scan_roots.push(root.clone());
    }

    let profile_raw_exts = crate::profiles::extra_raw_exts();
    let profile_video_exts = crate::profiles::extra_video_exts();
    let xml_suffixes = crate::profiles::xml_sidecar_suffixes();

    let mut groups: HashMap<(String, String), RawGroupEntry> = HashMap::new();
    let mut xml_sidecars: HashMap<(String, String), PathBuf> = HashMap::new();
    let mut xmp_sidecars: HashMap<(String, String), PathBuf> = HashMap::new();
    let mut total_files = 0usize;

    for subroot in &scan_roots {
        let mut walk = WalkDir::new(subroot)
            .follow_links(false)
            .follow_root_links(false)
            .into_iter()
            .filter_entry(|e| {
                let name = e.file_name().to_string_lossy();
                !name.starts_with('.')
                    && !name.eq_ignore_ascii_case("System Volume Information")
                    && !name.eq_ignore_ascii_case("$RECYCLE.BIN")
            });
        loop {
            check()?;
            let entry = {
                let _permit = foreground.acquire(subroot).map_err(|_| "已切换目录")?;
                walk.next()
            };
            let Some(entry) = entry else { break };
            let Ok(entry) = entry else { continue };
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let ext = match path.extension().and_then(|e| e.to_str()) {
                Some(e) => e.to_ascii_lowercase(),
                None => continue,
            };
            let stem = match path.file_stem().and_then(|s| s.to_str()) {
                Some(s) if !s.starts_with("._") => s.to_string(),
                _ => continue,
            };

            let folder = path
                .parent()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            let key_folder = folder.to_ascii_lowercase();
            let key_stem = stem.to_ascii_lowercase();

            if ext == "xml" {
                // Camera video XML sidecar (e.g. Sony XAVC C0001M01.XML -> C0001.MP4)
                let normalized_stem = xml_suffixes
                    .iter()
                    .find_map(|sfx| key_stem.strip_suffix(sfx.as_str()))
                    .unwrap_or(&key_stem)
                    .to_string();
                xml_sidecars.insert((key_folder, normalized_stem), path.to_path_buf());
                continue;
            }

            if ext == "xmp" {
                // Match both `DSC0001.xmp` and `DSC0001.<RAW|JPG|HIF>.xmp` across camera brands
                let normalized_stem = [
                    ".arw", ".cr2", ".cr3", ".nef", ".nrw", ".raf", ".orf", ".rw2", ".dng",
                    ".pef", ".srw", ".3fr", ".jpg", ".jpeg", ".hif", ".heif", ".heic",
                ]
                .iter()
                .find_map(|sfx| key_stem.strip_suffix(sfx))
                .unwrap_or(&key_stem)
                .to_string();
                xmp_sidecars.insert((key_folder, normalized_stem), path.to_path_buf());
                continue;
            }

            let is_known_raw = matches!(
                ext.as_str(),
                "arw"
                    | "cr2"
                    | "cr3"
                    | "nef"
                    | "nrw"
                    | "raf"
                    | "orf"
                    | "rw2"
                    | "dng"
                    | "pef"
                    | "srw"
                    | "3fr"
            ) || profile_raw_exts.contains(&ext);
            let is_known_video = matches!(
                ext.as_str(),
                "mp4" | "mov" | "mkv" | "webm" | "mts" | "m2ts" | "nev"
            ) || profile_video_exts.contains(&ext);
            let is_known_still = matches!(
                ext.as_str(),
                "jpg" | "jpeg" | "png" | "gif" | "avif" | "tif" | "tiff" | "webp" | "hif" | "heif" | "heic"
            );
            if !is_known_raw && !is_known_video && !is_known_still {
                continue;
            }

            let metadata = {
                let _permit = foreground
                    .acquire(path.parent().unwrap_or(path))
                    .map_err(|_| "已切换目录")?;
                entry.metadata()
            };
            let Ok(meta) = metadata else { continue };
            let size = meta.len();
            let mtime_secs = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);

            total_files += 1;

            let group = groups
                .entry((key_folder, key_stem))
                .or_insert_with(|| RawGroupEntry {
                    stem: stem.clone(),
                    folder: folder.clone(),
                    ..Default::default()
                });

            let nanos = |time: std::io::Result<SystemTime>| time.ok()
                .and_then(|time| time.duration_since(SystemTime::UNIX_EPOCH).ok())
                .map_or(0, |duration| duration.as_nanos());
            group.files.push((path.to_path_buf(), size, nanos(meta.modified()), nanos(meta.created())));
            if mtime_secs > 0 && (group.mtime_secs == 0 || mtime_secs < group.mtime_secs) {
                group.mtime_secs = mtime_secs;
            }

            if is_known_raw {
                group.raw_path = Some(path.to_path_buf());
                group.raw_size = size;
            } else if is_known_video {
                group.video_path = Some(path.to_path_buf());
                group.other_size += size;
            } else {
                match ext.as_str() {
                    "jpg" | "jpeg" => {
                        group.jpg_path = Some(path.to_path_buf());
                        group.jpg_size = size;
                    }
                    "png" | "gif" | "avif" | "tif" | "tiff" | "webp" => {
                        if group.jpg_path.is_none() {
                            group.jpg_path = Some(path.to_path_buf());
                            group.jpg_size = size;
                        } else {
                            group.other_size += size;
                        }
                    }
                    "hif" | "heif" | "heic" => {
                        group.hif_path = Some(path.to_path_buf());
                        group.other_size += size;
                    }
                    _ => {}
                }
            }
        }
    }

    // Attach Sony XML sidecars
    for ((f, s), group) in &mut groups {
        if let Some(xml) = xml_sidecars.get(&(f.clone(), s.clone())) {
            group.sidecar_xml = Some(xml.clone());
        }
    }

    check()?;

    // Parallel EXIF & asset construction (reuse SQLite scan cache on both HDD and slow SD/NAS media)
    let mechanical = is_mechanical(&root);
    let metadata_cache = (mechanical || is_constrained(&root)).then(|| ScanMetadataCache {
        cached: db.scan_metadata(root_str).unwrap_or_default(),
        db,
        root: root_str,
    });
    let mut entries: Vec<_> = groups.into_values().collect();
    let mut assets = Vec::with_capacity(entries.len());
    if entries.len() > 64 {
        // File timestamps are available from the directory walk, before EXIF I/O.
        entries.select_nth_unstable_by(64, |a, b| {
            b.mtime_secs
                .cmp(&a.mtime_secs)
                .then_with(|| b.stem.cmp(&a.stem))
        });

        let page: Vec<_> = entries.drain(..64).collect();
        let mut first = build_groups(page, &foreground, visible_pool(), mechanical, metadata_cache.as_ref());
        check()?;
        hydrate(&mut first, db, &xmp_sidecars);
        if let Some(send) = on_first {
            send(&first)?;
        }
        assets = first;
    }
    check()?;
    let first_only = assets.is_empty();
    let (io, pool) = if first_only {
        (&foreground, visible_pool())
    } else {
        (&background, background_pool())
    };
    let mut remaining = build_groups(entries, io, pool, mechanical, metadata_cache.as_ref());
    check()?;
    hydrate(&mut remaining, db, &xmp_sidecars);
    assets.extend(remaining);

    // Sort chronologically, then by stem
    assets.sort_by(|a, b| {
        a.captured_at
            .cmp(&b.captured_at)
            .then_with(|| a.stem.cmp(&b.stem))
    });

    // Compute date buckets & stats
    let mut bucket_map: BTreeMap<String, usize> = BTreeMap::new();
    let mut paired_count = 0usize;
    let mut raw_only_count = 0usize;
    let mut jpg_only_count = 0usize;
    let mut hif_only_count = 0usize;
    let mut video_count = 0usize;
    let mut total_bytes = 0u64;

    for a in &assets {
        *bucket_map.entry(a.date_group.clone()).or_insert(0) += 1;
        total_bytes += a.total_size_bytes;
        match a.kind {
            AssetKind::PairedRawJpg | AssetKind::PairedRawHif => paired_count += 1,
            AssetKind::RawOnly => raw_only_count += 1,
            AssetKind::JpgOnly => jpg_only_count += 1,
            AssetKind::HifOnly => hif_only_count += 1,
            AssetKind::Video => video_count += 1,
        }
    }

    // Newest date first in sidebar
    let date_buckets: Vec<DateBucket> = bucket_map
        .into_iter()
        .rev()
        .map(|(date, count)| DateBucket { date, count })
        .collect();

    let stats = ScanStats {
        total_groups: assets.len(),
        total_files,
        paired_count,
        raw_only_count,
        jpg_only_count,
        hif_only_count,
        video_count,
        total_bytes,
        scan_ms: start.elapsed().as_millis() as u64,
    };

    check()?;
    let has_ffmpeg = ffmpeg_available();
    check()?;
    Ok(ScanResult {
        root_path: root.to_string_lossy().to_string(),
        is_sony_card,
        camera_brand: card_probe.brand_id,
        camera_badge: card_probe.brand_badge,
        assets,
        date_buckets,
        stats,
        ffmpeg_available: has_ffmpeg,
    })
}

fn visible_pool() -> &'static rayon::ThreadPool {
    static POOL: std::sync::OnceLock<rayon::ThreadPool> = std::sync::OnceLock::new();
    POOL.get_or_init(|| exif_pool("visible"))
}

fn background_pool() -> &'static rayon::ThreadPool {
    static POOL: std::sync::OnceLock<rayon::ThreadPool> = std::sync::OnceLock::new();
    POOL.get_or_init(|| exif_pool("background"))
}

fn exif_pool(priority: &'static str) -> rayon::ThreadPool {
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get().clamp(4, 8));
    rayon::ThreadPoolBuilder::new()
        .num_threads(threads)
        .thread_name(move |index| format!("scan-{priority}-{index}"))
        .build()
        .expect("scan EXIF pool")
}

fn hydrate(
    assets: &mut [MediaAsset],
    db: &Database,
    xmp_sidecars: &HashMap<(String, String), PathBuf>,
) {
    let fingerprints: Vec<String> = assets.iter().map(|a| a.fingerprint.clone()).collect();
    let (states, exported) = db
        .load_asset_states(&fingerprints)
        .unwrap_or_default();
    for asset in assets.iter_mut() {
        if let Some(st) = states.get(&asset.fingerprint) {
            asset.flag = st.flag;
            asset.rating = st.rating;
            asset.color_label = st.color_label;
            asset.edit_recipe = st.edit_recipe.clone();
        } else if !xmp_sidecars.is_empty() {
            let key = (
                asset.folder.to_ascii_lowercase(),
                asset.stem.to_ascii_lowercase(),
            );
            if let Some(xmp_path) = xmp_sidecars.get(&key) {
                if let Some(xmp) = crate::xmp::read_xmp_sidecar(xmp_path) {
                    if let Some(flag) = xmp.flag {
                        asset.flag = flag;
                    }
                    if let Some(rating) = xmp.rating {
                        asset.rating = rating;
                    }
                    if let Some(color_label) = xmp.color_label {
                        asset.color_label = color_label;
                    }
                    if let Some(recipe) = xmp.edit_recipe {
                        asset.edit_recipe = Some(recipe);
                    }
                }
            }
        }
        if exported.contains(&asset.fingerprint) {
            asset.exported_before = true;
        }
    }
}

fn scan_cache_key(entry: &mut RawGroupEntry) -> String {
    entry.files.sort_unstable_by(|a, b| a.0.cmp(&b.0));
    let encoded = serde_json::to_vec(&(
        &entry.files,
        &entry.raw_path,
        &entry.jpg_path,
        &entry.hif_path,
        &entry.video_path,
        &entry.sidecar_xml,
    ))
    .unwrap_or_default();
    // Rebuild older summaries once so file mtimes aren't treated as capture times.
    format!("v2-{}", blake3::hash(&encoded).to_hex())
}

struct ScanMetadataCache<'a> {
    cached: HashMap<String, MediaAsset>,
    db: &'a Database,
    root: &'a str,
}

fn build_groups(
    mut entries: Vec<RawGroupEntry>,
    io: &Request<'_>,
    pool: &rayon::ThreadPool,
    mechanical: bool,
    metadata_cache: Option<&ScanMetadataCache<'_>>,
) -> Vec<MediaAsset> {
    let Some(ScanMetadataCache { cached, db, root }) = metadata_cache else {
        return pool.install(|| {
            entries
                .into_par_iter()
                .filter_map(|entry| build_media_asset(entry, io))
                .collect()
        });
    };
    if !mechanical {
        // Constrained media (SD card / USB reader / NAS): return cached hits instantly without I/O,
        // and build only misses in parallel under the scheduler's Constrained permit cap.
        let mut results = Vec::with_capacity(entries.len());
        let mut misses = Vec::new();
        for mut entry in entries {
            let key = scan_cache_key(&mut entry);
            if let Some(asset) = cached.get(&key) {
                results.push(asset.clone());
            } else {
                misses.push((key, entry));
            }
        }
        if !misses.is_empty() {
            let built: Vec<(String, MediaAsset)> = pool.install(|| {
                misses
                    .into_par_iter()
                    .filter_map(|(key, entry)| build_media_asset(entry, io).map(|asset| (key, asset)))
                    .collect()
            });
            if !built.is_empty() && io.check().is_ok() {
                for chunk in built.chunks(128) {
                    if io.check().is_err() {
                        break;
                    }
                    let _ = db.save_scan_metadata(root, chunk);
                }
            }
            results.extend(built.into_iter().map(|(_, asset)| asset));
        }
        return results;
    }
    entries.sort_unstable_by(|a, b| (&a.folder, &a.stem).cmp(&(&b.folder, &b.stem)));
    let mut results = Vec::with_capacity(entries.len());
    let mut updates = Vec::new();
    for mut entry in entries {
        if io.check().is_err() {
            break;
        }
        let key = scan_cache_key(&mut entry);
        if let Some(asset) = cached.get(&key) {
            results.push(asset.clone());
        } else if let Some(asset) = build_media_asset(entry, io) {
            updates.push((key, asset.clone()));
            results.push(asset);
            if updates.len() == 128 {
                if io.check().is_err() {
                    break;
                }
                let _ = db.save_scan_metadata(root, &updates);
                updates.clear();
            }
        }
    }
    if !updates.is_empty() && io.check().is_ok() {
        let _ = db.save_scan_metadata(root, &updates);
    }
    results
}

fn build_media_asset(g: RawGroupEntry, io: &Request<'_>) -> Option<MediaAsset> {
    io.check().ok()?;
    let kind = match (&g.raw_path, &g.jpg_path, &g.hif_path, &g.video_path) {
        (Some(_), Some(_), _, _) => AssetKind::PairedRawJpg,
        (Some(_), None, Some(_), _) => AssetKind::PairedRawHif,
        (Some(_), None, None, _) => AssetKind::RawOnly,
        (None, Some(_), _, _) => AssetKind::JpgOnly,
        (None, None, Some(_), _) => AssetKind::HifOnly,
        (None, None, None, Some(_)) => AssetKind::Video,
        _ => return None,
    };

    let total_size_bytes = g.raw_size + g.jpg_size + g.other_size;

    // Extract EXIF from JPG first (fast & small), else ARW header, else HIF
    let exif_source = g
        .jpg_path
        .as_deref()
        .or(g.raw_path.as_deref())
        .or(g.hif_path.as_deref());

    let (mut exif, exif_datetime) = if let Some(src) = exif_source {
        read_exif_fast(src, io)
    } else {
        (ExifSummary::default(), None)
    };

    if exif.orientation == 0 {
        exif.orientation = 1;
    }
    if exif.width.is_none() {
        if let Some(src) = g.jpg_path.as_deref() {
            if let Ok((w, h)) = io.with_file(src, |file| {
                image::ImageReader::new(BufReader::with_capacity(64 * 1024, file))
                    .with_guessed_format()?.into_dimensions().map_err(std::io::Error::other)
            }) {
                exif.width = Some(w);
                exif.height = Some(h);
            }
        }
    }

    let (captured_at, date_group) = match exif_datetime {
        Some(dt) => (
            dt.format("%Y-%m-%dT%H:%M:%S").to_string(),
            dt.format("%Y-%m-%d").to_string(),
        ),
        None => {
            let dt: DateTime<Local> = Local
                .timestamp_opt(g.mtime_secs, 0)
                .single()
                .unwrap_or_else(Local::now);
            (
                dt.format("%Y-%m-%dT%H:%M:%S").to_string(),
                dt.format("%Y-%m-%d").to_string(),
            )
        }
    };

    let id_input = format!(
        "{}|{}",
        g.folder.to_ascii_lowercase(),
        g.stem.to_ascii_lowercase()
    );
    let id = blake3::hash(id_input.as_bytes()).to_hex()[..16].to_string();

    // Fingerprint includes stem, size, and captured_at so SD card re-inserts on different drive letters
    // still recognize flags, ratings, edits, and prior export history!
    let fp_input = format!(
        "{}|{}|{}",
        g.stem.to_ascii_uppercase(),
        total_size_bytes,
        captured_at
    );
    let fingerprint = blake3::hash(fp_input.as_bytes()).to_hex()[..24].to_string();

    Some(MediaAsset {
        id,
        fingerprint,
        stem: g.stem,
        folder: g.folder,
        kind,
        raw_path: g.raw_path.map(|p| p.to_string_lossy().to_string()),
        jpg_path: g.jpg_path.map(|p| p.to_string_lossy().to_string()),
        hif_path: g.hif_path.map(|p| p.to_string_lossy().to_string()),
        video_path: g.video_path.map(|p| p.to_string_lossy().to_string()),
        sidecar_xml: g.sidecar_xml.map(|p| p.to_string_lossy().to_string()),
        raw_size_bytes: g.raw_size,
        jpg_size_bytes: g.jpg_size,
        total_size_bytes,
        captured_at,
        date_group,
        exif,
        flag: PickFlag::None,
        rating: 0,
        color_label: crate::models::ColorLabel::None,
        edit_recipe: None,
        exported_before: false,
        offline: false,
    })
}

fn read_exif_fast(path: &Path, io: &Request<'_>) -> (ExifSummary, Option<NaiveDateTime>) {
    let mut summary = ExifSummary {
        orientation: 1,
        ..Default::default()
    };

    let result = io
        .with_file(path, |file| {
            Ok(
                if path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
                    matches!(
                        e.to_ascii_lowercase().as_str(),
                        "arw" | "cr2" | "nef" | "nrw" | "dng" | "orf" | "pef" | "srw" | "3fr"
                    )
                }) {
                    crate::arw_fast::read_scan_exif(file)
                } else {
                    exif::Reader::new()
                        .read_from_container(&mut BufReader::with_capacity(64 * 1024, file))
                        .ok()
                },
            )
        })
        .ok()
        .flatten();
    let exif = match result {
        Some(e) => e,
        None => return (summary, None),
    };

    use exif::{In, Tag, Value};

    let get_str = |tag: Tag| -> Option<String> {
        exif.get_field(tag, In::PRIMARY).map(|f| {
            f.display_value()
                .to_string()
                .trim_matches('"')
                .trim()
                .to_string()
        })
    };

    summary.camera_model = get_str(Tag::Model);
    summary.lens_model = get_str(Tag::LensModel);

    if let Some(f) = exif.get_field(Tag::FocalLength, In::PRIMARY) {
        if let Value::Rational(ref v) = f.value {
            if let Some(r) = v.first() {
                if r.denom > 0 {
                    let mm = r.num as f64 / r.denom as f64;
                    summary.focal_length = if (mm - mm.round()).abs() < 0.05 {
                        Some(format!("{}mm", mm.round() as i32))
                    } else {
                        Some(format!("{mm:.1}mm"))
                    };
                }
            }
        }
    }

    if let Some(f) = exif.get_field(Tag::FNumber, In::PRIMARY) {
        if let Value::Rational(ref v) = f.value {
            if let Some(r) = v.first() {
                if r.denom > 0 {
                    let ap = r.num as f64 / r.denom as f64;
                    summary.aperture = Some(format!("f/{ap:.1}"));
                }
            }
        }
    }

    if let Some(f) = exif.get_field(Tag::ExposureTime, In::PRIMARY) {
        if let Value::Rational(ref v) = f.value {
            if let Some(r) = v.first() {
                if r.num > 0 && r.denom > 0 {
                    if r.num < r.denom {
                        let inv = (r.denom as f64 / r.num as f64).round() as u64;
                        summary.shutter_speed = Some(format!("1/{inv}s"));
                    } else {
                        let secs = r.num as f64 / r.denom as f64;
                        summary.shutter_speed = Some(format!("{secs:.1}s"));
                    }
                }
            }
        }
    }

    if let Some(f) = exif.get_field(Tag::PhotographicSensitivity, In::PRIMARY) {
        summary.iso = f.value.get_uint(0);
    }

    if let Some(f) = exif.get_field(Tag::Orientation, In::PRIMARY) {
        if let Some(o) = f.value.get_uint(0) {
            summary.orientation = o as u16;
        }
    }

    let is_raw_ext = path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
        matches!(
            e.to_ascii_lowercase().as_str(),
            "arw" | "cr2" | "cr3" | "nef" | "nrw" | "raf" | "orf" | "rw2" | "dng" | "pef" | "srw" | "3fr"
        )
    });
    let pixel_w = exif
        .get_field(Tag::PixelXDimension, In::PRIMARY)
        .and_then(|f| f.value.get_uint(0));
    let pixel_h = exif
        .get_field(Tag::PixelYDimension, In::PRIMARY)
        .and_then(|f| f.value.get_uint(0));
    let ifd_w = exif
        .get_field(Tag::ImageWidth, In::PRIMARY)
        .and_then(|f| f.value.get_uint(0));
    let ifd_h = exif
        .get_field(Tag::ImageLength, In::PRIMARY)
        .and_then(|f| f.value.get_uint(0));
    // Nikon NEF IFD0 ImageWidth/Length often stores 160x120 thumbnail dimensions; skip tiny IFD0 dims on RAWs.
    summary.width = pixel_w.or_else(|| ifd_w.filter(|&w| !is_raw_ext || w > 320));
    summary.height = pixel_h.or_else(|| ifd_h.filter(|&h| !is_raw_ext || h > 320));

    let original = get_str(Tag::DateTimeOriginal);
    let has_original = original.is_some();
    let dt = original
        .or_else(|| get_str(Tag::DateTimeDigitized))
        .or_else(|| get_str(Tag::DateTime))
        .and_then(|s| {
            NaiveDateTime::parse_from_str(&s, "%Y-%m-%d %H:%M:%S")
                .or_else(|_| NaiveDateTime::parse_from_str(&s, "%Y:%m:%d %H:%M:%S"))
                .ok()
        });

    summary.has_original_time = has_original && dt.is_some();
    (summary, dt)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn cancelling_after_first_page_skips_remaining_scan() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let root = tempfile::tempdir().unwrap();
        let photos = root.path().join("photos");
        fs::create_dir(&photos).unwrap();
        for index in 0..130 {
            fs::write(photos.join(format!("{index:04}.jpg")), []).unwrap();
        }
        let db = Database::open(&root.path().join("test.sqlite")).unwrap();
        let cancelled = AtomicBool::new(false);
        let scan = scan_progressively(
            photos.to_str().unwrap(),
            &db,
            Some(&|page| {
                assert_eq!(page.len(), 64);
                cancelled.store(true, Ordering::Release);
                Ok(())
            }),
            &|| cancelled.load(Ordering::Acquire),
        );
        assert_eq!(scan.unwrap_err(), "已切换目录");
    }

    #[test]
    fn first_page_is_published_once_and_included_in_final_result() {
        let root = tempfile::tempdir().unwrap();
        let photos = root.path().join("photos");
        fs::create_dir(&photos).unwrap();
        for i in 0..100 {
            fs::write(photos.join(format!("DSC{i:04}.jpg")), []).unwrap();
        }
        let db = Database::open(&root.path().join("data.sqlite")).unwrap();
        let seen = std::cell::RefCell::new(Vec::new());
        let result = scan_progressively(
            photos.to_str().unwrap(),
            &db,
            Some(&|page| {
                assert!(seen.borrow().is_empty());
                seen.borrow_mut().extend(page.iter().map(|a| a.id.clone()));
                Ok(())
            }),
            &|| false,
        )
        .unwrap();
        assert_eq!(seen.borrow().len(), 64);
        assert_eq!(result.assets.len(), 100);
        assert!(seen
            .borrow()
            .iter()
            .all(|id| result.assets.iter().any(|a| &a.id == id)));
    }
    #[test]
    fn groups_sony_raw_jpg_hif_video_and_xml() {
        let base = std::env::temp_dir().join(format!(
            "photoview_scan_test_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let dcim = base.join("DCIM").join("100MSDCF");
        let clip = base.join("PRIVATE").join("M4ROOT").join("CLIP");
        fs::create_dir_all(&dcim).unwrap();
        fs::create_dir_all(&clip).unwrap();

        fs::write(dcim.join("DSC00001.ARW"), vec![0u8; 1024]).unwrap();
        fs::write(dcim.join("dsc00001.jpg"), vec![0u8; 512]).unwrap();
        fs::write(dcim.join("DSC00002.ARW"), vec![0u8; 2048]).unwrap();
        fs::write(dcim.join("DSC00003.ARW"), vec![0u8; 1024]).unwrap();
        fs::write(dcim.join("DSC00003.HIF"), vec![0u8; 600]).unwrap();
        fs::write(clip.join("C0001.MP4"), vec![0u8; 4096]).unwrap();
        fs::write(clip.join("C0001M01.XML"), b"<xml/>").unwrap();

        let db_path = base.join("test.sqlite");
        let db = Database::open(&db_path).unwrap();
        let res = scan_directory(base.to_str().unwrap(), &db).unwrap();

        assert!(res.is_sony_card);
        assert_eq!(res.assets.len(), 4);
        assert_eq!(res.stats.paired_count, 2);
        assert_eq!(res.stats.raw_only_count, 1);
        assert_eq!(res.stats.video_count, 1);

        let v = res.assets.iter().find(|a| a.stem == "C0001").unwrap();
        assert!(v.sidecar_xml.is_some());

        drop(db);
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn hydrates_unpersisted_assets_from_xmp_sidecars() {
        let dir = tempfile::tempdir().unwrap();
        let photos = dir.path().join("shoot");
        fs::create_dir(&photos).unwrap();
        fs::write(photos.join("DSC00100.ARW"), vec![0u8; 512]).unwrap();
        fs::write(
            photos.join("DSC00100.xmp"),
            "<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"><rdf:Description rdf:about=\"\" xmp:Rating=\"5\" xmp:Label=\"Green\" crs:Exposure2012=\"+0.50\"/></rdf:RDF></x:xmpmeta>",
        )
        .unwrap();

        let db = Database::open(&dir.path().join("xmp.sqlite")).unwrap();
        let res = scan_directory(photos.to_str().unwrap(), &db).unwrap();
        assert_eq!(res.assets.len(), 1);
        let asset = &res.assets[0];
        assert_eq!(asset.rating, 5);
        assert_eq!(asset.flag, PickFlag::Picked);
        assert!((asset.edit_recipe.as_ref().unwrap().exposure - 0.5).abs() < 0.01);

        // Local SQLite state must take precedence over sidecar on subsequent scans
        db.update_assets(
            std::slice::from_ref(&asset.fingerprint),
            &crate::db::AssetChange::Rating(2),
        )
        .unwrap();
        let res2 = scan_directory(photos.to_str().unwrap(), &db).unwrap();
        assert_eq!(res2.assets[0].rating, 2);
    }

    #[test]
    fn groups_nikon_nef_jpg_and_detects_nikon_card() {
        let dir = tempfile::tempdir().unwrap();
        let dcim = dir.path().join("DCIM").join("100NCZ_8");
        fs::create_dir_all(&dcim).unwrap();
        fs::write(dir.path().join("NIKON001.DSC"), b"").unwrap();
        fs::write(dcim.join("DSC_0001.NEF"), vec![0u8; 2048]).unwrap();
        fs::write(dcim.join("DSC_0001.JPG"), vec![0u8; 512]).unwrap();
        fs::write(dcim.join("DSC_0002.NEF"), vec![0u8; 4096]).unwrap();
        fs::write(dcim.join("DSC_0003.NEV"), vec![0u8; 8192]).unwrap();

        let db = Database::open(&dir.path().join("nikon.sqlite")).unwrap();
        let res = scan_directory(dir.path().to_str().unwrap(), &db).unwrap();

        assert!(!res.is_sony_card);
        assert_eq!(res.camera_brand.as_deref(), Some("nikon"));
        assert_eq!(res.camera_badge.as_deref(), Some("NIKON"));
        assert_eq!(res.assets.len(), 3);
        assert_eq!(res.stats.paired_count, 1);
        assert_eq!(res.stats.raw_only_count, 1);
        assert_eq!(res.stats.video_count, 1);

        let paired = res.assets.iter().find(|a| a.stem == "DSC_0001").unwrap();
        assert_eq!(paired.kind, AssetKind::PairedRawJpg);
        assert!(paired.raw_path.as_deref().unwrap().ends_with("DSC_0001.NEF"));
        assert!(paired.jpg_path.as_deref().unwrap().ends_with("DSC_0001.JPG"));
    }
}
