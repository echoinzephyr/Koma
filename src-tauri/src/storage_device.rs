use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Media {
    Fast,
    FastCard,
    Constrained,
    Mechanical,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HardwareKind {
    NvmeSsd,
    SataSsd,
    Cfexpress,
    PortableSsd,
    SdCard,
    Hdd,
    Network,
    Unknown,
}

#[derive(Clone, Debug)]
pub struct DeviceProbe {
    pub physical_key: String,
    pub media: Media,
    pub hardware_kind: HardwareKind,
    pub bus_type: String,
    pub drive_type: String,
}

pub fn bus_type_label(code: Option<u32>) -> &'static str {
    match code {
        Some(17) => "NVMe",
        Some(11) => "SATA",
        Some(3) => "ATA",
        Some(7) => "USB",
        Some(12) => "SD",
        Some(13) => "MMC",
        Some(8) => "RAID",
        Some(10) => "SAS",
        Some(1) => "SCSI",
        Some(14 | 15 | 16) => "Virtual",
        Some(19) => "UFS",
        _ => "Unknown",
    }
}

/// Classifies a storage volume from Windows drive type, storage bus type, removable flag,
/// seek penalty, and optional product ID hint.
pub fn classify_hardware(
    drive_type_code: u32,
    bus_type_code: Option<u32>,
    removable_media: Option<bool>,
    seek_penalty: Option<bool>,
    product_hint: Option<&str>,
) -> (HardwareKind, Media, &'static str) {
    let bus_label = bus_type_label(bus_type_code);
    let hint_lower = product_hint.unwrap_or("").to_ascii_lowercase();
    let looks_cfexpress = hint_lower.contains("cfexpress")
        || hint_lower.contains("cfx")
        || hint_lower.contains("cfast")
        || hint_lower.contains("compactflash")
        || hint_lower.contains("cf reader")
        || hint_lower.contains("cf slot");

    // DRIVE_REMOTE (4)
    if drive_type_code == 4 {
        return (HardwareKind::Network, Media::Constrained, "Network");
    }

    // Any drive reporting an explicit rotational seek penalty (including USB HDDs) is Mechanical.
    if seek_penalty == Some(true) {
        return (HardwareKind::Hdd, Media::Mechanical, bus_label);
    }

    let is_removable = drive_type_code == 2 || removable_media == Some(true);

    // Bus-specific fast/constrained classification
    match bus_type_code {
        // BusTypeNvme (17)
        Some(17) => {
            if is_removable || looks_cfexpress {
                return (HardwareKind::Cfexpress, Media::FastCard, bus_label);
            }
            return (HardwareKind::NvmeSsd, Media::Fast, bus_label);
        }
        // BusTypeSd (12) / BusTypeMmc (13)
        Some(12 | 13) => {
            return (HardwareKind::SdCard, Media::Constrained, bus_label);
        }
        // BusTypeUsb (7)
        Some(7) => {
            if looks_cfexpress {
                return (HardwareKind::Cfexpress, Media::FastCard, bus_label);
            }
            if seek_penalty == Some(false) {
                if !is_removable {
                    return (HardwareKind::PortableSsd, Media::Fast, bus_label);
                }
                return (HardwareKind::SdCard, Media::Constrained, bus_label);
            }
            if is_removable {
                return (HardwareKind::SdCard, Media::Constrained, bus_label);
            }
            // Fixed USB enclosure whose bridge hides seek penalty: stay safe as Mechanical.
            return (HardwareKind::Hdd, Media::Mechanical, bus_label);
        }
        // BusTypeSata (11) / BusTypeAta (3) / BusTypeSas (10) / BusTypeScsi (1) / BusTypeRAID (8) / Virtual (14..=16)
        Some(11 | 3 | 10 | 1 | 8 | 14 | 15 | 16 | 19) => {
            if looks_cfexpress {
                return (HardwareKind::Cfexpress, Media::FastCard, bus_label);
            }
            if seek_penalty == Some(false) {
                return if is_removable {
                    (HardwareKind::PortableSsd, Media::FastCard, bus_label)
                } else {
                    (HardwareKind::SataSsd, Media::Fast, bus_label)
                };
            }
            if is_removable {
                return (HardwareKind::SdCard, Media::Constrained, bus_label);
            }
            return (HardwareKind::Hdd, Media::Mechanical, bus_label);
        }
        _ => {}
    }

    // Fallback when bus descriptor is unavailable
    if drive_type_code == 2 {
        if looks_cfexpress {
            (HardwareKind::Cfexpress, Media::FastCard, bus_label)
        } else {
            (HardwareKind::SdCard, Media::Constrained, bus_label)
        }
    } else if drive_type_code == 3 {
        if seek_penalty == Some(false) {
            (HardwareKind::SataSsd, Media::Fast, bus_label)
        } else {
            (HardwareKind::Hdd, Media::Mechanical, bus_label)
        }
    } else {
        (HardwareKind::Unknown, Media::Constrained, bus_label)
    }
}

