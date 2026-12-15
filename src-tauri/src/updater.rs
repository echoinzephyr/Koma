use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::commands::{AppState, Sha256Hasher};

const GITHUB_REPO: &str = "echoinzephyr/Koma";
const USER_AGENT: &str = concat!("Koma-Updater/", env!("CARGO_PKG_VERSION"));

pub struct UpdaterState {
    pub cancel_flag: Arc<AtomicBool>,
    pub downloading: Arc<AtomicBool>,
}

impl Default for UpdaterState {
    fn default() -> Self {
        Self {
            cancel_flag: Arc::new(AtomicBool::new(false)),
            downloading: Arc::new(AtomicBool::new(false)),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InstallMode {
    Installed,
    Portable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UpdateAssetKind {
    Nsis,
    Msi,
    Portable,
    Other,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAssetInfo {
    pub name: String,
    pub size_bytes: u64,
    pub download_url: String,
    pub expected_sha256: Option<String>,
    pub kind: UpdateAssetKind,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateEnvironment {
    pub current_version: String,
    pub install_mode: InstallMode,
    pub updates_dir: String,
    pub repo_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub install_mode: InstallMode,
    pub has_update: bool,
    pub latest_version: String,
    pub release_name: String,
    pub published_at: String,
    pub prerelease: bool,
    pub release_notes: String,
    pub html_url: String,
    pub recommended_asset: Option<UpdateAssetInfo>,
    pub all_assets: Vec<UpdateAssetInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadProgress {
    pub file_name: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub speed_bps: u64,
    pub phase: String, // "downloading" | "verifying" | "ready" | "cancelled"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedUpdateInfo {
    pub file_name: String,
    pub file_path: String,
    pub size_bytes: u64,
    pub sha256: String,
    pub verified: bool,
    pub kind: UpdateAssetKind,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    html_url: String,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    size: u64,
    browser_download_url: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub pre: Option<String>,
}

impl SemVer {
    pub fn parse(raw: &str) -> Option<Self> {
        let trimmed = raw.trim().trim_start_matches(['v', 'V']);
        if trimmed.is_empty() {
            return None;
        }
        let no_build = trimmed.split('+').next().unwrap_or(trimmed);
        let (core, pre) = match no_build.split_once('-') {
            Some((c, p)) if !p.is_empty() => (c, Some(p.to_string())),
            _ => (no_build, None),
        };
        let mut parts = core.split('.');
        let major = parts.next()?.parse::<u64>().ok()?;
        let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
        let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
        Some(Self {
            major,
            minor,
            patch,
            pre,
        })
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        use std::cmp::Ordering;
        match (self.major, self.minor, self.patch).cmp(&(other.major, other.minor, other.patch)) {
            Ordering::Equal => match (&self.pre, &other.pre) {
                (None, None) => Ordering::Equal,
                (None, Some(_)) => Ordering::Greater, // release > prerelease
                (Some(_), None) => Ordering::Less,
                (Some(a), Some(b)) => compare_prerelease(a, b),
            },
            ord => ord,
        }
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

fn compare_prerelease(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let a_parts: Vec<&str> = a.split('.').collect();
    let b_parts: Vec<&str> = b.split('.').collect();
    for (pa, pb) in a_parts.iter().zip(b_parts.iter()) {
        let ord = match (pa.parse::<u64>(), pb.parse::<u64>()) {
            (Ok(na), Ok(nb)) => na.cmp(&nb),
            (Ok(_), Err(_)) => Ordering::Less,
            (Err(_), Ok(_)) => Ordering::Greater,
            (Err(_), Err(_)) => pa.cmp(pb),
        };
        if ord != Ordering::Equal {
            return ord;
        }
    }
    a_parts.len().cmp(&b_parts.len())
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (SemVer::parse(current), SemVer::parse(candidate)) {
        (Some(cur), Some(cand)) => cand > cur,
        _ => false,
    }
}

pub fn detect_install_mode() -> InstallMode {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir.join("portable.flag").is_file() {
                return InstallMode::Portable;
            }
        }
    }
    InstallMode::Installed
}

pub fn classify_asset_kind(name: &str) -> UpdateAssetKind {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with("-setup.exe") || lower.ends_with("setup.exe") {
        UpdateAssetKind::Nsis
    } else if lower.ends_with(".msi") {
        UpdateAssetKind::Msi
    } else if lower.ends_with(".zip") && lower.contains("portable") {
        UpdateAssetKind::Portable
    } else {
        UpdateAssetKind::Other
    }
}

pub fn parse_sha256sums(raw: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.splitn(2, char::is_whitespace);
        let Some(hash) = parts.next() else { continue };
        let Some(rest) = parts.next() else { continue };
        if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        let file = rest.trim().trim_start_matches('*');
        if !file.is_empty() {
            map.insert(file.to_string(), hash.to_ascii_lowercase());
        }
    }
    map
}

pub fn select_recommended_asset(
    assets: &[UpdateAssetInfo],
    mode: &InstallMode,
) -> Option<UpdateAssetInfo> {
    let priorities: &[UpdateAssetKind] = match mode {
        InstallMode::Installed => &[
            UpdateAssetKind::Nsis,
            UpdateAssetKind::Msi,
            UpdateAssetKind::Portable,
        ],
        InstallMode::Portable => &[
            UpdateAssetKind::Portable,
            UpdateAssetKind::Nsis,
            UpdateAssetKind::Msi,
        ],
    };
    for kind in priorities {
        if let Some(found) = assets.iter().find(|a| &a.kind == kind) {
            return Some(found.clone());
        }
    }
    None
}

pub fn apply_mirror_prefix(url: &str, mirror_prefix: &str) -> Result<String, String> {
    let clean_url = url.trim();
    if !clean_url.starts_with("https://") {
        return Err("仅支持 HTTPS 下载地址".into());
    }
    let prefix = mirror_prefix.trim();
    if prefix.is_empty() {
        return Ok(clean_url.to_string());
    }
    if !prefix.starts_with("https://") {
        return Err("镜像加速前缀必须以 https:// 开头".into());
    }
    if prefix.ends_with('/') {
        Ok(format!("{prefix}{clean_url}"))
    } else {
        Ok(format!("{prefix}/{clean_url}"))
    }
}

fn sanitize_update_filename(name: &str) -> Result<String, String> {
    let base = Path::new(name)
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "更新文件名无效".to_string())?;
    if base.is_empty() || base == "." || base == ".." || base.contains(['/', '\\', ':']) {
        return Err("更新文件名包含非法路径字符".into());
    }
    Ok(base.to_string())
}

fn build_http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {e}"))
}

#[tauri::command]
pub fn get_update_environment(state: State<'_, AppState>) -> UpdateEnvironment {
    UpdateEnvironment {
        current_version: env!("CARGO_PKG_VERSION").to_string(),
        install_mode: detect_install_mode(),
        updates_dir: state.paths.updates_dir().to_string_lossy().to_string(),
        repo_url: format!("https://github.com/{GITHUB_REPO}/releases"),
    }
}

#[tauri::command]
pub async fn check_for_updates(
    include_prerelease: bool,
    mirror_url: Option<String>,
) -> Result<UpdateCheckResult, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let install_mode = detect_install_mode();
    let client = build_http_client(25)?;

    let api_url = if include_prerelease {
        format!("https://api.github.com/repos/{GITHUB_REPO}/releases?per_page=10")
    } else {
        format!("https://api.github.com/repos/{GITHUB_REPO}/releases/latest")
    };

    let resp = client
        .get(&api_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("连接更新服务器失败: {e}"))?;

    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(UpdateCheckResult {
            current_version: current_version.clone(),
            install_mode,
            has_update: false,
            latest_version: current_version,
            release_name: String::new(),
            published_at: String::new(),
            prerelease: false,
            release_notes: String::new(),
            html_url: format!("https://github.com/{GITHUB_REPO}/releases"),
            recommended_asset: None,
            all_assets: Vec::new(),
        });
    }

    if !resp.status().is_success() {
        return Err(format!("GitHub API 返回异常状态: {}", resp.status()));
    }

    let release: GithubRelease = if include_prerelease {
        let list: Vec<GithubRelease> = resp
            .json()
            .await
            .map_err(|e| format!("解析发布列表失败: {e}"))?;
        match list.into_iter().find(|r| !r.draft) {
            Some(r) => r,
            None => {
                return Ok(UpdateCheckResult {
                    current_version: current_version.clone(),
                    install_mode,
                    has_update: false,
                    latest_version: current_version,
                    release_name: String::new(),
                    published_at: String::new(),
                    prerelease: false,
                    release_notes: String::new(),
                    html_url: format!("https://github.com/{GITHUB_REPO}/releases"),
                    recommended_asset: None,
                    all_assets: Vec::new(),
                });
            }
        }
    } else {
        resp.json()
            .await
            .map_err(|e| format!("解析最新版本信息失败: {e}"))?
    };

    // Fetch SHA256SUMS.txt if published alongside the release assets
    let mut sha_map = HashMap::new();
    if let Some(sums_asset) = release
        .assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("SHA256SUMS.txt"))
    {
        let sums_url = apply_mirror_prefix(
            &sums_asset.browser_download_url,
            mirror_url.as_deref().unwrap_or(""),
        )
        .unwrap_or_else(|_| sums_asset.browser_download_url.clone());
        if let Ok(sums_resp) = client.get(&sums_url).send().await {
            if sums_resp.status().is_success() {
                if let Ok(text) = sums_resp.text().await {
                    sha_map = parse_sha256sums(&text);
                }
            }
        }
    }

    let all_assets: Vec<UpdateAssetInfo> = release
        .assets
        .iter()
        .filter(|a| !a.name.eq_ignore_ascii_case("SHA256SUMS.txt"))
        .map(|a| UpdateAssetInfo {
            name: a.name.clone(),
            size_bytes: a.size,
            download_url: a.browser_download_url.clone(),
            expected_sha256: sha_map.get(&a.name).cloned(),
            kind: classify_asset_kind(&a.name),
        })
        .collect();

    let recommended_asset = select_recommended_asset(&all_assets, &install_mode);
    let latest_version = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let has_update = is_newer_version(&current_version, &latest_version);

    Ok(UpdateCheckResult {
        current_version,
        install_mode,
        has_update,
        latest_version: if latest_version.is_empty() {
            release.tag_name.clone()
        } else {
            latest_version
        },
        release_name: release.name.unwrap_or_else(|| release.tag_name.clone()),
        published_at: release.published_at.unwrap_or_default(),
        prerelease: release.prerelease,
        release_notes: release.body.unwrap_or_default(),
        html_url: if release.html_url.is_empty() {
            format!("https://github.com/{GITHUB_REPO}/releases")
        } else {
            release.html_url
        },
        recommended_asset,
        all_assets,
    })
}

#[tauri::command]
pub async fn download_update_asset(
    app: AppHandle,
    state: State<'_, AppState>,
    updater: State<'_, Arc<UpdaterState>>,
    download_url: String,
    file_name: String,
    expected_sha256: Option<String>,
    mirror_url: Option<String>,
) -> Result<DownloadedUpdateInfo, String> {
    if updater
        .downloading
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err("已有更新包正在下载中".into());
    }
    updater.cancel_flag.store(false, Ordering::Release);

