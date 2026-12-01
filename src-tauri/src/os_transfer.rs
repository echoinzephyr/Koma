use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::editor_export::render_adjusted_jpeg;
use crate::io_scheduler::{Priority, Request};
use crate::jpeg_meta::sync_file_mtime;
use crate::models::{AssetKind, MediaAsset};
use crate::paths::AppPaths;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TransferFormat {
    /// Best for sending to WeChat/QQ/Telegram or pasting ready-to-share images:
    /// uses paired JPG directly (or renders an adjusted/decoded JPG for edited/RAW-only shots),
    /// and original MP4/MOV for videos.
    JpgPreferred,
    /// Copies/drags BOTH ARW + JPG/HIF (full backup)
    RawAndJpg,
    /// Copies/drags ARW RAW originals (best for dropping into Lightroom/Capture One/PS)
    RawOnly,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferResult {
    pub file_count: usize,
    pub paths: Vec<String>,
}

/// Resolves real on-disk file paths for native Windows clipboard (`CF_HDROP`) or out-of-window drag (`DoDragDrop`).
pub fn resolve_transfer_paths(
    assets: &[MediaAsset],
    format: TransferFormat,
    paths: &AppPaths,
    share_jpeg_quality: u8,
    share_max_long_edge: Option<u32>,
) -> Result<Vec<PathBuf>, String> {
    let mut out: Vec<PathBuf> = Vec::new();
    let share_dir = paths.share_dir();
    let io = Request::new(Priority::Interactive, &|| false);
    let quality = share_jpeg_quality.clamp(75, 100);

    for asset in assets {
        if asset.kind == AssetKind::Video {
            if let Some(vp) = asset.video_path.as_deref() {
                out.push(PathBuf::from(vp));
            }
            continue;
        }

        let has_edits = asset
            .edit_recipe
            .as_ref()
            .map(|r| !r.is_identity())
            .unwrap_or(false);

        match format {
            TransferFormat::JpgPreferred => {
                // If user has no edits AND no share resize limit, directly pass original paired JPG
                if !has_edits && share_max_long_edge.is_none() {
                    if let Some(jp) = asset.jpg_path.as_deref() {
                        out.push(PathBuf::from(jp));
                        continue;
                    }
                }
                let edge_tag = share_max_long_edge.map(|e| e.to_string()).unwrap_or_else(|| "orig".into());
                let share_path = share_dir
                    .join(format!("{}_{}_{}q{}.jpg", asset.stem, &asset.fingerprint[..6], edge_tag, quality));
                let bytes = render_adjusted_jpeg(
                    asset,
                    asset.edit_recipe.as_ref(),
                    quality,
                    share_max_long_edge,
                    &io,
                )?;
                fs::write(&share_path, bytes)
                    .map_err(|e| format!("生成可发送 JPG 失败: {e}"))?;
                let src_ref = asset
                    .jpg_path
                    .as_deref()
                    .or(asset.raw_path.as_deref())
                    .or(asset.hif_path.as_deref())
                    .map(std::path::Path::new);
                sync_file_mtime(&share_path, src_ref, &asset.captured_at);
                out.push(share_path);
            }
            TransferFormat::RawAndJpg => {
                if let Some(rp) = asset.raw_path.as_deref() {
                    out.push(PathBuf::from(rp));
                }
                if let Some(jp) = asset.jpg_path.as_deref() {
                    out.push(PathBuf::from(jp));
                }
                if let Some(hp) = asset.hif_path.as_deref() {
                    out.push(PathBuf::from(hp));
                }
            }
            TransferFormat::RawOnly => {
                if let Some(rp) = asset.raw_path.as_deref() {
                    out.push(PathBuf::from(rp));
                } else if let Some(p) = asset.jpg_path.as_deref().or(asset.hif_path.as_deref()) {
                    out.push(PathBuf::from(p));
                }
            }
        }
    }

    // Deduplicate & verify files exist
    let mut unique: Vec<PathBuf> = Vec::new();
    for p in out {
        if p.exists() && !unique.contains(&p) {
            unique.push(p);
        }
    }

    if unique.is_empty() {
        return Err("没有可复制或拖出的有效文件".into());
    }
    Ok(unique)
}

/// Copies a list of local file paths into the native Windows File Clipboard (`CF_HDROP`).
/// Works seamlessly when pasting (`Ctrl+V`) into WeChat, QQ, Explorer, Desktop, Lightroom, etc.
#[cfg(windows)]
pub fn copy_files_to_clipboard(paths: &[PathBuf]) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::mem::size_of;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::{copy_nonoverlapping, null_mut};

    use windows_sys::Win32::Foundation::{GlobalFree, POINT};
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows_sys::Win32::System::Memory::{
        GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE, GMEM_ZEROINIT,
    };
    use windows_sys::Win32::UI::Shell::DROPFILES;

    const CF_HDROP: u32 = 15;

    // Encode double-null-terminated UTF-16LE file path list
    let mut wide_chars: Vec<u16> = Vec::new();
    for p in paths {
        let abs = fs::canonicalize(p).unwrap_or_else(|_| p.clone());
        // Strip \\?\ verbatim prefix because some apps (WeChat/QQ) dislike \\?\ paths in CF_HDROP
        let raw_str = abs.to_string_lossy();
        let clean_str = raw_str.strip_prefix(r"\\?\").unwrap_or(&raw_str);
        wide_chars.extend(OsStr::new(clean_str).encode_wide());
        wide_chars.push(0);
    }
    wide_chars.push(0); // final double-null terminator

    let header_size = size_of::<DROPFILES>();
    let data_bytes = wide_chars.len() * size_of::<u16>();
    let total_size = header_size + data_bytes;

    unsafe {
        let hglobal = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, total_size);
        if hglobal.is_null() {
            return Err("无法分配剪贴板内存 (GlobalAlloc)".into());
        }

        let locked = GlobalLock(hglobal) as *mut u8;
        if locked.is_null() {
            GlobalFree(hglobal);
            return Err("无法锁定剪贴板内存 (GlobalLock)".into());
        }

        let drop_files = DROPFILES {
            pFiles: header_size as u32,
            pt: POINT { x: 0, y: 0 },
            fNC: 0,
            fWide: 1,
        };
        copy_nonoverlapping(
            (&drop_files as *const DROPFILES) as *const u8,
            locked,
            header_size,
        );
        copy_nonoverlapping(
            wide_chars.as_ptr() as *const u8,
            locked.add(header_size),
            data_bytes,
        );
        GlobalUnlock(hglobal);

        // Retry OpenClipboard briefly in case another app momentarily holds clipboard lock
        let mut opened = false;
        for _ in 0..8 {
            if OpenClipboard(null_mut()) != 0 {
                opened = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(15));
        }

        if !opened {
            GlobalFree(hglobal);
            return Err("系统剪贴板正被其他程序占用，请重试".into());
        }

        EmptyClipboard();
        let res = SetClipboardData(CF_HDROP, hglobal);
        CloseClipboard();

        if res.is_null() {
            GlobalFree(hglobal);
            return Err("写入系统文件剪贴板失败".into());
        }
    }

    Ok(())
}

