use crate::storage_device::{self, DeviceProbe, Media, SharedPermit};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU8, Ordering::Relaxed},
        Arc, Condvar, Mutex, OnceLock, Weak,
    },
    time::Instant,
};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
#[repr(u8)]
pub enum Priority {
    Interactive,
    Visible,
    Background,
}

pub struct PrioritySignal {
    value: AtomicU8,
    children: Mutex<Vec<Weak<PrioritySignal>>>,
}

impl PrioritySignal {
    pub fn new(priority: Priority) -> Arc<Self> {
        Arc::new(Self {
            value: AtomicU8::new(priority as u8),
            children: Mutex::default(),
        })
    }

    pub fn link(&self, child: &Arc<Self>) {
        let mut children = self.children.lock().unwrap();
        children.retain(|signal| signal.strong_count() > 0);
        children.push(Arc::downgrade(child));
        child.raise(self.value.load(Relaxed));
    }

    pub(crate) fn raise(&self, priority: u8) {
        let children = self.children.lock().unwrap();
        if self.value.fetch_min(priority, Relaxed) > priority {
            for child in children.iter().filter_map(Weak::upgrade) {
                child.raise(priority);
            }
            scheduler().wake_all();
        }
    }
}

#[derive(Clone)]
pub struct Request<'a> {
    priority: Arc<PrioritySignal>,
    cancelled: &'a (dyn Fn() -> bool + Sync),
}

impl<'a> Request<'a> {
    pub fn new(priority: Priority, cancelled: &'a (dyn Fn() -> bool + Sync)) -> Self {
        Self {
            priority: PrioritySignal::new(priority),
            cancelled,
        }
    }

    pub fn priority(&self) -> Priority {
        match self.priority.value.load(Relaxed) {
            0 => Priority::Interactive,
            1 => Priority::Visible,
            _ => Priority::Background,
        }
    }

    pub fn shared<'b>(
        &self,
        priority: Arc<PrioritySignal>,
        cancelled: &'b (dyn Fn() -> bool + Sync),
    ) -> Request<'b> {
        Request {
            priority,
            cancelled,
        }
    }

    pub fn new_priority(&self) -> Arc<PrioritySignal> {
        let priority = PrioritySignal::new(self.priority());
        self.link(&priority);
        priority
    }

    pub fn link(&self, priority: &Arc<PrioritySignal>) {
        self.priority.link(priority);
    }

    pub fn check(&self) -> io::Result<()> {
        if (self.cancelled)() {
            Err(io::Error::new(io::ErrorKind::Interrupted, "Read cancelled"))
        } else {
            Ok(())
        }
    }

    pub fn acquire(&self, path: &Path) -> io::Result<Permit> {
        self.check()?;
        let (key, volume) = scheduler().resolve(path);
        let local = volume.acquire(self)?;
        let mechanical = volume.state.lock().unwrap().media == Media::Mechanical;
        let shared = if mechanical {
            Some(SharedPermit::acquire(&key, local.background, || {
                self.check()
            })?)
        } else {
            None
        };
        self.check()?;
        Ok(Permit {
            _shared: shared,
            local,
        })
    }

    pub fn write(
        &self,
        path: &Path,
        mut writer: impl std::io::Write,
        bytes: &[u8],
    ) -> io::Result<()> {
        self.check()?;
        if !is_mechanical(path) {
            return writer.write_all(bytes);
        }
        for part in bytes.chunks(1024 * 1024) {
            let permit = self.acquire(path)?;
            writer.write_all(part)?;
            permit.count_export_yield();
        }
        Ok(())
    }

    pub fn begin_export(&self, path: &Path) -> io::Result<ExportTurn> {
        let volume = scheduler().volume(path);
        let mut state = volume.state.lock().unwrap();
        loop {
            self.check()?;
            let limit = export_limit_for_media(state.media);
            if state.export_streams < limit {
                state.export_streams += 1;
                drop(state);
                return Ok(ExportTurn(volume));
            }
            state = volume.changed.wait(state).unwrap();
        }
    }

    pub fn with_file<T>(
        &self,
        path: &Path,
        read: impl FnOnce(&mut Metered<File>) -> io::Result<T>,
    ) -> io::Result<T> {
        let permit = self.acquire(path.parent().unwrap_or(path))?;
        let mut file = permit.meter(File::open(path)?);
        read(&mut file)
    }

    pub fn read(&self, path: &Path) -> io::Result<Vec<u8>> {
        self.with_file(path, |file| {
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes)?;
            Ok(bytes)
        })
    }

    pub fn external<T>(
        &self,
        path: &Path,
        operation: ExternalRead,
        run: impl FnOnce() -> T,
    ) -> io::Result<T> {
        let permit = self.acquire(path)?;
        let start = Instant::now();
        let value = run();
        permit.local.volume.update(|metrics| {
            let stat = match operation {
                ExternalRead::Ffmpeg => &mut metrics.ffmpeg,
                ExternalRead::Ffprobe => &mut metrics.ffprobe,
                ExternalRead::Raw => &mut metrics.raw_decode,
            };
            stat.count += 1;
            stat.elapsed_ms += millis(start);
        });
        Ok(value)
    }
}