    struct DownloadGuard(Arc<AtomicBool>);
    impl Drop for DownloadGuard {
        fn drop(&mut self) {
            self.0.store(false, Ordering::Release);
        }
    }
    let _guard = DownloadGuard(updater.downloading.clone());

    let safe_name = sanitize_update_filename(&file_name)?;
    let final_url = apply_mirror_prefix(&download_url, mirror_url.as_deref().unwrap_or(""))?;
    let updates_dir = state.paths.updates_dir();
    fs::create_dir_all(&updates_dir)
        .map_err(|e| format!("无法创建更新缓存目录: {e}"))?;

    let part_path = updates_dir.join(format!("{safe_name}.part"));
    let final_path = updates_dir.join(&safe_name);
    let _ = fs::remove_file(&part_path);

    let client = build_http_client(600)?;
    let resp = client
        .get(&final_url)
        .send()
        .await
        .map_err(|e| format!("下载请求失败: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("下载失败，服务器返回状态: {}", resp.status()));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let mut file = fs::File::create(&part_path)
        .map_err(|e| format!("无法写入更新临时文件: {e}"))?;
    let mut sha = Sha256Hasher::new();
    let mut downloaded: u64 = 0;
    let started = Instant::now();
    let mut last_emit = Instant::now() - Duration::from_secs(1);

    let mut stream = resp.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        if updater.cancel_flag.load(Ordering::Acquire) {
            drop(file);
            let _ = fs::remove_file(&part_path);
            let _ = app.emit(
                "update-download-progress",
                UpdateDownloadProgress {
                    file_name: safe_name,
                    downloaded_bytes: downloaded,
                    total_bytes,
                    speed_bps: 0,
                    phase: "cancelled".into(),
                },
            );
            return Err("已取消下载".into());
        }
        let chunk = chunk_res.map_err(|e| {
            let _ = fs::remove_file(&part_path);
            format!("下载流中断: {e}")
        })?;
        file.write_all(&chunk).map_err(|e| {
            let _ = fs::remove_file(&part_path);
            format!("写入磁盘失败: {e}")
        })?;
        sha.update(&chunk);
        downloaded += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(90) {
            let elapsed = started.elapsed().as_secs_f64().max(0.05);
            let speed_bps = (downloaded as f64 / elapsed) as u64;
            let _ = app.emit(
                "update-download-progress",
                UpdateDownloadProgress {
                    file_name: safe_name.clone(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    speed_bps,
                    phase: "downloading".into(),
                },
            );
            last_emit = Instant::now();
        }
    }

    file.flush().map_err(|e| format!("刷新磁盘缓存失败: {e}"))?;
    drop(file);

    let _ = app.emit(
        "update-download-progress",
        UpdateDownloadProgress {
            file_name: safe_name.clone(),
            downloaded_bytes: downloaded,
            total_bytes: total_bytes.max(downloaded),
            speed_bps: 0,
            phase: "verifying".into(),
        },
    );

    let actual_sha256 = sha.finish_hex();
    let mut verified = false;
    if let Some(expected) = expected_sha256
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if !actual_sha256.eq_ignore_ascii_case(expected) {
            let _ = fs::remove_file(&part_path);
            return Err("SHA-256 完整性校验失败，文件可能已损坏或被篡改，已自动清理。".into());
        }
        verified = true;
    }

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&part_path, &final_path).map_err(|e| format!("保存更新文件失败: {e}"))?;

