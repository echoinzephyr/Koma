use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;

use tauri::http::{Request, Response, StatusCode};
use tauri::UriSchemeResponder;

use crate::cache::ImageTier;
use crate::io_scheduler::{scheduler, Priority, PrioritySignal, Request as IoRequest};
use crate::models::AssetKind;

pub use crate::media_registry::MediaRegistry;

struct ThumbControl {
    cancelled: AtomicBool,
    priority: Arc<PrioritySignal>,
}

struct ProtocolJob {
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
    epoch: u64,
    control: Arc<ThumbControl>,
}

impl ProtocolJob {
    fn ticket(&self) -> Option<&str> {
        self.request
            .uri()
            .query()?
            .split('&')
            .find(|field| field.starts_with("grid="))
    }
}

type ThumbQueue = Arc<(Mutex<Vec<ProtocolJob>>, Condvar)>;
type ThumbTickets = Arc<Mutex<HashMap<String, Arc<ThumbControl>>>>;

fn thumb_workers(
    count: usize,
    registry: &Arc<MediaRegistry>,
    tickets: &ThumbTickets,
) -> ThumbQueue {
    let stack: ThumbQueue = Arc::new((Mutex::default(), Condvar::new()));
    for _ in 0..count {
        let queue = stack.clone();
        let registry = registry.clone();
        let tickets = tickets.clone();
        thread::spawn(move || loop {
            let job = {
                let guard = queue.0.lock().unwrap_or_else(|e| e.into_inner());
                queue
                    .1
                    .wait_while(guard, |jobs| jobs.is_empty())
                    .unwrap_or_else(|e| e.into_inner())
                    .pop()
            };
            let Some(job) = job else { continue };
            let ticket = job.ticket().map(str::to_owned);
            let cancelled =
                || registry.epoch() != job.epoch || job.control.cancelled.load(Ordering::Acquire);
            let response = handle_protocol_request(
                &registry,
                job.epoch,
                job.request,
                &IoRequest::new(Priority::Visible, &cancelled)
                    .shared(job.control.priority.clone(), &cancelled),
            );
            if let Some(ticket) = ticket {
                tickets.lock().unwrap_or_else(|e| e.into_inner()).remove(&ticket);
            }
            job.responder.respond(response);
        });
    }
    stack
}

pub struct ProtocolScheduler {
    photo_thumb_stack: ThumbQueue,
    video_thumb_stack: ThumbQueue,
    background_thumb_stack: ThumbQueue,
    tickets: ThumbTickets,
    registry: Arc<MediaRegistry>,
    interactive: rayon::ThreadPool,
}

impl ProtocolScheduler {
    pub fn new(registry: Arc<MediaRegistry>) -> Self {
        let tickets = ThumbTickets::default();
        Self {
            photo_thumb_stack: thumb_workers(6, &registry, &tickets),
            video_thumb_stack: thumb_workers(2, &registry, &tickets),
            background_thumb_stack: thumb_workers(2, &registry, &tickets),
            interactive: rayon::ThreadPoolBuilder::new()
                .num_threads(2)
                .build()
                .expect("interactive pool"),
            registry,
            tickets,
        }
    }

    pub fn cancel_queued_thumbs(&self, cancelled: std::collections::HashSet<String>) {
        {
            let mut tickets = self.tickets.lock().unwrap_or_else(|e| e.into_inner());
            for key in &cancelled {
                if let Some(control) = tickets.remove(key) {
                    control.cancelled.store(true, Ordering::Release);
                }
            }
        }
        self.discard_thumbs(|job| {
            job.ticket()
                .is_some_and(|ticket| cancelled.contains(ticket))
        });
        scheduler().wake_all();
    }

    pub fn promote_queued_thumbs(&self, visible: std::collections::HashSet<String>) {
        {
            let tickets = self.tickets.lock().unwrap_or_else(|e| e.into_inner());
            for key in &visible {
                if let Some(control) = tickets.get(key) {
                    control.priority.raise(Priority::Visible as u8);
                }
            }
        }
        let mut background = self
            .background_thumb_stack
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let mut index = 0;
        while index < background.len() {
            if background[index]
                .ticket()
                .is_some_and(|ticket| visible.contains(ticket))
            {
                let job = background.remove(index);
                let queue = self.visible_queue(job.request.uri().path());
                queue.0.lock().unwrap_or_else(|e| e.into_inner()).push(job);
                queue.1.notify_one();
            } else {
                index += 1;
            }
        }
    }

    pub fn cancel_for_folder_switch(&self) {
        self.registry.cancel_prefetch();
        self.discard_thumbs(|job| job.epoch != self.registry.epoch());
        scheduler().wake_all();
    }

    fn discard_thumbs(&self, should_cancel: impl Fn(&ProtocolJob) -> bool) {
        for pool in [
            &self.photo_thumb_stack,
            &self.video_thumb_stack,
            &self.background_thumb_stack,
        ] {
            let mut queue = pool.0.lock().unwrap_or_else(|e| e.into_inner());
            let mut cancelled = Vec::new();
            for index in (0..queue.len()).rev() {
                if should_cancel(&queue[index]) {
                    cancelled.push(queue.remove(index));
                }
            }
            drop(queue);
            for job in cancelled {
                let cors_origin = request_cors_origin(&job.request);
                if let Some(ticket) = job.ticket() {
                    self.tickets
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .remove(ticket);
                }
                job.responder.respond(error_response(
                    StatusCode::GONE,
                    "Thumbnail cancelled",
                    cors_origin,
                ));
            }
        }
    }

