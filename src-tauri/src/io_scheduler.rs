use serde::Serialize;
use std::{
    collections::HashMap,
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    path::Path,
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
        let permit = scheduler().volume(path).acquire(self)?;
        self.check()?;
        Ok(permit)
    }

    pub fn begin_export(&self, path: &Path) -> io::Result<ExportTurn> {
        let volume = scheduler().volume(path);
        let mut state = volume.state.lock().unwrap();
        loop {
            self.check()?;
            let limit = if state.fixed { 4 } else { 1 };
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
        let permit = self.acquire(path)?;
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
        permit.volume.update(|metrics| {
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
    metrics_enabled: bool,
}

pub fn scheduler() -> &'static IoScheduler {
    static INSTANCE: OnceLock<IoScheduler> = OnceLock::new();
    INSTANCE.get_or_init(|| IoScheduler {
        volumes: Mutex::default(),
        metrics_enabled: cfg!(debug_assertions)
            || std::env::var_os("KOMA_IO_METRICS").is_some_and(|value| value == "1"),
    })
}

impl IoScheduler {
    fn volume(&self, path: &Path) -> Arc<Volume> {
        let key = volume_key(path);
        self.volumes
            .lock()
            .unwrap()
            .entry(key.clone())
            .or_insert_with(|| Arc::new(Volume::new(is_fixed(&key), self.metrics_enabled)))
            .clone()
    }

    pub fn mark_sony(&self, path: &Path) {
        self.set_constrained(path, true);
    }

    pub fn set_constrained(&self, path: &Path, constrained: bool) {
        let volume = self.volume(path);
        let mut state = volume.state.lock().unwrap();
        state.fixed = !constrained && is_fixed(&volume_key(path));
        volume.changed.notify_all();
    }

    pub fn wake_all(&self) {
        for volume in self.volumes.lock().unwrap().values() {
            // Synchronize with the check-to-sleep transition.
            let _state = volume.state.lock().unwrap();
            volume.changed.notify_all();
        }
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

#[cfg(windows)]
fn is_fixed(key: &str) -> bool {
    use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
    if key.as_bytes().get(1) != Some(&b':') {
        return false;
    }
    let wide: Vec<u16> = key.encode_utf16().chain(Some(0)).collect();
    unsafe { GetDriveTypeW(wide.as_ptr()) == 3 }
}

#[cfg(not(windows))]
fn is_fixed(key: &str) -> bool {
    key == "/"
}

struct Waiter {
    ticket: u64,
    priority: Arc<PrioritySignal>,
}

struct VolumeState {
    fixed: bool,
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
    fn new(fixed: bool, metrics: bool) -> Self {
        Self {
            state: Mutex::new(VolumeState {
                fixed,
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

    fn acquire(self: &Arc<Self>, request: &Request<'_>) -> io::Result<Permit> {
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
            let (limit, background_limit) = if state.fixed {
                (self.local_limit, 4)
            } else {
                (2, 1)
            };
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
                    return Ok(Permit {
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
    volume: Arc<Volume>,
    background: bool,
}

impl Permit {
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

impl Drop for Permit {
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
        let volume = Arc::new(Volume::new(false, true));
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
        let volume = Arc::new(Volume::new(false, false));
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
        let volume = Arc::new(Volume::new(true, false));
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
}
