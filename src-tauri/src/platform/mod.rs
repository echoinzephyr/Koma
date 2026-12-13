use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(not(windows))]
use crate::models::{DetectedEditor, DriveInfo};

/// Reveals a file or directory in the operating system's native file manager.
pub fn reveal_in_file_manager(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err(format!("文件不存在: {}", path.display()));
    }

    #[cfg(windows)]
    {
        if path.is_dir() {
            Command::new("explorer.exe")
                .arg(path)
                .spawn()
                .map_err(|e| format!("无法打开资源管理器: {e}"))?;
        } else {
            Command::new("explorer.exe")
                .arg(format!("/select,{}", path.display()))
                .spawn()
                .map_err(|e| format!("无法定位文件: {e}"))?;
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("open");
        if path.is_file() {
            cmd.arg("-R");
        }
        cmd.arg(path)
            .spawn()
            .map_err(|e| format!("无法在 Finder 中打开: {e}"))?;
        Ok(())
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let target = if path.is_dir() {
            path
        } else {
            path.parent().unwrap_or(path)
        };
        Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("无法打开文件管理器: {e}"))?;
        Ok(())
    }
}

/// Opens a file with the operating system's default associated application safely
/// (uses native Win32 ShellExecuteW on Windows, never `cmd /C start` shell invocation).
pub fn open_with_default_app(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err(format!("文件不存在: {}", path.display()));
    }

    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let op: Vec<u16> = "open\0".encode_utf16().collect();
        let mut target: Vec<u16> = path.as_os_str().encode_wide().collect();
        target.push(0);
        let rc = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                op.as_ptr(),
                target.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        if (rc as isize) <= 32 {
            return Err(format!(
                "调用默认程序打开失败 (code={}): {}",
                rc as isize,
                path.display()
            ));
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("无法打开文件: {e}"))?;
        Ok(())
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("无法打开文件: {e}"))?;
        Ok(())
    }
}

/// Moves a local file to the operating system Recycle Bin / Trash.
/// Callers must verify the file is NOT on a camera memory card before invoking this.
pub fn move_file_to_trash(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }

    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::UI::Shell::{
            SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT,
            FO_DELETE, SHFILEOPSTRUCTW,
        };

        let abs = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        let raw = abs.to_string_lossy();
        let clean = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
        let mut wide: Vec<u16> = std::ffi::OsStr::new(clean).encode_wide().collect();
        wide.push(0);
        wide.push(0); // SHFileOperationW requires double-null terminated list

        let mut op = SHFILEOPSTRUCTW {
            hwnd: std::ptr::null_mut(),
            wFunc: FO_DELETE,
            pFrom: wide.as_ptr(),
            pTo: std::ptr::null(),
            fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI) as u16,
            fAnyOperationsAborted: 0,
            hNameMappings: std::ptr::null_mut(),
            lpszProgressTitle: std::ptr::null(),
        };

        let code = unsafe { SHFileOperationW(&mut op) };
        if code != 0 || op.fAnyOperationsAborted != 0 {
            return Err(format!(
                "移入回收站失败 (code={code}): {}",
                path.display()
            ));
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .ok_or_else(|| "无法定位用户主目录".to_string())?;
        let trash_dir = home.join(".Trash");
        std::fs::create_dir_all(&trash_dir).map_err(|e| e.to_string())?;
        let dst = unique_trash_target(&trash_dir, path);
        std::fs::rename(path, &dst).map_err(|e| format!("移入废纸篓失败: {e}"))?;
        Ok(())
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let trash_base = std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|p| !p.as_os_str().is_empty())
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
            .ok_or_else(|| "无法定位 XDG Trash 目录".to_string())?
            .join("Trash");
        let files_dir = trash_base.join("files");
        let info_dir = trash_base.join("info");
        std::fs::create_dir_all(&files_dir).map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&info_dir).map_err(|e| e.to_string())?;
        let dst = unique_trash_target(&files_dir, path);
        let dst_name = dst
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or_else(|| "无效文件名".to_string())?;
        let info_path = info_dir.join(format!("{dst_name}.trashinfo"));
        let abs = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        let encoded_path = percent_encoding::utf8_percent_encode(
            &abs.to_string_lossy(),
            percent_encoding::CONTROLS,
        );
        let now = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S");
        let info_body = format!("[Trash Info]\nPath={encoded_path}\nDeletionDate={now}\n");
        std::fs::write(&info_path, info_body).map_err(|e| format!("写入 Trash 信息失败: {e}"))?;
        std::fs::rename(path, &dst).map_err(|e| {
            let _ = std::fs::remove_file(&info_path);
            format!("移入回收站失败: {e}")
        })?;
        Ok(())
    }
}

#[cfg(unix)]
fn unique_trash_target(trash_dir: &Path, src: &Path) -> PathBuf {
    let name = src
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let first = trash_dir.join(name);
    if !first.exists() {
        return first;
    }
    let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
    let ext = src.extension().and_then(|s| s.to_str()).unwrap_or("");
    for idx in 1..10_000 {
        let candidate = if ext.is_empty() {
            trash_dir.join(format!("{stem}_{idx}"))
        } else {
            trash_dir.join(format!("{stem}_{idx}.{ext}"))
        };
        if !candidate.exists() {
            return candidate;
        }
    }
    trash_dir.join(format!(
        "{stem}_{}",
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
    ))
}

