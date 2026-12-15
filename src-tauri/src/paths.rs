use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::SystemTime;

use walkdir::WalkDir;

use crate::models::{AppSettings, CacheStats};

/// Manages all persistent application directories.
/// Guarantees zero C-drive AppData footprint by keeping all runtime data
/// (SQLite DB, thumbnail/preview/full/share caches, WebView2 UserDataFolder)
/// strictly inside the project directory (dev) or alongside the executable (release),
/// with optional user-configurable non-C custom image cache directory and real LRU eviction.
pub struct AppPaths {
    pub data_root: PathBuf,
    pub db_path: PathBuf,
    pub webview2_dir: PathBuf,
    cache_root: RwLock<PathBuf>,
    cache_epoch: AtomicU64,
}

impl AppPaths {
    pub fn resolve() -> Result<Self, String> {
        let data_root = if let Some(custom) = env_data_dir() {
            custom
        } else if cfg!(debug_assertions) {
            let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
            manifest_dir
                .parent()
                .map(|p| p.join(".photoview-data"))
                .unwrap_or_else(|| manifest_dir.join(".photoview-data"))
        } else {
            let exe = std::env::current_exe()
                .map_err(|e| format!("Failed to locate executable path: {e}"))?;
            let exe_dir = exe
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| PathBuf::from("."));
            resolve_release_data_root(&exe_dir, default_user_data_dir(), is_portable_dir_writable)
        };

