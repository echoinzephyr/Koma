use std::path::Path;

use crate::models::DriveInfo;

/// Detects mounted drives on Windows and identifies Sony SD/CFexpress cards
/// by probing DCIM/*MSDCF and PRIVATE/M4ROOT/CLIP markers.
pub fn list_drives() -> Vec<DriveInfo> {
    #[cfg(windows)]
    {
        list_drives_windows()
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

pub fn probe_sony_card_structure(root: &Path) -> (bool, bool, bool) {
    let dcim = root.join("DCIM");
    let has_dcim = dcim.is_dir();
    let has_sony_video = root.join("PRIVATE").join("M4ROOT").join("CLIP").is_dir();

    let mut has_msdcf = false;
    if has_dcim {
        if let Ok(entries) = std::fs::read_dir(&dcim) {
            for entry in entries.flatten() {
                if let Some(name) = entry.file_name().to_str() {
                    let upper = name.to_ascii_uppercase();
                    if upper.ends_with("MSDCF") || upper.ends_with("SONY") {
                        has_msdcf = true;
                        break;
                    }
                }
            }
        }
    }

    let has_sony_meta = root.join("AVF_INFO").is_dir() || root.join("PRIVATE").join("SONY").is_dir();
    let is_sony_card = has_msdcf || has_sony_video || has_sony_meta;
    (is_sony_card, has_dcim, has_sony_video)
}

#[cfg(windows)]
fn list_drives_windows() -> Vec<DriveInfo> {
    use windows_sys::Win32::Storage::FileSystem::{
        GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW,
    };

    const DRIVE_REMOVABLE: u32 = 2;
    const DRIVE_FIXED: u32 = 3;
    const DRIVE_REMOTE: u32 = 4;

    let mask = unsafe { GetLogicalDrives() };
    let mut drives = Vec::new();

    for i in 0..26u8 {
        if (mask & (1 << i)) == 0 {
            continue;
        }
        let letter_char = (b'A' + i) as char;
        let mount_path = format!("{letter_char}:\\");
        let wide_root: Vec<u16> = mount_path.encode_utf16().chain(std::iter::once(0)).collect();

        let dtype = unsafe { GetDriveTypeW(wide_root.as_ptr()) };
        if dtype != DRIVE_REMOVABLE && dtype != DRIVE_FIXED && dtype != DRIVE_REMOTE {
            continue;
        }

        let is_removable = dtype == DRIVE_REMOVABLE;
        let drive_type = match dtype {
            DRIVE_REMOVABLE => "removable",
            DRIVE_FIXED => "fixed",
            DRIVE_REMOTE => "network",
            _ => "other",
        }
        .to_string();

        // Volume label
        let mut vol_buf = [0u16; 261];
        let mut fs_buf = [0u16; 261];
        let mut serial = 0u32;
        let mut max_comp = 0u32;
        let mut flags = 0u32;
        let ok_vol = unsafe {
            GetVolumeInformationW(
                wide_root.as_ptr(),
                vol_buf.as_mut_ptr(),
                vol_buf.len() as u32,
                &mut serial,
                &mut max_comp,
                &mut flags,
                fs_buf.as_mut_ptr(),
                fs_buf.len() as u32,
            )
        };

        // Skip empty card reader slots where volume info fails on removable drives
        if ok_vol == 0 && is_removable {
            continue;
        }

        let label = if ok_vol != 0 {
            let end = vol_buf.iter().position(|&c| c == 0).unwrap_or(0);
            let s = String::from_utf16_lossy(&vol_buf[..end]).trim().to_string();
            if s.is_empty() {
                if is_removable {
                    "存储卡".to_string()
                } else {
                    "本地磁盘".to_string()
                }
            } else {
                s
            }
        } else {
            "本地磁盘".to_string()
        };

        // Disk capacity
        let mut free_avail = 0u64;
        let mut total_bytes = 0u64;
        let mut total_free = 0u64;
        unsafe {
            GetDiskFreeSpaceExW(
                wide_root.as_ptr(),
                &mut free_avail,
                &mut total_bytes,
                &mut total_free,
            );
        }

        let (is_sony_card, has_dcim, has_sony_video) =
            probe_sony_card_structure(Path::new(&mount_path));

        drives.push(DriveInfo {
            letter: format!("{letter_char}:"),
            mount_path,
            label,
            drive_type,
            is_removable,
            is_sony_card,
            has_dcim,
            has_sony_video,
            total_bytes,
            free_bytes: free_avail,
        });
    }

    // Priority: Sony cards first -> other removable/DCIM cards -> fixed drives
    drives.sort_by(|a, b| {
        let rank = |d: &DriveInfo| -> u8 {
            if d.is_sony_card {
                0
            } else if d.is_removable || d.has_dcim {
                1
            } else {
                2
            }
        };
        rank(a).cmp(&rank(b)).then_with(|| a.letter.cmp(&b.letter))
    });

    drives
}