pub enum ExternalRead {
    Ffmpeg,
    Ffprobe,
    Raw,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WaitMetrics {
    granted: u64,
    total_wait_ms: u64,
    max_wait_ms: u64,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExternalMetrics {
    count: u64,
    elapsed_ms: u64,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeMetrics {
    bytes_read: u64,
    read_ops: u64,
    source_loads: u64,
    cache_hits: u64,
    preview_reuse_hits: u64,
    export_yield_count: u64,
    interactive: WaitMetrics,
    visible: WaitMetrics,
    background: WaitMetrics,
    ffmpeg: ExternalMetrics,
    ffprobe: ExternalMetrics,
    raw_decode: ExternalMetrics,
}

fn millis(start: Instant) -> u64 {
    start.elapsed().as_millis() as u64
}

pub struct IoScheduler {
    volumes: Mutex<HashMap<String, Arc<Volume>>>,
    routes: Mutex<lru::LruCache<PathBuf, (String, Arc<Volume>)>>,
    drives: Mutex<HashMap<String, DeviceProbe>>,
    overrides: Mutex<HashMap<String, Media>>,
    constrained: Mutex<std::collections::HashSet<String>>,
    metrics_enabled: bool,
}

pub fn scheduler() -> &'static IoScheduler {
    static INSTANCE: OnceLock<IoScheduler> = OnceLock::new();
    INSTANCE.get_or_init(|| IoScheduler {
        volumes: Mutex::default(),
        routes: Mutex::new(lru::LruCache::new(2048.try_into().unwrap())),
        drives: Mutex::default(),
        overrides: Mutex::default(),
        constrained: Mutex::default(),
        metrics_enabled: cfg!(debug_assertions)
            || std::env::var_os("KOMA_IO_METRICS").is_some_and(|value| value == "1"),
    })
}

pub fn parse_override_media(mode: &str) -> Option<Media> {
    match mode.trim().to_ascii_lowercase().as_str() {
        "fast" => Some(Media::Fast),
        "fastcard" | "fast_card" => Some(Media::FastCard),
        "constrained" => Some(Media::Constrained),
        "mechanical" | "hdd" => Some(Media::Mechanical),
        _ => None,
    }
}

pub fn normalize_mount_key(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return format!("{}:\\", (bytes[0] as char).to_ascii_uppercase());
    }
    volume_key(Path::new(trimmed))
}

fn effective_media(detected: Media, user_override: Option<Media>, marked_constrained: bool) -> Media {
    if let Some(explicit) = user_override {
        return explicit;
    }
    // Never downgrade local Fast SSD / FastCard CFexpress or loosen Mechanical HDD just because
    // a copied DCIM/M4ROOT folder was opened on that disk.
    if marked_constrained && matches!(detected, Media::Constrained) {
        return Media::Constrained;
    }
    detected
}

pub fn read_limits_for_media(media: Media, local_limit: usize) -> (usize, usize) {
    match media {
        Media::Mechanical => (1, 1),
        Media::Fast => (local_limit, 4),
        Media::FastCard => (local_limit.min(4), 2),
        Media::Constrained => (2, 1),
    }
}

pub fn export_limit_for_media(media: Media) -> usize {
    match media {
        Media::Fast => 4,
        Media::FastCard => 2,
        Media::Constrained | Media::Mechanical => 1,
    }
}

impl IoScheduler {
    fn volume(&self, path: &Path) -> Arc<Volume> {
        self.resolve(path).1
    }