#[cfg(not(windows))]
pub fn copy_files_to_clipboard(_paths: &[PathBuf]) -> Result<(), String> {
    Err("File clipboard is only supported on Windows".into())
}

/// Initiates a native Windows OS out-of-window file drag (`DoDragDrop`),
/// allowing users to drop selected photos straight into WeChat, QQ, Explorer, Desktop, or Lightroom.
pub fn start_native_drag_out(
    window: &tauri::WebviewWindow,
    paths: Vec<PathBuf>,
    icon_bytes: Vec<u8>,
) -> Result<(), String> {
    let clean_paths: Vec<PathBuf> = paths
        .into_iter()
        .map(|p| {
            let abs = fs::canonicalize(&p).unwrap_or(p);
            let s = abs.to_string_lossy();
            PathBuf::from(s.strip_prefix(r"\\?\").unwrap_or(&s))
        })
        .collect();

    let win = window.clone();
    window
        .run_on_main_thread(move || {
            let preview_icon = if icon_bytes.len() > 64 {
                drag::Image::Raw(icon_bytes)
            } else {
                drag::Image::Raw(include_bytes!("../icons/32x32.png").to_vec())
            };
            let _ = drag::start_drag(
                &win,
                drag::DragItem::Files(clean_paths),
                preview_icon,
                |_res, _pos| {},
                drag::Options::default(),
            );
        })
        .map_err(|e| format!("启动系统拖拽失败: {e}"))
}
