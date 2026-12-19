//! Zero-copy virtual photo albums (影集) backed by SQLite + dedicated cover thumbnails.
//! Never copies RAW/JPG originals; auto-relinks offline SD-card photos via export_history.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use chrono::Utc;
use serde::Serialize;

use crate::cache::{encode_jpeg, ImageCache, ImageTier};
use crate::db::{AlbumItemMeta, AlbumRecord, Database};
use crate::hif_video::ffmpeg_available;
use crate::io_scheduler::{Priority, Request as IoRequest};
use crate::models::{AssetKind, DateBucket, MediaAsset, ScanResult, ScanStats};
use crate::paths::AppPaths;

const MAX_ALBUM_COVER_EDGE: u32 = 720;
const ALBUM_COVER_JPEG_QUALITY: u8 = 86;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlbumSummary {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub serial_code: String,
    pub item_count: usize,
    pub cover_fingerprint: Option<String>,
    pub has_cover: bool,
    pub sort_order: i64,
    pub book_style: String,
    pub cover_layout: u8,
    pub paper_tone: String,
    pub cloth_color: Option<String>,
    pub chapters_json: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenAlbumResult {
    pub album: AlbumSummary,
    pub scan: ScanResult,
    pub item_metas: HashMap<String, AlbumItemMeta>,
    pub online_count: usize,
    pub offline_count: usize,
    pub relinked_count: usize,
}

pub fn is_valid_album_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub fn album_cover_path(paths: &AppPaths, album_id: &str) -> Option<PathBuf> {
    if !is_valid_album_id(album_id) {
        return None;
    }
    Some(paths.albums_dir().join(format!("{album_id}.jpg")))
}

pub fn generate_album_id(title: &str) -> String {
    let now = Utc::now().timestamp_nanos_opt().unwrap_or(0);
    let seed = format!("{title}:{now}");
    let hash = blake3::hash(seed.as_bytes()).to_hex();
    format!("alb_{}", &hash[..16])
}

pub fn record_to_summary(paths: &AppPaths, rec: AlbumRecord) -> AlbumSummary {
    let has_cover = rec
        .cover_cache_file
        .as_deref()
        .is_some_and(|_| album_cover_path(paths, &rec.id).is_some_and(|p| p.is_file()));
    AlbumSummary {
        id: rec.id,
        title: rec.title,
        subtitle: rec.subtitle,
        serial_code: rec.serial_code,
        item_count: rec.item_count,
        cover_fingerprint: rec.cover_fingerprint,
        has_cover,
        sort_order: rec.sort_order,
        book_style: rec.book_style,
        cover_layout: rec.cover_layout.clamp(1, 4) as u8,
        paper_tone: rec.paper_tone,
        cloth_color: rec.cloth_color,
        chapters_json: rec.chapters_json,
        created_at: rec.created_at,
        updated_at: rec.updated_at,
    }
}

/// Generates a persistent, orientation-normalized cover JPEG (`<= 720px`) inside `data/albums/`.
/// Uses atomic write-then-rename so cover thumbnails are never partially written.
pub fn materialize_album_cover(
    paths: &AppPaths,
    cache: &ImageCache,
    album_id: &str,
    asset: &MediaAsset,
) -> Result<String, String> {
    let dst = album_cover_path(paths, album_id)
        .ok_or_else(|| format!("非法影集 ID: {album_id}"))?;
    let albums_dir = paths.albums_dir();
    fs::create_dir_all(&albums_dir)
        .map_err(|e| format!("无法创建影集封面目录 {}: {e}", albums_dir.display()))?;

    let io = IoRequest::new(Priority::Interactive, &|| false);
    let raw_bytes = cache
        .generate(asset, ImageTier::Preview, &io)
        .or_else(|_| cache.generate(asset, ImageTier::Thumb, &io))
        .map(|(bytes, _)| bytes)
        .map_err(|e| format!("生成影集封面失败: {e}"))?;

    let decoded = image::load_from_memory(&raw_bytes)
        .map_err(|e| format!("解码影集封面失败: {e}"))?;
    let resized = if decoded.width().max(decoded.height()) > MAX_ALBUM_COVER_EDGE {
        decoded.resize(
            MAX_ALBUM_COVER_EDGE,
            MAX_ALBUM_COVER_EDGE,
            image::imageops::FilterType::Triangle,
        )
    } else {
        decoded
    };
    let jpeg = encode_jpeg(&resized, ALBUM_COVER_JPEG_QUALITY)?;

    let tmp = albums_dir.join(format!("{album_id}.jpg.tmp"));
    fs::write(&tmp, &jpeg).map_err(|e| format!("写入影集封面临时文件失败: {e}"))?;
    if let Err(err) = fs::rename(&tmp, &dst) {
        let _ = fs::remove_file(&dst);
        fs::rename(&tmp, &dst).map_err(|_| format!("保存影集封面失败: {err}"))?;
    }
    Ok(format!("{album_id}.jpg"))
}

pub fn remove_album_cover_file(paths: &AppPaths, album_id: &str) {
    if let Some(p) = album_cover_path(paths, album_id) {
        let _ = fs::remove_file(p);
    }
}

fn any_asset_path_exists(asset: &MediaAsset) -> bool {
    [
        asset.jpg_path.as_deref(),
        asset.raw_path.as_deref(),
        asset.hif_path.as_deref(),
        asset.video_path.as_deref(),
    ]
    .into_iter()
    .flatten()
    .any(|p| Path::new(p).is_file())
}

fn is_raw_ext_str(ext: &str) -> bool {
    matches!(
        ext,
        "arw" | "nef" | "nrw" | "cr2" | "cr3" | "raf" | "orf" | "rw2" | "dng" | "pef" | "srw" | "3fr"
    ) || crate::profiles::extra_raw_exts()
        .iter()
        .any(|e| e.eq_ignore_ascii_case(ext))
}

fn is_video_ext_str(ext: &str) -> bool {
    matches!(ext, "mp4" | "mov" | "mkv" | "webm" | "mts" | "m2ts" | "nev")
        || crate::profiles::extra_video_exts()
            .iter()
            .any(|e| e.eq_ignore_ascii_case(ext))
}

fn try_relink_asset(asset: &mut MediaAsset, exported_paths: &[String]) -> bool {
    let mut new_raw: Option<String> = None;
    let mut new_jpg: Option<String> = None;
    let mut new_hif: Option<String> = None;
    let mut new_video: Option<String> = None;
    let mut new_folder: Option<String> = None;

    for candidate in exported_paths {
        let p = Path::new(candidate);
        if !p.is_file() {
            continue;
        }
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        if new_folder.is_none() {
            new_folder = p.parent().map(|d| d.to_string_lossy().to_string());
        }
        if is_raw_ext_str(&ext) && new_raw.is_none() {
            new_raw = Some(candidate.clone());
        } else if matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp") && new_jpg.is_none() {
            new_jpg = Some(candidate.clone());
        } else if matches!(ext.as_str(), "hif" | "heif" | "heic") && new_hif.is_none() {
            new_hif = Some(candidate.clone());
        } else if is_video_ext_str(&ext) && new_video.is_none() {
            new_video = Some(candidate.clone());
        }
    }

    if new_raw.is_none() && new_jpg.is_none() && new_hif.is_none() && new_video.is_none() {
        return false;
    }

    if new_raw.is_some() {
        asset.raw_path = new_raw;
    } else if asset.raw_path.as_deref().is_some_and(|p| !Path::new(p).is_file()) {
        asset.raw_path = None;
    }
    if new_jpg.is_some() {
        asset.jpg_path = new_jpg;
    } else if asset.jpg_path.as_deref().is_some_and(|p| !Path::new(p).is_file()) {
        asset.jpg_path = None;
    }
    if new_hif.is_some() {
        asset.hif_path = new_hif;
    } else if asset.hif_path.as_deref().is_some_and(|p| !Path::new(p).is_file()) {
        asset.hif_path = None;
    }
    if new_video.is_some() {
        asset.video_path = new_video;
    } else if asset
        .video_path
        .as_deref()
        .is_some_and(|p| !Path::new(p).is_file())
    {
        asset.video_path = None;
    }
    if let Some(folder) = new_folder {
        asset.folder = folder;
    }
    asset.kind = match (
        asset.raw_path.is_some(),
        asset.jpg_path.is_some(),
        asset.hif_path.is_some(),
        asset.video_path.is_some(),
    ) {
        (_, _, _, true) => AssetKind::Video,
        (true, true, _, false) => AssetKind::PairedRawJpg,
        (true, false, true, false) => AssetKind::PairedRawHif,
        (true, false, false, false) => AssetKind::RawOnly,
        (false, true, _, false) => AssetKind::JpgOnly,
        (false, false, true, false) => AssetKind::HifOnly,
        (false, false, false, false) => asset.kind.clone(),
    };
    asset.offline = false;
    true
}

