use crate::io_scheduler::{ExternalRead, Request};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Condvar, Mutex};
use std::sync::{OnceLock, RwLock};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use crate::models::FfmpegStatus;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

static CUSTOM_FFMPEG: OnceLock<RwLock<Option<String>>> = OnceLock::new();

fn custom_ffmpeg_lock() -> &'static RwLock<Option<String>> {
    CUSTOM_FFMPEG.get_or_init(|| RwLock::new(None))
}

pub fn set_custom_ffmpeg_path(path: &str) {
    let trimmed = path.trim();
    let mut guard = custom_ffmpeg_lock().write().unwrap();
    let configured = (!trimmed.is_empty()).then(|| trimmed.to_string());
    if *guard != configured {
        let bin = configured.as_deref().unwrap_or("ffmpeg");
        status_cache().lock().unwrap().remove(bin);
        *guard = configured;
    }
}

fn resolve_ffmpeg_bin(override_path: Option<&str>) -> String {
    if let Some(p) = override_path.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        return p.to_string();
    }
    if let Ok(guard) = custom_ffmpeg_lock().read() {
        if let Some(ref p) = *guard {
            if !p.is_empty() {
                return p.clone();
            }
        }
    }
    "ffmpeg".to_string()
}

fn resolve_ffprobe_bin() -> String {
    let ff = resolve_ffmpeg_bin(None);
    if ff != "ffmpeg" {
        let p = PathBuf::from(&ff);
        if let Some(parent) = p.parent() {
            let candidate = parent.join(if cfg!(windows) {
                "ffprobe.exe"
            } else {
                "ffprobe"
            });
            if candidate.exists() {
                return candidate.to_string_lossy().to_string();
            }
        }
    }
    "ffprobe".to_string()
}

#[derive(Debug, Clone)]
pub struct VideoMeta {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_secs: Option<f64>,
    pub fps: Option<String>,
    pub codec: Option<String>,
}

#[derive(Default)]
struct StatusCell {
    state: Mutex<StatusState>,
    ready: Condvar,
}

#[derive(Default)]
struct StatusState {
    status: Option<FfmpegStatus>,
    checking: bool,
}

fn status_cache() -> &'static Mutex<HashMap<String, Arc<StatusCell>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Arc<StatusCell>>>> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

pub fn probe_ffmpeg_status(override_path: Option<&str>, refresh: bool) -> FfmpegStatus {
    status_for(resolve_ffmpeg_bin(override_path), refresh, probe_binary)
}

fn status_for(
    bin: String,
    refresh: bool,
    probe: impl FnOnce(String) -> FfmpegStatus,
) -> FfmpegStatus {
    let entry = status_cache()
        .lock()
        .unwrap()
        .entry(bin.clone())
        .or_default()
        .clone();
    let mut state = entry.state.lock().unwrap();
    if state.checking {
        return entry
            .ready
            .wait_while(state, |state| state.checking)
            .unwrap()
            .status
            .clone()
            .unwrap();
    }
    if let Some(status) = state.status.as_ref().filter(|_| !refresh) {
        return status.clone();
    }
    state.checking = true;
    drop(state);
    let status = probe(bin);
    let mut state = entry.state.lock().unwrap();
    state.status = Some(status.clone());
    state.checking = false;
    entry.ready.notify_all();
    status
}

fn probe_binary(bin: String) -> FfmpegStatus {
    let mut cmd = Command::new(&bin);
    cmd.arg("-version");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.output() {
        Ok(out) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout);
            let first_line = text
                .lines()
                .next()
                .unwrap_or("ffmpeg ready")
                .trim()
                .to_string();
            FfmpegStatus {
                available: true,
                resolved_path: bin,
                version_line: first_line,
            }
        }
        _ => FfmpegStatus {
            available: false,
            resolved_path: bin,
            version_line: "未检测到 FFmpeg（可在上方手动指定 ffmpeg.exe 路径）".to_string(),
        },
    }
}

pub fn ffmpeg_available() -> bool {
    probe_ffmpeg_status(None, false).available
}