    fn visible_queue(&self, path: &str) -> &ThumbQueue {
        let id = path
            .trim_start_matches('/')
            .split('/')
            .nth(1)
            .unwrap_or_default();
        let heavy = self.registry.get_asset(id).is_some_and(|asset| {
            matches!(
                asset.kind,
                AssetKind::Video | AssetKind::HifOnly | AssetKind::PairedRawHif
            )
        });
        if heavy {
            &self.video_thumb_stack
        } else {
            &self.photo_thumb_stack
        }
    }

    pub fn dispatch(&self, request: Request<Vec<u8>>, responder: UriSchemeResponder) {
        let epoch = self.registry.epoch();
        if request
            .uri()
            .path()
            .trim_start_matches('/')
            .starts_with("thumb/")
        {
            let background = request
                .uri()
                .query()
                .is_some_and(|query| query.split('&').any(|field| field == "background=1"));
            let target = if background {
                &self.background_thumb_stack
            } else {
                self.visible_queue(request.uri().path())
            };
            let priority = if background {
                Priority::Background
            } else {
                Priority::Visible
            };
            let control = Arc::new(ThumbControl {
                cancelled: AtomicBool::new(false),
                priority: PrioritySignal::new(priority),
            });
            let job = ProtocolJob {
                request,
                responder,
                epoch,
                control,
            };
            if let Some(ticket) = job.ticket() {
                self.tickets
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .insert(ticket.to_owned(), job.control.clone());
            }
            target.0.lock().unwrap_or_else(|e| e.into_inner()).push(job);
            target.1.notify_one();
            return;
        }
        let registry = self.registry.clone();
        self.interactive.spawn(move || {
            let cancelled = || registry.epoch() != epoch;
            let io = IoRequest::new(Priority::Interactive, &cancelled);
            responder.respond(handle_protocol_request(&registry, epoch, request, &io));
        });
    }
}

fn allowed_cors_origin(origin_header: Option<&str>) -> Option<&'static str> {
    const TRUSTED_ORIGINS: [&str; 5] = [
        "http://tauri.localhost",
        "https://tauri.localhost",
        "tauri://localhost",
        "http://127.0.0.1:1420",
        "http://localhost:1420",
    ];
    match origin_header.map(str::trim).filter(|s| !s.is_empty()) {
        None => Some("http://tauri.localhost"),
        Some(origin) => TRUSTED_ORIGINS
            .iter()
            .copied()
            .find(|trusted| trusted.eq_ignore_ascii_case(origin)),
    }
}

fn request_cors_origin(request: &Request<Vec<u8>>) -> Option<&'static str> {
    let origin = request.headers().get("origin").and_then(|v| v.to_str().ok());
    allowed_cors_origin(origin)
}

fn apply_cors_headers(
    mut builder: tauri::http::response::Builder,
    cors_origin: Option<&'static str>,
) -> tauri::http::response::Builder {
    if let Some(origin) = cors_origin {
        builder = builder
            .header("Access-Control-Allow-Origin", origin)
            .header("Vary", "Origin");
    }
    builder
}

/// Handles `photoview://localhost/{tier}/{asset_id}` asynchronously on a background worker thread.
/// Supports `thumb`, `preview`, `full`, and `video` (with HTTP 206 Partial Content Range streaming).
fn handle_protocol_request(
    registry: &MediaRegistry,
    epoch: u64,
    request: Request<Vec<u8>>,
    io: &IoRequest<'_>,
) -> Response<Vec<u8>> {
    let cors_origin = request_cors_origin(&request);
    let path = request.uri().path().trim_start_matches('/');
    let mut segments = path.split('/');
    let kind = segments.next().unwrap_or("");
    let raw_id = segments.next().unwrap_or("");
    let asset_id = raw_id.split('?').next().unwrap_or(raw_id);

    if kind == "album-cover" {
        return serve_album_cover(&registry.cache.paths, asset_id, cors_origin);
    }
    if io.check().is_err() {
        return error_response(StatusCode::GONE, "Request cancelled", cors_origin);
    }

    let asset = match registry.get_visible_asset(asset_id, epoch) {
        Some(a) => a,
        None => return error_response(StatusCode::NOT_FOUND, "Asset not found", cors_origin),
    };

    if kind == "video" {
        let vp = match asset.video_path.as_deref() {
            Some(p) => p,
            None => {
                return error_response(StatusCode::NOT_FOUND, "Video path missing", cors_origin);
            }
        };
        let range_header = request
            .headers()
            .get("range")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());
        return serve_video_range(Path::new(vp), range_header.as_deref(), io, cors_origin);
    }

    let tier = match kind {
        "thumb" => ImageTier::Thumb,
        "preview" => ImageTier::Preview,
        "full" => ImageTier::Full,
        _ => return error_response(StatusCode::BAD_REQUEST, "Unknown media tier", cors_origin),
    };

    match registry.cache.generate(&asset, tier, io) {
        Ok((bytes, is_true_full)) => apply_cors_headers(
            Response::builder()
                .status(StatusCode::OK)
                .header("Content-Type", sniff_image_content_type(bytes.as_ref()))
                .header("Access-Control-Expose-Headers", "X-PhotoView-True-Full")
                .header(
                    "X-PhotoView-True-Full",
                    if is_true_full { "1" } else { "0" },
                )
                .header("Cache-Control", "public, max-age=3600"),
            cors_origin,
        )
        .body(bytes.as_ref().clone())
        .unwrap_or_else(|_| {
            error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Response build error",
                cors_origin,
            )
        }),
        Err(_) if io.check().is_err() => {
            error_response(StatusCode::GONE, "Request cancelled", cors_origin)
        }
        Err(err) => error_response(StatusCode::INTERNAL_SERVER_ERROR, &err, cors_origin),
    }
}

