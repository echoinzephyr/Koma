use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::drives::probe_camera_card_structure;
use crate::models::MediaAsset;
use crate::platform::move_file_to_trash;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashAssetsResult {
    pub trashed_assets: usize,
    pub trashed_files: usize,
    pub failed_assets: usize,
    pub removed_ids: Vec<String>,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameAssetsResult {
    pub renamed_assets: usize,
    pub renamed_files: usize,
    pub skipped_assets: usize,
    pub errors: Vec<String>,
}

/// Checks if a file lives on a camera memory card (Sony structure or DCIM card root)
/// to enforce Koma's read-only camera card invariant.
pub fn is_on_camera_card(path: &Path) -> bool {
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    for ancestor in canonical.ancestors() {
        if ancestor.parent().is_none() {
            let probe = probe_camera_card_structure(ancestor);
            if probe.is_camera_card() {
                return true;
            }
            // Also block destructive mutations on removable DCIM cards
            if probe.has_dcim {
                let norm = crate::io_scheduler::normalize_mount_key(&ancestor.to_string_lossy());
                let probe = crate::storage_device::probe_detail(&norm);
                if probe.drive_type == "removable" {
                    return true;
                }
            }
        }
    }
    false
}

/// Collects all on-disk files belonging to a grouped MediaAsset (including sibling `.xmp`).
/// Deduplicates using `same_file::is_same_file` so case-insensitive filesystems (Windows/macOS)
/// never collect `.xmp` and `.XMP` twice.
pub fn collect_asset_files(asset: &MediaAsset) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = Vec::new();
    let mut push_unique = |pb: PathBuf| {
        if !pb.is_file() {
            return;
        }
        let already = files
            .iter()
            .any(|existing| same_file::is_same_file(existing, &pb).unwrap_or(existing == &pb));
        if !already {
            files.push(pb);
        }
    };

    for p in [
        asset.raw_path.as_deref(),
        asset.jpg_path.as_deref(),
        asset.hif_path.as_deref(),
        asset.video_path.as_deref(),
        asset.sidecar_xml.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        push_unique(PathBuf::from(p));
    }

    // Include sibling `.xmp` sidecar if present
    let folder = Path::new(&asset.folder);
    for candidate in [
        folder.join(format!("{}.xmp", asset.stem)),
        folder.join(format!("{}.XMP", asset.stem)),
    ] {
        push_unique(candidate);
    }
    files
}

/// Moves local assets safely to the OS Recycle Bin / Trash.
/// Refuses to delete files on camera memory cards.
pub fn trash_local_assets(assets: &[MediaAsset]) -> Result<TrashAssetsResult, String> {
    let mut trashed_assets = 0usize;
    let mut trashed_files = 0usize;
    let mut failed_assets = 0usize;
    let mut removed_ids = Vec::new();
    let mut errors = Vec::new();

    for asset in assets {
        let files = collect_asset_files(asset);
        if files.is_empty() {
            continue;
        }
        if files.iter().any(|p| is_on_camera_card(p)) {
            failed_assets += 1;
            errors.push(format!("{}: 禁止删除相机存储卡上的原片", asset.stem));
            continue;
        }

        let mut asset_ok = true;
        let mut moved_here = 0usize;
        for file in &files {
            match move_file_to_trash(file) {
                Ok(()) => moved_here += 1,
                Err(e) => {
                    asset_ok = false;
                    errors.push(format!("{}: {e}", asset.stem));
                }
            }
        }
        trashed_files += moved_here;
        if asset_ok {
            trashed_assets += 1;
            removed_ids.push(asset.id.clone());
        } else {
            failed_assets += 1;
        }
    }

    Ok(TrashAssetsResult {
        trashed_assets,
        trashed_files,
        failed_assets,
        removed_ids,
        errors,
    })
}

/// Renders a sanitized batch rename stem from a pattern with `{date}`, `{stem}`, `{camera}`, `{seq}`.
pub fn render_rename_stem(pattern: &str, asset: &MediaAsset, seq: usize) -> Result<String, String> {
    let camera_clean = asset
        .exif
        .camera_model
        .as_deref()
        .unwrap_or("Camera")
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect::<String>();
    let camera_clean = camera_clean.trim_matches('_');
    let camera_clean = if camera_clean.is_empty() {
        "Camera"
    } else {
        camera_clean
    };

    let raw = pattern
        .replace("{date}", &asset.date_group)
        .replace("{stem}", &asset.stem)
        .replace("{camera}", camera_clean)
        .replace("{seq}", &format!("{seq:04}"));

    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        || trimmed == "."
        || trimmed == ".."
    {
        return Err(format!("无效的重命名模板结果: {trimmed}"));
    }
    Ok(trimmed.to_string())
}

