use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use rayon::prelude::*;

use crate::db::Database;
use crate::editor_export::render_adjusted_jpeg;
use crate::io_scheduler::{Priority, Request};
use crate::jpeg_meta::sync_open_file_mtime;
use crate::models::{
    AssetKind, ConflictPolicy, ExportConfig, ExportMode, ExportProgress, ExportSummary,
    FolderOrganization, MediaAsset,
};
use crate::xmp::{asset_has_xmp_metadata, write_xmp_sidecar};

pub fn run_batch_export<F>(
    assets: Vec<MediaAsset>,
    config: &ExportConfig,
    db: &Database,
    cancel_flag: Arc<AtomicBool>,
    on_progress: F,
) -> Result<ExportSummary, String>
where
    F: Fn(ExportProgress) + Send + Sync,
{
    let start = Instant::now();
    let committed_moves = Mutex::new(std::collections::HashSet::new());
    let mut originals = std::collections::HashSet::new();
    if matches!(config.conflict_policy, ConflictPolicy::Overwrite) {
        for a in &assets {
            for p in [
                &a.raw_path,
                &a.jpg_path,
                &a.hif_path,
                &a.video_path,
                &a.sidecar_xml,
            ]
            .into_iter()
            .flatten()
            {
                originals.insert(
                    fs::canonicalize(p)
                        .map_err(err)?
                        .to_string_lossy()
                        .to_lowercase(),
                );
            }
        }
    }
    let target_root = PathBuf::from(&config.target_dir);
    if config.filename_prefix.contains(['/', '\\', ':']) {
        return Err("无效文件名前缀".into());
    }
    // Canonicalize the nearest existing ancestor before creating anything.
    let ancestor = target_root
        .ancestors()
        .find(|p| p.exists())
        .ok_or("找不到目标卷")?
        .canonicalize()
        .map_err(err)?;
    let volume = ancestor.ancestors().last().ok_or("无效目标卷")?;
    if crate::drives::probe_camera_card_structure(volume).is_camera_card() {
        return Err("相机存储卡不能作为导出目的地".into());
    }
    fs::create_dir_all(&target_root)
        .map_err(|e| format!("无法创建导出目录 {}: {e}", target_root.display()))?;

    let filtered: Vec<MediaAsset> = assets
        .into_iter()
        .filter(|a| config.include_videos || a.kind != AssetKind::Video)
        .collect();

    let total = filtered.len();
    let completed = AtomicUsize::new(0);
    let skipped = AtomicUsize::new(0);
    let failed = AtomicUsize::new(0);
    let exported_assets = AtomicUsize::new(0);
    let exported_files = AtomicUsize::new(0);
    let bytes_written = AtomicU64::new(0);
    let errors: Mutex<Vec<String>> = Mutex::new(Vec::new());

    static EXPORT_POOL: std::sync::OnceLock<rayon::ThreadPool> = std::sync::OnceLock::new();
    let pool = EXPORT_POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(std::thread::available_parallelism().map_or(4, |n| n.get().clamp(4, 8)))
            .thread_name(|index| format!("export-{index}"))
            .build()
            .expect("export pool")
    });
    pool.install(|| {
        filtered.par_iter().for_each(|asset| {
            if cancel_flag.load(Ordering::Relaxed) {
                return;
            }

            if config.skip_previously_exported && asset.exported_before {
                let s = skipped.fetch_add(1, Ordering::Relaxed) + 1;
                let c = completed.fetch_add(1, Ordering::Relaxed) + 1;
                on_progress(ExportProgress {
                    completed: c,
                    total,
                    skipped: s,
                    failed: failed.load(Ordering::Relaxed),
                    current_file: format!("跳过已导出: {}", asset.stem),
                    bytes_written: bytes_written.load(Ordering::Relaxed),
                    done: false,
                    cancelled: false,
                });
                return;
            }

            match export_single_asset(
                asset,
                &target_root,
                config,
                db,
                &committed_moves,
                &originals,
                &cancel_flag,
            ) {
                Ok((files_cnt, written)) => {
                    if files_cnt == 0 {
                        skipped.fetch_add(1, Ordering::Relaxed);
                    } else {
                        exported_assets.fetch_add(1, Ordering::Relaxed);
                        exported_files.fetch_add(files_cnt, Ordering::Relaxed);
                        bytes_written.fetch_add(written, Ordering::Relaxed);
                    }
                }
                Err(err) => {
                    failed.fetch_add(1, Ordering::Relaxed);
                    if let Ok(mut list) = errors.lock() {
                        if list.len() < 50 {
                            list.push(format!("{}: {err}", asset.stem));
                        }
                    }
                }
            }

            let c = completed.fetch_add(1, Ordering::Relaxed) + 1;
            on_progress(ExportProgress {
                completed: c,
                total,
                skipped: skipped.load(Ordering::Relaxed),
                failed: failed.load(Ordering::Relaxed),
                current_file: asset.stem.clone(),
                bytes_written: bytes_written.load(Ordering::Relaxed),
                done: false,
                cancelled: cancel_flag.load(Ordering::Relaxed),
            });
        })
    });

    let was_cancelled = cancel_flag.load(Ordering::Relaxed);
    let summary = ExportSummary {
        exported_assets: exported_assets.load(Ordering::Relaxed),
        exported_files: exported_files.load(Ordering::Relaxed),
        skipped_assets: skipped.load(Ordering::Relaxed),
        failed_assets: failed.load(Ordering::Relaxed),
        bytes_written: bytes_written.load(Ordering::Relaxed),
        elapsed_ms: start.elapsed().as_millis() as u64,
        cancelled: was_cancelled,
        target_dir: config.target_dir.clone(),
        errors: errors.into_inner().unwrap_or_default(),
    };

    on_progress(ExportProgress {
        completed: completed.load(Ordering::Relaxed),
        total,
        skipped: summary.skipped_assets,
        failed: summary.failed_assets,
        current_file: String::new(),
        bytes_written: summary.bytes_written,
        done: true,
        cancelled: was_cancelled,
    });

    Ok(summary)
}