        Self::from_root(data_root)
    }

    pub fn from_root(data_root: PathBuf) -> Result<Self, String> {
        let db_dir = data_root.join("db");
        let default_cache = data_root.join("cache");
        let webview2_dir = data_root.join("webview2");
        let profiles_dir = data_root.join("profiles");
        let albums_dir = data_root.join("albums");

        for dir in [&data_root, &db_dir, &webview2_dir, &profiles_dir, &albums_dir] {
            fs::create_dir_all(dir)
                .map_err(|e| format!("Failed to create directory {}: {e}", dir.display()))?;
        }

        ensure_cache_subdirs(&default_cache)?;

        Ok(Self {
            data_root,
            db_path: db_dir.join("photoview.sqlite"),
            webview2_dir,
            cache_root: RwLock::new(default_cache),
            cache_epoch: AtomicU64::new(0),
        })
    }

    pub fn cache_root(&self) -> PathBuf {
        self.cache_root
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|_| self.data_root.join("cache"))
    }

    pub fn cache_epoch(&self) -> u64 {
        self.cache_epoch.load(Ordering::Acquire)
    }

    pub fn set_custom_cache_dir(&self, custom: &str) -> Result<PathBuf, String> {
        let trimmed = custom.trim();
        let next = if trimmed.is_empty() {
            self.data_root.join("cache")
        } else {
            PathBuf::from(trimmed)
        };
        ensure_cache_subdirs(&next)?;
        if let Ok(mut guard) = self.cache_root.write() {
            if *guard != next {
                self.cache_epoch.fetch_add(1, Ordering::AcqRel);
            }
            *guard = next.clone();
        }
        Ok(next)
    }

    pub fn thumbs_dir(&self) -> PathBuf {
        self.cache_root().join("thumbs")
    }

    pub fn previews_dir(&self) -> PathBuf {
        self.cache_root().join("previews")
    }

    pub fn full_dir(&self) -> PathBuf {
        self.cache_root().join("full")
    }

    pub fn share_dir(&self) -> PathBuf {
        self.cache_root().join("share")
    }

    pub fn frames_dir(&self) -> PathBuf {
        self.data_root.join("frames")
    }

    pub fn profiles_dir(&self) -> PathBuf {
        self.data_root.join("profiles")
    }

    pub fn albums_dir(&self) -> PathBuf {
        self.data_root.join("albums")
    }

    pub fn updates_dir(&self) -> PathBuf {
        self.data_root.join("updates")
    }

    /// Resolves where EXIF framed photos should be saved on local storage.
    /// Priority: explicit override -> settings.frame_output_dir -> default_export_dir/Koma相框 -> <data_root>/frames
    pub fn resolve_frame_output_dir(
        &self,
        settings: &AppSettings,
        override_dir: Option<&str>,
    ) -> Result<PathBuf, String> {
        let chosen = self.frame_output_dir(settings, override_dir);
        fs::create_dir_all(&chosen).map_err(|e| {
            format!("无法创建相框保存目录 {}: {e}", chosen.display())
        })?;
        Ok(chosen)
    }

    pub(crate) fn frame_output_dir(
        &self,
        settings: &AppSettings,
        override_dir: Option<&str>,
    ) -> PathBuf {
        override_dir
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                let s = settings.frame_output_dir.trim();
                (!s.is_empty()).then(|| PathBuf::from(s))
            })
            .or_else(|| {
                let s = settings.default_export_dir.trim();
                (!s.is_empty()).then(|| PathBuf::from(s).join("Koma相框"))
            })
            .unwrap_or_else(|| self.frames_dir())
    }

    pub fn cache_stats(&self) -> CacheStats {
        let root = self.cache_root();
        let (thumbs_bytes, thumbs_files) = dir_size_and_count(&root.join("thumbs"));
        let (previews_bytes, previews_files) = dir_size_and_count(&root.join("previews"));
        let (full_bytes, full_files) = dir_size_and_count(&root.join("full"));
        let (share_bytes, share_files) = dir_size_and_count(&root.join("share"));
        let webview2_bytes = recursive_dir_size(&self.webview2_dir);

        CacheStats {
            data_root: self.data_root.to_string_lossy().to_string(),
            cache_root: root.to_string_lossy().to_string(),
            thumbs_bytes,
            thumbs_files,
            previews_bytes,
            previews_files,
            full_bytes,
            full_files,
            share_bytes,
            share_files,
            webview2_bytes,
            total_bytes: thumbs_bytes + previews_bytes + full_bytes + share_bytes,
            total_files: thumbs_files + previews_files + full_files + share_files,
        }
    }

    pub fn clear_cache_category(&self, category: &str) -> Result<CacheStats, String> {
        self.cache_epoch.fetch_add(1, Ordering::AcqRel);
        let root = self.cache_root();
        let targets: Vec<PathBuf> = match category {
            "thumbs" => vec![root.join("thumbs")],
            "previews" => vec![root.join("previews")],
            "full" => vec![root.join("full")],
            "share" => vec![root.join("share")],
            _ => vec![
                root.join("thumbs"),
                root.join("previews"),
                root.join("full"),
                root.join("share"),
            ],
        };

        for dir in targets {
            if dir.exists() {
                for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
                    let path = entry.path();
                    if path.is_file() {
                        let _ = fs::remove_file(path);
                    }
                }
            }
        }
        Ok(self.cache_stats())
    }

    /// Real LRU disk cache eviction: deletes oldest files across cache subdirs
    /// until total image cache bytes <= limit_mb * 1024 * 1024 (limit_mb == 0 means unlimited).
    pub fn enforce_cache_limit(&self, limit_mb: u64) -> Result<(u64, u64, CacheStats), String> {
        if limit_mb == 0 {
            return Ok((0, 0, self.cache_stats()));
        }
        let limit_bytes = limit_mb.saturating_mul(1024 * 1024);
        let root = self.cache_root();
        let background = crate::io_scheduler::Request::new(crate::io_scheduler::Priority::Background, &|| false);
        let mechanical = crate::io_scheduler::is_mechanical(&root);

        let mut entries: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
        let mut total_bytes = 0u64;

        for sub in ["thumbs", "previews", "full", "share"] {
            let dir = root.join(sub);
            if let Ok(rd) = fs::read_dir(&dir) {
                for e in rd.flatten() {
                    let p = e.path();
                    let _permit = mechanical.then(|| background.acquire(&p).ok()).flatten();
                    if let Ok(meta) = e.metadata() {
                        if meta.is_file() {
                            let len = meta.len();
                            let mtime = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
                            total_bytes = total_bytes.saturating_add(len);
                            entries.push((p, len, mtime));
                        }
                    }
                }
            }
        }

        if total_bytes <= limit_bytes {
            return Ok((0, 0, self.cache_stats()));
        }

        // Evict oldest modified files first
        entries.sort_by_key(|(_, _, mtime)| *mtime);

        let mut removed_files = 0u64;
        let mut freed_bytes = 0u64;
        for (path, len, _) in entries {
            if total_bytes <= limit_bytes {
                break;
            }
            let _permit = mechanical.then(|| background.acquire(&path).ok()).flatten();
            if fs::remove_file(&path).is_ok() {
                total_bytes = total_bytes.saturating_sub(len);
                removed_files += 1;
                freed_bytes += len;
            }
        }

        Ok((removed_files, freed_bytes, self.cache_stats()))
    }
}

fn env_data_dir() -> Option<PathBuf> {
    for key in ["KOMA_DATA_DIR", "PHOTOVIEW_DATA_DIR"] {
        if let Ok(val) = std::env::var(key) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return Some(PathBuf::from(trimmed));
            }
        }
    }
    None
}

fn default_user_data_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let p = PathBuf::from(local);
            if !p.as_os_str().is_empty() {
                return p.join("Koma");
            }
        }
    }
    #[cfg(not(windows))]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME") {
            let p = PathBuf::from(xdg);
            if !p.as_os_str().is_empty() {
                return p.join("koma");
            }
        }
        if let Some(home) = std::env::var_os("HOME") {
            let p = PathBuf::from(home);
            if !p.as_os_str().is_empty() {
                return p.join(".local").join("share").join("koma");
            }
        }
    }
    std::env::temp_dir().join("Koma")
}