/// Batch renames local assets (preserving all paired extensions RAW + JPG + HIF + XML + XMP).
/// Refuses to mutate files on camera memory cards or overwrite existing colliding files.
pub fn batch_rename_local_assets(
    assets: &[MediaAsset],
    pattern: &str,
    start_index: usize,
) -> Result<RenameAssetsResult, String> {
    if pattern.trim().is_empty() {
        return Err("重命名模板不能为空".into());
    }

    let mut renamed_assets = 0usize;
    let mut renamed_files = 0usize;
    let mut skipped_assets = 0usize;
    let mut errors = Vec::new();
    let mut planned_targets: HashSet<String> = HashSet::new();

    for (idx, asset) in assets.iter().enumerate() {
        let files = collect_asset_files(asset);
        if files.is_empty() {
            skipped_assets += 1;
            continue;
        }
        if files.iter().any(|p| is_on_camera_card(p)) {
            errors.push(format!("{}: 禁止重命名相机存储卡上的原片", asset.stem));
            skipped_assets += 1;
            continue;
        }

        let new_stem = match render_rename_stem(pattern, asset, start_index + idx) {
            Ok(s) => s,
            Err(e) => {
                errors.push(e);
                skipped_assets += 1;
                continue;
            }
        };
        if new_stem.eq_ignore_ascii_case(&asset.stem) {
            skipped_assets += 1;
            continue;
        }

        let mut pairs: Vec<(PathBuf, PathBuf)> = Vec::new();
        let mut conflict = None;
        for src in &files {
            let Some(parent) = src.parent() else {
                continue;
            };
            let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("");
            let is_sony_xml = ext.eq_ignore_ascii_case("xml")
                && src
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .is_some_and(|s| s.to_ascii_lowercase().ends_with("m01"));
            let dst_name = if is_sony_xml {
                format!("{new_stem}M01.{ext}")
            } else if ext.is_empty() {
                new_stem.clone()
            } else {
                format!("{new_stem}.{ext}")
            };
            let dst = parent.join(dst_name);
            let key = dst.to_string_lossy().to_ascii_lowercase();
            if dst.exists() || planned_targets.contains(&key) {
                conflict = Some(format!("目标文件已存在: {}", dst.display()));
                break;
            }
            pairs.push((src.clone(), dst));
        }

        if let Some(reason) = conflict {
            errors.push(format!("{}: {reason}", asset.stem));
            skipped_assets += 1;
            continue;
        }

        let mut done_pairs: Vec<(PathBuf, PathBuf)> = Vec::new();
        let mut rename_err = None;
        for (src, dst) in &pairs {
            if let Err(e) = fs::rename(src, dst) {
                rename_err = Some(format!("重命名 {} 失败: {e}", src.display()));
                break;
            }
            planned_targets.insert(dst.to_string_lossy().to_ascii_lowercase());
            done_pairs.push((src.clone(), dst.clone()));
        }

        if let Some(err) = rename_err {
            // Roll back partial group rename on error
            for (src, dst) in done_pairs.into_iter().rev() {
                let _ = fs::rename(dst, src);
            }
            errors.push(format!("{}: {err}", asset.stem));
            skipped_assets += 1;
        } else {
            renamed_assets += 1;
            renamed_files += done_pairs.len();
        }
    }

    Ok(RenameAssetsResult {
        renamed_assets,
        renamed_files,
        skipped_assets,
        errors,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AssetKind, ExifSummary, PickFlag};

    fn dummy_asset(dir: &Path, stem: &str) -> MediaAsset {
        let raw = dir.join(format!("{stem}.ARW"));
        let jpg = dir.join(format!("{stem}.JPG"));
        let xmp = dir.join(format!("{stem}.xmp"));
        fs::write(&raw, b"raw").unwrap();
        fs::write(&jpg, b"jpg").unwrap();
        fs::write(&xmp, b"<xmp/>").unwrap();
        MediaAsset {
            id: stem.into(),
            fingerprint: format!("fp_{stem}"),
            stem: stem.into(),
            folder: dir.to_string_lossy().to_string(),
            kind: AssetKind::PairedRawJpg,
            raw_path: Some(raw.to_string_lossy().to_string()),
            jpg_path: Some(jpg.to_string_lossy().to_string()),
            hif_path: None,
            video_path: None,
            sidecar_xml: None,
            raw_size_bytes: 3,
            jpg_size_bytes: 3,
            total_size_bytes: 6,
            captured_at: "2026-12-06T10:00:00".into(),
            date_group: "2026-12-06".into(),
            exif: ExifSummary {
                camera_model: Some("ILCE-7M4".into()),
                ..Default::default()
            },
            flag: PickFlag::None,
            rating: 0,
            color_label: crate::models::ColorLabel::None,
            edit_recipe: None,
            exported_before: false,
            offline: false,
        }
    }

    #[test]
    fn batch_rename_keeps_raw_jpg_and_xmp_paired_and_rejects_invalid_patterns() {
        let dir = tempfile::tempdir().unwrap();
        let a1 = dummy_asset(dir.path(), "DSC00001");
        let a2 = dummy_asset(dir.path(), "DSC00002");

        assert!(render_rename_stem("bad/name", &a1, 1).is_err());

        let res = batch_rename_local_assets(&[a1, a2], "{date}_{camera}_{seq}", 1).unwrap();
        assert_eq!(res.renamed_assets, 2);
        assert_eq!(res.renamed_files, 6);
        assert!(res.errors.is_empty());
        assert!(dir.path().join("2026-12-06_ILCE-7M4_0001.ARW").is_file());
        assert!(dir.path().join("2026-12-06_ILCE-7M4_0001.JPG").is_file());
        assert!(dir.path().join("2026-12-06_ILCE-7M4_0001.xmp").is_file());
        assert!(dir.path().join("2026-12-06_ILCE-7M4_0002.ARW").is_file());
    }
}
