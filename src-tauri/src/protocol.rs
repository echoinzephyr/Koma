use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, RwLock};
use std::thread;

use tauri::http::{Request, Response, StatusCode};
use tauri::UriSchemeResponder;

use crate::cache::{ImageCache, ImageTier};
use crate::models::{AssetKind, MediaAsset};

pub struct MediaRegistry {
    pub assets: RwLock<HashMap<String, MediaAsset>>,
    pub cache: Arc<ImageCache>,
    pub edits: Mutex<()>,
    pub scan_epoch: Mutex<u64>,
    pending_prefetch: Mutex<Vec<(String, ImageTier)>>,
    prefetch_ready: Condvar,
}

impl MediaRegistry {
    pub fn new(cache: Arc<ImageCache>) -> Self {
        Self {
            assets: RwLock::new(HashMap::new()),
            cache,
            scan_epoch: Mutex::new(0),
            edits: Mutex::new(()),
            pending_prefetch: Mutex::new(Vec::new()),
            prefetch_ready: Condvar::new(),
        }
    }

    pub fn prefetch(&self, ids: Vec<String>, tier: ImageTier) {
        let mut queue = self.pending_prefetch.lock().unwrap();
        queue.clear();
        for id in ids.into_iter().take(6) {
            if !queue.iter().any(|(key, _)| key == &id) {
                queue.push((id, tier));
            }
        }
        queue.reverse();
        self.prefetch_ready.notify_one();
    }
    pub fn start_prefetch(self: &Arc<Self>) {
        let reg = self.clone();
        std::thread::spawn(move || loop {
            let (id, tier) = {
                let mut queue = reg.pending_prefetch.lock().unwrap();
                while queue.is_empty() {
                    queue = reg.prefetch_ready.wait(queue).unwrap()
                }
                queue.pop().unwrap()
            };
            if let Some(asset) = reg.get_asset(&id) {
                let _ = reg.cache.get_or_generate(&asset, tier);
            }
        });
    }
    pub fn replace_assets(&self, list: &[MediaAsset]) {
        self.pending_prefetch.lock().unwrap().clear();
        if let Ok(mut map) = self.assets.write() {
            map.clear();
            for item in list {
                map.insert(item.id.clone(), item.clone());
            }
        }
    }

    pub fn get_asset(&self, id: &str) -> Option<MediaAsset> {
        self.assets.read().ok()?.get(id).cloned()
    }
}

struct ProtocolJob {
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
}

/// LIFO (newest-first) worker pool so rapid scrolling across 1,000+ SD card photos
/// ALWAYS decodes the currently visible viewport FIRST instead of stalling behind
/// hundreds of scrolled-past photos! Also separates slow FFmpeg video thumbnails
/// into a dedicated 2-worker pool so videos never starve photo thumbnails.
pub struct ProtocolScheduler {
    photo_thumb_stack: Arc<(Mutex<Vec<ProtocolJob>>, Condvar)>,
    video_thumb_stack: Arc<(Mutex<Vec<ProtocolJob>>, Condvar)>,
    registry: Arc<MediaRegistry>,
    interactive: rayon::ThreadPool,
}

impl ProtocolScheduler {
    pub fn new(registry: Arc<MediaRegistry>) -> Self {
        let photo_thumb_stack = Arc::new((Mutex::new(Vec::<ProtocolJob>::new()), Condvar::new()));
        let video_thumb_stack = Arc::new((Mutex::new(Vec::<ProtocolJob>::new()), Condvar::new()));

        // 6 LIFO workers for photo thumbnails (fast SD card seek + SIMD resize)
        for _ in 0..6 {
            let stack = Arc::clone(&photo_thumb_stack);
            let reg = Arc::clone(&registry);
            thread::spawn(move || loop {
                let job = {
                    let (lock, cvar) = &*stack;
                    let mut guard = lock.lock().unwrap();
                    while guard.is_empty() {
                        guard = cvar.wait(guard).unwrap();
                    }
                    // LIFO pop: newest visible card jumps straight to the front!
                    guard.pop().unwrap()
                };
                let resp = handle_protocol_request(Arc::clone(&reg), job.request);
                job.responder.respond(resp);
            });
        }

        // 2 LIFO workers for video/HIF FFmpeg thumbnail jobs (prevents SD card I/O thrashing)
        for _ in 0..2 {
            let stack = Arc::clone(&video_thumb_stack);
            let reg = Arc::clone(&registry);
            thread::spawn(move || loop {
                let job = {
                    let (lock, cvar) = &*stack;
                    let mut guard = lock.lock().unwrap();
                    while guard.is_empty() {
                        guard = cvar.wait(guard).unwrap();
                    }
                    guard.pop().unwrap()
                };
                let resp = handle_protocol_request(Arc::clone(&reg), job.request);
                job.responder.respond(resp);
            });
        }

        Self {
            interactive: rayon::ThreadPoolBuilder::new()
                .num_threads(2)
                .build()
                .expect("interactive pool"),
            photo_thumb_stack,
            video_thumb_stack,
            registry,
        }
    }

    pub fn cancel_queued_thumbs(&self, tickets: std::collections::HashSet<String>) {
        for pool in [&self.photo_thumb_stack, &self.video_thumb_stack] {
            let mut cancelled = Vec::new();
            {
                let mut queue = pool.0.lock().unwrap();
                for i in (0..queue.len()).rev() {
                    if queue[i]
                        .request
                        .uri()
                        .query()
                        .is_some_and(|s| tickets.contains(s))
                    {
                        cancelled.push(queue.remove(i));
                    }
                }
            }
            for job in cancelled {
                job.responder
                    .respond(error_response(StatusCode::GONE, "Thumbnail left viewport"));
            }
        }
    }

