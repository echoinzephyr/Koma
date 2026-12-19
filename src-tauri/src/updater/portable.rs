use super::*;

// Only files owned by the portable distribution may be replaced. Other files
// (especially the live data directory) are never extracted from the archive.
fn managed(name: &str) -> bool {
    matches!(
        name,
        "koma.exe"
            | "koma-mcp.exe"
            | "LICENSE"
            | "README.md"
            | "README.zh-CN.md"
            | "THIRD-PARTY-STUDIO.txt"
            | "CAMERA-ASSET-CREDITS.txt"
            | "src-tauri/icons/128x128@2x.png"
    ) || (name.starts_with("docs/")
        && name.ends_with(".webp")
        && name[5..]
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)))
}

fn safe_parent(root: &Path, relative: &str) -> Result<()> {
    let mut path = root.to_path_buf();
    for dir in Path::new(relative).parent().unwrap().iter() {
        path.push(dir);
        if let Ok(meta) = fs::symlink_metadata(&path) {
            if !meta.is_dir() || meta.is_symlink() {
                return Err("便携更新目录无效".into());
            }
        } else {
            fs::create_dir(&path).map_err(io)?;
        }
    }
    Ok(())
}

fn replace(root: &Path, stage: &Path, backup: &Path, files: &[String]) -> Result<()> {
    let mut changed: Vec<&str> = Vec::new();
    let result = (|| {
        for name in files {
            safe_parent(root, name)?;
            safe_parent(backup, name)?;
            let dst = root.join(name);
            if let Ok(meta) = fs::symlink_metadata(&dst) {
                if !meta.is_file() {
                    return Err(format!("无法替换 {name}"));
                }
                fs::rename(&dst, backup.join(name)).map_err(io)?;
            }
            changed.push(name);
            fs::rename(stage.join(name), dst).map_err(io)?;
        }
        Ok(())
    })();
    if result.is_err() {
        let mut failed = false;
        for name in changed.into_iter().rev() {
            let dst = root.join(name);
            if backup.join(name).exists() {
                failed |= fs::rename(backup.join(name), dst).is_err();
            } else if dst.is_file() {
                failed |= fs::remove_file(dst).is_err();
            }
        }
        if failed {
            return Err(format!("恢复未完成，备份位于 {}", backup.display()));
        }
    }
    result
}

#[cfg(windows)]
pub(super) fn install(root: &Path, package: File, version: &str) -> Result<()> {
    let stage = tempfile::Builder::new()
        .prefix(".koma-stage-")
        .tempdir_in(root)
        .map_err(io)?;
    let mut archive = zip::ZipArchive::new(package).map_err(|e| e.to_string())?;
    let mut files = Vec::new();
    let mut remaining = 512 * 1024 * 1024u64;
    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = file.name().replace('\\', "/");
        if !managed(&name) {
            continue;
        }
        if file.is_symlink() || file.size() > remaining || files.contains(&name) {
            return Err("无效的便携更新包".into());
        }
        safe_parent(stage.path(), &name)?;
        let mut out = File::create_new(stage.path().join(&name)).map_err(io)?;
        let bytes = std::io::copy(&mut (&mut file).take(remaining + 1), &mut out).map_err(io)?;
        if bytes != file.size() {
            return Err("解压长度异常".into());
        }
        remaining -= bytes;
        out.sync_all().map_err(io)?;
        files.push(name);
    }
    for name in ["koma.exe", "koma-mcp.exe"] {
        if !stage.path().join(name).is_file() {
            return Err(format!("更新包缺少 {name}"));
        }
    }
    files.sort_by_key(|name| name == "koma.exe");
    let backup = tempfile::Builder::new()
        .prefix(".koma-previous-")
        .tempdir_in(root)
        .map_err(io)?;
    write_json(backup.path(), "installed.json", &version)?;
    let backup = backup.keep();
    replace(root, stage.path(), &backup, &files)
}

#[cfg(windows)]
pub(super) fn cleanup() {
    if installed() != Kind::Portable {
        return;
    }
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Some(root) = exe.parent() else {
        return;
    };
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for item in entries.flatten() {
        if item
            .file_name()
            .to_string_lossy()
            .starts_with(".koma-previous-")
            && item.file_type().is_ok_and(|t| t.is_dir())
            && read_json::<String>(&item.path().join("installed.json")).as_deref() == Ok(CURRENT)
        {
            let _ = fs::remove_dir_all(item.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn failed_replacement_restores_old_files() {
        let dir = tempfile::tempdir().unwrap();
        let stage = tempfile::tempdir().unwrap();
        let backup = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("koma.exe"), "old").unwrap();
        fs::write(stage.path().join("koma.exe"), "new").unwrap();
        assert!(replace(
            dir.path(),
            stage.path(),
            backup.path(),
            &["koma.exe".into(), "missing".into()]
        )
        .is_err());
        assert_eq!(fs::read(dir.path().join("koma.exe")).unwrap(), b"old");
        for path in [
            "../koma.exe",
            "data/db",
            "portable.flag",
            "docs/../evil.webp",
            "C:/evil",
            "custom.txt",
        ] {
            assert!(!managed(path));
        }
    }
}
