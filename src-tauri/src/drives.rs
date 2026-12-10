use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::io_scheduler::{scheduler, Priority, Request};
use std::path::Path;

use crate::models::DriveInfo;
use crate::paths::AppPaths;
use crate::storage_device::{self, HardwareKind};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveRound {
    epoch: u64,
    drives: Vec<DriveInfo>,
}

#[derive(Clone, Serialize)]
struct DriveProbed {
    epoch: u64,
    drive: DriveInfo,
}

#[derive(Default)]
struct Probes {
    round: Mutex<ProbeState>,
    changed: Condvar,
}

#[derive(Default)]
struct ProbeState {
    epoch: u64,
    in_flight: HashMap<String, ProbeResult>,
}

type ProbeResult = Arc<Mutex<Option<(Instant, DriveInfo)>>>;

pub fn list_drives(app: AppHandle, paths: Arc<AppPaths>) -> DriveRound {
    static PROBES: OnceLock<Probes> = OnceLock::new();
    let probes = PROBES.get_or_init(Probes::default);
    let drives = list_drives_fast();
    let mut round = probes.round.lock().unwrap();
    round.epoch += 1;
    let epoch = round.epoch;
    let mut pending = Vec::with_capacity(drives.len());
    for drive in &drives {
        let result = round
            .in_flight
            .entry(drive.mount_path.clone())
            .or_insert_with(|| {
                let result = ProbeResult::default();
                let worker = result.clone();
                let drive = drive.clone();
                let paths = Arc::clone(&paths);
                std::thread::spawn(move || {
                    let path = drive.mount_path.clone();
                    let detail = probe_drive(drive, &paths);
                    let mut round = probes.round.lock().unwrap();
                    *worker.lock().unwrap() = Some((Instant::now(), detail));
                    round.in_flight.remove(&path);
                    probes.changed.notify_all();
                });
                result
            });
        pending.push((drive.clone(), result.clone()));
    }
    probes.changed.notify_all();
    drop(round);
    std::thread::spawn(move || emit_probe_results(app, probes, epoch, pending));
    DriveRound { epoch, drives }
}

fn emit_probe_results(
    app: AppHandle,
    probes: &Probes,
    epoch: u64,
    mut pending: Vec<(DriveInfo, ProbeResult)>,
) {
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        let round = probes.round.lock().unwrap();
        if round.epoch != epoch {
            return;
        }

        let mut ready = Vec::new();
        let expired = Instant::now() >= deadline;
        pending.retain(|(base, result)| {
            let detail = result.lock().unwrap().clone();
            if let Some((finished, drive)) = detail {
                ready.push((finished, drive));
                false
            } else if expired {
                let mut drive = base.clone();
                drive.probing = false;
                drive.probe_timed_out = true;
                ready.push((deadline, drive));
                false
            } else {
                true
            }
        });

        if ready.is_empty() && !pending.is_empty() {
            let _wake = probes
                .changed
                .wait_timeout(round, deadline.saturating_duration_since(Instant::now()))
                .unwrap();
            continue;
        }

        drop(round);
        ready.sort_by_key(|(finished, _)| *finished);
        for (_, drive) in ready {
            let _ = app.emit("drive-probed", DriveProbed { epoch, drive });
        }
        if pending.is_empty() {
            let _ = app.emit("drives-probed-complete", epoch);
            return;
        }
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

    let has_sony_meta =
        root.join("AVF_INFO").is_dir() || root.join("PRIVATE").join("SONY").is_dir();
    let is_sony_card = has_msdcf || has_sony_video || has_sony_meta;
    (is_sony_card, has_dcim, has_sony_video)
}

#[cfg(not(windows))]
fn list_drives_fast() -> Vec<DriveInfo> {
    crate::platform::list_drives_unix()
}

#[cfg(windows)]
fn list_drives_fast() -> Vec<DriveInfo> {
    use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives};

    let mask = unsafe { GetLogicalDrives() };
    (0..26u8)
        .filter(|i| mask & (1 << i) != 0)
        .map(|i| {
            let letter = format!("{}:", char::from(b'A' + i));
            let mount_path = format!("{letter}\\");
            let wide: Vec<_> = mount_path.encode_utf16().chain([0]).collect();
            let (drive_type, label) = match unsafe { GetDriveTypeW(wide.as_ptr()) } {
                2 => ("removable", "存储卡"),
                3 => ("fixed", "本地磁盘"),
                4 => ("network", "网络磁盘"),
                5 => ("other", "光驱"),
                _ => ("other", "磁盘"),
            };
            DriveInfo {
                letter,
                mount_path,
                label: label.into(),
                drive_type: drive_type.into(),
                probing: true,
                probe_timed_out: false,
                is_removable: drive_type == "removable",
                is_sony_card: false,
                has_dcim: false,
                has_sony_video: false,
                total_bytes: 0,
                free_bytes: 0,
                hardware_kind: None,
                bus_type: String::new(),
                physical_key: String::new(),
                can_eject: false,
                eject_block_reason: None,
            }
        })
        .collect()
}

#[cfg(not(windows))]
fn probe_drive(mut drive: DriveInfo, _paths: &AppPaths) -> DriveInfo {
    drive.probing = false;
    drive
}

#[cfg(windows)]
fn probe_drive(mut drive: DriveInfo, paths: &AppPaths) -> DriveInfo {
    use windows_sys::Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, GetVolumeInformationW};
    let root = Path::new(&drive.mount_path);
    let io = Request::new(Priority::Background, &|| false);
    let Ok(permit) = io.acquire(root) else {
        return drive;
    };
    drive.probing = false;
    let wide: Vec<_> = drive.mount_path.encode_utf16().chain([0]).collect();
    let mut label = [0u16; 261];
    let volume_present = unsafe {
        GetVolumeInformationW(
            wide.as_ptr(),
            label.as_mut_ptr(),
            label.len() as u32,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            0,
        )
    } != 0;
    if !volume_present {
        return drive;
    }
    let end = label
        .iter()
        .position(|&value| value == 0)
        .unwrap_or(label.len());
    let vol_label = String::from_utf16_lossy(&label[..end]);
    let has_custom_label = !vol_label.trim().is_empty();
    if has_custom_label {
        drive.label = vol_label.trim().to_owned();
    }

    unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut drive.free_bytes,
            &mut drive.total_bytes,
            std::ptr::null_mut(),
        );
    }
    (drive.is_sony_card, drive.has_dcim, drive.has_sony_video) = probe_sony_card_structure(root);

    let hw = storage_device::probe_detail(&drive.mount_path);
    drive.hardware_kind = Some(hw.hardware_kind);
    drive.bus_type = hw.bus_type;
    drive.physical_key = hw.physical_key;
    if !has_custom_label {
        match (hw.hardware_kind, drive.bus_type.as_str()) {
            (HardwareKind::Cfexpress, _) => drive.label = "CF / CFexpress".into(),
            (HardwareKind::PortableSsd, _) => drive.label = "移动固态硬盘".into(),
            (HardwareKind::Hdd, "USB") => drive.label = "移动硬盘".into(),
            (HardwareKind::SdCard, _) => drive.label = "存储卡".into(),
            _ => {}
        }
    }
    (drive.can_eject, drive.eject_block_reason) =
        crate::eject::evaluate_drive_ejectability(&drive, paths);

    drop(permit);
    scheduler().set_constrained(root, drive.is_sony_card);
    drive
}