fn export_single_asset(
    asset: &MediaAsset,
    target_root: &Path,
    config: &ExportConfig,
    db: &Database,
    moves: &Mutex<std::collections::HashSet<String>>,
    originals: &std::collections::HashSet<String>,
    cancel: &AtomicBool,
) -> Result<(usize, u64), String> {
    let cancelled = || cancel.load(Ordering::Relaxed);
    let io = Request::new(Priority::Background, &cancelled);
    let mut dest_dir = match config.organization {
        FolderOrganization::Flat => target_root.to_path_buf(),
        FolderOrganization::ByDateYmd => target_root.join(&asset.date_group),
        FolderOrganization::ByYearAndDate => {
            let year = asset.date_group.get(0..4).unwrap_or("Unknown");
            target_root.join(year).join(&asset.date_group)
        }
    };

    if asset.kind == AssetKind::Video && config.videos_in_subfolder {
        dest_dir = dest_dir.join("Videos");
    }

    fs::create_dir_all(&dest_dir)
        .map_err(|e| format!("创建子目录失败 {}: {e}", dest_dir.display()))?;

    // Photo modes
    let mut copy_paths: Vec<&str> = Vec::new();
    let mut emit_adjusted_jpg = false;

    if asset.kind == AssetKind::Video {
        copy_paths.extend(asset.video_path.as_deref());
        if config.include_sidecar_xml {
            copy_paths.extend(asset.sidecar_xml.as_deref());
        }
    } else {
        match config.mode {
            ExportMode::RawAndJpg => {
                if let Some(p) = asset.raw_path.as_deref() {
                    copy_paths.push(p);
                }
                if let Some(p) = asset.jpg_path.as_deref() {
                    copy_paths.push(p);
                }
                if let Some(p) = asset.hif_path.as_deref() {
                    copy_paths.push(p);
                }
            }
            ExportMode::RawOnly => {
                if let Some(p) = asset.raw_path.as_deref() {
                    copy_paths.push(p);
                } else if let Some(p) = asset.jpg_path.as_deref().or(asset.hif_path.as_deref()) {
                    // Fallback if asset has no RAW
                    copy_paths.push(p);
                }
            }
            ExportMode::JpgOnly => {
                if let Some(p) = asset.jpg_path.as_deref().or(asset.hif_path.as_deref()) {
                    copy_paths.push(p);
                } else if asset.raw_path.is_some() {
                    // RAW-only asset when exporting JPG only -> render full JPG
                    emit_adjusted_jpg = true;
                }
            }
            ExportMode::AdjustedJpg => {
                emit_adjusted_jpg = true;
            }
            ExportMode::RawAndAdjustedJpg => {
                if let Some(p) = asset.raw_path.as_deref() {
                    copy_paths.push(p);
                }
                emit_adjusted_jpg = true;
            }
        }
    }
    let expected = copy_paths.len() + usize::from(emit_adjusted_jpg);
    let mut pending = Vec::with_capacity(expected);
    for src in copy_paths {
        let source = Path::new(src);
        if config.move_originals {
            let _permit = io.acquire(source).map_err(err)?;
            if !local_move_allowed(source)? {
                return Err("存储卡或非本地原片仅支持复制".into());
            }
        }
        let name = source
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or("无效文件名")?;
        let candidate = dest_dir.join(format!("{}{name}", config.filename_prefix));
        if matches!(config.conflict_policy, ConflictPolicy::SkipExisting) && candidate.exists() {
            continue;
        }
        let mut tmp = tempfile::NamedTempFile::new_in(&dest_dir).map_err(err)?;
        match read_export_chunks(source, &io, |bytes| io.write(&dest_dir, &mut tmp, bytes)) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::Interrupted && cancelled() => {
                return Ok((0, 0))
            }
            Err(error) => return Err(err(error)),
        }
        pending.push((tmp, candidate, Some(source)));
    }
    if emit_adjusted_jpg {
        let candidate = dest_dir.join(format!("{}{}.jpg", config.filename_prefix, asset.stem));
        if !matches!(config.conflict_policy, ConflictPolicy::SkipExisting) || !candidate.exists() {
            let data = render_adjusted_jpeg(
                asset,
                asset.edit_recipe.as_ref(),
                config.jpeg_quality,
                config.max_long_edge,
                &io,
            )?;
            let mut tmp = tempfile::NamedTempFile::new_in(&dest_dir).map_err(err)?;
            io.write(&dest_dir, tmp.as_file_mut(), &data).map_err(err)?;
            pending.push((tmp, candidate, None));
        }
    }
    if cancel.load(Ordering::Relaxed) {
        return Ok((0, 0));
    }
    let mut committed = Vec::new();
    let mut bytes = 0;
    // Serialize the commit step for destructive moves, not decoding or copying.
    let mut protected = if config.move_originals {
        Some(moves.lock().map_err(|e| e.to_string())?)
    } else {
        None
    };
    for (mut tmp, candidate, source) in pending {
        loop {
            let Some(dst) = resolve_conflict_path(candidate.clone(), config.conflict_policy) else {
                break;
            };
            if protected
                .as_ref()
                .is_some_and(|set| set.contains(&dst.to_string_lossy().to_lowercase()))
            {
                return Err("多个移动任务的目标文件相同".into());
            }
            if dst.exists()
                && originals.contains(
                    &fs::canonicalize(&dst)
                        .map_err(err)?
                        .to_string_lossy()
                        .to_lowercase(),
                )
            {
                return Err("目标文件是本批次的原片".into());
            }
            if dst.exists()
                && [
                    asset.raw_path.as_deref(),
                    asset.jpg_path.as_deref(),
                    asset.hif_path.as_deref(),
                    asset.video_path.as_deref(),
                    asset.sidecar_xml.as_deref(),
                ]
                .into_iter()
                .flatten()
                .any(|p| same_file::is_same_file(p, &dst).unwrap_or(false))
            {
                return Err("目标文件与原片相同".into());
            }
            if config.move_originals {
                tmp.as_file().sync_all().map_err(err)?;
            }
            let result = if matches!(config.conflict_policy, ConflictPolicy::Overwrite) {
                tmp.persist(&dst)
            } else {
                tmp.persist_noclobber(&dst)
            };
            match result {
                Ok(file) => {
                    let src_for_time = source.or_else(|| {
                        asset
                            .jpg_path
                            .as_deref()
                            .or(asset.raw_path.as_deref())
                            .or(asset.hif_path.as_deref())
                            .or(asset.video_path.as_deref())
                            .map(Path::new)
                    });
                    sync_open_file_mtime(&file, src_for_time, &asset.captured_at);
                    if let Some(set) = protected.as_mut() {
                        set.insert(dst.to_string_lossy().to_lowercase());
                    }
                    bytes += file.metadata().map_err(err)?.len();
                    committed.push((source, dst));
                    break;
                }
                Err(e)
                    if e.error.kind() == std::io::ErrorKind::AlreadyExists
                        && matches!(config.conflict_policy, ConflictPolicy::AutoRename) =>
                {
                    tmp = e.file;
                }
                Err(e)
                    if e.error.kind() == std::io::ErrorKind::AlreadyExists
                        && matches!(config.conflict_policy, ConflictPolicy::SkipExisting) =>
                {
                    break
                }
                Err(e) => return Err(e.to_string()),
            }
        }
    }
    if config.move_originals {
        for (source, dst) in &committed {
            if let Some(p) = source {
                if digest(p, &io)? != digest(dst, &io)? {
                    return Err("校验失败，保留原片".into());
                }
            }
        }
    }
    if !committed.is_empty() {
        let outputs = committed.iter().map(|(source, dst)| {
            (
                source
                    .and_then(Path::to_str)
                    .or(asset.primary_preview_source())
                    .unwrap_or(""),
                dst.as_path(),
            )
        });
        db.record_outputs(&asset.fingerprint, &format!("{:?}", config.mode), outputs)?;
    }
    if config.move_originals && expected == committed.len() && !cancel.load(Ordering::Relaxed) {
        for (source, _) in &committed {
            if let Some(p) = source {
                fs::remove_file(p).map_err(err)?;
            }
        }
    }
    let mut exported_file_count = committed.len();
    if config.include_xmp_sidecar
        && !committed.is_empty()
        && asset.kind != AssetKind::Video
        && asset_has_xmp_metadata(asset)
    {
        // Place `.xmp` right alongside the first exported photo with matching stem
        if let Some((_, first_dst)) = committed.first() {
            let xmp_dst = first_dst.with_extension("xmp");
            if let Ok(xmp_bytes) = write_xmp_sidecar(&xmp_dst, asset) {
                bytes += xmp_bytes;
                exported_file_count += 1;
            }
        }
    }
    Ok((exported_file_count, bytes))
}
fn err(e: std::io::Error) -> String {
    e.to_string()
}
const EXPORT_CHUNK: usize = 4 * 1024 * 1024;

