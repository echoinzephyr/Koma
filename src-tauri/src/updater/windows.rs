use super::*;
use std::ffi::{OsStr, OsString};
use std::os::windows::{
    ffi::{OsStrExt, OsStringExt},
    fs::OpenOptionsExt,
    io::{AsRawHandle, FromRawHandle, OwnedHandle},
    process::CommandExt,
};
use std::process::{Command, Stdio};
use std::ptr::null_mut;
use windows_sys::Win32::{
    Foundation::WAIT_OBJECT_0,
    Storage::FileSystem::GetDiskFreeSpaceExW,
    System::{Registry::*, Threading::*},
    UI::Shell::*,
};

fn wide(value: impl AsRef<OsStr>) -> Vec<u16> {
    value.as_ref().encode_wide().chain(Some(0)).collect()
}

fn reg(root: HKEY, key: &str, name: &str) -> Option<String> {
    let mut buf = vec![0u16; 32768];
    let mut len = (buf.len() * 2) as u32;
    let result = unsafe {
        RegGetValueW(
            root,
            wide(key).as_ptr(),
            wide(name).as_ptr(),
            RRF_RT_REG_SZ | RRF_SUBKEY_WOW6464KEY,
            null_mut(),
            buf.as_mut_ptr().cast(),
            &mut len,
        )
    };
    if result != 0 || len < 2 {
        return None;
    }
    String::from_utf16(&buf[..len as usize / 2 - 1]).ok()
}

fn matches_dir(dir: &Path, value: Option<String>) -> bool {
    value.is_some_and(|s| same_file::is_same_file(dir, s.trim_matches('"')).unwrap_or(false))
}

pub(super) fn detect(exe: &Path) -> Kind {
    let Some(dir) = exe.parent() else {
        return Kind::Unknown;
    };
    if !exe
        .file_name()
        .is_some_and(|n| n.eq_ignore_ascii_case("koma.exe"))
    {
        return Kind::Unknown;
    }
    if dir.join("portable.flag").is_file() {
        return if dir.join("scoop-manifest.json").exists()
            || dir.join("install.json").exists()
            || tempfile::tempfile_in(dir).is_err()
        {
            Kind::Unknown
        } else {
            Kind::Portable
        };
    }
    let key = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Koma";
    for (hive, kind) in [
        (HKEY_LOCAL_MACHINE, Kind::Nsis),
        (HKEY_CURRENT_USER, Kind::NsisUser),
    ] {
        if matches_dir(dir, reg(hive, key, "InstallLocation"))
            && dir.join("uninstall.exe").is_file()
            && reg(hive, key, "MainBinaryName").is_some_and(|s| s.eq_ignore_ascii_case("koma.exe"))
        {
            if kind == Kind::NsisUser && tempfile::tempfile_in(dir).is_err() {
                return Kind::Unknown;
            }
            return kind;
        }
    }
    if matches_dir(
        dir,
        reg(HKEY_CURRENT_USER, r"Software\Koma\Koma", "InstallDir"),
    ) {
        return Kind::Msi;
    }
    Kind::Unknown
}

pub(super) fn space(dir: &Path, needed: u64) -> Result<()> {
    let mut available = 0;
    if unsafe { GetDiskFreeSpaceExW(wide(dir).as_ptr(), &mut available, null_mut(), null_mut()) }
        == 0
    {
        return Err(io(std::io::Error::last_os_error()));
    }
    if available < needed {
        return Err("磁盘空间不足".into());
    }
    Ok(())
}

pub(super) fn wait_if_applying(dir: &Path) -> bool {
    if !dir.join("applying.lock").is_file() {
        return false;
    }
    if let Ok(file) = File::options()
        .read(true)
        .write(true)
        .open(dir.join("applying.lock"))
    {
        if matches!(file.try_lock(), Err(std::fs::TryLockError::WouldBlock)) {
            let _ = File::create(dir.join("reopen"));
            return true;
        }
    }
    false
}

// A copy of the current executable acts as the helper. It opens a handle to
// the live parent before acknowledging the hand-off, so PID reuse is harmless.
pub(super) fn launch(dir: &Path, restart: bool) -> Result<()> {
    let exe = std::env::current_exe().map_err(io)?;
    let helper = dir.join(format!("koma-helper-{}.exe", uuid::Uuid::new_v4()));
    fs::copy(exe, &helper).map_err(io)?;
    let mut child = Command::new(&helper)
        .arg("--koma-apply")
        .arg(std::process::id().to_string())
        .arg(if restart { "restart" } else { "exit" })
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(io)?;
    let mut byte = [0u8; 1];
    if child.stdout.take().unwrap().read_exact(&mut byte).is_err() || byte != [1] {
        return Err("无法准备更新，请检查文件占用或重新下载".into());
    }
    Ok(())
}

fn parent(pid: u32) -> Result<(OwnedHandle, PathBuf)> {
    let raw = unsafe {
        OpenProcess(
            PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION,
            0,
            pid,
        )
    };
    if raw.is_null() {
        return Err(io(std::io::Error::last_os_error()));
    }
    let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
    let mut buf = vec![0u16; 32768];
    let mut len = buf.len() as u32;
    if unsafe { QueryFullProcessImageNameW(raw, 0, buf.as_mut_ptr(), &mut len) } == 0 {
        return Err(io(std::io::Error::last_os_error()));
    }
    Ok((
        handle,
        PathBuf::from(OsString::from_wide(&buf[..len as usize])),
    ))
}

