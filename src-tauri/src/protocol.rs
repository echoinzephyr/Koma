use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, RwLock};
use std::thread;

use tauri::http::{Request, Response, StatusCode};
use tauri::UriSchemeResponder;

use crate::cache::{ImageCache, ImageTier};
use crate::io_scheduler::{scheduler, Priority, PrioritySignal, Request as IoRequest};
use crate::models::{AssetKind, MediaAsset};

pub struct MediaRegistry {
    pub assets: RwLock<HashMap<String, MediaAsset>>,
    pub cache: Arc<ImageCache>,
    pub edits: Mutex<()>,
    pub scan_epoch: AtomicU64,
    pub scan_publication: Mutex<()>,
    pub published_epoch: AtomicU64,
    pending_prefetch: Mutex<Vec<(String, ImageTier, u64)>>,
    prefetch_ready: Condvar,
}

impl MediaRegistry {
    pub fn new(cache: Arc<ImageCache>) -> Self {
        Self {
            assets: RwLock::new(HashMap::new()),
            cache,
            scan_epoch: AtomicU64::new(0),
            scan_publication: Mutex::new(()),
            published_epoch: AtomicU64::new(0),
            edits: Mutex::new(()),
            pending_prefetch: Mutex::new(Vec::new()),
            prefetch_ready: Condvar::new(),
        }
    }

    pub fn epoch(&self) -> u64 {
        self.scan_epoch.load(Ordering::Acquire)
    }

    pub fn prefetch(&self, ids: Vec<String>, tier: ImageTier) {
        let mut queue = self.pending_prefetch.lock().unwrap();
        queue.clear();
        let epoch = self.epoch();
        for id in ids.into_iter().take(6) {
            if !queue.iter().any(|(key, _, _)| key == &id) {
                queue.push((id, tier, epoch));
            }
        }
        queue.reverse();
        self.prefetch_ready.notify_one();
    }
    pub fn start_prefetch(self: &Arc<Self>) {
        let reg = self.clone();
        std::thread::spawn(move || loop {
            let (id, tier, epoch) = {
                let mut queue = reg.pending_prefetch.lock().unwrap();
                while queue.is_empty() {
                    queue = reg.prefetch_ready.wait(queue).unwrap()
                }
                queue.pop().unwrap()
            };
            if let Some(asset) = reg.get_visible_asset(&id, epoch) {
                let cancelled = || reg.epoch() != epoch;
                let _ = reg.cache.generate(
                    &asset,
                    tier,
                    &IoRequest::new(Priority::Background, &cancelled),
                );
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
            self.published_epoch.store(self.epoch(), Ordering::Release);
        }
    }

    pub fn get_visible_asset(&self, id: &str, epoch: u64) -> Option<MediaAsset> {
        let map = self.assets.read().ok()?;
        if self.published_epoch.load(Ordering::Acquire) != epoch || self.epoch() != epoch {
            return None;
        }
        map.get(id).cloned()
    }

    pub fn get_asset(&self, id: &str) -> Option<MediaAsset> {
        self.assets.read().ok()?.get(id).cloned()
    }

    pub fn insert_asset(&self, asset: MediaAsset) {
        if let Ok(mut map) = self.assets.write() {
            map.insert(asset.id.clone(), asset);
        }
    }

    pub fn remove_asset(&self, id: &str) {
        if let Ok(mut map) = self.assets.write() {
            map.remove(id);
        }
    }
}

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
                let guard = queue.0.lock().unwrap();
                queue
                    .1
                    .wait_while(guard, |jobs| jobs.is_empty())
                    .unwrap()
                    .pop()
                    .unwrap()
            };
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
                tickets.lock().unwrap().remove(&ticket);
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
            let mut tickets = self.tickets.lock().unwrap();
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
            let tickets = self.tickets.lock().unwrap();
            for key in &visible {
                if let Some(control) = tickets.get(key) {
                    control.priority.raise(Priority::Visible as u8);
                }
            }
        }
        let mut background = self.background_thumb_stack.0.lock().unwrap();
        let mut index = 0;
        while index < background.len() {
            if background[index]
                .ticket()
                .is_some_and(|ticket| visible.contains(ticket))
            {
                let job = background.remove(index);
                let queue = self.visible_queue(job.request.uri().path());
                queue.0.lock().unwrap().push(job);
                queue.1.notify_one();
            } else {
                index += 1;
            }
        }
    }

    pub fn cancel_for_folder_switch(&self) {
        self.registry.pending_prefetch.lock().unwrap().clear();
        self.discard_thumbs(|job| job.epoch != self.registry.epoch());
        scheduler().wake_all();
    }

    fn discard_thumbs(&self, should_cancel: impl Fn(&ProtocolJob) -> bool) {
        for pool in [
            &self.photo_thumb_stack,
            &self.video_thumb_stack,
            &self.background_thumb_stack,
        ] {
            let mut queue = pool.0.lock().unwrap();
            let mut cancelled = Vec::new();
            for index in (0..queue.len()).rev() {
                if should_cancel(&queue[index]) {
                    cancelled.push(queue.remove(index));
                }
            }
            drop(queue);
            for job in cancelled {
                if let Some(ticket) = job.ticket() {
                    self.tickets.lock().unwrap().remove(ticket);
                }
                job.responder
                    .respond(error_response(StatusCode::GONE, "Thumbnail cancelled"));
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
                    .unwrap()
                    .insert(ticket.to_owned(), job.control.clone());
            }
            target.0.lock().unwrap().push(job);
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

/// Handles `photoview://localhost/{tier}/{asset_id}` asynchronously on a background worker thread.
/// Supports `thumb`, `preview`, `full`, and `video` (with HTTP 206 Partial Content Range streaming).
fn handle_protocol_request(
    registry: &MediaRegistry,
    epoch: u64,
    request: Request<Vec<u8>>,
    io: &IoRequest<'_>,
) -> Response<Vec<u8>> {
    if io.check().is_err() {
        return error_response(StatusCode::GONE, "Request cancelled");
    }
    let path = request.uri().path().trim_start_matches('/');
    let mut segments = path.split('/');
    let kind = segments.next().unwrap_or("");
    let raw_id = segments.next().unwrap_or("");
    let asset_id = raw_id.split('?').next().unwrap_or(raw_id);

    let asset = match registry.get_visible_asset(asset_id, epoch) {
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
        return serve_video_range(Path::new(vp), range_header.as_deref(), io);
    }

    let tier = match kind {
        "thumb" => ImageTier::Thumb,
        "preview" => ImageTier::Preview,
        "full" => ImageTier::Full,
        _ => return error_response(StatusCode::BAD_REQUEST, "Unknown media tier"),
    };

    match registry.cache.generate(&asset, tier, io) {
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
        Err(_) if io.check().is_err() => error_response(StatusCode::GONE, "Request cancelled"),
        Err(err) => error_response(StatusCode::INTERNAL_SERVER_ERROR, &err),
    }
}

fn serve_video_range(
    path: &Path,
    range_header: Option<&str>,
    io: &IoRequest<'_>,
) -> Response<Vec<u8>> {
    let permit = match io.acquire(path) {
        Ok(permit) => permit,
        Err(_) => return error_response(StatusCode::GONE, "Video request cancelled"),
    };
    let file = match File::open(path) {
        Ok(f) => f,
        Err(e) => return error_response(StatusCode::NOT_FOUND, &e.to_string()),
    };
    let mut file = permit.meter(file);
    let file_len = match file.len() {
        Ok(len) => len,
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

    drop(file);
    drop(permit);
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