pub fn resolve_album_scan(
    paths: &AppPaths,
    db: &Database,
    album_id: &str,
) -> Result<OpenAlbumResult, String> {
    let start = Instant::now();
    let rec = db
        .get_album_record(album_id)?
        .ok_or_else(|| format!("影集不存在: {album_id}"))?;
    let mut assets = db.load_album_items(album_id)?;

    let fps: Vec<String> = assets.iter().map(|a| a.fingerprint.clone()).collect();
    let (states, exported_set) = db.load_asset_states(&fps)?;

    let mut missing_fps = Vec::new();
    for asset in &mut assets {
        if let Some(st) = states.get(&asset.fingerprint) {
            asset.flag = st.flag.clone();
            asset.rating = st.rating;
            asset.color_label = st.color_label.clone();
            asset.edit_recipe = st.edit_recipe.clone();
        }
        asset.exported_before = exported_set.contains(&asset.fingerprint);
        if !any_asset_path_exists(asset) {
            missing_fps.push(asset.fingerprint.clone());
        } else {
            asset.offline = false;
        }
    }

    let relink_candidates = db.lookup_latest_exported_paths(&missing_fps)?;
    let mut online_count = 0usize;
    let mut offline_count = 0usize;
    let mut relinked_count = 0usize;

    for asset in &mut assets {
        if any_asset_path_exists(asset) {
            asset.offline = false;
            online_count += 1;
        } else if let Some(paths_list) = relink_candidates.get(&asset.fingerprint) {
            if try_relink_asset(asset, paths_list) {
                online_count += 1;
                relinked_count += 1;
            } else {
                asset.offline = true;
                offline_count += 1;
            }
        } else {
            asset.offline = true;
            offline_count += 1;
        }
    }

    let mut stats = ScanStats {
        total_groups: assets.len(),
        total_files: 0,
        paired_count: 0,
        raw_only_count: 0,
        jpg_only_count: 0,
        hif_only_count: 0,
        video_count: 0,
        total_bytes: 0,
        scan_ms: start.elapsed().as_millis() as u64,
    };
    let mut buckets: BTreeMap<String, usize> = BTreeMap::new();
    for asset in &assets {
        stats.total_bytes += asset.total_size_bytes;
        let files_in_group = [
            asset.raw_path.is_some(),
            asset.jpg_path.is_some(),
            asset.hif_path.is_some(),
            asset.video_path.is_some(),
        ]
        .into_iter()
        .filter(|b| *b)
        .count();
        stats.total_files += files_in_group;
        match asset.kind {
            AssetKind::PairedRawJpg | AssetKind::PairedRawHif => stats.paired_count += 1,
            AssetKind::RawOnly => stats.raw_only_count += 1,
            AssetKind::JpgOnly => stats.jpg_only_count += 1,
            AssetKind::HifOnly => stats.hif_only_count += 1,
            AssetKind::Video => stats.video_count += 1,
        }
        *buckets.entry(asset.date_group.clone()).or_insert(0) += 1;
    }

    let date_buckets: Vec<DateBucket> = buckets
        .into_iter()
        .rev()
        .map(|(date, count)| DateBucket { date, count })
        .collect();

    let scan = ScanResult {
        root_path: format!("album://{album_id}"),
        is_sony_card: false,
        camera_brand: None,
        camera_badge: None,
        assets,
        date_buckets,
        stats,
        ffmpeg_available: ffmpeg_available(),
    };

    let item_metas = db.load_album_item_metas(album_id)?;

    Ok(OpenAlbumResult {
        album: record_to_summary(paths, rec),
        scan,
        item_metas,
        online_count,
        offline_count,
        relinked_count,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ColorLabel, ExifSummary, PickFlag};

    fn make_asset(fp: &str, jpg: PathBuf) -> MediaAsset {
        MediaAsset {
            id: format!("id_{fp}"),
            fingerprint: fp.to_string(),
            stem: fp.to_string(),
            folder: jpg.parent().unwrap().to_string_lossy().to_string(),
            kind: AssetKind::JpgOnly,
            raw_path: None,
            jpg_path: Some(jpg.to_string_lossy().to_string()),
            hif_path: None,
            video_path: None,
            sidecar_xml: None,
            raw_size_bytes: 0,
            jpg_size_bytes: 100,
            total_size_bytes: 100,
            captured_at: "2026-12-14T18:00:00".to_string(),
            date_group: "2026-12-14".to_string(),
            exif: ExifSummary::default(),
            flag: PickFlag::Picked,
            rating: 4,
            color_label: ColorLabel::None,
            edit_recipe: None,
            exported_before: false,
            offline: false,
        }
    }

    #[test]
    fn rejects_path_traversal_album_ids() {
        let dir = tempfile::tempdir().unwrap();
        let paths = AppPaths::from_root(dir.path().to_path_buf()).unwrap();
        assert!(is_valid_album_id("alb_0123456789abcdef"));
        assert!(!is_valid_album_id("../secret"));
        assert!(!is_valid_album_id("a/b"));
        assert!(!is_valid_album_id("a\\b"));
        assert!(!is_valid_album_id(""));
        assert!(album_cover_path(&paths, "../secret").is_none());
        assert!(album_cover_path(&paths, "alb_abc123").is_some());
    }

    #[test]
    fn album_crud_dedupe_and_offline_export_relink() {
        let dir = tempfile::tempdir().unwrap();
        let paths = AppPaths::from_root(dir.path().join("data")).unwrap();
        let db = Database::open(&paths.db_path).unwrap();

        let card_dir = dir.path().join("card");
        let export_dir = dir.path().join("exported");
        fs::create_dir_all(&card_dir).unwrap();
        fs::create_dir_all(&export_dir).unwrap();

        let p1 = card_dir.join("DSC0001.JPG");
        let p2 = card_dir.join("DSC0002.JPG");
        let p1_exported = export_dir.join("DSC0001.JPG");
        fs::write(&p1, b"jpg1").unwrap();
        fs::write(&p2, b"jpg2").unwrap();
        fs::write(&p1_exported, b"jpg1-exported").unwrap();

        let a1 = make_asset("fp_1", p1.clone());
        let a2 = make_asset("fp_2", p2.clone());

        let rec = db
            .create_album_record("alb_test1", "湘南冬日", "2026", "KM-0001", Some("fp_1"), None, &[a1.clone()])
            .unwrap();
        assert_eq!(rec.item_count, 1);

        // Dedupe add: a1 ignored, a2 added
        let added = db.add_album_items("alb_test1", &[a1, a2]).unwrap();
        assert_eq!(added, 1);

        // Record export history for fp_1, then simulate SD card removal
        db.record_outputs(
            "fp_1",
            "jpgOnly",
            std::iter::once((p1.to_str().unwrap(), p1_exported.as_path())),
        )
        .unwrap();
        fs::remove_file(&p1).unwrap();
        fs::remove_file(&p2).unwrap();

        let opened = resolve_album_scan(&paths, &db, "alb_test1").unwrap();
        assert_eq!(opened.scan.assets.len(), 2);
        assert_eq!(opened.relinked_count, 1);
        assert_eq!(opened.online_count, 1);
        assert_eq!(opened.offline_count, 1);

        let res1 = opened.scan.assets.iter().find(|a| a.fingerprint == "fp_1").unwrap();
        assert!(!res1.offline);
        assert_eq!(res1.jpg_path.as_deref(), Some(p1_exported.to_str().unwrap()));

        let res2 = opened.scan.assets.iter().find(|a| a.fingerprint == "fp_2").unwrap();
        assert!(res2.offline);

        // Remove item & delete album
        let removed = db.remove_album_items("alb_test1", &["fp_2".into()]).unwrap();
        assert_eq!(removed, 1);
        assert_eq!(db.load_album_items("alb_test1").unwrap().len(), 1);
        db.delete_album_record("alb_test1").unwrap();
        assert!(db.list_album_records().unwrap().is_empty());
    }
}