/// Returns whether a probed drive represents an external / removable storage device
/// (SD/TF card, CF/CFexpress card, USB/Thunderbolt Portable SSD, USB Portable HDD, or USB flash).
pub fn is_external_ejectable_probe(
    drive_type: &str,
    bus_type: &str,
    hardware_kind: HardwareKind,
) -> bool {
    if drive_type == "network" || drive_type == "other" || hardware_kind == HardwareKind::Network {
        return false;
    }
    if drive_type == "removable" {
        return true;
    }
    if matches!(bus_type, "USB" | "SD" | "MMC") {
        return true;
    }
    matches!(
        hardware_kind,
        HardwareKind::SdCard | HardwareKind::Cfexpress | HardwareKind::PortableSsd
    )
}

#[cfg(windows)]
pub use windows::{
    check_directory_writable, mount, probe_detail, same_physical_mounts, with_user_security,
    SharedPermit,
};

#[cfg(not(windows))]
pub fn mount(_path: &Path) -> Option<String> {
    None
}

#[cfg(not(windows))]
pub fn volume_disk_number(_mount: &str) -> Option<u32> {
    None
}

#[cfg(not(windows))]
pub fn same_physical_mounts(target_mount: &str) -> Vec<String> {
    vec![target_mount.to_owned()]
}