/// Checks whether a candidate data directory (or its parent executable folder) is writable
/// without leaving probe artifacts behind.
fn is_portable_dir_writable(dir: &Path) -> bool {
    let probe_target = if dir.is_dir() {
        dir
    } else if let Some(parent) = dir.parent() {
        parent
    } else {
        return false;
    };
    tempfile::Builder::new()
        .prefix(".koma-write-probe-")
        .tempfile_in(probe_target)
        .is_ok()
}

/// Resolves the release data root with portable/installed dual mode:
/// - Explicit `portable.flag` next to the executable prefers `<exe_dir>/data` when writable.
/// - Writable `<exe_dir>` keeps zero-C-drive portable layout `<exe_dir>/data`.
/// - Read-only installation directories (such as `C:\Program Files\Koma`) safely fall back
///   to the per-user data directory instead of crashing on startup.
fn resolve_release_data_root(
    exe_dir: &Path,
    user_data_fallback: PathBuf,
    can_write: impl Fn(&Path) -> bool,
) -> PathBuf {
    let portable_dir = exe_dir.join("data");
    let has_portable_flag = exe_dir.join("portable.flag").is_file();
    if has_portable_flag && can_write(&portable_dir) {
        return portable_dir;
    }
    if can_write(&portable_dir) {
        return portable_dir;
    }
    user_data_fallback
}

fn ensure_cache_subdirs(cache_root: &Path) -> Result<(), String> {
    for sub in ["thumbs", "previews", "full", "share"] {
        let dir = cache_root.join(sub);
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed to create cache dir {}: {e}", dir.display()))?;
    }
    Ok(())
}

fn dir_size_and_count(dir: &Path) -> (u64, u64) {
    let mut bytes = 0u64;
    let mut count = 0u64;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    bytes += meta.len();
                    count += 1;
                }
            }
        }
    }
    (bytes, count)
}

fn recursive_dir_size(dir: &Path) -> u64 {
    let mut bytes = 0u64;
    if !dir.exists() {
        return 0;
    }
    for entry in WalkDir::new(dir).max_depth(4).into_iter().flatten() {
        if entry.file_type().is_file() {
            if let Ok(m) = entry.metadata() {
                bytes += m.len();
            }
        }
    }
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;
    use std::time::Duration;

    #[test]
    fn clear_cache_category_only_removes_target_subdir() {
        let root = std::env::temp_dir().join(format!(
            "photoview_paths_cat_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let paths = AppPaths::from_root(root.clone()).unwrap();
        fs::write(paths.thumbs_dir().join("a.jpg"), vec![1u8; 1024]).unwrap();
        fs::write(paths.full_dir().join("b.jpg"), vec![2u8; 4096]).unwrap();

        let after = paths.clear_cache_category("full").unwrap();
        assert_eq!(after.full_files, 0);
        assert_eq!(after.thumbs_files, 1);
        assert_eq!(after.thumbs_bytes, 1024);

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn enforce_cache_limit_evicts_oldest_files_first() {
        let root = std::env::temp_dir().join(format!(
            "photoview_paths_lru_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let paths = AppPaths::from_root(root.clone()).unwrap();

        let old_file = paths.full_dir().join("old.jpg");
        let new_file = paths.full_dir().join("new.jpg");
        fs::write(&old_file, vec![0u8; 700 * 1024]).unwrap();
        thread::sleep(Duration::from_millis(40));
        fs::write(&new_file, vec![1u8; 700 * 1024]).unwrap();

        // Total is ~1.4MB; limit to 1MB should evict old.jpg and keep new.jpg
        let (removed, _freed, stats) = paths.enforce_cache_limit(1).unwrap();
        assert_eq!(removed, 1);
        assert!(!old_file.exists());
        assert!(new_file.exists());
        assert!(stats.total_bytes <= 1024 * 1024);

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn release_data_root_uses_portable_when_writable_and_falls_back_when_read_only() {
        let exe_dir = tempfile::tempdir().unwrap();
        let fallback = exe_dir.path().join("user-local-data");

        // Writable exe dir -> portable <exe_dir>/data
        let portable = resolve_release_data_root(exe_dir.path(), fallback.clone(), |_| true);
        assert_eq!(portable, exe_dir.path().join("data"));

        // Read-only install dir (e.g. C:\Program Files) -> falls back to per-user data dir
        let installed = resolve_release_data_root(exe_dir.path(), fallback.clone(), |_| false);
        assert_eq!(installed, fallback);

        // Explicit portable.flag still falls back safely if directory is unwritable
        fs::write(exe_dir.path().join("portable.flag"), "portable").unwrap();
        let forced_ro = resolve_release_data_root(exe_dir.path(), fallback.clone(), |_| false);
        assert_eq!(forced_ro, fallback);
        let forced_rw = resolve_release_data_root(exe_dir.path(), fallback, |_| true);
        assert_eq!(forced_rw, exe_dir.path().join("data"));
    }
}
