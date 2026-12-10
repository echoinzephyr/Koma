use std::collections::BTreeMap;
use std::path::Path;

use crate::io_scheduler::normalize_mount_key;
use crate::models::{DriveInfo, EjectBlocker, EjectDriveResult};
use crate::paths::AppPaths;
use crate::storage_device::{self, HardwareKind};

#[derive(Debug, Clone)]
pub struct ProtectedMount {
    pub mount: String,
    pub reason: String,
}

pub fn collect_protected_mounts(paths: &AppPaths) -> Vec<ProtectedMount> {
    let mut out = Vec::new();
    let mut push = |raw: String, reason: &str| {
        let norm = normalize_mount_key(&raw);
        if !norm.is_empty() && norm != "unknown" {
            out.push(ProtectedMount {
                mount: norm,
                reason: reason.to_string(),
            });
        }
    };

    if let Ok(sys_drive) = std::env::var("SystemDrive") {
        push(sys_drive, "Windows 系统盘不可弹出");
    } else if cfg!(windows) {
        push("C:\\".to_string(), "Windows 系统盘不可弹出");
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(m) = storage_device::mount(&exe).or_else(|| mount_prefix_from_path(&exe)) {
            push(m, "当前为 Koma 程序所在盘，不可弹出");
        }
    }
    if let Some(m) =
        storage_device::mount(&paths.data_root).or_else(|| mount_prefix_from_path(&paths.data_root))
    {
        push(m, "当前为 Koma 数据目录所在盘，不可弹出");
    }
    let cache_root = paths.cache_root();
    if let Some(m) =
        storage_device::mount(&cache_root).or_else(|| mount_prefix_from_path(&cache_root))
    {
        push(
            m,
            "当前为 Koma 图片缓存目录所在盘，请先在设置中修改缓存路径后再弹出",
        );
    }
    out
}

fn mount_prefix_from_path(path: &Path) -> Option<String> {
    let norm = normalize_mount_key(&path.to_string_lossy());
    (!norm.is_empty() && norm != "unknown").then_some(norm)
}

/// Evaluates whether a set of sibling mounts on the same physical device may be safely ejected.
/// Returns `Ok(())` if allowed, or `Err(reason)` when blocked by safety guardrails.
pub fn check_eject_guardrails(
    mounts: &[String],
    is_external: bool,
    protected: &[ProtectedMount],
) -> Result<(), String> {
    if !is_external {
        return Err("该磁盘为内置本地硬盘或网络驱动器，不支持安全弹出".into());
    }
    for mount in mounts {
        let norm = normalize_mount_key(mount);
        if let Some(hit) = protected
            .iter()
            .find(|p| p.mount.eq_ignore_ascii_case(&norm))
        {
            return Err(hit.reason.clone());
        }
    }
    Ok(())
}

/// Evaluates ejectability metadata for a single `DriveInfo` during drive probing.
pub fn evaluate_drive_ejectability(
    drive: &DriveInfo,
    paths: &AppPaths,
) -> (bool, Option<String>) {
    let hw = drive.hardware_kind.unwrap_or(HardwareKind::Unknown);
    let external =
        storage_device::is_external_ejectable_probe(&drive.drive_type, &drive.bus_type, hw);
    if !external {
        return (false, None);
    }
    let protected = collect_protected_mounts(paths);
    let sibling_mounts = storage_device::same_physical_mounts(&drive.mount_path);
    match check_eject_guardrails(&sibling_mounts, true, &protected) {
        Ok(()) => (true, None),
        Err(reason) => (false, Some(reason)),
    }
}

/// Ensures the Koma process's current working directory is not pointing at any mount
/// being ejected (Windows file dialogs can implicitly move process CWD onto opened drives).
pub fn ensure_cwd_off_mounts(mounts: &[String], fallback_dir: &Path) {
    let Ok(cwd) = std::env::current_dir() else {
        return;
    };
    let cwd_str = cwd.to_string_lossy();
    if path_matches_mounts(&cwd_str, mounts) {
        let _ = std::env::set_current_dir(fallback_dir);
    }
}

