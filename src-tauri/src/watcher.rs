use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderChangedEvent {
    pub root_path: String,
}

#[derive(Default)]
struct WatchTarget {
    root: Option<PathBuf>,
    last_sig: Option<(usize, u128)>,
}

/// Lightweight cross-platform directory watcher that monitors the active local folder
/// for external file additions, deletions, or renames without adding native watcher dependencies.
/// Automatically skips camera memory cards and spinning mechanical drives to avoid unnecessary I/O.
pub struct FolderWatcher {
    target: Arc<Mutex<WatchTarget>>,
}

impl FolderWatcher {
    pub fn start(app: AppHandle) -> Self {
        let target = Arc::new(Mutex::new(WatchTarget::default()));
        let worker_target = Arc::clone(&target);

        std::thread::Builder::new()
            .name("koma-folder-watcher".into())
            .spawn(move || loop {
                std::thread::sleep(Duration::from_millis(2500));
                let snapshot = {
                    let guard = worker_target.lock().unwrap_or_else(|e| e.into_inner());
                    guard.root.clone().map(|root| (root, guard.last_sig))
                };
                let Some((root, prev_sig)) = snapshot else {
                    continue;
                };
                let Some(next_sig) = quick_dir_signature(&root) else {
                    continue;
                };
                let changed = prev_sig.is_some_and(|prev| prev != next_sig);
                {
                    let mut guard = worker_target.lock().unwrap_or_else(|e| e.into_inner());
                    if guard.root.as_ref() != Some(&root) {
                        continue;
                    }
                    guard.last_sig = Some(next_sig);
                }
                if changed {
                    let _ = app.emit(
                        "folder-changed",
                        FolderChangedEvent {
                            root_path: root.to_string_lossy().to_string(),
                        },
                    );
                }
            })
            .ok();

        Self { target }
    }

    pub fn watch(&self, root: Option<PathBuf>) {
        let filtered = root.filter(|p| {
            p.is_dir()
                && !crate::file_ops::is_on_camera_card(p)
                && !crate::io_scheduler::is_mechanical(p)
        });
        let sig = filtered.as_deref().and_then(quick_dir_signature);
        let mut guard = self.target.lock().unwrap_or_else(|e| e.into_inner());
        guard.root = filtered;
        guard.last_sig = sig;
    }
}

/// Computes a fast shallow signature (top-level entry count + latest modified timestamp) for a directory.
fn quick_dir_signature(root: &Path) -> Option<(usize, u128)> {
    let entries = fs::read_dir(root).ok()?;
    let mut count = 0usize;
    let mut latest = root
        .metadata()
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos());

    for entry in entries.flatten() {
        count += 1;
        if let Ok(meta) = entry.metadata() {
            if let Ok(mtime) = meta.modified() {
                if let Ok(dur) = mtime.duration_since(SystemTime::UNIX_EPOCH) {
                    latest = latest.max(dur.as_nanos());
                }
            }
        }
        if count >= 4096 {
            break;
        }
    }
    Some((count, latest))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quick_dir_signature_detects_new_and_deleted_files() {
        let dir = tempfile::tempdir().unwrap();
        let s0 = quick_dir_signature(dir.path()).unwrap();
        let file = dir.path().join("DSC0001.JPG");
        fs::write(&file, b"hello").unwrap();
        let s1 = quick_dir_signature(dir.path()).unwrap();
        assert_ne!(s0, s1);

        fs::remove_file(&file).unwrap();
        let s2 = quick_dir_signature(dir.path()).unwrap();
        assert_ne!(s1, s2);
    }
}