/// Cross-platform external editor discovery for non-Windows OSes.
/// Windows discovery continues to inspect registry/Program Files/PATH in `commands.rs`.
#[cfg(not(windows))]
pub fn detect_external_editors_unix() -> Vec<DetectedEditor> {
    let mut found: Vec<DetectedEditor> = Vec::new();
    let mut push = |label: &str, candidate: PathBuf| {
        if candidate.exists() {
            let s = candidate.to_string_lossy().to_string();
            if !found.iter().any(|e| e.path == s) {
                found.push(DetectedEditor {
                    name: label.to_string(),
                    path: s,
                });
            }
        }
    };

    #[cfg(target_os = "macos")]
    {
        let apps = [
            ("/Applications/PhotoCraft.app", "PhotoCraft"),
            ("/Applications/Adobe Lightroom Classic/Adobe Lightroom Classic.app", "Adobe Lightroom Classic"),
            ("/Applications/Adobe Photoshop 2025/Adobe Photoshop 2025.app", "Adobe Photoshop"),
            ("/Applications/Capture One.app", "Capture One"),
            ("/Applications/darktable.app", "darktable"),
            ("/Applications/RawTherapee.app", "RawTherapee"),
            ("/Applications/Affinity Photo 2.app", "Affinity Photo 2"),
            ("/Applications/GIMP.app", "GIMP"),
        ];
        for (p, label) in apps {
            push(label, PathBuf::from(p));
        }
    }

    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for (bin, label) in [
                ("photocraft", "PhotoCraft"),
                ("darktable", "darktable"),
                ("rawtherapee", "RawTherapee"),
                ("ART", "ART"),
                ("gimp", "GIMP"),
                ("digikam", "digiKam"),
                ("krita", "Krita"),
            ] {
                push(label, dir.join(bin));
            }
        }
    }

    found
}

/// Cross-platform removable/mounted volume discovery for macOS and Linux.
#[cfg(not(windows))]
pub fn list_drives_unix() -> Vec<DriveInfo> {
    let mut roots: Vec<PathBuf> = Vec::new();

    #[cfg(target_os = "macos")]
    {
        roots.push(PathBuf::from("/Volumes"));
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Ok(user) = std::env::var("USER") {
            roots.push(PathBuf::from("/media").join(&user));
            roots.push(PathBuf::from("/run/media").join(&user));
        }
        roots.push(PathBuf::from("/mnt"));
    }

    let mut drives = Vec::new();
    for parent in roots {
        let Ok(entries) = std::fs::read_dir(&parent) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || name == "Macintosh HD" {
                continue;
            }
            let probe = crate::drives::probe_camera_card_structure(&path);
            let mount_path = path.to_string_lossy().to_string();
            drives.push(DriveInfo {
                letter: name.clone(),
                mount_path: mount_path.clone(),
                label: name,
                drive_type: "removable".into(),
                probing: false,
                probe_timed_out: false,
                is_removable: true,
                is_sony_card: probe.is_sony_card(),
                camera_brand: probe.brand_id.clone(),
                camera_badge: probe.brand_badge.clone(),
                card_badge_label: probe.card_badge_label(None),
                has_dcim: probe.has_dcim,
                has_sony_video: probe.has_sony_video,
                total_bytes: 0,
                free_bytes: 0,
                hardware_kind: None,
                bus_type: "USB".into(),
                physical_key: mount_path,
                can_eject: false,
                eject_block_reason: None,
            });
        }
    }
    drives
}

/// Parses an optional startup folder or file path passed on the command line (e.g. "Open With").
pub fn parse_startup_target<I, S>(args: I) -> Option<(PathBuf, Option<String>)>
where
    I: IntoIterator<Item = S>,
    S: Into<std::ffi::OsString>,
{
    for raw in args.into_iter().skip(1) {
        let os: std::ffi::OsString = raw.into();
        let s = os.to_string_lossy();
        if s.starts_with('-') || s.trim().is_empty() {
            continue;
        }
        let path = PathBuf::from(&os);
        if path.is_dir() {
            return Some((path, None));
        }
        if path.is_file() {
            let parent = path.parent()?.to_path_buf();
            let stem = path
                .file_stem()
                .and_then(|st| st.to_str())
                .map(|st| st.to_string());
            return Some((parent, stem));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_startup_cli_folder_and_single_file_targets() {
        let dir = tempfile::tempdir().unwrap();
        let img = dir.path().join("DSC04200.ARW");
        std::fs::write(&img, b"raw").unwrap();

        let (folder, stem) =
            parse_startup_target(["koma.exe", dir.path().to_str().unwrap()]).unwrap();
        assert_eq!(folder, dir.path());
        assert_eq!(stem, None);

        let (folder2, stem2) =
            parse_startup_target(["koma.exe", "--flag", img.to_str().unwrap()]).unwrap();
        assert_eq!(folder2, dir.path());
        assert_eq!(stem2.as_deref(), Some("DSC04200"));

        assert!(parse_startup_target(["koma.exe", "--only-flag"]).is_none());
    }
}