/// Keeps the source handle and offset across yields. The sink can block without
/// retaining a slot on the source drive.
fn read_export_chunks(
    path: &Path,
    request: &Request<'_>,
    mut consume: impl FnMut(&[u8]) -> io::Result<()>,
) -> io::Result<()> {
    let _turn = request.begin_export(path)?;
    let mut permit = request.acquire(path)?;
    let mut reader = permit.meter(fs::File::open(path)?);
    let mut buffer = vec![0; EXPORT_CHUNK];

    loop {
        let mut filled = 0;
        let mut eof = false;
        while filled < buffer.len() {
            request.check()?;
            let read = reader.read(&mut buffer[filled..])?;
            if read == 0 {
                eof = true;
                break;
            }
            filled += read;
        }
        reader.flush_metrics();
        if !eof {
            permit.count_export_yield();
        }
        drop(permit);
        if filled > 0 {
            consume(&buffer[..filled])?;
        }
        if eof {
            return Ok(());
        }
        permit = request.acquire(path)?;
    }
}

fn digest(path: &Path, request: &Request<'_>) -> Result<blake3::Hash, String> {
    let mut hash = blake3::Hasher::new();
    read_export_chunks(path, request, |bytes| {
        hash.update(bytes);
        Ok(())
    })
    .map_err(err)?;
    Ok(hash.finalize())
}

