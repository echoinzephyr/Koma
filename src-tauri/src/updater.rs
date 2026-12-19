use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::StreamExt;
use minisign_verify::{PublicKey, Signature};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::commands::AppState;
use crate::models::AppSettings;

#[cfg(any(windows, test))]
mod portable;
#[cfg(windows)]
mod windows;

const REPO: &str = "echoinzephyr/Koma";
const CURRENT: &str = env!("CARGO_PKG_VERSION");
const PUBLIC_KEY: &str = include_str!("../installer/updater.pub");
const CANCEL: &str = "已取消下载";
type Result<T> = std::result::Result<T, String>;

#[derive(Default)]
pub struct UpdaterState {
    cancel: AtomicBool,
    downloading: AtomicBool,
    applying: AtomicBool,
    offer: Mutex<Option<Offer>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Portable,
    NsisUser,
    Nsis,
    Msi,
    Unknown,
}

impl Kind {
    fn silent(self) -> bool {
        matches!(self, Self::Portable | Self::NsisUser)
    }
    fn mode(self) -> &'static str {
        if self == Self::Portable {
            "portable"
        } else {
            "installed"
        }
    }
}

fn installed() -> Kind {
    #[cfg(windows)]
    if let Ok(exe) = std::env::current_exe() {
        return windows::detect(&exe);
    }
    Kind::Unknown
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Asset {
    name: String,
    size_bytes: u64,
    sha256: String,
    kind: Kind,
}

#[derive(Deserialize)]
struct Manifest {
    version: String,
    arch: String,
    prerelease: bool,
    assets: Vec<Asset>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Signed {
    manifest: String,
    signature: String,
}

#[derive(Clone)]
struct Offer {
    signed: Signed,
    version: String,
    asset: Asset,
    prerelease: bool,
}

fn newer(current: &str, candidate: &str) -> bool {
    matches!((Version::parse(current),Version::parse(candidate)), (Ok(cur),Ok(next)) if next.cmp_precedence(&cur).is_gt())
}

fn decode_b64(value: &str) -> Result<String> {
    let bytes = STANDARD.decode(value.trim()).map_err(|e| e.to_string())?;
    String::from_utf8(bytes).map_err(|e| e.to_string())
}

fn verify(signed: Signed, key: &str, kind: Kind, beta: bool, current: &str) -> Result<Offer> {
    let public = PublicKey::decode(&decode_b64(key)?).map_err(|e| e.to_string())?;
    let sig = Signature::decode(&decode_b64(&signed.signature)?).map_err(|e| e.to_string())?;
    public
        .verify(signed.manifest.as_bytes(), &sig, false)
        .map_err(|_| "更新清单签名无效")?;
    let m: Manifest = serde_json::from_str(&signed.manifest).map_err(|e| e.to_string())?;
    if !newer(current, &m.version)
        || m.arch != "windows-x64"
        || !cfg!(target_arch = "x86_64")
        || m.prerelease != m.version.contains('-')
        || (m.prerelease && !beta)
    {
        return Err("版本、架构或更新通道不匹配".into());
    }
    let mut matches = m.assets.into_iter().filter(|a| a.kind == kind);
    let asset = matches.next().ok_or("未找到匹配当前安装类型的更新包")?;
    let v = &m.version;
    let expected = match kind {
        Kind::Portable => format!("koma-v{v}-windows-x64-portable.zip"),
        Kind::NsisUser => format!("Koma_{v}_x64-user-update.exe"),
        Kind::Nsis => format!("Koma_{v}_x64-setup.exe"),
        Kind::Msi => format!("Koma_{v}_x64_zh-CN.msi"),
        Kind::Unknown => return Err("无法识别安装类型".into()),
    };
    if matches.next().is_some()
        || asset.name != expected
        || asset.size_bytes == 0
        || asset.size_bytes > 1024 * 1024 * 1024
        || asset.sha256.len() != 64
        || !asset.sha256.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err("更新清单中的文件信息无效".into());
    }
    Ok(Offer {
        signed,
        version: m.version,
        asset,
        prerelease: m.prerelease,
    })
}

fn io(e: std::io::Error) -> String {
    e.to_string()
}

fn write_json(dir: &Path, name: &str, record: &impl Serialize) -> Result<()> {
    fs::create_dir_all(dir).map_err(io)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(io)?;
    serde_json::to_writer(&mut tmp, record).map_err(|e| e.to_string())?;
    tmp.as_file().sync_all().map_err(io)?;
    tmp.persist(dir.join(name)).map_err(|e| e.to_string())?;
    Ok(())
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T> {
    let file = File::open(path).map_err(io)?;
    serde_json::from_reader(file.take(512 * 1024)).map_err(|e| e.to_string())
}

#[derive(Serialize, Deserialize)]
struct Pending {
    signed: Signed,
    deferred: bool,
    kind: Kind,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Outcome {
    version: String,
    error: Option<String>,
}

fn pending(dir: &Path, kind: Kind, beta: bool) -> Result<(Offer, bool)> {
    let saved: Pending = read_json(&dir.join("pending.json"))?;
    if saved.kind != kind {
        return Err("安装类型发生变化".into());
    }
    let offer = verify(saved.signed, PUBLIC_KEY, kind, beta, CURRENT)?;
    let file = fs::symlink_metadata(dir.join(&offer.asset.name)).map_err(io)?;
    if !file.is_file() || file.len() != offer.asset.size_bytes {
        return Err("更新文件缺失或长度异常".into());
    }
    Ok((offer, saved.deferred))
}

fn verify_file(path: &Path, asset: &Asset) -> Result<File> {
    let mut options = File::options();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(1); // Hold the file read-only until the installer finishes.
    }
    let mut file = options.open(path).map_err(io)?;
    let mut sha = Sha256::new();
    let size = std::io::copy(&mut file, &mut sha).map_err(io)?;
    if size != asset.size_bytes
        || !format!("{:x}", sha.finalize()).eq_ignore_ascii_case(&asset.sha256)
    {
        return Err("SHA-256 校验失败，更新文件已损坏".into());
    }
    Ok(file)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Downloaded {
    file_name: String,
    file_path: PathBuf,
    version: String,
    kind: Kind,
    deferred: bool,
    prerelease: bool,
    silent: bool,
}

impl Offer {
    fn info(&self, dir: &Path, deferred: bool) -> Downloaded {
        Downloaded {
            file_name: self.asset.name.clone(),
            file_path: dir.join(&self.asset.name),
            version: self.version.clone(),
            kind: self.asset.kind,
            deferred,
            prerelease: self.prerelease,
            silent: self.asset.kind.silent(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Environment {
    current_version: &'static str,
    install_mode: &'static str,
    kind: Kind,
    updates_dir: PathBuf,
    repo_url: String,
    pending: Option<Downloaded>,
    last_install: Option<Outcome>,
    issue: Option<String>,
}

#[tauri::command]
pub async fn get_update_environment(state: State<'_, AppState>) -> Result<Environment> {
    let dir = state.paths.updates_dir();
    let beta = state.db.get_settings()?.include_prerelease_updates;
    tauri::async_runtime::spawn_blocking(move || {
        let kind = installed();
        let mut issue = None;
        let mut ready = None;
        if dir.join("pending.json").exists() {
            match pending(&dir, kind, beta).and_then(|(offer, deferred)| {
                verify_file(&dir.join(&offer.asset.name), &offer.asset)?;
                Ok(offer.info(&dir, deferred))
            }) {
                Ok(info) => ready = Some(info),
                Err(e) => issue = Some(e),
            }
        }
        Environment {
            current_version: CURRENT,
            install_mode: kind.mode(),
            kind,
            repo_url: format!("https://github.com/{REPO}/releases"),
            pending: ready,
            last_install: read_json(&dir.join("result.json")).ok(),
            issue,
            updates_dir: dir,
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    published_at: Option<String>,
    draft: bool,
    prerelease: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    current_version: &'static str,
    install_mode: &'static str,
    has_update: bool,
    latest_version: String,
    release_name: String,
    published_at: String,
    prerelease: bool,
    release_notes: String,
    html_url: String,
    recommended_asset: Option<Asset>,
    issue: Option<String>,
}

fn client(timeout: u64) -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent(format!("Koma-Updater/{CURRENT}"))
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(timeout))
        .build()
        .map_err(|e| e.to_string())
}

fn asset_url(version: &str, name: &str) -> String {
    format!("https://github.com/{REPO}/releases/download/v{version}/{name}")
}

async fn metadata(client: &reqwest::Client, version: &str, name: &str) -> Result<String> {
    let mut resp = client
        .get(asset_url(version, name))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    while let Some(data) = resp.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + data.len() > 128 * 1024 {
            return Err("更新清单过大".into());
        }
        bytes.extend_from_slice(&data);
    }
    String::from_utf8(bytes).map_err(|e| e.to_string())
}

async fn fetch_offer(
    client: &reqwest::Client,
    version: &str,
    kind: Kind,
    beta: bool,
) -> Result<Offer> {
    if kind == Kind::Unknown {
        return Err("无法识别安装类型，请前往 Releases 手动更新".into());
    }
    let key = PUBLIC_KEY;
    let (manifest, signature) = tokio::try_join!(
        metadata(client, version, "update.json"),
        metadata(client, version, "update.json.sig")
    )?;
    let offer = verify(
        Signed {
            manifest,
            signature,
        },
        key,
        kind,
        beta,
        CURRENT,
    )?;
    if version != offer.version {
        return Err("签名版本与发布版本不一致".into());
    }
    Ok(offer)
}

#[tauri::command]
pub async fn check_for_updates(
    state: State<'_, AppState>,
    updater: State<'_, Arc<UpdaterState>>,
) -> Result<Check> {
    let beta = state.db.get_settings()?.include_prerelease_updates;
    let kind = installed();
    let client = client(30)?;
    let resp = client
        .get(format!(
            "https://api.github.com/repos/{REPO}/releases?per_page=30"
        ))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    let releases: Vec<Release> = resp.json().await.map_err(|e| e.to_string())?;
    let latest = releases
        .into_iter()
        .filter(|r| !r.draft && (beta || !r.prerelease))
        .filter_map(|r| {
            let v = Version::parse(r.tag_name.strip_prefix('v')?).ok()?;
            (r.prerelease == !v.pre.is_empty()).then_some((v, r))
        })
        .max_by(|a, b| a.0.cmp_precedence(&b.0));
    let mut check = Check {
        current_version: CURRENT,
        install_mode: kind.mode(),
        has_update: false,
        latest_version: CURRENT.into(),
        release_name: String::new(),
        published_at: String::new(),
        prerelease: false,
        release_notes: String::new(),
        html_url: format!("https://github.com/{REPO}/releases"),
        recommended_asset: None,
        issue: None,
    };
    let mut selected = None;
    if let Some((v, r)) = latest {
        let version = v.to_string();
        check.has_update = newer(CURRENT, &version);
        check.html_url.push_str(&format!("/tag/v{version}"));
        check.release_name = r.name.unwrap_or(r.tag_name);
        check.release_notes = r.body.unwrap_or_default();
        check.published_at = r.published_at.unwrap_or_default();
        check.prerelease = r.prerelease;
        if check.has_update {
            match fetch_offer(&client, &version, kind, beta).await {
                Ok(offer) => {
                    check.recommended_asset = Some(offer.asset.clone());
                    selected = Some(offer);
                }
                Err(e) => check.issue = Some(e),
            }
        }
        check.latest_version = version;
    }
    *updater.offer.lock().map_err(|e| e.to_string())? = selected;
    Ok(check)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress<'a> {
    file_name: &'a str,
    downloaded_bytes: u64,
    total_bytes: u64,
    speed_bps: u64,
    phase: &'static str,
}

fn mirror(url: &str, prefix: &str) -> Result<String> {
    let base = prefix.trim().trim_end_matches('/');
    if base.is_empty() {
        return Ok(url.to_string());
    }
    let parsed = reqwest::Url::parse(base).map_err(|_| "无效的 HTTPS 镜像")?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        return Err("镜像必须使用 HTTPS".into());
    }
    Ok(format!("{base}/{url}"))
}

fn resume_offset(
    status: reqwest::StatusCode,
    range: Option<&str>,
    offset: u64,
    total: u64,
) -> Result<u64> {
    if status == reqwest::StatusCode::OK {
        return Ok(0);
    }
    if status == reqwest::StatusCode::PARTIAL_CONTENT
        && range == Some(&format!("bytes {offset}-{}/{total}", total - 1))
    {
        return Ok(offset);
    }
    Err(format!("更新下载响应无效 ({status})"))
}

struct Transfer<'a> {
    app: &'a AppHandle,
    asset: &'a Asset,
    part: &'a Path,
    cancel: &'a AtomicBool,
}

impl Transfer<'_> {
    fn progress(&self, phase: &'static str, bytes: u64, speed: u64) {
        let _ = self.app.emit(
            "update-download-progress",
            Progress {
                file_name: &self.asset.name,
                downloaded_bytes: bytes,
                total_bytes: self.asset.size_bytes,
                speed_bps: speed,
                phase,
            },
        );
    }

    async fn attempt(&self, url: &str) -> Result<()> {
        let total = self.asset.size_bytes;
        let offset = fs::metadata(self.part).map_or(0, |m| m.len());
        if offset == total {
            return Ok(());
        }
        let mut req = client(900)?.get(url);
        if offset > 0 && offset < total {
            req = req.header("Range", format!("bytes={offset}-"));
        }
        let resp = req.send().await.map_err(|e| e.to_string())?;
        let start = resume_offset(
            resp.status(),
            resp.headers()
                .get("Content-Range")
                .and_then(|h| h.to_str().ok()),
            offset,
            total,
        )?;
        let mut file = File::options()
            .create(true)
            .write(true)
            .truncate(start == 0)
            .append(start > 0)
            .open(self.part)
            .map_err(io)?;
        let now = Instant::now();
        let mut last = now;
        let mut bytes = start;
        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| e.to_string())?;
            bytes += chunk.len() as u64;
            if bytes > total {
                return Err("下载长度超出签名清单".into());
            }
            file.write_all(&chunk).map_err(io)?;
            if last.elapsed() >= Duration::from_millis(180) {
                self.progress(
                    "downloading",
                    bytes,
                    ((bytes - start) as f64 / now.elapsed().as_secs_f64()) as u64,
                );
                last = Instant::now();
            }
        }
        if bytes != total {
            return Err("更新下载不完整".into());
        }
        file.sync_all().map_err(io)
    }

    async fn run(&self, url: &str) -> Result<()> {
        for i in 0..3 {
            match self.attempt(url).await {
                Ok(()) => return Ok(()),
                Err(e) if i == 2 => return Err(e),
                Err(_) => tokio::time::sleep(Duration::from_secs(2 << i)).await,
            }
        }
        unreachable!()
    }
    async fn cancelled(&self) {
        while !self.cancel.load(Ordering::Acquire) {
            tokio::time::sleep(Duration::from_millis(150)).await;
        }
    }
}

#[tauri::command]
pub async fn download_update_asset(
    app: AppHandle,
    state: State<'_, AppState>,
    updater: State<'_, Arc<UpdaterState>>,
    version: String,
    automatic: bool,
) -> Result<Downloaded> {
    if updater.downloading.swap(true, Ordering::AcqRel) {
        return Err("已有更新正在下载".into());
    }
    struct Guard<'a>(&'a AtomicBool);
    impl Drop for Guard<'_> {
        fn drop(&mut self) {
            self.0.store(false, Ordering::Release);
        }
    }
    let _guard = Guard(&updater.downloading);
    updater.cancel.store(false, Ordering::Release);
    if updater.applying.load(Ordering::Acquire) {
        return Err("更新正在安装".into());
    }
    let offer = updater
        .offer
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .filter(|o| o.version == version)
        .ok_or("请重新检查更新")?;
    let settings = state.db.get_settings()?;
    let dir = state.paths.updates_dir();
    let asset = &offer.asset;
    let eligible = |s: &AppSettings| {
        (!automatic || (s.auto_check_updates && s.auto_download_updates))
            && (!offer.prerelease || s.include_prerelease_updates)
            && installed() == asset.kind
    };
    if !eligible(&settings) {
        return Err(CANCEL.into());
    }
    fs::create_dir_all(&dir).map_err(io)?;
    let _lock = lock(&dir, "download.lock")?;
    let part = dir.join(format!("koma-{}.part", asset.sha256));
    let dst = dir.join(&asset.name);
    let url = mirror(
        &asset_url(&version, &asset.name),
        &settings.update_mirror_url,
    )?;
    #[cfg(windows)]
    windows::space(
        &dir,
        asset
            .size_bytes
            .saturating_sub(fs::metadata(&part).map_or(0, |m| m.len()))
            + 96 * 1024 * 1024,
    )?;
    let transfer = Transfer {
        app: &app,
        asset,
        part: &part,
        cancel: &updater.cancel,
    };
    // Reuse a verified download after cancellation or an interrupted metadata commit.
    if !dst.is_file() || verify_file(&dst, asset).is_err() {
        if fs::symlink_metadata(&part).is_ok_and(|m| !m.is_file()) {
            return Err("更新缓存路径无效".into());
        }
        tokio::select! {
            r=transfer.run(&url)=>r?,
            _=transfer.cancelled()=>return Err(CANCEL.into()),
        }
        transfer.progress("verifying", asset.size_bytes, 0);
        let path = part.clone();
        let info = asset.clone();
        if let Err(e) =
            tauri::async_runtime::spawn_blocking(move || verify_file(&path, &info).map(drop))
                .await
                .map_err(|e| e.to_string())?
        {
            let _ = fs::remove_file(&part);
            return Err(e);
        }
        fs::rename(&part, &dst).map_err(io)?;
    }
    if updater.cancel.load(Ordering::Acquire) || !eligible(&state.db.get_settings()?) {
        return Err(CANCEL.into());
    }
    write_json(
        &dir,
        "pending.json",
        &Pending {
            signed: offer.signed.clone(),
            kind: asset.kind,
            deferred: false,
        },
    )?;
    let _ = fs::remove_file(dir.join("result.json"));
    transfer.progress("ready", asset.size_bytes, 0);
    Ok(offer.info(&dir, false))
}