#[cfg(not(windows))]
pub fn check_directory_writable(path: &Path) -> std::io::Result<()> {
    if std::fs::metadata(path)?.permissions().readonly() {
        return Err(std::io::ErrorKind::PermissionDenied.into());
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn probe_detail(key: &str) -> DeviceProbe {
    let fast = key == "/";
    DeviceProbe {
        physical_key: key.to_owned(),
        media: if fast {
            Media::Fast
        } else {
            Media::Constrained
        },
        hardware_kind: if fast {
            HardwareKind::NvmeSsd
        } else {
            HardwareKind::Unknown
        },
        bus_type: "Unknown".to_owned(),
        drive_type: if fast { "fixed" } else { "other" }.to_owned(),
    }
}

#[cfg(not(windows))]
pub struct SharedPermit;

#[cfg(not(windows))]
impl SharedPermit {
    pub fn acquire(
        _key: &str,
        _background: bool,
        _check: impl Fn() -> std::io::Result<()>,
    ) -> std::io::Result<Self> {
        Ok(Self)
    }
}

#[cfg(windows)]
mod windows {
    use super::{classify_hardware, DeviceProbe, HardwareKind, Media, Path};
    use std::{
        collections::HashMap,
        io, mem,
        os::windows::ffi::OsStrExt,
        ptr,
        sync::{Arc, Mutex, OnceLock},
    };
    use windows_sys::Win32::{
        Foundation::{
            CloseHandle, LocalFree, HANDLE, INVALID_HANDLE_VALUE, WAIT_ABANDONED, WAIT_OBJECT_0,
            WAIT_TIMEOUT,
        },
        Security::{
            Authorization::{
                ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
            },
            GetTokenInformation, TokenUser, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER,
        },
        Storage::FileSystem::{
            CreateFileW, GetDriveTypeW, GetVolumeNameForVolumeMountPointW, GetVolumePathNameW,
            FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
            IOCTL_VOLUME_GET_VOLUME_DISK_EXTENTS, OPEN_EXISTING,
        },
        System::{
            Ioctl::{
                PropertyStandardQuery, StorageDeviceProperty, StorageDeviceSeekPenaltyProperty,
                DEVICE_SEEK_PENALTY_DESCRIPTOR, IOCTL_STORAGE_QUERY_PROPERTY,
                STORAGE_DEVICE_DESCRIPTOR, STORAGE_PROPERTY_QUERY, VOLUME_DISK_EXTENTS,
            },
            Threading::{
                CreateMutexW, GetCurrentProcess, OpenProcessToken, ReleaseMutex,
                WaitForSingleObject,
            },
            IO::DeviceIoControl,
        },
    };

    struct Handle(HANDLE);
    // The Win32 handle can be shared. Waiting and releasing the mutex still happen on one thread.
    unsafe impl Send for Handle {}
    unsafe impl Sync for Handle {}

    impl Drop for Handle {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain([0]).collect()
    }

    fn utf16(data: &[u16]) -> String {
        String::from_utf16_lossy(&data[..data.iter().position(|&v| v == 0).unwrap_or(data.len())])
    }

    pub fn mount(path: &Path) -> Option<String> {
        let mut mount = [0; 1024];
        let path: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
        (unsafe { GetVolumePathNameW(path.as_ptr(), mount.as_mut_ptr(), mount.len() as u32) } != 0)
            .then(|| utf16(&mount).to_ascii_uppercase())
    }

    fn device(path: &str) -> Option<Handle> {
        let handle = unsafe {
            CreateFileW(
                wide(path).as_ptr(),
                0,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                ptr::null(),
                OPEN_EXISTING,
                0,
                ptr::null_mut(),
            )
        };
        (handle != INVALID_HANDLE_VALUE).then(|| Handle(handle))
    }

    pub fn check_directory_writable(path: &Path) -> io::Result<()> {
        use windows_sys::Win32::Storage::FileSystem::{FILE_ADD_FILE, FILE_FLAG_BACKUP_SEMANTICS};
        let wide: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
        let handle = unsafe {
            CreateFileW(
                wide.as_ptr(),
                FILE_ADD_FILE,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS,
                ptr::null_mut(),
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        drop(Handle(handle));
        Ok(())
    }

    fn query<T, V>(
        device: &Handle,
        opcode: u32,
        input: Option<&T>,
        output: &mut V,
    ) -> Option<usize> {
        let mut bytes = 0;
        let (input, len) = input.map_or((ptr::null(), 0), |v| {
            ((v as *const T).cast(), mem::size_of::<T>() as u32)
        });
        (unsafe {
            DeviceIoControl(
                device.0,
                opcode,
                input,
                len,
                (output as *mut V).cast(),
                mem::size_of::<V>() as u32,
                &mut bytes,
                ptr::null_mut(),
            )
        } != 0)
            .then_some(bytes as usize)
    }

    fn extract_cstr(buf: &[u8], offset: u32) -> Option<String> {
        let start = usize::try_from(offset).ok()?;
        if start == 0 || start >= buf.len() {
            return None;
        }
        let slice = &buf[start..];
        let end = slice.iter().position(|&b| b == 0).unwrap_or(slice.len());
        let text = String::from_utf8_lossy(&slice[..end]).trim().to_string();
        (!text.is_empty()).then_some(text)
    }

    fn query_device_descriptor(handle: &Handle) -> Option<(u32, bool, Option<String>)> {
        let query_input = STORAGE_PROPERTY_QUERY {
            PropertyId: StorageDeviceProperty,
            QueryType: PropertyStandardQuery,
            AdditionalParameters: [0],
        };
        let mut buf = [0u8; 512];
        let mut bytes = 0u32;
        let ok = unsafe {
            DeviceIoControl(
                handle.0,
                IOCTL_STORAGE_QUERY_PROPERTY,
                (&query_input as *const STORAGE_PROPERTY_QUERY).cast(),
                mem::size_of::<STORAGE_PROPERTY_QUERY>() as u32,
                buf.as_mut_ptr().cast(),
                buf.len() as u32,
                &mut bytes,
                ptr::null_mut(),
            )
        } != 0;
        let header_len = mem::size_of::<STORAGE_DEVICE_DESCRIPTOR>();
        if !ok || (bytes as usize) < header_len {
            return None;
        }
        let desc = unsafe { ptr::read_unaligned(buf.as_ptr().cast::<STORAGE_DEVICE_DESCRIPTOR>()) };
        let valid = &buf[..(bytes as usize).min(buf.len())];
        let vendor = extract_cstr(valid, desc.VendorIdOffset);
        let product = extract_cstr(valid, desc.ProductIdOffset);
        let hint = match (vendor, product) {
            (Some(v), Some(p)) => Some(format!("{v} {p}")),
            (Some(v), None) => Some(v),
            (None, Some(p)) => Some(p),
            (None, None) => None,
        };
        Some((desc.BusType as u32, desc.RemovableMedia != 0, hint))
    }

    pub fn probe_detail(key: &str) -> DeviceProbe {
        if key.starts_with(r"\\") && !key.starts_with(r"\\?\") && !key.starts_with(r"\\.\") {
            return DeviceProbe {
                physical_key: key.to_owned(),
                media: Media::Constrained,
                hardware_kind: HardwareKind::Network,
                bus_type: "Network".to_owned(),
                drive_type: "network".to_owned(),
            };
        }
        let drive_type_code = unsafe { GetDriveTypeW(wide(key).as_ptr()) };
        let drive_type = match drive_type_code {
            2 => "removable",
            3 => "fixed",
            4 => "network",
            _ => "other",
        };
        if drive_type_code != 2 && drive_type_code != 3 {
            let (hardware_kind, media, bus_type) =
                classify_hardware(drive_type_code, None, None, None, None);
            return DeviceProbe {
                physical_key: key.to_owned(),
                media,
                hardware_kind,
                bus_type: bus_type.to_owned(),
                drive_type: drive_type.to_owned(),
            };
        }

        let mut name = [0; 1024];
        let volume = if unsafe {
            GetVolumeNameForVolumeMountPointW(
                wide(key).as_ptr(),
                name.as_mut_ptr(),
                name.len() as u32,
            )
        } != 0
        {
            device(utf16(&name).trim_end_matches('\\'))
        } else {
            let trimmed = key.trim_end_matches('\\');
            if trimmed.len() == 2 && trimmed.as_bytes()[1] == b':' {
                device(&format!(r"\\.\{trimmed}"))
            } else {
                None
            }
        };
        let disk = volume.as_ref().and_then(|handle| {
            let mut extents: VOLUME_DISK_EXTENTS = unsafe { mem::zeroed() };
            query::<(), _>(
                handle,
                IOCTL_VOLUME_GET_VOLUME_DISK_EXTENTS,
                None,
                &mut extents,
            )?;
            (extents.NumberOfDiskExtents == 1).then_some(extents.Extents[0].DiskNumber)
        });
        let physical = disk.and_then(|number| device(&format!(r"\\.\PhysicalDrive{number}")));
        let target = physical.as_ref().or(volume.as_ref());

        let seek_query = STORAGE_PROPERTY_QUERY {
            PropertyId: StorageDeviceSeekPenaltyProperty,
            QueryType: PropertyStandardQuery,
            AdditionalParameters: [0],
        };
        let seek_penalty = target.and_then(|handle| {
            let mut result: DEVICE_SEEK_PENALTY_DESCRIPTOR = unsafe { mem::zeroed() };
            let bytes = query(
                handle,
                IOCTL_STORAGE_QUERY_PROPERTY,
                Some(&seek_query),
                &mut result,
            )?;
            (bytes >= 9 && result.Size >= 9).then_some(result.IncursSeekPenalty != 0)
        });
        let (bus_code, removable_media, product_hint) = target
            .and_then(query_device_descriptor)
            .map_or((None, None, None), |(bus, rem, hint)| {
                (Some(bus), Some(rem), hint)
            });

        let (hardware_kind, media, bus_label) = classify_hardware(
            drive_type_code,
            bus_code,
            removable_media,
            seek_penalty,
            product_hint.as_deref(),
        );
        let physical_key = disk.map_or_else(|| key.to_owned(), |value| format!("DISK:{value}"));
        DeviceProbe {
            physical_key,
            media,
            hardware_kind,
            bus_type: bus_label.to_owned(),
            drive_type: drive_type.to_owned(),
        }
    }

    pub fn volume_disk_number(mount: &str) -> Option<u32> {
        let trimmed = mount.trim().trim_end_matches(['\\', '/']);
        let volume = if trimmed.len() == 2 && trimmed.as_bytes()[1] == b':' {
            device(&format!(r"\\.\{trimmed}"))
        } else {
            let mut name = [0u16; 1024];
            if unsafe {
                GetVolumeNameForVolumeMountPointW(
                    wide(mount).as_ptr(),
                    name.as_mut_ptr(),
                    name.len() as u32,
                )
            } != 0
            {
                device(utf16(&name).trim_end_matches('\\'))
            } else {
                None
            }
        }?;
        let mut extents: VOLUME_DISK_EXTENTS = unsafe { mem::zeroed() };
        query::<(), _>(
            &volume,
            IOCTL_VOLUME_GET_VOLUME_DISK_EXTENTS,
            None,
            &mut extents,
        )?;
        (extents.NumberOfDiskExtents >= 1).then_some(extents.Extents[0].DiskNumber)
    }

    pub fn same_physical_mounts(target_mount: &str) -> Vec<String> {
        use windows_sys::Win32::Storage::FileSystem::GetLogicalDrives;
        let normalized = crate::io_scheduler::normalize_mount_key(target_mount);
        if normalized.is_empty() {
            return Vec::new();
        }
        let Some(disk_num) = volume_disk_number(&normalized) else {
            return vec![normalized];
        };
        let mask = unsafe { GetLogicalDrives() };
        let mut mounts = Vec::new();
        for i in 0..26u8 {
            if mask & (1 << i) == 0 {
                continue;
            }
            let candidate = format!("{}:\\", char::from(b'A' + i));
            if volume_disk_number(&candidate) == Some(disk_num) {
                mounts.push(candidate);
            }
        }
        if !mounts.iter().any(|m| m.eq_ignore_ascii_case(&normalized)) {
            mounts.push(normalized);
        }
        mounts.sort();
        mounts
    }

    pub fn with_user_security<T>(
        f: impl FnOnce(&SECURITY_ATTRIBUTES) -> io::Result<T>,
    ) -> io::Result<T> {
        let mut token = ptr::null_mut();
        if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let token = Handle(token);
        let mut bytes = 0;
        unsafe {
            GetTokenInformation(token.0, TokenUser, ptr::null_mut(), 0, &mut bytes);
        }
        let mut data = vec![0usize; (bytes as usize).div_ceil(mem::size_of::<usize>())];
        if bytes == 0
            || unsafe {
                GetTokenInformation(
                    token.0,
                    TokenUser,
                    data.as_mut_ptr().cast(),
                    bytes,
                    &mut bytes,
                )
            } == 0
        {
            return Err(io::Error::last_os_error());
        }
        let user = unsafe { &*data.as_ptr().cast::<TOKEN_USER>() };
        let mut sid = ptr::null_mut();
        if unsafe { ConvertSidToStringSidW(user.User.Sid, &mut sid) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let len = (0..).find(|&i| unsafe { *sid.add(i) == 0 }).unwrap();
        let sid_string = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(sid, len) });
        unsafe {
            LocalFree(sid.cast());
        }
        let mut descriptor = ptr::null_mut();
        let acl = wide(&format!("D:P(A;;GA;;;{sid_string})"));
        if unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                acl.as_ptr(),
                1,
                &mut descriptor,
                ptr::null_mut(),
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        let attributes = SECURITY_ATTRIBUTES {
            nLength: mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor,
            bInheritHandle: 0,
        };
        let result = f(&attributes);
        unsafe {
            LocalFree(descriptor);
        }
        result
    }

    // Mutex ownership is tied to the calling OS thread.
    pub struct SharedPermit(Arc<Handle>, std::marker::PhantomData<std::rc::Rc<()>>);

    impl SharedPermit {
        pub fn acquire(
            key: &str,
            background: bool,
            check: impl Fn() -> io::Result<()>,
        ) -> io::Result<Self> {
            static LOCKS: OnceLock<Mutex<HashMap<String, Arc<Handle>>>> = OnceLock::new();
            let handle = {
                let mut locks = LOCKS.get_or_init(Mutex::default).lock().unwrap();
                if let Some(handle) = locks.get(key) {
                    handle.clone()
                } else {
                    let hash = blake3::hash(key.as_bytes()).to_hex();
                    let name = wide(&format!(r"Local\PhotoView-disk-{}", &hash[..24]));
                    let handle = Arc::new(with_user_security(|attributes| {
                        let handle = unsafe { CreateMutexW(attributes, 0, name.as_ptr()) };
                        if handle.is_null() {
                            Err(io::Error::last_os_error())
                        } else {
                            Ok(Handle(handle))
                        }
                    })?);
                    locks.insert(key.to_owned(), handle.clone());
                    handle
                }
            };
            loop {
                check()?;
                match unsafe { WaitForSingleObject(handle.0, if background { 0 } else { 40 }) } {
                    WAIT_OBJECT_0 | WAIT_ABANDONED => {
                        return Ok(Self(handle, std::marker::PhantomData))
                    }
                    WAIT_TIMEOUT if background => {
                        std::thread::sleep(std::time::Duration::from_millis(20))
                    }
                    WAIT_TIMEOUT => {}
                    _ => return Err(io::Error::last_os_error()),
                }
            }
        }
    }

    impl Drop for SharedPermit {
        fn drop(&mut self) {
            unsafe {
                ReleaseMutex(self.0 .0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_nvme_sata_cfexpress_pssd_sd_hdd_and_network() {
        // Internal NVMe SSD (DRIVE_FIXED=3, BusTypeNvme=17, no seek penalty)
        assert_eq!(
            classify_hardware(3, Some(17), Some(false), Some(false), Some("Samsung 990 PRO")),
            (HardwareKind::NvmeSsd, Media::Fast, "NVMe")
        );
        // CFexpress Type A/B on NVMe removable bridge
        assert_eq!(
            classify_hardware(2, Some(17), Some(true), Some(false), Some("Sony CFexpress")),
            (HardwareKind::Cfexpress, Media::FastCard, "NVMe")
        );
        // CFexpress on USB 3.2 reader with product hint
        assert_eq!(
            classify_hardware(2, Some(7), Some(true), Some(false), Some("ProGrade CFexpress Reader")),
            (HardwareKind::Cfexpress, Media::FastCard, "USB")
        );
        // USB Portable SSD reporting fixed + no seek penalty
        assert_eq!(
            classify_hardware(3, Some(7), Some(false), Some(false), Some("SanDisk Extreme SSD")),
            (HardwareKind::PortableSsd, Media::Fast, "USB")
        );
        // USB Mechanical HDD reporting removable + seek penalty -> must stay Mechanical!
        assert_eq!(
            classify_hardware(2, Some(7), Some(true), Some(true), Some("WD Elements")),
            (HardwareKind::Hdd, Media::Mechanical, "USB")
        );
        // SD / MMC card
        assert_eq!(
            classify_hardware(2, Some(12), Some(true), Some(false), None),
            (HardwareKind::SdCard, Media::Constrained, "SD")
        );
        // Network share
        assert_eq!(
            classify_hardware(4, None, None, None, None),
            (HardwareKind::Network, Media::Constrained, "Network")
        );
        // Internal SATA SSD vs SATA HDD
        assert_eq!(
            classify_hardware(3, Some(11), Some(false), Some(false), None),
            (HardwareKind::SataSsd, Media::Fast, "SATA")
        );
        assert_eq!(
            classify_hardware(3, Some(11), Some(false), Some(true), None),
            (HardwareKind::Hdd, Media::Mechanical, "SATA")
        );
    }
}