fn local_move_allowed(p: &Path) -> Result<bool, String> {
    let p = p.canonicalize().map_err(err)?;
    if p.ancestors().any(|a| {
        a.file_name()
            .is_some_and(|s| s.eq_ignore_ascii_case("DCIM") || s.eq_ignore_ascii_case("M4ROOT"))
    }) {
        return Ok(false);
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let root = p.ancestors().last().ok_or("无法确定源卷")?;
        let wide: Vec<_> = root.as_os_str().encode_wide().chain([0]).collect();
        Ok(unsafe {
            windows_sys::Win32::Storage::FileSystem::GetDriveTypeW(wide.as_ptr())
        } == 3
            && !root.join("DCIM").is_dir())
    }
    #[cfg(not(windows))]
    {
        Ok(false)
    }
}
fn resolve_conflict_path(candidate: PathBuf, policy: ConflictPolicy) -> Option<PathBuf> {
    if !candidate.exists() {
        return Some(candidate);
    }
    match policy {
        ConflictPolicy::SkipExisting => None,
        ConflictPolicy::Overwrite => Some(candidate),
        ConflictPolicy::AutoRename => {
            let parent = candidate.parent()?;
            let stem = candidate.file_stem()?.to_string_lossy();
            let ext = candidate
                .extension()
                .map(|e| format!(".{}", e.to_string_lossy()))
                .unwrap_or_default();
            for i in 1..10_000u32 {
                let next = parent.join(format!("{stem}_{i}{ext}"));
                if !next.exists() {
                    return Some(next);
                }
            }
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ExifSummary, PickFlag};

    #[test]
    fn chunked_copy_stops_before_next_read_and_preserves_checksum() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("original");
        let bytes = vec![0x7b; EXPORT_CHUNK + 1024];
        fs::write(&source, &bytes).unwrap();
        let cancelled = AtomicBool::new(false);
        let request = Request::new(Priority::Background, &|| false);
        let mut copied = Vec::new();
        read_export_chunks(&source, &request, |part| {
            copied.extend_from_slice(part);
            Ok(())
        })
        .unwrap();
        assert_eq!(copied, bytes);
        assert_eq!(digest(&source, &request).unwrap(), blake3::hash(&bytes));

        let check = || cancelled.load(Ordering::Relaxed);
        let request = Request::new(Priority::Background, &check);
        let mut received = 0;
        let outcome = read_export_chunks(&source, &request, |part| {
            received += part.len();
            cancelled.store(true, Ordering::Relaxed);
            Ok(())
        });
        assert_eq!(outcome.unwrap_err().kind(), io::ErrorKind::Interrupted);
        assert_eq!(received, EXPORT_CHUNK);
        assert_eq!(fs::read(source).unwrap(), bytes);
    }

    #[test]
    fn batch_exports_by_date_and_skips_duplicates() {
        let root = std::env::temp_dir().join(format!(
            "photoview_export_test_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let src_dir = root.join("src");
        let dst_dir = root.join("dst");
        fs::create_dir_all(&src_dir).unwrap();

        let arw = src_dir.join("DSC09999.ARW");
        let jpg = src_dir.join("DSC09999.JPG");
        fs::write(&arw, vec![1u8; 500]).unwrap();
        fs::write(&jpg, vec![2u8; 250]).unwrap();

        let db = Database::open(&root.join("db.sqlite")).unwrap();
        let asset = MediaAsset {
            id: "id1".into(),
            fingerprint: "fp1".into(),
            stem: "DSC09999".into(),
            folder: src_dir.to_string_lossy().into(),
            kind: AssetKind::PairedRawJpg,
            raw_path: Some(arw.to_string_lossy().into()),
            jpg_path: Some(jpg.to_string_lossy().into()),
            hif_path: None,
            video_path: None,
            sidecar_xml: None,
            raw_size_bytes: 500,
            jpg_size_bytes: 250,
            total_size_bytes: 750,
            captured_at: "2026-11-29T10:00:00".into(),
            date_group: "2026-11-29".into(),
            exif: ExifSummary::default(),
            flag: PickFlag::Picked,
            rating: 5,
            color_label: crate::models::ColorLabel::None,
            edit_recipe: None,
            exported_before: false,
            offline: false,
        };

        let cfg = ExportConfig {
            asset_ids: vec!["id1".into()],
            target_dir: dst_dir.to_string_lossy().into(),
            mode: ExportMode::RawAndJpg,
            organization: FolderOrganization::ByDateYmd,
            conflict_policy: ConflictPolicy::SkipExisting,
            skip_previously_exported: true,
            include_videos: true,
            videos_in_subfolder: true,
            include_sidecar_xml: false,
            include_xmp_sidecar: false,
            filename_prefix: "SONY_".into(),
            move_originals: false,
            jpeg_quality: 92,
            max_long_edge: None,
        };

        let summary = run_batch_export(
            vec![asset.clone()],
            &cfg,
            &db,
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();

        assert_eq!(summary.exported_assets, 1);
        assert_eq!(summary.exported_files, 2);
        assert!(dst_dir
            .join("2026-11-29")
            .join("SONY_DSC09999.ARW")
            .exists());
        assert!(dst_dir
            .join("2026-11-29")
            .join("SONY_DSC09999.JPG")
            .exists());
        assert!(db.has_exported("fp1").unwrap());

        // A failed paired render must leave the staged RAW and the original untouched.
        let mut failed_cfg = cfg.clone();
        failed_cfg.target_dir = dst_dir.join("failure").to_string_lossy().into();
        failed_cfg.move_originals = true;
        failed_cfg.mode = ExportMode::RawAndAdjustedJpg;
        assert_eq!(
            run_batch_export(
                vec![asset.clone()],
                &failed_cfg,
                &db,
                Arc::new(AtomicBool::new(false)),
                |_| {}
            )
            .unwrap()
            .failed_assets,
            1
        );
        assert!(arw.exists());
        assert!(!Path::new(&failed_cfg.target_dir)
            .join("2026-11-29/SONY_DSC09999.ARW")
            .exists());

        let card = src_dir.join("DCIM/100MSDCF");
        fs::create_dir_all(&card).unwrap();
        let protected = card.join("A.ARW");
        fs::write(&protected, b"original").unwrap();
        assert!(!local_move_allowed(&protected).unwrap());

        let mut second = asset.clone();
        let second_dir = src_dir.join("another");
        fs::create_dir(&second_dir).unwrap();
        let second_raw = second_dir.join("DSC09999.ARW");
        fs::write(&second_raw, b"other").unwrap();
        second.raw_path = Some(second_raw.to_string_lossy().into());
        second.fingerprint = "different".into();
        let mut collisions = cfg.clone();
        collisions.mode = ExportMode::RawOnly;
        collisions.organization = FolderOrganization::Flat;
        collisions.target_dir = dst_dir.join("conflicts").to_string_lossy().into();
        collisions.conflict_policy = ConflictPolicy::AutoRename;
        let result = run_batch_export(
            vec![asset.clone(), second],
            &collisions,
            &db,
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
        assert_eq!(result.exported_files, 2);
        let mut sizes = fs::read_dir(&collisions.target_dir)
            .unwrap()
            .map(|p| p.unwrap().metadata().unwrap().len())
            .collect::<Vec<_>>();
        sizes.sort();
        assert_eq!(sizes, [5, 500]);

        #[cfg(windows)]
        {
            let movable = src_dir.join("move-me.arw");
            fs::write(&movable, b"verified").unwrap();
            let mut move_asset = asset.clone();
            move_asset.raw_path = Some(movable.to_string_lossy().into());
            let mut move_cfg = collisions.clone();
            move_cfg.move_originals = true;
            move_cfg.target_dir = dst_dir.join("moves").to_string_lossy().into();
            let summary = run_batch_export(
                vec![move_asset],
                &move_cfg,
                &db,
                Arc::new(AtomicBool::new(false)),
                |_| {},
            )
            .unwrap();
            assert_eq!(summary.failed_assets, 0, "{:?}", summary.errors);
            assert!(!movable.exists());
            assert_eq!(
                fs::read(dst_dir.join("moves/SONY_move-me.arw")).unwrap(),
                b"verified"
            );
        }

        // Second run with exported_before = true should skip cleanly
        let mut asset2 = asset;
        asset2.exported_before = true;
        let summary2 = run_batch_export(
            vec![asset2],
            &cfg,
            &db,
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
        assert_eq!(summary2.skipped_assets, 1);
        assert_eq!(summary2.exported_assets, 0);

        drop(db);
        let _ = fs::remove_dir_all(root);
    }
}
