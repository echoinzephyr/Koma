use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, RwLock};

use crate::cache::{ImageCache, ImageTier};
use crate::io_scheduler::{is_mechanical, Priority, Request as IoRequest};
use crate::models::MediaAsset;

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

    pub fn cancel_prefetch(&self) {
        self.pending_prefetch.lock().unwrap().clear();
    }

    pub fn prefetch(&self, ids: Vec<String>, tier: ImageTier) {
        let mut queue = self.pending_prefetch.lock().unwrap();
        queue.clear();
        let epoch = self.epoch();
        let hdd = ids
            .first()
            .and_then(|id| self.get_asset(id))
            .is_some_and(|asset| {
                is_mechanical(Path::new(
                    asset.primary_preview_source().unwrap_or(&asset.folder),
                ))
            });
        for id in ids.into_iter().take(if hdd { 2 } else { 6 }) {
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