pub fn path_matches_mounts(path: &str, mounts: &[String]) -> bool {
    let cleaned = path
        .trim()
        .trim_start_matches(r"\\?\")
        .replace('/', "\\")
        .to_ascii_uppercase();
    mounts.iter().any(|mount| {
        let norm = normalize_mount_key(mount).to_ascii_uppercase();
        if norm.is_empty() || norm == "UNKNOWN" {
            return false;
        }
        let bare = norm.trim_end_matches('\\');
        cleaned == bare || cleaned.starts_with(&norm)
    })
}

pub fn is_protected_system_process_name(name: &str) -> bool {
    matches!(
        name.trim().to_ascii_lowercase().as_str(),
        "system"
            | "idle"
            | "explorer.exe"
            | "dwm.exe"
            | "csrss.exe"
            | "winlogon.exe"
            | "wininit.exe"
            | "lsass.exe"
            | "services.exe"
            | "svchost.exe"
            | "smss.exe"
            | "sihost.exe"
            | "shellexperiencehost.exe"
            | "startmenuexperiencehost.exe"
            | "searchindexer.exe"
            | "searchhost.exe"
            | "taskmgr.exe"
            | "koma.exe"
            | "koma-mcp.exe"
    )
}

pub fn format_pnp_veto(veto_type: i32, veto_name: &str) -> String {
    let name = veto_name.trim();
    let suffix = if name.is_empty() {
        String::new()
    } else {
        format!("（{name}）")
    };
    match veto_type {
        // PNP_VetoOutstandingOpen = 5
        5 => format!("设备仍有未关闭的文件句柄{suffix}"),
        // PNP_VetoPendingClose = 2
        2 => format!("有程序正在关闭该设备上的文件，请稍候重试{suffix}"),
        // PNP_VetoWindowsApp = 3
        3 => format!("有桌面应用程序正在占用该设备{suffix}"),
        // PNP_VetoWindowsService = 4
        4 => format!("有 Windows 系统服务正在访问该设备{suffix}"),
        // PNP_VetoInsufficientRights = 12
        12 => format!("权限不足，无法安全移除该设备{suffix}"),
        // PNP_VetoDevice = 6 | PNP_VetoDriver = 7
        6 | 7 => format!("设备驱动或硬件正忙，暂无法卸载{suffix}"),
        // PNP_VetoNonDisableable = 10 | PNP_VetoLegacyDevice = 1 | PNP_VetoLegacyDriver = 11
        1 | 10 | 11 => format!("该设备不支持由当前方式热移除{suffix}"),
        _ => format!("设备当前正被其他程序或系统服务占用{suffix}"),
    }
}

pub fn mount_letter(mount: &str) -> String {
    let norm = normalize_mount_key(mount);
    norm.trim_end_matches('\\').to_string()
}

pub fn eject_volume(mount_path: &str, paths: &AppPaths) -> Result<EjectDriveResult, String> {
    #[cfg(windows)]
    {
        windows::eject_volume_windows(mount_path, paths)
    }
    #[cfg(not(windows))]
    {
        let _ = (mount_path, paths);
        Err("安全弹出功能仅支持 Windows 系统".into())
    }
}

pub fn close_explorer_windows_for_mounts(mounts: &[String]) -> Result<usize, String> {
    #[cfg(windows)]
    {
        windows::close_explorer_windows_windows(mounts)
    }
    #[cfg(not(windows))]
    {
        let _ = mounts;
        Ok(0)
    }
}

pub fn request_close_process_gently(pid: u32) -> Result<bool, String> {
    #[cfg(windows)]
    {
        windows::request_close_process_gently_windows(pid)
    }
    #[cfg(not(windows))]
    {
        let _ = pid;
        Err("温和关闭占用程序仅支持 Windows 系统".into())
    }
}

#[cfg(windows)]
mod windows {
    use super::*;
    use std::ffi::c_void;
    use std::mem;
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    use std::ptr;
    use std::thread;
    use std::time::Duration;

    use windows_sys::Wdk::System::SystemInformation::NtQuerySystemInformation;
    use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{
        CM_Get_DevNode_Registry_PropertyW, CM_Get_Parent, CM_Request_Device_EjectW,
        SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInterfaces, SetupDiGetClassDevsW,
        SetupDiGetDeviceInterfaceDetailW, CM_DEVCAP_EJECTSUPPORTED, CM_DEVCAP_REMOVABLE,
        CM_DRP_CAPABILITIES, CR_SUCCESS, DIGCF_DEVICEINTERFACE, DIGCF_PRESENT,
        PNP_VetoTypeUnknown, SP_DEVICE_INTERFACE_DATA, SP_DEVICE_INTERFACE_DETAIL_DATA_W,
        SP_DEVINFO_DATA,
    };
    use windows_sys::Win32::Foundation::{
        CloseHandle, DuplicateHandle, BOOL, DUPLICATE_SAME_ACCESS, GENERIC_READ, GENERIC_WRITE,
        HANDLE, HWND, INVALID_HANDLE_VALUE, LPARAM,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, FlushFileBuffers, GetDriveTypeW, GetFileType, GetFinalPathNameByHandleW,
        GetVolumeInformationW, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
        FILE_TYPE_DISK, OPEN_EXISTING, VOLUME_NAME_DOS,
    };
    use windows_sys::Win32::System::Ioctl::{
        FSCTL_DISMOUNT_VOLUME, FSCTL_LOCK_VOLUME, GUID_DEVINTERFACE_DISK,
        IOCTL_STORAGE_EJECT_MEDIA, IOCTL_STORAGE_GET_DEVICE_NUMBER, IOCTL_STORAGE_MEDIA_REMOVAL,
        PREVENT_MEDIA_REMOVAL, STORAGE_DEVICE_NUMBER,
    };
    use windows_sys::Win32::System::Threading::{
        GetCurrentProcess, OpenProcess, QueryFullProcessImageNameW, PROCESS_DUP_HANDLE,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::System::IO::DeviceIoControl;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowThreadProcessId, IsWindowVisible, PostMessageW, WM_CLOSE,
    };

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const SYSTEM_EXTENDED_HANDLE_INFORMATION: i32 = 64;
    const STATUS_INFO_LENGTH_MISMATCH: i32 = 0xC000_0004_u32 as i32;

    struct Handle(HANDLE);
    impl Drop for Handle {
        fn drop(&mut self) {
            if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
                unsafe {
                    CloseHandle(self.0);
                }
            }
        }
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain([0]).collect()
    }

    fn utf16_nul(buf: &[u16]) -> String {
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..end])
    }

    fn open_volume(letter: &str, access: u32) -> Option<Handle> {
        let dev = format!(r"\\.\{}", letter.trim_end_matches('\\'));
        let h = unsafe {
            CreateFileW(
                wide(&dev).as_ptr(),
                access,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                ptr::null(),
                OPEN_EXISTING,
                0,
                ptr::null_mut(),
            )
        };
        (h != INVALID_HANDLE_VALUE).then_some(Handle(h))
    }

    fn is_volume_present(mount: &str) -> bool {
        let mut label = [0u16; 64];
        unsafe {
            GetVolumeInformationW(
                wide(mount).as_ptr(),
                label.as_mut_ptr(),
                label.len() as u32,
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null_mut(),
                0,
            ) != 0
        }
    }

    fn get_device_number(handle: &Handle) -> Option<(u32, u32)> {
        let mut sdn: STORAGE_DEVICE_NUMBER = unsafe { mem::zeroed() };
        let mut bytes = 0u32;
        let ok = unsafe {
            DeviceIoControl(
                handle.0,
                IOCTL_STORAGE_GET_DEVICE_NUMBER,
                ptr::null(),
                0,
                (&mut sdn as *mut STORAGE_DEVICE_NUMBER).cast(),
                mem::size_of::<STORAGE_DEVICE_NUMBER>() as u32,
                &mut bytes,
                ptr::null_mut(),
            ) != 0
        };
        ok.then_some((sdn.DeviceType, sdn.DeviceNumber))
    }

    enum MediaEjectOutcome {
        Ejected,
        LockedBusy,
        UnsupportedOrStillPresent,
    }

    /// Strategy A for removable card readers (SD/TF/CF/CFexpress):
    /// Lock -> Dismount -> Allow Removal -> Eject Media. Keeps multi-slot readers online.
    fn try_removable_media_eject(mount: &str) -> MediaEjectOutcome {
        let letter = mount_letter(mount);
        let Some(handle) = open_volume(&letter, GENERIC_READ | GENERIC_WRITE) else {
            return MediaEjectOutcome::UnsupportedOrStillPresent;
        };

        unsafe {
            FlushFileBuffers(handle.0);
        }

        let mut locked = false;
        let mut bytes = 0u32;
        for attempt in 0..6 {
            let ok = unsafe {
                DeviceIoControl(
                    handle.0,
                    FSCTL_LOCK_VOLUME,
                    ptr::null(),
                    0,
                    ptr::null_mut(),
                    0,
                    &mut bytes,
                    ptr::null_mut(),
                ) != 0
            };
            if ok {
                locked = true;
                break;
            }
            if attempt < 5 {
                thread::sleep(Duration::from_millis(120));
            }
        }
        if !locked {
            return MediaEjectOutcome::LockedBusy;
        }

        let _ = unsafe {
            DeviceIoControl(
                handle.0,
                FSCTL_DISMOUNT_VOLUME,
                ptr::null(),
                0,
                ptr::null_mut(),
                0,
                &mut bytes,
                ptr::null_mut(),
            )
        };

        let prevent = PREVENT_MEDIA_REMOVAL {
            PreventMediaRemoval: 0,
        };
        let _ = unsafe {
            DeviceIoControl(
                handle.0,
                IOCTL_STORAGE_MEDIA_REMOVAL,
                (&prevent as *const PREVENT_MEDIA_REMOVAL).cast(),
                mem::size_of::<PREVENT_MEDIA_REMOVAL>() as u32,
                ptr::null_mut(),
                0,
                &mut bytes,
                ptr::null_mut(),
            )
        };

        let ejected = unsafe {
            DeviceIoControl(
                handle.0,
                IOCTL_STORAGE_EJECT_MEDIA,
                ptr::null(),
                0,
                ptr::null_mut(),
                0,
                &mut bytes,
                ptr::null_mut(),
            ) != 0
        };

        drop(handle);

        if ejected {
            // Give Windows a brief moment to reflect media removal.
            for _ in 0..4 {
                if !is_volume_present(mount) {
                    return MediaEjectOutcome::Ejected;
                }
                thread::sleep(Duration::from_millis(80));
            }
        }
        MediaEjectOutcome::UnsupportedOrStillPresent
    }

    fn find_disk_devinst(device_type: u32, device_number: u32) -> Option<u32> {
        let info_set = unsafe {
            SetupDiGetClassDevsW(
                &GUID_DEVINTERFACE_DISK,
                ptr::null(),
                ptr::null_mut(),
                DIGCF_PRESENT | DIGCF_DEVICEINTERFACE,
            )
        };
        if info_set == 0 || info_set == INVALID_HANDLE_VALUE as isize {
            return None;
        }

        let mut matched = None;
        let mut index = 0u32;
        loop {
            let mut iface_data: SP_DEVICE_INTERFACE_DATA = unsafe { mem::zeroed() };
            iface_data.cbSize = mem::size_of::<SP_DEVICE_INTERFACE_DATA>() as u32;
            let ok = unsafe {
                SetupDiEnumDeviceInterfaces(
                    info_set,
                    ptr::null(),
                    &GUID_DEVINTERFACE_DISK,
                    index,
                    &mut iface_data,
                ) != 0
            };
            if !ok {
                break;
            }
            index += 1;

            let mut required_size = 0u32;
            unsafe {
                SetupDiGetDeviceInterfaceDetailW(
                    info_set,
                    &iface_data,
                    ptr::null_mut(),
                    0,
                    &mut required_size,
                    ptr::null_mut(),
                );
            }
            if required_size == 0 || required_size > 64 * 1024 {
                continue;
            }

            let mut buf = vec![0u8; required_size as usize];
            let detail_ptr = buf.as_mut_ptr().cast::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>();
            unsafe {
                (*detail_ptr).cbSize = mem::size_of::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>() as u32;
            }
            let mut dev_info: SP_DEVINFO_DATA = unsafe { mem::zeroed() };
            dev_info.cbSize = mem::size_of::<SP_DEVINFO_DATA>() as u32;

            let got = unsafe {
                SetupDiGetDeviceInterfaceDetailW(
                    info_set,
                    &iface_data,
                    detail_ptr,
                    required_size,
                    ptr::null_mut(),
                    &mut dev_info,
                ) != 0
            };
            if !got {
                continue;
            }

            // DevicePath is a null-terminated UTF-16 string starting at detail_ptr.DevicePath
            let path_ptr = unsafe { ptr::addr_of!((*detail_ptr).DevicePath).cast::<u16>() };
            let h = unsafe {
                CreateFileW(
                    path_ptr,
                    0,
                    FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                    ptr::null(),
                    OPEN_EXISTING,
                    0,
                    ptr::null_mut(),
                )
            };
            if h == INVALID_HANDLE_VALUE {
                continue;
            }
            let handle = Handle(h);
            if let Some((dt, dn)) = get_device_number(&handle) {
                if dt == device_type && dn == device_number {
                    matched = Some(dev_info.DevInst);
                    break;
                }
            }
        }

        unsafe {
            SetupDiDestroyDeviceInfoList(info_set);
        }
        matched
    }

    fn devinst_capabilities(devinst: u32) -> u32 {
        let mut caps = 0u32;
        let mut len = mem::size_of::<u32>() as u32;
        let mut reg_type = 0u32;
        let cr = unsafe {
            CM_Get_DevNode_Registry_PropertyW(
                devinst,
                CM_DRP_CAPABILITIES,
                &mut reg_type,
                (&mut caps as *mut u32).cast(),
                &mut len,
                0,
            )
        };
        if cr == CR_SUCCESS {
            caps
        } else {
            0
        }
    }

    /// Walks up at most 4 parent nodes from the disk DevInst to locate the nearest
    /// removable/ejectable PnP ancestor (e.g., USB Mass Storage / UASP enclosure or reader).
    fn find_ejectable_ancestor(disk_devinst: u32) -> u32 {
        let mut current = disk_devinst;
        for _ in 0..4 {
            let caps = devinst_capabilities(current);
            if (caps & (CM_DEVCAP_REMOVABLE | CM_DEVCAP_EJECTSUPPORTED)) != 0 {
                return current;
            }
            let mut parent = 0u32;
            let cr = unsafe { CM_Get_Parent(&mut parent, current, 0) };
            if cr != CR_SUCCESS || parent == 0 {
                break;
            }
            current = parent;
        }
        // Fallback: immediate parent of disk is commonly the USBSTOR/UASP node
        let mut parent = 0u32;
        if unsafe { CM_Get_Parent(&mut parent, disk_devinst, 0) } == CR_SUCCESS && parent != 0 {
            parent
        } else {
            disk_devinst
        }
    }

    fn flush_mounts(mounts: &[String]) {
        for mount in mounts {
            let letter = mount_letter(mount);
            if let Some(handle) = open_volume(&letter, GENERIC_READ | GENERIC_WRITE) {
                unsafe {
                    FlushFileBuffers(handle.0);
                }
            }
        }
    }

    fn try_pnp_eject(disk_devinst: u32) -> Result<(), (i32, String)> {
        let target_devinst = find_ejectable_ancestor(disk_devinst);
        let mut last_veto = (PNP_VetoTypeUnknown, String::new());
        for attempt in 0..3 {
            let mut veto_type = PNP_VetoTypeUnknown;
            let mut veto_name = [0u16; 260];
            let cr = unsafe {
                CM_Request_Device_EjectW(
                    target_devinst,
                    &mut veto_type,
                    veto_name.as_mut_ptr(),
                    veto_name.len() as u32,
                    0,
                )
            };
            if cr == CR_SUCCESS && veto_type == PNP_VetoTypeUnknown {
                return Ok(());
            }
            last_veto = (veto_type, utf16_nul(&veto_name));
            if attempt < 2 {
                thread::sleep(Duration::from_millis(160));
            }
        }
        Err(last_veto)
    }

    pub fn eject_volume_windows(
        mount_path: &str,
        paths: &AppPaths,
    ) -> Result<EjectDriveResult, String> {
        let norm_mount = normalize_mount_key(mount_path);
        if norm_mount.is_empty() || norm_mount == "unknown" {
            return Err("无效的磁盘路径".into());
        }
        let letter = mount_letter(&norm_mount);
        let probe = storage_device::probe_detail(&norm_mount);
        let external = storage_device::is_external_ejectable_probe(
            &probe.drive_type,
            &probe.bus_type,
            probe.hardware_kind,
        );
        let sibling_mounts = storage_device::same_physical_mounts(&norm_mount);
        let protected = collect_protected_mounts(paths);
        check_eject_guardrails(&sibling_mounts, external, &protected)?;

        // Ensure Koma's own CWD isn't sitting on the drive being ejected.
        ensure_cwd_off_mounts(&sibling_mounts, &paths.data_root);

        let ejected_letters: Vec<String> = sibling_mounts.iter().map(|m| mount_letter(m)).collect();
        let drive_type_code = unsafe { GetDriveTypeW(wide(&norm_mount).as_ptr()) };

        // Obtain device number BEFORE Strategy A potentially unmounts the volume.
        let dev_num = open_volume(&letter, 0).and_then(|h| get_device_number(&h));
        let disk_devinst = dev_num.and_then(|(dt, dn)| find_disk_devinst(dt, dn));

        let mut busy_reason: Option<String> = None;

        // Strategy A: Removable media (SD/TF/CF/CFexpress card readers)
        if drive_type_code == 2 {
            match try_removable_media_eject(&norm_mount) {
                MediaEjectOutcome::Ejected => {
                    return Ok(EjectDriveResult {
                        ejected: true,
                        letter: letter.clone(),
                        mount_path: norm_mount,
                        ejected_letters: vec![letter.clone()],
                        method: "mediaEject".into(),
                        message: format!("已安全弹出 {letter}，现在可以放心拔出存储卡"),
                        veto_reason: None,
                        blockers: Vec::new(),
                    });
                }
                MediaEjectOutcome::LockedBusy => {
                    busy_reason = Some(format!("卷 {letter} 正被其他程序锁定或打开"));
                }
                MediaEjectOutcome::UnsupportedOrStillPresent => {}
            }
        }

        // Strategy B: PnP CM_Request_Device_EjectW (USB/Thunderbolt Portable SSD & HDD, or Strategy A fallback)
        if busy_reason.is_none() {
            flush_mounts(&sibling_mounts);
            if let Some(devinst) = disk_devinst {
                match try_pnp_eject(devinst) {
                    Ok(()) => {
                        let summary = if ejected_letters.len() > 1 {
                            format!(
                                "已安全移除设备（{}），现在可以放心拔出",
                                ejected_letters.join("、")
                            )
                        } else {
                            format!("已安全弹出 {letter}，现在可以放心拔出")
                        };
                        return Ok(EjectDriveResult {
                            ejected: true,
                            letter,
                            mount_path: norm_mount,
                            ejected_letters,
                            method: "pnpEject".into(),
                            message: summary,
                            veto_reason: None,
                            blockers: Vec::new(),
                        });
                    }
                    Err((veto_type, veto_name)) => {
                        busy_reason = Some(format_pnp_veto(veto_type, &veto_name));
                    }
                }
            } else if !is_volume_present(&norm_mount) {
                return Ok(EjectDriveResult {
                    ejected: true,
                    letter: letter.clone(),
                    mount_path: norm_mount,
                    ejected_letters: vec![letter.clone()],
                    method: "mediaEject".into(),
                    message: format!("设备 {letter} 已卸载，现在可以放心拔出"),
                    veto_reason: None,
                    blockers: Vec::new(),
                });
            } else {
                busy_reason = Some("无法定位该外置设备的硬件节点，可能正被系统占用".into());
            }
        }

        // Eject was blocked -> run user-level handle & Explorer window diagnostics!
        let blockers = diagnose_volume_blockers(&sibling_mounts);
        let veto_reason = busy_reason.unwrap_or_else(|| "设备当前正被其他程序占用".into());
        let message = if blockers.is_empty() {
            format!("无法安全弹出 {letter}：{veto_reason}")
        } else {
            let names: Vec<&str> = blockers
                .iter()
                .take(3)
                .map(|b| b.process_name.as_str())
                .collect();
            format!(
                "无法安全弹出 {letter}，检测到 {} 等程序正在占用",
                names.join("、")
            )
        };

        Ok(EjectDriveResult {
            ejected: false,
            letter,
            mount_path: norm_mount,
            ejected_letters,
            method: "blocked".into(),
            message,
            veto_reason: Some(veto_reason),
            blockers,
        })
    }

    #[repr(C)]
    struct SystemHandleTableEntryInfoEx {
        object: *mut c_void,
        unique_process_id: usize,
        handle_value: usize,
        granted_access: u32,
        creator_back_trace_index: u16,
        object_type_index: u16,
        handle_attributes: u32,
        reserved: u32,
    }

    #[repr(C)]
    struct SystemHandleInformationEx {
        number_of_handles: usize,
        reserved: usize,
    }

    fn process_image_path(handle: HANDLE) -> Option<String> {
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = unsafe { QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut len) != 0 };
        if ok && len > 0 {
            Some(String::from_utf16_lossy(&buf[..len as usize]))
        } else {
            None
        }
    }

    fn process_has_visible_window(pid: u32) -> bool {
        struct Search {
            pid: u32,
            found: bool,
        }
        unsafe extern "system" fn callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let search = &mut *(lparam as *mut Search);
            if IsWindowVisible(hwnd) == 0 {
                return 1;
            }
            let mut win_pid = 0u32;
            GetWindowThreadProcessId(hwnd, &mut win_pid);
            if win_pid == search.pid {
                search.found = true;
                return 0;
            }
            1
        }
        let mut search = Search { pid, found: false };
        unsafe {
            EnumWindows(Some(callback), (&mut search as *mut Search) as LPARAM);
        }
        search.found
    }

    fn query_explorer_windows_windows(mounts: &[String]) -> Vec<String> {
        let joined = mounts.join(";");
        let script = r#"
$mounts = ($env:KOMA_EJECT_MOUNTS -split ';') | Where-Object { $_ } | ForEach-Object { $_.Trim().ToUpperInvariant() }
if (-not $mounts) { exit 0 }
$shell = New-Object -ComObject Shell.Application
foreach ($w in @($shell.Windows())) {
  try {
    $url = [string]$w.LocationURL
    if ($url -and $url.StartsWith('file:', [System.StringComparison]::OrdinalIgnoreCase)) {
      $local = ([Uri]::new($url)).LocalPath
      $upper = $local.ToUpperInvariant()
      foreach ($m in $mounts) {
        $bare = $m.TrimEnd('\')
        if ($upper -eq $bare -or $upper.StartsWith($m)) {
          Write-Output $local
          break
        }
      }
    }
  } catch {}
}
"#;
        let output = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                script,
            ])
            .env("KOMA_EJECT_MOUNTS", joined)
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        match output {
            Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout)
                .lines()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .collect(),
            _ => Vec::new(),
        }
    }

    pub fn close_explorer_windows_windows(mounts: &[String]) -> Result<usize, String> {
        let joined = mounts.join(";");
        let script = r#"
$mounts = ($env:KOMA_EJECT_MOUNTS -split ';') | Where-Object { $_ } | ForEach-Object { $_.Trim().ToUpperInvariant() }
$closed = 0
if ($mounts) {
  $shell = New-Object -ComObject Shell.Application
  foreach ($w in @($shell.Windows())) {
    try {
      $url = [string]$w.LocationURL
      if ($url -and $url.StartsWith('file:', [System.StringComparison]::OrdinalIgnoreCase)) {
        $local = ([Uri]::new($url)).LocalPath
        $upper = $local.ToUpperInvariant()
        foreach ($m in $mounts) {
          $bare = $m.TrimEnd('\')
          if ($upper -eq $bare -or $upper.StartsWith($m)) {
            $w.Quit()
            $closed++
            break
          }
        }
      }
    } catch {}
  }
}
Write-Output $closed
"#;
        let output = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                script,
            ])
            .env("KOMA_EJECT_MOUNTS", joined)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("无法关闭资源管理器窗口: {e}"))?;
        let text = String::from_utf8_lossy(&output.stdout);
        let count = text
            .lines()
            .rev()
            .find_map(|line| line.trim().parse::<usize>().ok())
            .unwrap_or(0);
        if count > 0 {
            thread::sleep(Duration::from_millis(220));
        }
        Ok(count)
    }

    /// Scans same-user process disk handles (deadlock-safe via FILE_TYPE_DISK guard) and
    /// open Explorer folder windows to report exactly which programs hold the target mounts.
    fn diagnose_volume_blockers(mounts: &[String]) -> Vec<EjectBlocker> {
        let mut blockers: BTreeMap<u32, EjectBlocker> = BTreeMap::new();
        let current_pid = std::process::id();

        // 1. Query open Explorer folder windows on target mounts
        let explorer_paths = query_explorer_windows_windows(mounts);
        let mut explorer_merged = false;

        // 2. Query system handle table (works without admin for all same-user processes)
        let mut size = 2usize * 1024 * 1024;
        let mut buffer = Vec::<u8>::new();
        let mut got_table = false;
        for _ in 0..5 {
            buffer.resize(size, 0);
            let mut needed = 0u32;
            let status = unsafe {
                NtQuerySystemInformation(
                    SYSTEM_EXTENDED_HANDLE_INFORMATION,
                    buffer.as_mut_ptr().cast(),
                    buffer.len() as u32,
                    &mut needed,
                )
            };
            if status >= 0 {
                got_table = true;
                break;
            }
            if status == STATUS_INFO_LENGTH_MISMATCH {
                size = (needed as usize).max(size * 2).min(128 * 1024 * 1024);
                continue;
            }
            break;
        }

        if got_table && buffer.len() >= mem::size_of::<SystemHandleInformationEx>() {
            let header = unsafe { &*(buffer.as_ptr().cast::<SystemHandleInformationEx>()) };
            let header_size = mem::size_of::<SystemHandleInformationEx>();
            let entry_size = mem::size_of::<SystemHandleTableEntryInfoEx>();
            let max_entries = (buffer.len().saturating_sub(header_size)) / entry_size;
            let count = header.number_of_handles.min(max_entries);

            // Group candidate handles by PID to open each process only once.
            let mut by_pid: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
            let entries_ptr = unsafe {
                buffer
                    .as_ptr()
                    .add(header_size)
                    .cast::<SystemHandleTableEntryInfoEx>()
            };
            for i in 0..count {
                let entry = unsafe { &*entries_ptr.add(i) };
                let pid = entry.unique_process_id as u32;
                if pid == 0 || pid == 4 || pid == current_pid {
                    continue;
                }
                by_pid.entry(pid).or_default().push(entry.handle_value);
            }

            let cur_proc = unsafe { GetCurrentProcess() };
            let mut path_buf = [0u16; 1024];

            for (pid, handles) in by_pid {
                let proc_h = unsafe {
                    OpenProcess(
                        PROCESS_DUP_HANDLE | PROCESS_QUERY_LIMITED_INFORMATION,
                        0,
                        pid,
                    )
                };
                if proc_h.is_null() {
                    continue;
                }
                let proc_handle = Handle(proc_h);
                let exe_path = process_image_path(proc_handle.0);
                let process_name = exe_path
                    .as_deref()
                    .and_then(|p| Path::new(p).file_name())
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| format!("PID {pid}"));
                let is_explorer = process_name.eq_ignore_ascii_case("explorer.exe");

                let mut matched_paths = Vec::new();
                for h_val in handles.into_iter().take(4096) {
                    let mut dup: HANDLE = ptr::null_mut();
                    let ok = unsafe {
                        DuplicateHandle(
                            proc_handle.0,
                            h_val as HANDLE,
                            cur_proc,
                            &mut dup,
                            0,
                            0,
                            DUPLICATE_SAME_ACCESS,
                        ) != 0
                    };
                    if !ok || dup.is_null() {
                        continue;
                    }
                    let dup_handle = Handle(dup);
                    // CRITICAL: Only inspect disk file handles so named pipes/sockets never block!
                    if unsafe { GetFileType(dup_handle.0) } != FILE_TYPE_DISK {
                        continue;
                    }
                    let len = unsafe {
                        GetFinalPathNameByHandleW(
                            dup_handle.0,
                            path_buf.as_mut_ptr(),
                            path_buf.len() as u32,
                            VOLUME_NAME_DOS,
                        )
                    };
                    if len == 0 || (len as usize) >= path_buf.len() {
                        continue;
                    }
                    let full = String::from_utf16_lossy(&path_buf[..len as usize]);
                    if path_matches_mounts(&full, mounts) {
                        let clean = full.trim_start_matches(r"\\?\").to_string();
                        if !matched_paths.contains(&clean) {
                            matched_paths.push(clean);
                            if matched_paths.len() >= 3 {
                                break;
                            }
                        }
                    }
                }

                if !matched_paths.is_empty() || (is_explorer && !explorer_paths.is_empty()) {
                    let win_count = if is_explorer {
                        explorer_merged = true;
                        for p in &explorer_paths {
                            if matched_paths.len() < 3 && !matched_paths.contains(p) {
                                matched_paths.push(p.clone());
                            }
                        }
                        explorer_paths.len()
                    } else {
                        0
                    };
                    let can_close_gently = !is_explorer
                        && !is_protected_system_process_name(&process_name)
                        && process_has_visible_window(pid);
                    blockers.insert(
                        pid,
                        EjectBlocker {
                            pid,
                            process_name,
                            exe_path,
                            sample_paths: matched_paths,
                            is_explorer,
                            explorer_window_count: win_count,
                            can_close_gently,
                        },
                    );
                }
            }
        }

        if !explorer_merged && !explorer_paths.is_empty() {
            blockers.insert(
                0,
                EjectBlocker {
                    pid: 0,
                    process_name: "explorer.exe".into(),
                    exe_path: None,
                    sample_paths: explorer_paths.iter().take(3).cloned().collect(),
                    is_explorer: true,
                    explorer_window_count: explorer_paths.len(),
                    can_close_gently: false,
                },
            );
        }

        let mut list: Vec<EjectBlocker> = blockers.into_values().collect();
        // Show Explorer windows first, then closable user apps, then others.
        list.sort_by_key(|b| (!b.is_explorer, !b.can_close_gently, b.process_name.clone()));
        list
    }

    pub fn request_close_process_gently_windows(pid: u32) -> Result<bool, String> {
        if pid == 0 || pid == 4 || pid == std::process::id() {
            return Err("不支持关闭系统核心或 Koma 自身进程".into());
        }
        let proc_h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if proc_h.is_null() {
            return Err("无法访问该进程（可能已退出或需要更高权限）".into());
        }
        let proc_handle = Handle(proc_h);
        if let Some(exe) = process_image_path(proc_handle.0) {
            if let Some(name) = Path::new(&exe).file_name().and_then(|n| n.to_str()) {
                if is_protected_system_process_name(name) {
                    return Err(format!("出于系统安全保护，不会自动关闭 {name}"));
                }
            }
        }
        drop(proc_handle);

        struct CloseCtx {
            pid: u32,
            posted: usize,
        }
        unsafe extern "system" fn callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let ctx = &mut *(lparam as *mut CloseCtx);
            if IsWindowVisible(hwnd) == 0 {
                return 1;
            }
            let mut win_pid = 0u32;
            GetWindowThreadProcessId(hwnd, &mut win_pid);
            if win_pid == ctx.pid {
                PostMessageW(hwnd, WM_CLOSE, 0, 0);
                ctx.posted += 1;
            }
            1
        }
        let mut ctx = CloseCtx { pid, posted: 0 };
        unsafe {
            EnumWindows(Some(callback), (&mut ctx as *mut CloseCtx) as LPARAM);
        }
        if ctx.posted > 0 {
            thread::sleep(Duration::from_millis(250));
        }
        Ok(ctx.posted > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guardrails_block_system_app_cache_and_internal_drives_and_allow_external() {
        let protected = vec![
            ProtectedMount {
                mount: "C:\\".into(),
                reason: "Windows 系统盘不可弹出".into(),
            },
            ProtectedMount {
                mount: "G:\\".into(),
                reason: "当前为 Koma 图片缓存目录所在盘".into(),
            },
        ];

        assert!(check_eject_guardrails(&["C:\\".into()], true, &protected).is_err());
        assert!(check_eject_guardrails(&["E:\\".into()], false, &protected).is_err());
        // Multi-partition portable disk where one sibling hosts cache must also be blocked!
        assert!(
            check_eject_guardrails(&["F:\\".into(), "G:\\".into()], true, &protected).is_err()
        );
        // Clean external card/drive passes
        assert!(check_eject_guardrails(&["E:\\".into()], true, &protected).is_ok());
    }

    #[test]
    fn external_ejectable_probe_covers_sd_cf_portable_ssd_and_usb_hdd() {
        assert!(storage_device::is_external_ejectable_probe(
            "removable",
            "SD",
            HardwareKind::SdCard
        ));
        assert!(storage_device::is_external_ejectable_probe(
            "removable",
            "NVMe",
            HardwareKind::Cfexpress
        ));
        // USB Portable SSD reporting DRIVE_FIXED
        assert!(storage_device::is_external_ejectable_probe(
            "fixed",
            "USB",
            HardwareKind::PortableSsd
        ));
        // USB Portable HDD reporting DRIVE_FIXED + HDD
        assert!(storage_device::is_external_ejectable_probe(
            "fixed",
            "USB",
            HardwareKind::Hdd
        ));
        // Internal NVMe / SATA SSD / SATA HDD / Network must NOT be ejectable
        assert!(!storage_device::is_external_ejectable_probe(
            "fixed",
            "NVMe",
            HardwareKind::NvmeSsd
        ));
        assert!(!storage_device::is_external_ejectable_probe(
            "fixed",
            "SATA",
            HardwareKind::Hdd
        ));
        assert!(!storage_device::is_external_ejectable_probe(
            "network",
            "Network",
            HardwareKind::Network
        ));
    }

    #[test]
    fn path_matching_and_protected_processes_and_veto_messages_work() {
        let mounts = vec!["E:\\".into(), "F:\\".into()];
        assert!(path_matches_mounts(r"\\?\E:\DCIM\100MSDCF\DSC0001.ARW", &mounts));
        assert!(path_matches_mounts("f:/Work/project.pcraft", &mounts));
        assert!(!path_matches_mounts(r"C:\Users\Zephyr\Desktop", &mounts));

        assert!(is_protected_system_process_name("explorer.exe"));
        assert!(is_protected_system_process_name("Koma.exe"));
        assert!(!is_protected_system_process_name("PhotoCraft.exe"));
        assert!(!is_protected_system_process_name("Lightroom.exe"));

        assert!(format_pnp_veto(5, "PhotoCraft.exe").contains("文件句柄"));
        assert!(format_pnp_veto(3, "Lightroom").contains("桌面应用程序"));
    }
}
