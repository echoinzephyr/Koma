use std::collections::{BTreeMap, HashMap};
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::time::{Instant, SystemTime};

use chrono::{DateTime, Local, NaiveDateTime, TimeZone};
use rayon::prelude::*;
use walkdir::WalkDir;

use crate::db::Database;
use crate::drives::probe_sony_card_structure;
use crate::hif_video::ffmpeg_available;
use crate::io_scheduler::{scheduler, Priority, Request};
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
}

/// Scans a folder or Sony SD card root and groups ARW + JPG/HIF + Video + Sidecar XML.
#[cfg(test)]
pub fn scan_directory(root_str: &str, db: &Database) -> Result<ScanResult, String> {
    scan_progressively(root_str, db, None, &|| false)
}
pub fn scan_progressively(
    root_str: &str,
    db: &Database,
    on_first: Option<&dyn Fn(&[MediaAsset]) -> Result<(), String>>,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<ScanResult, String> {
    let start = Instant::now();
    let root = PathBuf::from(root_str);
    let foreground = Request::new(Priority::Visible, cancelled);
    let background = Request::new(Priority::Background, cancelled);
    let check = || foreground.check().map_err(|_| "已切换目录".to_string());
    let (is_sony_card, has_dcim, has_sony_video) = {
        let _permit = foreground.acquire(&root).map_err(|_| "已切换目录")?;
        if !root.is_dir() {
            return Err(format!("目录不存在或无法访问: {root_str}"));
        }
        probe_sony_card_structure(&root)
    };
    check()?;
    if is_sony_card {
        scheduler().mark_sony(&root);
    }

    // If user selected a Sony SD card root, scan only DCIM and PRIVATE/M4ROOT/CLIP
    // to skip System Volume Information and unrelated camera DB files.
    let mut scan_roots: Vec<PathBuf> = Vec::new();
    if is_sony_card || (has_dcim && root.parent().is_none()) {
        if has_dcim {
            scan_roots.push(root.join("DCIM"));
        }
        if has_sony_video {
            scan_roots.push(root.join("PRIVATE").join("M4ROOT").join("CLIP"));
        }
    }
    if scan_roots.is_empty() {
        scan_roots.push(root.clone());
    }

    let mut groups: HashMap<(String, String), RawGroupEntry> = HashMap::new();
    let mut xml_sidecars: HashMap<(String, String), PathBuf> = HashMap::new();
    let mut total_files = 0usize;

    for subroot in &scan_roots {
        let mut walk = WalkDir::new(subroot)
            .follow_links(false)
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
                // Sony XAVC sidecar: C0001M01.XML pairs with C0001.MP4
                let normalized_stem = key_stem
                    .strip_suffix("m01")
                    .unwrap_or(&key_stem)
                    .to_string();
                xml_sidecars.insert((key_folder, normalized_stem), path.to_path_buf());
                continue;
            }

            if !matches!(
                ext.as_str(),
                "arw" | "jpg" | "jpeg" | "hif" | "heif" | "heic" | "mp4" | "mov"
            ) {
                continue;
            }

            let meta = match {
                let _permit = foreground.acquire(path).map_err(|_| "已切换目录")?;
                entry.metadata()
            } {
                Ok(m) => m,
                Err(_) => continue,
            };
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

            if mtime_secs > 0 && (group.mtime_secs == 0 || mtime_secs < group.mtime_secs) {
                group.mtime_secs = mtime_secs;
            }

            match ext.as_str() {
                "arw" => {
                    group.raw_path = Some(path.to_path_buf());
                    group.raw_size = size;
                }
                "jpg" | "jpeg" => {
                    group.jpg_path = Some(path.to_path_buf());
                    group.jpg_size = size;
                }
                "hif" | "heif" | "heic" => {
                    group.hif_path = Some(path.to_path_buf());
                    group.other_size += size;
                }
                "mp4" | "mov" => {
                    group.video_path = Some(path.to_path_buf());
                    group.other_size += size;
                }
                _ => {}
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

    // Parallel EXIF & asset construction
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
        let mut first: Vec<_> = visible_pool().install(|| {
            page.into_par_iter()
                .filter_map(|entry| build_media_asset(entry, &foreground))
                .collect()
        });
        check()?;
        hydrate(&mut first, db);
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
    let mut remaining: Vec<_> = pool.install(|| {
        entries
            .into_par_iter()
            .filter_map(|entry| build_media_asset(entry, io))
            .collect()
    });
    check()?;
    hydrate(&mut remaining, db);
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
        assets,
        creative_assets: Vec::new(),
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

fn hydrate(assets: &mut [MediaAsset], db: &Database) {
    let fingerprints: Vec<String> = assets.iter().map(|a| a.fingerprint.clone()).collect();
    if let Ok((states, exported)) = db.load_asset_states(&fingerprints) {
        for asset in assets.iter_mut() {
            if let Some(st) = states.get(&asset.fingerprint) {
                asset.flag = st.flag;
                asset.rating = st.rating;
                asset.edit_recipe = st.edit_recipe.clone();
            }
            if exported.contains(&asset.fingerprint) {
                asset.exported_before = true;
            }
        }
    }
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
        edit_recipe: None,
        exported_before: false,
        is_creative: false,
        creative_mode: None,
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
                if path
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("arw"))
                {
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

    summary.width = exif
        .get_field(Tag::PixelXDimension, In::PRIMARY)
        .or_else(|| exif.get_field(Tag::ImageWidth, In::PRIMARY))
        .and_then(|f| f.value.get_uint(0));
    summary.height = exif
        .get_field(Tag::PixelYDimension, In::PRIMARY)
        .or_else(|| exif.get_field(Tag::ImageLength, In::PRIMARY))
        .and_then(|f| f.value.get_uint(0));

    let dt = get_str(Tag::DateTimeOriginal)
        .or_else(|| get_str(Tag::DateTimeDigitized))
        .or_else(|| get_str(Tag::DateTime))
        .and_then(|s| {
            NaiveDateTime::parse_from_str(&s, "%Y-%m-%d %H:%M:%S")
                .or_else(|_| NaiveDateTime::parse_from_str(&s, "%Y:%m:%d %H:%M:%S"))
                .ok()
        });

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
}