fn serve_album_cover(
    paths: &crate::paths::AppPaths,
    album_id: &str,
    cors_origin: Option<&'static str>,
) -> Response<Vec<u8>> {
    let Some(file_path) = crate::albums::album_cover_path(paths, album_id) else {
        return error_response(StatusCode::BAD_REQUEST, "Invalid album id", cors_origin);
    };
    let bytes = match std::fs::read(&file_path) {
        Ok(b) => b,
        Err(_) => {
            return error_response(StatusCode::NOT_FOUND, "Album cover not found", cors_origin);
        }
    };
    apply_cors_headers(
        Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", sniff_image_content_type(&bytes))
            .header("Cache-Control", "public, max-age=31536000"),
        cors_origin,
    )
    .body(bytes)
    .unwrap_or_else(|_| {
        error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Response build error",
            cors_origin,
        )
    })
}

fn sniff_image_content_type(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else {
        "image/jpeg"
    }
}

fn serve_video_range(
    path: &Path,
    range_header: Option<&str>,
    io: &IoRequest<'_>,
    cors_origin: Option<&'static str>,
) -> Response<Vec<u8>> {
    let permit = match io.acquire(path) {
        Ok(permit) => permit,
        Err(_) => return error_response(StatusCode::GONE, "Video request cancelled", cors_origin),
    };
    let file = match File::open(path) {
        Ok(f) => f,
        Err(e) => return error_response(StatusCode::NOT_FOUND, &e.to_string(), cors_origin),
    };
    let mut file = permit.meter(file);
    let file_len = match file.len() {
        Ok(len) => len,
        Err(e) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                &e.to_string(),
                cors_origin,
            );
        }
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
                .unwrap_or_else(|| {
                    (s.saturating_add(MAX_CHUNK - 1)).min(file_len.saturating_sub(1))
                });
            let e = req_e
                .min(s.saturating_add(MAX_CHUNK - 1))
                .min(file_len.saturating_sub(1));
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
        return apply_cors_headers(
            Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header("Content-Range", format!("bytes */{file_len}")),
            cors_origin,
        )
        .body(Vec::new())
        .unwrap();
    }

    let len = (end - start + 1) as usize;
    let mut buf = vec![0u8; len];
    if file.seek(SeekFrom::Start(start)).is_err() || file.read_exact(&mut buf).is_err() {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Failed to read video range",
            cors_origin,
        );
    }

    drop(file);
    drop(permit);
    let mut builder = apply_cors_headers(
        Response::builder()
            .status(if is_partial {
                StatusCode::PARTIAL_CONTENT
            } else {
                StatusCode::OK
            })
            .header("Content-Type", content_type)
            .header("Accept-Ranges", "bytes")
            .header("Content-Length", len.to_string()),
        cors_origin,
    );

    if is_partial {
        builder = builder.header("Content-Range", format!("bytes {start}-{end}/{file_len}"));
    }

    builder.body(buf).unwrap_or_else(|_| {
        error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Video response build error",
            cors_origin,
        )
    })
}

fn error_response(
    status: StatusCode,
    msg: &str,
    cors_origin: Option<&'static str>,
) -> Response<Vec<u8>> {
    apply_cors_headers(
        Response::builder()
            .status(status)
            .header("Content-Type", "text/plain; charset=utf-8"),
        cors_origin,
    )
    .body(msg.as_bytes().to_vec())
    .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cors_origin_allows_local_webview_and_rejects_external_origins() {
        assert_eq!(allowed_cors_origin(None), Some("http://tauri.localhost"));
        assert_eq!(
            allowed_cors_origin(Some("http://tauri.localhost")),
            Some("http://tauri.localhost")
        );
        assert_eq!(
            allowed_cors_origin(Some("https://tauri.localhost")),
            Some("https://tauri.localhost")
        );
        assert_eq!(
            allowed_cors_origin(Some("http://127.0.0.1:1420")),
            Some("http://127.0.0.1:1420")
        );
        assert_eq!(allowed_cors_origin(Some("https://evil.example")), None);
    }
}