    let _ = app.emit(
        "update-download-progress",
        UpdateDownloadProgress {
            file_name: safe_name.clone(),
            downloaded_bytes: downloaded,
            total_bytes: total_bytes.max(downloaded),
            speed_bps: 0,
            phase: "ready".into(),
        },
    );

    Ok(DownloadedUpdateInfo {
        file_name: safe_name.clone(),
        file_path: final_path.to_string_lossy().to_string(),
        size_bytes: downloaded,
        sha256: actual_sha256,
        verified,
        kind: classify_asset_kind(&safe_name),
    })
}

#[tauri::command]
pub fn cancel_update_download(updater: State<'_, Arc<UpdaterState>>) {
    updater.cancel_flag.store(true, Ordering::Release);
}

#[tauri::command]
pub fn install_downloaded_update(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
) -> Result<(), String> {
    let updates_dir = state
        .paths
        .updates_dir()
        .canonicalize()
        .map_err(|e| format!("无法定位更新目录: {e}"))?;
    let target = PathBuf::from(&file_path)
        .canonicalize()
        .map_err(|e| format!("未找到已下载的更新包: {e}"))?;
    if !target.starts_with(&updates_dir) || !target.is_file() {
        return Err("拒绝执行非更新目录内的安装包".into());
    }

    let name = target
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    let kind = classify_asset_kind(name);

    #[cfg(windows)]
    {
        match kind {
            UpdateAssetKind::Nsis => {
                Command::new(&target)
                    .spawn()
                    .map_err(|e| format!("启动安装程序失败: {e}"))?;
                app.exit(0);
                Ok(())
            }
            UpdateAssetKind::Msi => {
                Command::new("msiexec")
                    .arg("/i")
                    .arg(&target)
                    .spawn()
                    .map_err(|e| format!("启动 MSI 安装程序失败: {e}"))?;
                app.exit(0);
                Ok(())
            }
            UpdateAssetKind::Portable => {
                let exe_path = std::env::current_exe()
                    .map_err(|e| format!("无法获取当前程序路径: {e}"))?;
                let exe_dir = exe_path
                    .parent()
                    .ok_or_else(|| "无法获取当前程序目录".to_string())?;
                let pid = std::process::id();
                let script_path = updates_dir.join("apply-portable-update.ps1");
                let script = build_portable_update_script(pid, &target, exe_dir, &exe_path);
                fs::write(&script_path, script)
                    .map_err(|e| format!("写入便携版更新脚本失败: {e}"))?;

                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                Command::new("powershell")
                    .args([
                        "-NoProfile",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-WindowStyle",
                        "Hidden",
                        "-File",
                    ])
                    .arg(&script_path)
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()
                    .map_err(|e| format!("启动便携版更新脚本失败: {e}"))?;
                app.exit(0);
                Ok(())
            }
            UpdateAssetKind::Other => Err("暂不支持自动执行此格式，请在资源管理器中手动打开。".into()),
        }
    }

    #[cfg(not(windows))]
    {
        let _ = (app, kind);
        Err("当前仅在 Windows 平台支持自动拉起安装包".into())
    }
}