    fn probe_cached(&self, mount: &str, refresh: bool) -> DeviceProbe {
        let mut drives = self.drives.lock().unwrap();
        if refresh {
            let probe = storage_device::probe_detail(mount);
            drives.insert(mount.to_owned(), probe.clone());
            return probe;
        }
        drives
            .entry(mount.to_owned())
            .or_insert_with(|| storage_device::probe_detail(mount))
            .clone()
    }

    fn resolve(&self, path: &Path) -> (String, Arc<Volume>) {
        if let Some(route) = self.routes.lock().unwrap().get(path).cloned() {
            return route;
        }
        let fallback = volume_key(path);
        let mount = if fallback.as_bytes().get(1) == Some(&b':') {
            storage_device::mount(path).unwrap_or(fallback)
        } else {
            fallback
        };
        let probe = self.probe_cached(&mount, false);
        let key = probe.physical_key.clone();
        let user_override = {
            let map = self.overrides.lock().unwrap();
            map.get(&mount).or_else(|| map.get(&key)).copied()
        };
        let constrained = self.constrained.lock().unwrap().contains(&key);
        let media = effective_media(probe.media, user_override, constrained);
        let volume = self
            .volumes
            .lock()
            .unwrap()
            .entry(key.clone())
            .or_insert_with(|| Arc::new(Volume::new(media, self.metrics_enabled)))
            .clone();
        {
            let mut state = volume.state.lock().unwrap();
            state.media = media;
        }
        let route = (key, volume);
        self.routes.lock().unwrap().put(path.to_path_buf(), route.clone());
        route
    }

    pub fn set_volume_overrides(
        &self,
        legacy_mechanical: &[String],
        overrides: &HashMap<String, String>,
    ) {
        let mut next: HashMap<String, Media> = HashMap::new();
        for value in legacy_mechanical {
            let mount = normalize_mount_key(value);
            if mount.is_empty() || mount == "unknown" {
                continue;
            }
            let probe = self.probe_cached(&mount, false);
            next.insert(mount, Media::Mechanical);
            if probe.physical_key != "unknown" {
                next.insert(probe.physical_key, Media::Mechanical);
            }
        }
        for (raw_key, mode) in overrides {
            let mount = normalize_mount_key(raw_key);
            if mount.is_empty() || mount == "unknown" {
                continue;
            }
            if let Some(media) = parse_override_media(mode) {
                let probe = self.probe_cached(&mount, false);
                next.insert(mount, media);
                if probe.physical_key != "unknown" {
                    next.insert(probe.physical_key, media);
                }
            } else {
                // Explicit "auto" clears any legacy mechanical fallback on this mount
                let probe = self.probe_cached(&mount, false);
                next.remove(&mount);
                next.remove(&probe.physical_key);
            }
        }
        *self.overrides.lock().unwrap() = next;
        self.routes.lock().unwrap().clear();
        self.wake_all();
    }

    pub fn inspect_mount(
        &self,
        mount: &str,
        legacy_mechanical: &[String],
        overrides: &HashMap<String, String>,
        refresh: bool,
    ) -> (DeviceProbe, Media, String, usize, usize) {
        let norm = normalize_mount_key(mount);
        let probe = self.probe_cached(&norm, refresh);
        let explicit_mode = overrides
            .iter()
            .find(|(k, _)| normalize_mount_key(k) == norm)
            .map(|(_, v)| v.trim().to_ascii_lowercase());
        let (override_mode, user_override) = match explicit_mode.as_deref() {
            Some("fast") => ("fast".to_string(), Some(Media::Fast)),
            Some("constrained") => ("constrained".to_string(), Some(Media::Constrained)),
            Some("mechanical") => ("mechanical".to_string(), Some(Media::Mechanical)),
            Some("auto") => ("auto".to_string(), None),
            _ => {
                let in_legacy = legacy_mechanical
                    .iter()
                    .any(|v| normalize_mount_key(v) == norm);
                if in_legacy {
                    ("mechanical".to_string(), Some(Media::Mechanical))
                } else {
                    ("auto".to_string(), None)
                }
            }
        };
        let constrained = self.constrained.lock().unwrap().contains(&probe.physical_key);
        let media = effective_media(probe.media, user_override, constrained);
        let local_limit = std::thread::available_parallelism().map_or(4, |n| n.get().clamp(4, 8));
        let (read_concurrency, _) = read_limits_for_media(media, local_limit);
        let export_streams = export_limit_for_media(media);
        (probe, media, override_mode, read_concurrency, export_streams)
    }

