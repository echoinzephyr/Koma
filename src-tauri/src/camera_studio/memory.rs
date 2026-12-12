//! Admission control for concurrent full decodes, working copies and encoding.
//! Account for cached base images separately in the preview and inspector LRUs.
use crate::{
    io_scheduler::{Priority, Request},
    models::MediaAsset,
};
use std::{
    sync::{Condvar, Mutex},
    time::Duration,
};

const MIB: u64 = 1024 * 1024;
struct Pool {
    used: u64,
    interactive_waiters: usize,
}
static POOL: Mutex<Pool> = Mutex::new(Pool {
    used: 0,
    interactive_waiters: 0,
});
static WAKE: Condvar = Condvar::new();
pub struct Permit(u64);
impl Drop for Permit {
    fn drop(&mut self) {
        POOL.lock().unwrap().used -= self.0;
        WAKE.notify_all();
    }
}
fn available() -> u64 {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
        // SAFETY: this all-integer output structure has its required size set and lives across the call.
        unsafe {
            let mut info: MEMORYSTATUSEX = std::mem::zeroed();
            info.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
            if GlobalMemoryStatusEx(&mut info) != 0 {
                return info.ullAvailPhys;
            }
        }
    }
    2048 * MIB
}
pub fn reserve(asset: &MediaAsset, io: &Request<'_>) -> Result<Permit, String> {
    let pixels = asset
        .exif
        .width
        .zip(asset.exif.height)
        .map(|(w, h)| u64::from(w) * u64::from(h))
        .unwrap_or(32_000_000);
    // Estimates only. A decoder also validates the actual dimensions before allocation.
    let bytes = 96 * MIB + pixels.clamp(4_000_000, 150_000_000) * 12;
    let interactive = io.priority() == Priority::Interactive;
    let mut pool = POOL.lock().unwrap();
    if interactive {
        pool.interactive_waiters += 1;
    }
    let result = loop {
        if let Err(e) = io.check() {
            break Err(e.to_string());
        }
        let free = available();
        let limit = (free / 2).min(2048 * MIB);
        if pool.used == 0 && bytes > free.saturating_sub(128 * MIB) {
            break Err("可用内存不足，请关闭其他图片后重试".into());
        }
        if (interactive || pool.interactive_waiters == 0)
            && (pool.used == 0 || pool.used + bytes <= limit)
        {
            pool.used += bytes;
            break Ok(Permit(bytes));
        }
        pool = WAKE
            .wait_timeout(pool, Duration::from_millis(40))
            .unwrap()
            .0;
    };
    if interactive {
        pool.interactive_waiters -= 1;
        WAKE.notify_all();
    }
    result
}