fn lock(dir: &Path, name: &str) -> Result<File> {
    let file = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join(name))
        .map_err(io)?;
    file.try_lock()
        .map_err(|_| "另一实例正在更新".to_string())?;
    Ok(file)
}

#[tauri::command]
pub fn cancel_update_download(updater: State<'_, Arc<UpdaterState>>) {
    updater.cancel.store(true, Ordering::Release);
}

fn defer(dir: &Path) -> Result<()> {
    let mut saved: Pending = read_json(&dir.join("pending.json"))?;
    saved.deferred = true;
    write_json(dir, "pending.json", &saved)
}

#[tauri::command]
pub fn defer_update(state: State<'_, AppState>) -> Result<()> {
    let dir = state.paths.updates_dir();
    let _lock = lock(&dir, "download.lock")?;
    defer(&dir)
}

fn auto_install(settings: &AppSettings, kind: Kind, deferred: bool) -> bool {
    settings.auto_check_updates && settings.auto_install_on_exit && kind.silent() && !deferred
}

fn apply(app: &AppHandle, restart: bool) -> Result<()> {
    let state = app.state::<AppState>();
    let updater = app.state::<Arc<UpdaterState>>();
    if updater.applying.swap(true, Ordering::AcqRel) {
        return Err("已有更新正在安装".into());
    }
    let run = || -> Result<()> {
        if updater.downloading.load(Ordering::Acquire)
            || state.exporting.load(Ordering::Acquire)
            || app
                .state::<crate::camera_studio::commands::Service>()
                .exporting()
        {
            return Err("请等待导出或下载完成".into());
        }
        let dir = state.paths.updates_dir();
        let settings = state.db.get_settings()?;
        let kind = installed();
        let (_, deferred) = pending(&dir, kind, settings.include_prerelease_updates)?;
        if !restart && !auto_install(&settings, kind, deferred) {
            return Ok(());
        }
        #[cfg(windows)]
        return windows::launch(&dir, restart);
        #[cfg(not(windows))]
        Err("仅支持 Windows 更新".into())
    };
    let result = run();
    if result.is_err() {
        updater.applying.store(false, Ordering::Release);
    }
    result
}