    pub fn mark_sony(&self, path: &Path) {
        self.set_constrained(path, true);
    }

    pub fn set_constrained(&self, path: &Path, constrained: bool) {
        let (key, volume) = self.resolve(path);
        if constrained {
            // Only mark constrained when the underlying device isn't a local Fast SSD,
            // FastCard (CFexpress), or Mechanical HDD.
            let current = volume.state.lock().unwrap().media;
            if current == Media::Constrained {
                self.constrained.lock().unwrap().insert(key.clone());
            }
        } else {
            self.constrained.lock().unwrap().remove(&key);
        }
        self.routes.lock().unwrap().clear();
        self.resolve(path);
        volume.changed.notify_all();
    }

    pub fn wake_all(&self) {
        for volume in self.volumes.lock().unwrap().values() {
            // Synchronize with the check-to-sleep transition.
            let _state = volume.state.lock().unwrap();
            volume.changed.notify_all();
        }
    }

    /// Waits for all active read permits and export streams on the given mounts (and their
    /// backing physical disks) to drain, then clears cached route/device metadata for them.
    pub fn wait_idle_and_invalidate(
        &self,
        mounts: &[String],
        timeout: std::time::Duration,
    ) -> bool {
        let normalized: Vec<String> = mounts
            .iter()
            .map(|m| normalize_mount_key(m))
            .filter(|m| !m.is_empty())
            .collect();
        self.wake_all();

        let mut keys = std::collections::HashSet::new();
        {
            let drives = self.drives.lock().unwrap();
            for mount in &normalized {
                keys.insert(mount.clone());
                if let Some(probe) = drives.get(mount) {
                    keys.insert(probe.physical_key.clone());
                }
            }
        }
        let targets: Vec<Arc<Volume>> = {
            let volumes = self.volumes.lock().unwrap();
            keys.iter()
                .filter_map(|k| volumes.get(k).cloned())
                .collect()
        };

        let deadline = Instant::now() + timeout;
        let mut drained = true;
        for volume in targets {
            let mut state = volume.state.lock().unwrap();
            while state.active > 0 || state.export_streams > 0 {
                let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
                    drained = false;
                    break;
                };
                if remaining.is_zero() {
                    drained = false;
                    break;
                }
                let (next, _) = volume.changed.wait_timeout(state, remaining).unwrap();
                state = next;
            }
        }

        // Clear cached routes and drive probes so re-inserted media is probed fresh.
        self.routes.lock().unwrap().clear();
        {
            let mut drives = self.drives.lock().unwrap();
            for mount in &normalized {
                drives.remove(mount);
            }
        }
        drained
    }

    pub fn metrics(&self) -> HashMap<String, VolumeMetrics> {
        self.volumes
            .lock()
            .unwrap()
            .iter()
            .filter_map(|(key, volume)| {
                Some((
                    key.clone(),
                    volume.metrics.as_ref()?.lock().unwrap().clone(),
                ))
            })
            .collect()
    }

    pub fn cache_hit(&self, path: &Path) {
        if self.metrics_enabled {
            self.volume(path).update(|m| m.cache_hits += 1);
        }
    }

    pub fn source_load(&self, path: &Path) {
        if self.metrics_enabled {
            self.volume(path).update(|m| m.source_loads += 1);
        }
    }

    pub fn preview_reuse(&self, path: &Path) {
        if self.metrics_enabled {
            self.volume(path).update(|m| m.preview_reuse_hits += 1);
        }
    }
}