fn elevated(program: &Path, args: &str) -> Result<()> {
    let verb = wide("runas");
    let name = wide(program);
    let params = wide(args);
    let mut info = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC,
        lpVerb: verb.as_ptr(),
        lpFile: name.as_ptr(),
        lpParameters: params.as_ptr(),
        nShow: 1,
        ..unsafe { std::mem::zeroed() }
    };
    if unsafe { ShellExecuteExW(&mut info) } == 0 || info.hProcess.is_null() {
        return Err(io(std::io::Error::last_os_error()));
    }
    let handle = unsafe { OwnedHandle::from_raw_handle(info.hProcess) };
    let mut code = 1;
    unsafe {
        WaitForSingleObject(handle.as_raw_handle(), INFINITE);
        GetExitCodeProcess(handle.as_raw_handle(), &mut code);
    }
    if code != 0 {
        return Err(format!("安装未完成 ({code})"));
    }
    Ok(())
}

fn install(offer: &Offer, dir: &Path, exe: &Path, restart: bool) -> Result<()> {
    let kind = offer.asset.kind;
    let root = exe.parent().ok_or("找不到安装目录")?;
    if detect(exe) != kind || (!restart && !kind.silent()) {
        return Err("安装方式不匹配".into());
    }
    let path = dir.join(&offer.asset.name);
    let package = verify_file(&path, &offer.asset)?;
    for target in [exe.to_path_buf(), root.join("koma-mcp.exe")] {
        if target.is_file()
            && File::options()
                .read(true)
                .share_mode(0)
                .open(target)
                .is_err()
        {
            return Err("程序仍被占用，请关闭其他拾帧或 MCP 实例后重试".into());
        }
    }
    match kind {
        Kind::Portable => portable::install(root, package, &offer.version),
        Kind::NsisUser => {
            let mut dest = OsString::from("/D=");
            dest.push(root);
            let status = Command::new(&path)
                .args(["/S", "/UPDATE"])
                .raw_arg(dest)
                .status()
                .map_err(io)?;
            if !status.success() {
                return Err(format!("安装程序退出 ({status})"));
            }
            Ok(())
        }
        Kind::Nsis => elevated(
            &path,
            &format!("/P /UPDATE /AllUsers /D={}", root.display()),
        ),
        Kind::Msi => {
            let mut system = vec![0u16; 32768];
            let n = unsafe {
                windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW(
                    system.as_mut_ptr(),
                    system.len() as u32,
                )
            };
            if n == 0 || n as usize >= system.len() {
                return Err("无法定位 Windows Installer".into());
            }
            let msiexec =
                PathBuf::from(OsString::from_wide(&system[..n as usize])).join("msiexec.exe");
            elevated(
                &msiexec,
                &format!(
                    "/i \"{}\" /passive /norestart INSTALLDIR=\"{}\"",
                    path.display(),
                    root.display()
                ),
            )
        }
        Kind::Unknown => Err("未知安装类型".into()),
    }
}

fn run(pid: u32, restart: bool) -> Result<()> {
    let (handle, exe) = parent(pid)?;
    let helper = std::env::current_exe().map_err(io)?;
    let dir = helper.parent().ok_or("无法定位更新目录")?;
    let apply_lock = lock(dir, "applying.lock")?;
    let download_lock = lock(dir, "download.lock")?;
    let (offer, deferred) = pending(dir, detect(&exe), true)?;
    if !restart && (deferred || !offer.asset.kind.silent()) {
        return Err("此次更新需手动安装".into());
    }
    let _ = fs::remove_file(dir.join("reopen"));
    std::io::stdout().write_all(&[1]).map_err(io)?;
    std::io::stdout().flush().map_err(io)?;
    if unsafe { WaitForSingleObject(handle.as_raw_handle(), 60_000) } != WAIT_OBJECT_0 {
        return Err("等待主进程退出超时".into());
    }
    drop(handle);
    // A failed or interrupted installer must never run in a loop.
    let result = defer(dir).and_then(|_| {
        let _exclusive = lock(dir, "instances.lock")
            .map_err(|_| "其他拾帧窗口仍在使用，请关闭后重试".to_string())?;
        install(&offer, dir, &exe, restart)
    });
    let _ = write_json(
        dir,
        "result.json",
        &Outcome {
            version: offer.version,
            error: result.err(),
        },
    );
    drop(download_lock);
    drop(apply_lock);
    let reopen = fs::remove_file(dir.join("reopen")).is_ok();
    if restart || reopen {
        Command::new(&exe)
            .current_dir(exe.parent().unwrap())
            .spawn()
            .map_err(io)?;
    }
    Ok(())
}

pub(super) fn helper_main() -> bool {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(OsStr::new("--koma-apply")) {
        return false;
    }
    if let Some(pid) = args.next().and_then(|p| p.to_str()?.parse().ok()) {
        let _ = run(pid, args.next().as_deref() == Some(OsStr::new("restart")));
    }
    true
}