#[tauri::command]
pub async fn install_downloaded_update(app: AppHandle) -> Result<()> {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || apply(&handle, true))
        .await
        .map_err(|e| e.to_string())??;
    app.exit(0);
    Ok(())
}

pub fn on_exit(app: &AppHandle) {
    if app
        .state::<AppState>()
        .paths
        .updates_dir()
        .join("pending.json")
        .exists()
    {
        let _ = apply(app, false);
    }
}

pub fn helper_main() -> bool {
    #[cfg(windows)]
    return windows::helper_main();
    #[cfg(not(windows))]
    false
}

pub fn startup(dir: &Path) -> bool {
    #[cfg(windows)]
    if windows::wait_if_applying(dir) {
        return true;
    }
    let _ = dir;
    false
}

// Other Koma windows can keep using the same installation. Never allow an
// unattended installer to ask Restart Manager to terminate them.
pub fn instance_guard(dir: &Path) -> Option<File> {
    fs::create_dir_all(dir).ok()?;
    let file = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("instances.lock"))
        .ok()?;
    file.try_lock_shared().ok()?;
    Some(file)
}

pub fn confirm(dir: &Path) {
    if !dir.is_dir() {
        return;
    }
    let Ok(_lock) = lock(dir, "download.lock") else {
        return;
    };
    if let Ok(saved) = read_json::<Pending>(&dir.join("pending.json")) {
        if let Ok(m) = serde_json::from_str::<Manifest>(&saved.signed.manifest) {
            if Version::parse(&m.version).is_ok() && !newer(CURRENT, &m.version) {
                if let Ok(offer) = verify(saved.signed, PUBLIC_KEY, saved.kind, true, "0.0.0") {
                    let _ = fs::remove_file(dir.join(offer.asset.name));
                }
                if m.version == CURRENT {
                    let _ = write_json(
                        dir,
                        "result.json",
                        &Outcome {
                            version: m.version.clone(),
                            error: None,
                        },
                    );
                }
                let _ = fs::remove_file(dir.join("pending.json"));
            } else if let Ok(outcome) = read_json::<Outcome>(&dir.join("result.json")) {
                if outcome.version == m.version && outcome.error.is_none() {
                    let _ = write_json(
                        dir,
                        "result.json",
                        &Outcome {
                            version: m.version,
                            error: Some("安装后版本未改变，请重试或从 Releases 安装".into()),
                        },
                    );
                }
            }
        }
    }
    #[cfg(windows)]
    portable::cleanup();
    if let Ok(files) = fs::read_dir(dir) {
        for file in files.flatten() {
            let name = file.file_name();
            let name = name.to_string_lossy();
            let expired = file
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age > Duration::from_secs(7 * 86400));
            if (name.starts_with("koma-helper-") && name.ends_with(".exe"))
                || (expired && name.starts_with("koma-") && name.ends_with(".part"))
            {
                let _ = fs::remove_file(file.path());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn updates_require_newer_semver() {
        assert!(newer("0.1.0-beta.9", "0.1.0-beta.10"));
        assert!(newer("0.1.0-beta.10", "0.1.0"));
        for candidate in ["garbage", "0.1.0", "0.1.0+build", "0.1.0-alpha", "0.0.9"] {
            assert!(!newer("0.1.0", candidate));
        }
    }

    #[test]
    fn exit_respects_policy_and_install_scope() {
        let mut settings: AppSettings =
            serde_json::from_str(r#"{"autoCheckUpdates":false}"#).unwrap();
        assert!(!auto_install(&settings, Kind::Portable, false));
        settings.auto_check_updates = true;
        for kind in [Kind::Portable, Kind::NsisUser] {
            assert!(auto_install(&settings, kind, false));
            assert!(!auto_install(&settings, kind, true));
        }
        for kind in [Kind::Unknown, Kind::Nsis, Kind::Msi] {
            assert!(!auto_install(&settings, kind, false));
        }
    }

    #[test]
    fn resume_requires_exact_range_or_full_restart() {
        use reqwest::StatusCode as S;
        assert_eq!(
            resume_offset(S::PARTIAL_CONTENT, Some("bytes 4-9/10"), 4, 10).unwrap(),
            4
        );
        assert_eq!(resume_offset(S::OK, None, 4, 10).unwrap(), 0);
        assert!(resume_offset(S::PARTIAL_CONTENT, Some("bytes 3-9/10"), 4, 10).is_err());
        assert!(mirror("https://github.com", "http://example.org").is_err());
    }

    #[test]
    fn rejects_replaced_package_and_invalid_signature() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("sample");
        let asset = Asset {
            name: "sample".into(),
            size_bytes: 3,
            sha256: format!("{:x}", Sha256::digest(b"one")),
            kind: Kind::Portable,
        };
        fs::write(&file, b"one").unwrap();
        assert!(verify_file(&file, &asset).is_ok());
        fs::write(&file, b"two").unwrap();
        assert!(verify_file(&file, &asset).is_err());
        PublicKey::decode(&decode_b64(PUBLIC_KEY).unwrap()).unwrap();
        assert!(verify(
            Signed {
                manifest: "{}".into(),
                signature: "invalid".into()
            },
            PUBLIC_KEY,
            Kind::Portable,
            false,
            CURRENT
        )
        .is_err());
    }

    #[test]
    #[ignore = "run on the signed release directory before publishing"]
    fn verify_release() {
        let dir = PathBuf::from(std::env::var_os("KOMA_RELEASE_DIR").unwrap());
        let signed = Signed {
            manifest: fs::read_to_string(dir.join("update.json")).unwrap(),
            signature: fs::read_to_string(dir.join("update.json.sig")).unwrap(),
        };
        for kind in [Kind::Nsis, Kind::NsisUser, Kind::Msi, Kind::Portable] {
            let offer = verify(signed.clone(), PUBLIC_KEY, kind, true, "0.0.0").unwrap();
            assert_eq!(offer.version, CURRENT);
            let package = verify_file(&dir.join(&offer.asset.name), &offer.asset).unwrap();
            #[cfg(windows)]
            if kind == Kind::Portable {
                let sandbox = tempfile::tempdir().unwrap();
                let root = sandbox.path();
                fs::create_dir(root.join("data")).unwrap();
                fs::write(root.join("data/db"), b"userdata").unwrap();
                fs::write(root.join("portable.flag"), b"original").unwrap();
                fs::write(root.join("koma.exe"), b"previous").unwrap();
                portable::install(root, package, CURRENT).unwrap();
                assert!(root.join("koma-mcp.exe").is_file());
                assert!(root.join("koma.exe").metadata().unwrap().len() > 1_000_000);
                assert_eq!(fs::read(root.join("data/db")).unwrap(), b"userdata");
                assert_eq!(fs::read(root.join("portable.flag")).unwrap(), b"original");
                assert!(fs::read_dir(root).unwrap().flatten().any(|e| e
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".koma-previous-")
                    && fs::read(e.path().join("koma.exe")).unwrap() == b"previous"));
            }
            #[cfg(not(windows))]
            drop(package);
        }
        let mut altered = signed;
        altered.manifest.push(' ');
        assert!(verify(altered, PUBLIC_KEY, Kind::Portable, true, "0.0.0").is_err());
    }
}