fn volume_key(path: &Path) -> String {
    let path = path.to_string_lossy().replace('/', "\\");
    let upper = path.to_ascii_uppercase();
    let prefix = upper.strip_prefix("\\\\?\\UNC\\");
    if let Some(unc) = prefix.or_else(|| {
        upper
            .strip_prefix("\\\\")
            .filter(|s| !s.starts_with("?\\") && !s.starts_with(".\\"))
    }) {
        let mut parts = unc.split('\\');
        if let (Some(server), Some(share)) = (parts.next(), parts.next()) {
            return format!("\\\\{server}\\{share}");
        }
    }
    let dos = upper
        .strip_prefix("\\\\?\\")
        .or_else(|| upper.strip_prefix("\\\\.\\"))
        .unwrap_or(&upper);
    if dos.as_bytes().get(1) == Some(&b':') && dos.as_bytes()[0].is_ascii_alphabetic() {
        return format!("{}:\\", &dos[..1]);
    }
    if dos.starts_with("VOLUME{") {
        return dos.split('\\').next().unwrap_or(dos).to_string();
    }
    #[cfg(not(windows))]
    if !cfg!(test) {
        return "/".to_string();
    }
    "unknown".to_string()
}

pub fn is_mechanical(path: &Path) -> bool {
    scheduler().volume(path).state.lock().unwrap().media == Media::Mechanical
}

pub fn is_constrained(path: &Path) -> bool {
    scheduler().volume(path).state.lock().unwrap().media == Media::Constrained
}

struct Waiter {
    ticket: u64,
    priority: Arc<PrioritySignal>,
}

struct VolumeState {
    media: Media,
    active: usize,
    background: usize,
    export_streams: usize,
    next_ticket: u64,
    queue: Vec<Waiter>,
}

struct Volume {
    state: Mutex<VolumeState>,
    changed: Condvar,
    local_limit: usize,
    metrics: Option<Mutex<VolumeMetrics>>,
}

impl Volume {
    fn new(media: Media, metrics: bool) -> Self {
        Self {
            state: Mutex::new(VolumeState {
                media,
                active: 0,
                background: 0,
                export_streams: 0,
                next_ticket: 0,
                queue: Vec::new(),
            }),
            changed: Condvar::new(),
            local_limit: std::thread::available_parallelism().map_or(4, |n| n.get().clamp(4, 8)),
            metrics: metrics.then(Mutex::default),
        }
    }

    fn acquire(self: &Arc<Self>, request: &Request<'_>) -> io::Result<LocalPermit> {
        request.check()?;
        let start = self.metrics.as_ref().map(|_| Instant::now());
        let mut state = self.state.lock().unwrap();
        let ticket = state.next_ticket;
        state.next_ticket += 1;
        state.queue.push(Waiter {
            ticket,
            priority: request.priority.clone(),
        });
        loop {
            if let Err(error) = request.check() {
                state.queue.retain(|waiter| waiter.ticket != ticket);
                self.changed.notify_all();
                return Err(error);
            }
            let (limit, background_limit) = read_limits_for_media(state.media, self.local_limit);
            if state.active < limit {
                let next = state
                    .queue
                    .iter()
                    .enumerate()
                    .filter_map(|(index, waiter)| {
                        let priority = waiter.priority.value.load(Relaxed);
                        (priority != Priority::Background as u8
                            || state.background < background_limit)
                            .then_some((priority, waiter.ticket, index))
                    })
                    .min();
                if let Some((priority, _, index)) =
                    next.filter(|(_, candidate, _)| *candidate == ticket)
                {
                    state.queue.remove(index);
                    state.active += 1;
                    let background = priority == Priority::Background as u8;
                    state.background += usize::from(background);
                    self.changed.notify_all();
                    drop(state);
                    if let Some(start) = start {
                        let elapsed = millis(start);
                        self.update(|m| {
                            let waiting = match priority {
                                0 => &mut m.interactive,
                                1 => &mut m.visible,
                                _ => &mut m.background,
                            };
                            waiting.granted += 1;
                            waiting.total_wait_ms += elapsed;
                            waiting.max_wait_ms = waiting.max_wait_ms.max(elapsed);
                        });
                    }
                    return Ok(LocalPermit {
                        volume: self.clone(),
                        background,
                    });
                }
            }
            state = self.changed.wait(state).unwrap();
        }
    }

    fn update(&self, update: impl FnOnce(&mut VolumeMetrics)) {
        if let Some(metrics) = &self.metrics {
            update(&mut metrics.lock().unwrap());
        }
    }
}

// Separate from the read permit so slow target writes do not retain a read slot.
// Keeps two copies from alternating file offsets on a constrained volume.
pub struct ExportTurn(Arc<Volume>);

impl Drop for ExportTurn {
    fn drop(&mut self) {
        let mut state = self.0.state.lock().unwrap();
        state.export_streams -= 1;
        self.0.changed.notify_all();
    }
}