pub fn probe_video_metadata(path: &Path, io: &Request<'_>) -> Option<VideoMeta> {
    let mut cmd = Command::new(resolve_ffprobe_bin());
    cmd.args([
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        "-select_streams",
        "v:0",
    ])
    .arg(path);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = io
        .external(path, ExternalRead::Ffprobe, || cmd.output())
        .ok()?
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let val: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    let stream = val.get("streams")?.as_array()?.first()?;
    let width = stream
        .get("width")
        .and_then(|v| v.as_u64())
        .map(|v| v as u32);
    let height = stream
        .get("height")
        .and_then(|v| v.as_u64())
        .map(|v| v as u32);
    let codec = stream
        .get("codec_name")
        .and_then(|v| v.as_str())
        .map(|s| s.to_ascii_uppercase());

    let fps = stream
        .get("r_frame_rate")
        .and_then(|v| v.as_str())
        .and_then(|rate| {
            let mut parts = rate.split('/');
            let num: f64 = parts.next()?.parse().ok()?;
            let den: f64 = parts.next().unwrap_or("1").parse().ok()?;
            if den > 0.0 && num > 0.0 {
                let f = num / den;
                Some(if (f - f.round()).abs() < 0.05 {
                    format!("{}p", f.round() as u32)
                } else {
                    format!("{f:.2}p")
                })
            } else {
                None
            }
        });

    let duration_secs = val
        .get("format")
        .and_then(|f| f.get("duration"))
        .and_then(|d| d.as_str())
        .and_then(|s| s.parse::<f64>().ok())
        .or_else(|| {
            stream
                .get("duration")
                .and_then(|d| d.as_str())
                .and_then(|s| s.parse::<f64>().ok())
        });

    Some(VideoMeta {
        width,
        height,
        duration_secs,
        fps,
        codec,
    })
}

pub fn extract_video_thumbnail_jpeg(
    path: &Path,
    max_edge: u32,
    io: &Request<'_>,
) -> Result<Vec<u8>, String> {
    let status = probe_ffmpeg_status(None, false);
    if !status.available {
        return Err("FFmpeg not found".into());
    }
    if let Ok(bytes) = run_ffmpeg_frame(&status.resolved_path, path, Some("0.5"), max_edge, 4, io) {
        if bytes.len() > 256 {
            return Ok(bytes);
        }
    }
    run_ffmpeg_frame(&status.resolved_path, path, None, max_edge, 4, io)
}

/// Decodes Sony 10-bit .HIF / HEIF into an sRGB JPEG via FFmpeg.
pub fn decode_hif_to_jpeg(
    path: &Path,
    max_edge: Option<u32>,
    quality: u8,
    io: &Request<'_>,
) -> Result<Vec<u8>, String> {
    let status = probe_ffmpeg_status(None, false);
    if !status.available {
        return Err("FFmpeg 未检测到，无法解码 10-bit 索尼 HIF 文件".into());
    }
    let mut cmd = Command::new(status.resolved_path);
    cmd.args(["-v", "error", "-i"]).arg(path);
    if let Some(edge) = max_edge {
        cmd.args([
            "-vf",
            &format!(
                "scale='min({edge},iw)':'min({edge},ih)':force_original_aspect_ratio=decrease"
            ),
        ]);
    }
    let q = ((100u8.saturating_sub(quality)) / 4)
        .clamp(2, 12)
        .to_string();
    cmd.args([
        "-frames:v",
        "1",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-q:v",
        &q,
        "pipe:1",
    ]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = io
        .external(path, ExternalRead::Ffmpeg, || cmd.output())
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("Failed to invoke ffmpeg for HIF: {e}"))?;
    if !out.status.success() || out.stdout.len() < 128 {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("FFmpeg HIF decode failed: {stderr}"));
    }
    Ok(out.stdout)
}

fn run_ffmpeg_frame(
    binary: &str,
    path: &Path,
    seek_secs: Option<&str>,
    max_edge: u32,
    q: u8,
    io: &Request<'_>,
) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new(binary);
    cmd.args(["-v", "error"]);
    if let Some(ss) = seek_secs {
        cmd.args(["-noaccurate_seek", "-ss", ss]);
    }
    cmd.arg("-i").arg(path).args([
        "-frames:v",
        "1",
        "-vf",
        &format!(
            "scale='min({max_edge},iw)':'min({max_edge},ih)':force_original_aspect_ratio=decrease"
        ),
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-q:v",
        &q.to_string(),
        "pipe:1",
    ]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = io
        .external(path, ExternalRead::Ffmpeg, || cmd.output())
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("Failed to invoke ffmpeg: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("FFmpeg frame extraction failed: {stderr}"));
    }
    Ok(out.stdout)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn checks_for_same_binary_share_a_probe_and_refresh_rechecks() {
        let attempts = AtomicUsize::new(0);
        let probe = |bin| {
            attempts.fetch_add(1, Ordering::Relaxed);
            FfmpegStatus {
                available: true,
                resolved_path: bin,
                version_line: "fixture".into(),
            }
        };
        std::thread::scope(|threads| {
            for _ in 0..8 {
                threads.spawn(|| assert!(status_for("fixture-a".into(), false, probe).available));
            }
        });
        assert_eq!(attempts.load(Ordering::Relaxed), 1);
        status_for("fixture-a".into(), true, probe);
        status_for("fixture-b".into(), false, probe);
        assert_eq!(attempts.load(Ordering::Relaxed), 3);
    }
}