    pub fn dispatch(&self, request: Request<Vec<u8>>, responder: UriSchemeResponder) {
        let path = request.uri().path().trim_start_matches('/');
        let mut segs = path.split('/');
        let kind = segs.next().unwrap_or("");
        let raw_id = segs.next().unwrap_or("");
        let asset_id = raw_id.split('?').next().unwrap_or(raw_id);

        if kind == "thumb" {
            let is_heavy = self
                .registry
                .get_asset(asset_id)
                .map(|a| {
                    a.kind == AssetKind::Video
                        || matches!(a.kind, AssetKind::HifOnly | AssetKind::PairedRawHif)
                })
                .unwrap_or(false);

            let target = if is_heavy {
                &self.video_thumb_stack
            } else {
                &self.photo_thumb_stack
            };

            let (lock, cvar) = &**target;
            let mut guard = lock.lock().unwrap();
            guard.push(ProtocolJob { request, responder });
            cvar.notify_one();
            return;
        }

        // High-priority interactive requests (loupe preview, 100% full RAW, video playback Range)
        let reg = Arc::clone(&self.registry);
        self.interactive.spawn(move || {
            let response = handle_protocol_request(reg, request);
            responder.respond(response);
        });
    }
}

/// Handles `photoview://localhost/{tier}/{asset_id}` asynchronously on a background worker thread.
/// Supports `thumb`, `preview`, `full`, and `video` (with HTTP 206 Partial Content Range streaming).
pub fn handle_protocol_request(
    registry: Arc<MediaRegistry>,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let path = request.uri().path().trim_start_matches('/');
    let mut segments = path.split('/');
    let kind = segments.next().unwrap_or("");
    let raw_id = segments.next().unwrap_or("");
    let asset_id = raw_id.split('?').next().unwrap_or(raw_id);

    let asset = match registry.get_asset(asset_id) {
        Some(a) => a,
        None => return error_response(StatusCode::NOT_FOUND, "Asset not found"),
    };

    if kind == "video" {
        let vp = match asset.video_path.as_deref() {
            Some(p) => p,
            None => return error_response(StatusCode::NOT_FOUND, "Video path missing"),
        };
        let range_header = request
            .headers()
            .get("range")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());
        return serve_video_range(Path::new(vp), range_header.as_deref());
    }

    let tier = match kind {
        "thumb" => ImageTier::Thumb,
        "preview" => ImageTier::Preview,
        "full" => ImageTier::Full,
        _ => return error_response(StatusCode::BAD_REQUEST, "Unknown media tier"),
    };

    match registry.cache.get_or_generate(&asset, tier) {
        Ok((bytes, is_true_full)) => Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", "image/jpeg")
            .header("Access-Control-Allow-Origin", "*")
            .header("Access-Control-Expose-Headers", "X-PhotoView-True-Full")
            .header(
                "X-PhotoView-True-Full",
                if is_true_full { "1" } else { "0" },
            )
            .header("Cache-Control", "public, max-age=3600")
            .body(bytes.as_ref().clone())
            .unwrap_or_else(|_| {
                error_response(StatusCode::INTERNAL_SERVER_ERROR, "Response build error")
            }),
        Err(err) => error_response(StatusCode::INTERNAL_SERVER_ERROR, &err),
    }
}

fn serve_video_range(path: &Path, range_header: Option<&str>) -> Response<Vec<u8>> {
    let mut file = match File::open(path) {
        Ok(f) => f,
        Err(e) => return error_response(StatusCode::NOT_FOUND, &e.to_string()),
    };
    let file_len = match file.metadata() {
        Ok(m) => m.len(),
        Err(e) => return error_response(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    };

    let content_type = match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("mov") => "video/quicktime",
        _ => "video/mp4",
    };

    const MAX_CHUNK: u64 = 4 * 1024 * 1024;

    let (start, end, is_partial) = if let Some(range) = range_header {
        if let Some(spec) = range.strip_prefix("bytes=") {
            let mut parts = spec.split('-');
            let s = parts
                .next()
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(0);
            let req_e = parts
                .next()
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or_else(|| (s + MAX_CHUNK - 1).min(file_len.saturating_sub(1)));
            let e = req_e.min(s + MAX_CHUNK - 1).min(file_len.saturating_sub(1));
            (s, e, true)
        } else {
            (0, (MAX_CHUNK - 1).min(file_len.saturating_sub(1)), true)
        }
    } else {
        (
            0,
            (MAX_CHUNK - 1).min(file_len.saturating_sub(1)),
            file_len > MAX_CHUNK,
        )
    };

    if start >= file_len || start > end {
        return Response::builder()
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header("Content-Range", format!("bytes */{file_len}"))
            .body(Vec::new())
            .unwrap();
    }

    let len = (end - start + 1) as usize;
    let mut buf = vec![0u8; len];
    if file.seek(SeekFrom::Start(start)).is_err() || file.read_exact(&mut buf).is_err() {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Failed to read video range",
        );
    }

    let mut builder = Response::builder()
        .status(if is_partial {
            StatusCode::PARTIAL_CONTENT
        } else {
            StatusCode::OK
        })
        .header("Content-Type", content_type)
        .header("Accept-Ranges", "bytes")
        .header("Content-Length", len.to_string())
        .header("Access-Control-Allow-Origin", "*");

    if is_partial {
        builder = builder.header("Content-Range", format!("bytes {start}-{end}/{file_len}"));
    }

    builder.body(buf).unwrap_or_else(|_| {
        error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Video response build error",
        )
    })
}

fn error_response(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Content-Type", "text/plain; charset=utf-8")
        .header("Access-Control-Allow-Origin", "*")
        .body(msg.as_bytes().to_vec())
        .unwrap()
}