pub struct Permit {
    _shared: Option<SharedPermit>,
    local: LocalPermit,
}

impl Permit {
    pub fn meter<T>(&self, inner: T) -> Metered<T> {
        self.local.meter(inner)
    }

    pub fn count_export_yield(&self) {
        self.local.count_export_yield();
    }
}

struct LocalPermit {
    volume: Arc<Volume>,
    background: bool,
}

impl LocalPermit {
    pub fn meter<T>(&self, inner: T) -> Metered<T> {
        Metered {
            inner,
            volume: self.volume.clone(),
            bytes: 0,
            ops: 0,
        }
    }

    pub fn count_export_yield(&self) {
        let state = self.volume.state.lock().unwrap();
        let foreground = state
            .queue
            .iter()
            .any(|waiter| waiter.priority.value.load(Relaxed) < Priority::Background as u8);
        drop(state);
        if foreground {
            self.volume.update(|m| m.export_yield_count += 1);
        }
    }
}

impl Drop for LocalPermit {
    fn drop(&mut self) {
        let mut state = self.volume.state.lock().unwrap();
        state.active -= 1;
        state.background -= usize::from(self.background);
        self.volume.changed.notify_all();
    }
}

pub struct Metered<T> {
    inner: T,
    volume: Arc<Volume>,
    bytes: u64,
    ops: u64,
}

impl Metered<File> {
    pub fn len(&self) -> io::Result<u64> {
        Ok(self.inner.metadata()?.len())
    }
}

impl<T: Read> Read for Metered<T> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let bytes = self.inner.read(buf)?;
        self.bytes += bytes as u64;
        self.ops += u64::from(bytes > 0);
        Ok(bytes)
    }
}

impl<T: Seek> Seek for Metered<T> {
    fn seek(&mut self, how: SeekFrom) -> io::Result<u64> {
        self.inner.seek(how)
    }
}

impl<T> Metered<T> {
    pub fn flush_metrics(&mut self) {
        let (bytes, ops) = (
            std::mem::take(&mut self.bytes),
            std::mem::take(&mut self.ops),
        );
        self.volume.update(|m| {
            m.bytes_read += bytes;
            m.read_ops += ops;
        });
    }
}