#[cfg(windows)]
fn build_portable_update_script(
    pid: u32,
    zip_path: &Path,
    exe_dir: &Path,
    exe_path: &Path,
) -> String {
    let esc = |p: &Path| p.to_string_lossy().replace('\'', "''");
    format!(
        r#"$ErrorActionPreference = 'Stop'
$pidToWait = {pid}
for ($i = 0; $i -lt 60; $i++) {{
  if (-not (Get-Process -Id $pidToWait -ErrorAction SilentlyContinue)) {{ break }}
  Start-Sleep -Milliseconds 300
}}
$stage = Join-Path ([System.IO.Path]::GetTempPath()) ("koma-update-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage -Force | Out-Null
try {{
  Expand-Archive -Path '{zip}' -DestinationPath $stage -Force
  Get-ChildItem -Path $stage -Force | ForEach-Object {{
    if ($_.Name -ieq 'data' -or $_.Name -ieq 'portable.flag') {{ return }}
    Copy-Item -Path $_.FullName -Destination '{dest}' -Recurse -Force
  }}
}} finally {{
  Remove-Item -Path $stage -Recurse -Force -ErrorAction SilentlyContinue
}}
Start-Process -FilePath '{exe}'
"#,
        zip = esc(zip_path),
        dest = esc(exe_dir),
        exe = esc(exe_path),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_ordering_handles_v_prefix_and_prereleases() {
        assert!(is_newer_version("0.1.0", "v0.1.1"));
        assert!(is_newer_version("0.1.0", "0.2.0"));
        assert!(is_newer_version("0.1.0-beta.1", "0.1.0"));
        assert!(is_newer_version("0.1.0-beta.1", "0.1.0-beta.2"));
        assert!(is_newer_version("0.1.0-beta.2", "0.1.0-rc.1"));
        assert!(!is_newer_version("0.1.0", "0.1.0"));
        assert!(!is_newer_version("0.2.0", "0.1.9"));
        assert!(!is_newer_version("0.1.0", "0.1.0-rc.1"));
    }

    #[test]
    fn parses_sha256sums_lines_and_normalizes_hex() {
        let raw = "# release checksums\n\
                   0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF  Koma_0.2.0_x64-setup.exe\n\
                   fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210 *koma-v0.2.0-windows-x64-portable.zip\n\
                   badhash  ignored.bin\n";
        let map = parse_sha256sums(raw);
        assert_eq!(map.len(), 2);
        assert_eq!(
            map.get("Koma_0.2.0_x64-setup.exe").map(String::as_str),
            Some("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")
        );
        assert_eq!(
            map.get("koma-v0.2.0-windows-x64-portable.zip").map(String::as_str),
            Some("fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210")
        );
    }

    #[test]
    fn selects_matching_asset_for_installed_and_portable_modes() {
        let assets = vec![
            UpdateAssetInfo {
                name: "koma-v0.2.0-windows-x64-portable.zip".into(),
                size_bytes: 25_000_000,
                download_url: "https://example.com/portable.zip".into(),
                expected_sha256: None,
                kind: classify_asset_kind("koma-v0.2.0-windows-x64-portable.zip"),
            },
            UpdateAssetInfo {
                name: "Koma_0.2.0_x64_zh-CN.msi".into(),
                size_bytes: 32_000_000,
                download_url: "https://example.com/koma.msi".into(),
                expected_sha256: None,
                kind: classify_asset_kind("Koma_0.2.0_x64_zh-CN.msi"),
            },
            UpdateAssetInfo {
                name: "Koma_0.2.0_x64-setup.exe".into(),
                size_bytes: 24_000_000,
                download_url: "https://example.com/setup.exe".into(),
                expected_sha256: None,
                kind: classify_asset_kind("Koma_0.2.0_x64-setup.exe"),
            },
        ];

        assert_eq!(
            select_recommended_asset(&assets, &InstallMode::Installed)
                .unwrap()
                .kind,
            UpdateAssetKind::Nsis
        );
        assert_eq!(
            select_recommended_asset(&assets, &InstallMode::Portable)
                .unwrap()
                .kind,
            UpdateAssetKind::Portable
        );
    }

    #[test]
    fn mirror_prefix_validates_https_and_joins_cleanly() {
        assert_eq!(
            apply_mirror_prefix("https://github.com/a/b.exe", "").unwrap(),
            "https://github.com/a/b.exe"
        );
        assert_eq!(
            apply_mirror_prefix("https://github.com/a/b.exe", "https://mirror.example.com")
                .unwrap(),
            "https://mirror.example.com/https://github.com/a/b.exe"
        );
        assert_eq!(
            apply_mirror_prefix("https://github.com/a/b.exe", "https://mirror.example.com/")
                .unwrap(),
            "https://mirror.example.com/https://github.com/a/b.exe"
        );
        assert!(apply_mirror_prefix("http://evil.com/a.exe", "").is_err());
        assert!(apply_mirror_prefix("https://github.com/a/b.exe", "http://bad").is_err());
    }
}