impl<T> Drop for Metered<T> {
    fn drop(&mut self) {
        self.flush_metrics();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{atomic::AtomicBool, mpsc};
    use std::time::Duration;

    fn wait_for_queue(volume: &Volume, size: usize) {
        let deadline = Instant::now() + Duration::from_secs(2);
        while volume.state.lock().unwrap().queue.len() != size {
            assert!(Instant::now() < deadline, "request did not queue");
            std::thread::yield_now();
        }
    }

    #[test]
    fn normalizes_windows_roots_and_unc_shares() {
        assert_eq!(volume_key(Path::new(r"e:/DCIM/image.ARW")), r"E:\");
        assert_eq!(volume_key(Path::new(r"\\?\E:\DCIM\image.ARW")), r"E:\");
        assert_eq!(
            volume_key(Path::new(r"\\?\UNC\server\photos\image.ARW")),
            volume_key(Path::new(r"\\SERVER\Photos\other.jpg")),
        );
    }

    #[test]
    fn foreground_overtakes_background_and_respects_capacity() {
        let volume = Arc::new(Volume::new(Media::Constrained, true));
        let background = volume
            .acquire(&Request::new(Priority::Background, &|| false))
            .unwrap();
        let visible = volume
            .acquire(&Request::new(Priority::Visible, &|| false))
            .unwrap();
        let (sender, receiver) = mpsc::channel();
        std::thread::scope(|threads| {
            for (index, priority) in [Priority::Background, Priority::Interactive]
                .into_iter()
                .enumerate()
            {
                let worker = volume.clone();
                let sender = sender.clone();
                threads.spawn(move || {
                    sender
                        .send((
                            priority,
                            worker.acquire(&Request::new(priority, &|| false)).unwrap(),
                        ))
                        .unwrap();
                });
                wait_for_queue(&volume, index + 1);
            }
            background.count_export_yield();
            drop(visible);
            let (first, permit) = receiver.recv_timeout(Duration::from_secs(2)).unwrap();
            assert_eq!(first, Priority::Interactive);
            drop(permit);
            assert!(receiver.recv_timeout(Duration::from_millis(30)).is_err());
            drop(background);
            assert_eq!(
                receiver.recv_timeout(Duration::from_secs(2)).unwrap().0,
                Priority::Background
            );
        });
        assert_eq!(
            volume
                .metrics
                .as_ref()
                .unwrap()
                .lock()
                .unwrap()
                .export_yield_count,
            1
        );
    }

    #[test]
    fn queued_background_can_be_promoted_and_abort_without_leaking() {
        let volume = Arc::new(Volume::new(Media::Constrained, false));
        let held = volume
            .acquire(&Request::new(Priority::Background, &|| false))
            .unwrap();
        let cancelled = AtomicBool::new(false);
        let check = || cancelled.load(Relaxed);
        let request = Request::new(Priority::Background, &check);
        let child = request.new_priority();
        let source = request.shared(child.clone(), &check);
        let (sender, receiver) = mpsc::channel();
        std::thread::scope(|threads| {
            let worker = volume.clone();
            threads.spawn(move || sender.send(worker.acquire(&source)).unwrap());
            wait_for_queue(&volume, 1);
            let interactive = Request::new(Priority::Interactive, &|| false);
            interactive.link(&request.priority);
            // This Volume is local to the test, outside the production registry.
            {
                let _state = volume.state.lock().unwrap();
                volume.changed.notify_all();
            }
            let granted = receiver
                .recv_timeout(Duration::from_secs(2))
                .unwrap()
                .unwrap();
            assert!(!granted.background);
            let stop = volume.clone();
            let source = Request::new(Priority::Background, &check);
            let (sender, receiver) = mpsc::channel();
            threads.spawn(move || {
                sender
                    .send(stop.acquire(&source).err().unwrap().kind())
                    .unwrap()
            });
            wait_for_queue(&volume, 1);
            cancelled.store(true, Relaxed);
            {
                let _state = volume.state.lock().unwrap();
                volume.changed.notify_all();
            }
            assert_eq!(
                receiver.recv_timeout(Duration::from_secs(2)).unwrap(),
                io::ErrorKind::Interrupted
            );
            drop(granted);
        });
        drop(held);
        let state = volume.state.lock().unwrap();
        assert_eq!(
            (state.active, state.background, state.queue.len()),
            (0, 0, 0)
        );
    }

    #[test]
    fn fixed_disk_allows_four_background_readers() {
        let volume = Arc::new(Volume::new(Media::Fast, false));
        let permits: Vec<_> = (0..4)
            .map(|_| {
                volume
                    .acquire(&Request::new(Priority::Background, &|| false))
                    .unwrap()
            })
            .collect();
        assert_eq!(volume.state.lock().unwrap().active, 4);
        drop(permits);
    }

    #[test]
    fn fast_card_tier_and_effective_media_rules_protect_ssd_and_hdd() {
        // FastCard (CFexpress) allows 4 total readers, 2 background, 2 exports
        let volume = Arc::new(Volume::new(Media::FastCard, false));
        let bg: Vec<_> = (0..2)
            .map(|_| {
                volume
                    .acquire(&Request::new(Priority::Background, &|| false))
                    .unwrap()
            })
            .collect();
        let fg: Vec<_> = (0..2)
            .map(|_| {
                volume
                    .acquire(&Request::new(Priority::Visible, &|| false))
                    .unwrap()
            })
            .collect();
        assert_eq!(volume.state.lock().unwrap().active, 4);
        assert_eq!(volume.state.lock().unwrap().background, 2);
        assert_eq!(export_limit_for_media(Media::FastCard), 2);
        drop(fg);
        drop(bg);

        // Copying a Sony DCIM folder onto a local Fast SSD or Mechanical HDD must NOT distort its tier
        assert_eq!(effective_media(Media::Fast, None, true), Media::Fast);
        assert_eq!(effective_media(Media::FastCard, None, true), Media::FastCard);
        assert_eq!(
            effective_media(Media::Mechanical, None, true),
            Media::Mechanical
        );
        // Explicit user override always takes precedence
        assert_eq!(
            effective_media(Media::Mechanical, Some(Media::Fast), false),
            Media::Fast
        );
        assert_eq!(
            effective_media(Media::Constrained, Some(Media::Mechanical), true),
            Media::Mechanical
        );
    }
}
