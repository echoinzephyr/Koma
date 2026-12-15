//! CS2-style camera brand and model profile loader.
//! Loads built-in TOML profiles (`sony.toml`, `nikon.toml`) and merges external
//! user overrides/additions from `<data_root>/profiles/*.toml` with zero recompilation.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{OnceLock, RwLock};

use serde::{Deserialize, Serialize};

use crate::camera_studio::{CameraColorway, CameraModelSpec};
use crate::storage_device::HardwareKind;

const BUILTIN_SONY_TOML: &str = include_str!("profiles/sony.toml");
const BUILTIN_NIKON_TOML: &str = include_str!("profiles/nikon.toml");
const BUILTIN_TEMPLATE_TOML: &str = include_str!("profiles/template.example.toml");

const DEFAULT_MAX_PREVIEW_MB: u64 = 24;

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default)]
pub struct CardProfileConfig {
    pub root_files: Vec<String>,
    pub root_dirs: Vec<String>,
    pub dcim_globs: Vec<String>,
    pub extra_scan_dirs: Vec<String>,
    pub badge_sd: Option<String>,
    pub badge_cfx: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default)]
pub struct MediaProfileConfig {
    pub raw_exts: Vec<String>,
    pub video_exts: Vec<String>,
    pub xml_sidecar_suffixes: Vec<String>,
    pub preview_strategy: Option<String>,
    pub max_preview_mb: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ProfileColorway {
    pub id: String,
    pub name: String,
    pub body_hex: String,
    pub top_plate_hex: String,
    pub grip_hex: String,
    pub accent_hex: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ProfileCameraConfig {
    pub id: String,
    pub label: String,
    #[serde(default = "default_series")]
    pub series: String,
    #[serde(default)]
    pub aliases: Vec<String>,
    pub accent: Option<String>,
    #[serde(default = "default_style")]
    pub style: String,
    #[serde(default = "default_aspect")]
    pub aspect_ratio: f32,
    #[serde(default = "default_screen")]
    pub screen: [[f32; 2]; 4],
    #[serde(default)]
    pub colorways: Vec<ProfileColorway>,
    pub body_image: Option<String>,
}

fn default_series() -> String {
    "Custom".into()
}
fn default_style() -> String {
    "evf_slr".into()
}
fn default_aspect() -> f32 {
    1.36
}
fn default_screen() -> [[f32; 2]; 4] {
    [[0.10, 0.34], [0.67, 0.34], [0.67, 0.89], [0.10, 0.89]]
}

fn default_enabled() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
pub struct BrandProfile {
    #[serde(default = "default_enabled")]
    pub enabled: bool,
    #[serde(default)]
    pub template: bool,
    pub id: String,
    pub name: String,
    pub badge: Option<String>,
    pub accent: Option<String>,
    #[serde(default)]
    pub card: CardProfileConfig,
    #[serde(default)]
    pub media: MediaProfileConfig,
    #[serde(default)]
    pub cameras: Vec<ProfileCameraConfig>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileWarning {
    pub file: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedBrandInfo {
    pub id: String,
    pub name: String,
    pub badge: String,
    pub accent: String,
    pub raw_exts: Vec<String>,
    pub camera_count: usize,
    pub from_external: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfilesSummary {
    pub profiles_dir: String,
    pub brands: Vec<LoadedBrandInfo>,
    pub external_file_count: usize,
    pub warnings: Vec<ProfileWarning>,
}

#[derive(Debug, Clone)]
pub struct CameraCardProbe {
    pub brand_id: Option<String>,
    pub brand_badge: Option<String>,
    pub badge_sd: Option<String>,
    pub badge_cfx: Option<String>,
    pub has_dcim: bool,
    pub has_sony_video: bool,
    pub extra_scan_dirs: Vec<String>,
}

impl CameraCardProbe {
    pub fn is_camera_card(&self) -> bool {
        self.brand_id.is_some()
    }

    pub fn is_sony_card(&self) -> bool {
        self.brand_id.as_deref() == Some("sony")
    }

    pub fn card_badge_label(&self, hardware_kind: Option<HardwareKind>) -> Option<String> {
        if !self.is_camera_card() {
            return None;
        }
        if hardware_kind == Some(HardwareKind::Cfexpress) {
            self.badge_cfx
                .clone()
                .or_else(|| self.brand_badge.as_ref().map(|b| format!("{b} CFx")))
        } else {
            self.badge_sd
                .clone()
                .or_else(|| self.brand_badge.as_ref().map(|b| format!("{b} SD")))
        }
    }
}

#[derive(Debug, Clone)]
struct LoadedProfiles {
    profiles_dir: Option<PathBuf>,
    brands: Vec<BrandProfile>,
    external_ids: HashSet<String>,
    external_file_count: usize,
    warnings: Vec<ProfileWarning>,
}

impl LoadedProfiles {
    fn load(profiles_dir: Option<PathBuf>) -> Self {
        let mut brands: Vec<BrandProfile> = Vec::new();
        let mut external_ids = HashSet::new();
        let mut warnings = Vec::new();
        let mut external_file_count = 0usize;

        for (name, src) in [
            ("builtin:sony.toml", BUILTIN_SONY_TOML),
            ("builtin:nikon.toml", BUILTIN_NIKON_TOML),
        ] {
            match toml::from_str::<BrandProfile>(src) {
                Ok(profile) => merge_profile(&mut brands, profile),
                Err(err) => warnings.push(ProfileWarning {
                    file: name.into(),
                    message: err.to_string(),
                }),
            }
        }

        if let Some(dir) = profiles_dir.as_ref() {
            if let Ok(entries) = fs::read_dir(dir) {
                let mut paths: Vec<PathBuf> = entries
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| {
                        p.is_file()
                            && p.extension()
                                .and_then(|e| e.to_str())
                                .is_some_and(|e| e.eq_ignore_ascii_case("toml"))
                    })
                    .collect();
                paths.sort();

                for path in paths {
                    let fname = path
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_else(|| path.display().to_string());
                    if is_ignored_profile_filename(&fname) {
                        continue;
                    }
                    match fs::read_to_string(&path)
                        .map_err(|e| e.to_string())
                        .and_then(|text| toml::from_str::<BrandProfile>(&text).map_err(|e| e.to_string()))
                    {
                        Ok(profile) => {
                            if !profile.enabled || profile.template {
                                continue;
                            }
                            let id = normalize_id(&profile.id);
                            if id.is_empty() {
                                warnings.push(ProfileWarning {
                                    file: fname,
                                    message: "配置缺少有效的 id 字段".into(),
                                });
                                continue;
                            }
                            external_file_count += 1;
                            external_ids.insert(id);
                            merge_profile(&mut brands, profile);
                        }
                        Err(message) => {
                            warnings.push(ProfileWarning {
                                file: fname,
                                message,
                            });
                        }
                    }
                }
            }
        }

        Self {
            profiles_dir,
            brands,
            external_ids,
            external_file_count,
            warnings,
        }
    }
}

fn normalize_id(raw: &str) -> String {
    raw.trim().to_ascii_lowercase()
}

/// Template / draft filenames skipped silently so reference files never load as brands or emit warnings.
pub fn is_ignored_profile_filename(filename: &str) -> bool {
    let lower = filename.trim().to_ascii_lowercase();
    lower.starts_with('_')
        || lower.starts_with('.')
        || lower.ends_with(".example.toml")
        || lower.ends_with(".template.toml")
        || lower.ends_with(".sample.toml")
}

fn merge_unique_ci(dst: &mut Vec<String>, src: Vec<String>) {
    for item in src {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            continue;
        }
        if !dst.iter().any(|existing| existing.eq_ignore_ascii_case(trimmed)) {
            dst.push(trimmed.to_string());
        }
    }
}

fn merge_profile(brands: &mut Vec<BrandProfile>, mut incoming: BrandProfile) {
    incoming.id = normalize_id(&incoming.id);
    if let Some(existing) = brands.iter_mut().find(|b| b.id == incoming.id) {
        if !incoming.name.trim().is_empty() {
            existing.name = incoming.name;
        }
        if incoming.badge.is_some() {
            existing.badge = incoming.badge;
        }
        if incoming.accent.is_some() {
            existing.accent = incoming.accent;
        }
        merge_unique_ci(&mut existing.card.root_files, incoming.card.root_files);
        merge_unique_ci(&mut existing.card.root_dirs, incoming.card.root_dirs);
        merge_unique_ci(&mut existing.card.dcim_globs, incoming.card.dcim_globs);
        merge_unique_ci(&mut existing.card.extra_scan_dirs, incoming.card.extra_scan_dirs);
        if incoming.card.badge_sd.is_some() {
            existing.card.badge_sd = incoming.card.badge_sd;
        }
        if incoming.card.badge_cfx.is_some() {
            existing.card.badge_cfx = incoming.card.badge_cfx;
        }
        merge_unique_ci(&mut existing.media.raw_exts, incoming.media.raw_exts);
        merge_unique_ci(&mut existing.media.video_exts, incoming.media.video_exts);
        merge_unique_ci(
            &mut existing.media.xml_sidecar_suffixes,
            incoming.media.xml_sidecar_suffixes,
        );
        if incoming.media.preview_strategy.is_some() {
            existing.media.preview_strategy = incoming.media.preview_strategy;
        }
        if incoming.media.max_preview_mb.is_some() {
            existing.media.max_preview_mb = incoming.media.max_preview_mb;
        }
        for cam in incoming.cameras {
            if let Some(slot) = existing.cameras.iter_mut().find(|c| c.id == cam.id) {
                *slot = cam;
            } else {
                existing.cameras.push(cam);
            }
        }
    } else {
        brands.push(incoming);
    }
}

/// Simple case-insensitive `*` wildcard matcher (e.g. `*NCZ_*`, `*MSDCF`, `*NIKON`).
pub fn glob_match_ci(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.to_ascii_uppercase().chars().collect();
    let t: Vec<char> = text.to_ascii_uppercase().chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let (mut star_idx, mut match_idx) = (None, 0usize);

    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_idx = Some(pi);
            match_idx = ti;
            pi += 1;
        } else if let Some(s) = star_idx {
            pi = s + 1;
            match_idx += 1;
            ti = match_idx;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

/// Resolves a profile-relative image path safely within `profiles_dir` (blocks `..` / absolute paths).
pub fn resolve_profile_asset(profiles_dir: &Path, relative: &str) -> Option<PathBuf> {
    let rel = Path::new(relative.trim());
    if rel.as_os_str().is_empty() || rel.is_absolute() {
        return None;
    }
    for comp in rel.components() {
        if matches!(
            comp,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        ) {
            return None;
        }
    }
    let candidate = profiles_dir.join(rel);
    candidate.is_file().then_some(candidate)
}

fn registry_lock() -> &'static RwLock<LoadedProfiles> {
    static REGISTRY: OnceLock<RwLock<LoadedProfiles>> = OnceLock::new();
    REGISTRY.get_or_init(|| RwLock::new(LoadedProfiles::load(None)))
}

pub fn init_profiles(profiles_dir: PathBuf) -> ProfilesSummary {
    let loaded = LoadedProfiles::load(Some(profiles_dir));
    if let Ok(mut guard) = registry_lock().write() {
        *guard = loaded;
    }
    profiles_summary()
}

pub fn reload_profiles(profiles_dir: &Path) -> ProfilesSummary {
    init_profiles(profiles_dir.to_path_buf())
}

pub fn profiles_summary() -> ProfilesSummary {
    let guard = registry_lock().read().unwrap();
    let brands = guard
        .brands
        .iter()
        .map(|b| LoadedBrandInfo {
            id: b.id.clone(),
            name: b.name.clone(),
            badge: b.badge.clone().unwrap_or_else(|| b.name.clone()),
            accent: b.accent.clone().unwrap_or_else(|| "#F59E0B".into()),
            raw_exts: b.media.raw_exts.clone(),
            camera_count: b.cameras.len(),
            from_external: guard.external_ids.contains(&b.id),
        })
        .collect();
    ProfilesSummary {
        profiles_dir: guard
            .profiles_dir
            .as_ref()
            .map(|p| p.display().to_string())
            .unwrap_or_default(),
        brands,
        external_file_count: guard.external_file_count,
        warnings: guard.warnings.clone(),
    }
}

pub fn export_sample_profile(profiles_dir: &Path, brand_id: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(profiles_dir)
        .map_err(|e| format!("无法创建配置目录 {}: {e}", profiles_dir.display()))?;
    let (filename, content) = match brand_id.trim().to_ascii_lowercase().as_str() {
        "template" | "full" | "example" => ("_template.example.toml", BUILTIN_TEMPLATE_TOML),
        "nikon" => ("nikon.toml", BUILTIN_NIKON_TOML),
        "sony" => ("sony.toml", BUILTIN_SONY_TOML),
        other => return Err(format!("未知的内置模板类型: {other}")),
    };
    let dst = profiles_dir.join(filename);
    fs::write(&dst, content).map_err(|e| format!("写入示例配置失败: {e}"))?;
    Ok(dst)
}

pub fn probe_camera_card(root: &Path) -> CameraCardProbe {
    let dcim = root.join("DCIM");
    let has_dcim = dcim.is_dir();
    let has_sony_video = root.join("PRIVATE").join("M4ROOT").join("CLIP").is_dir();

    let dcim_subdirs: Vec<String> = if has_dcim {
        fs::read_dir(&dcim)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
            .collect()
    } else {
        Vec::new()
    };

    let guard = registry_lock().read().unwrap();
    for brand in &guard.brands {
        let hit_root_file = brand
            .card
            .root_files
            .iter()
            .any(|rel| root.join(rel).is_file());
        let hit_root_dir = brand
            .card
            .root_dirs
            .iter()
            .any(|rel| root.join(rel).is_dir());
        let hit_dcim_glob = !dcim_subdirs.is_empty()
            && brand
                .card
                .dcim_globs
                .iter()
                .any(|pat| dcim_subdirs.iter().any(|name| glob_match_ci(pat, name)));

        if hit_root_file || hit_root_dir || hit_dcim_glob {
            return CameraCardProbe {
                brand_id: Some(brand.id.clone()),
                brand_badge: Some(brand.badge.clone().unwrap_or_else(|| brand.name.clone())),
                badge_sd: brand.card.badge_sd.clone(),
                badge_cfx: brand.card.badge_cfx.clone(),
                has_dcim,
                has_sony_video,
                extra_scan_dirs: brand.card.extra_scan_dirs.clone(),
            };
        }
    }

    CameraCardProbe {
        brand_id: None,
        brand_badge: None,
        badge_sd: None,
        badge_cfx: None,
        has_dcim,
        has_sony_video,
        extra_scan_dirs: Vec::new(),
    }
}

pub fn extra_raw_exts() -> HashSet<String> {
    let guard = registry_lock().read().unwrap();
    guard
        .brands
        .iter()
        .flat_map(|b| b.media.raw_exts.iter())
        .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|e| !e.is_empty())
        .collect()
}

pub fn extra_video_exts() -> HashSet<String> {
    let guard = registry_lock().read().unwrap();
    guard
        .brands
        .iter()
        .flat_map(|b| b.media.video_exts.iter())
        .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|e| !e.is_empty())
        .collect()
}

pub fn xml_sidecar_suffixes() -> Vec<String> {
    let guard = registry_lock().read().unwrap();
    let mut out = Vec::new();
    for brand in &guard.brands {
        for sfx in &brand.media.xml_sidecar_suffixes {
            let norm = sfx.trim().to_ascii_lowercase();
            if !norm.is_empty() && !out.contains(&norm) {
                out.push(norm);
            }
        }
    }
    out
}

pub fn max_preview_bytes_for_ext(ext: &str) -> u64 {
    let norm = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    let guard = registry_lock().read().unwrap();
    let mut best_mb = DEFAULT_MAX_PREVIEW_MB;
    for brand in &guard.brands {
        if brand
            .media
            .raw_exts
            .iter()
            .any(|e| e.trim().trim_start_matches('.').eq_ignore_ascii_case(&norm))
        {
            if let Some(mb) = brand.media.max_preview_mb {
                best_mb = best_mb.max(mb.clamp(4, 64));
            }
        }
    }
    best_mb * 1024 * 1024
}

pub fn camera_specs_from_profiles() -> Vec<CameraModelSpec> {
    let guard = registry_lock().read().unwrap();
    let default_black = CameraColorway {
        id: "black".into(),
        name: "纯黑".into(),
        body_hex: "#242529".into(),
        top_plate_hex: "#303137".into(),
        grip_hex: "#16171A".into(),
        accent_hex: "#B8BBC1".into(),
    };

    let mut specs = Vec::new();
    for brand in &guard.brands {
        let accent_hex = brand.accent.clone().unwrap_or_else(|| "#F59E0B".into());
        for cam in &brand.cameras {
            let colorways = if cam.colorways.is_empty() {
                vec![default_black.clone()]
            } else {
                cam.colorways
                    .iter()
                    .map(|c| CameraColorway {
                        id: c.id.clone(),
                        name: c.name.clone(),
                        body_hex: c.body_hex.clone(),
                        top_plate_hex: c.top_plate_hex.clone(),
                        grip_hex: c.grip_hex.clone(),
                        accent_hex: c.accent_hex.clone(),
                    })
                    .collect()
            };
            let custom_image_path = cam.body_image.as_deref().and_then(|rel| {
                guard
                    .profiles_dir
                    .as_deref()
                    .and_then(|dir| resolve_profile_asset(dir, rel))
                    .map(|p| p.to_string_lossy().to_string())
            });
            specs.push(CameraModelSpec {
                id: cam.id.clone(),
                brand: brand.name.clone(),
                series: cam.series.clone(),
                display_name: format!("{} {}", brand.name, cam.label),
                accent_token: cam.accent.clone(),
                accent_token_hex: Some(accent_hex.clone()),
                exif_aliases: if cam.aliases.is_empty() {
                    vec![format!("{} {}", brand.name, cam.label), cam.label.clone()]
                } else {
                    cam.aliases.clone()
                },
                body_style: cam.style.clone(),
                colorways,
                aspect_ratio: cam.aspect_ratio.clamp(0.8, 2.2),
                screen_quad: cam.screen,
                custom_image_path,
                is_custom: false,
            });
        }
    }
    specs
}

pub fn profile_body_image_path(camera_id: &str) -> Option<PathBuf> {
    let guard = registry_lock().read().unwrap();
    let dir = guard.profiles_dir.as_deref()?;
    for brand in &guard.brands {
        for cam in &brand.cameras {
            if cam.id == camera_id {
                if let Some(rel) = cam.body_image.as_deref() {
                    return resolve_profile_asset(dir, rel);
                }
            }
        }
    }
    None
}

pub fn brand_accent_map() -> HashMap<String, String> {
    let guard = registry_lock().read().unwrap();
    guard
        .brands
        .iter()
        .filter_map(|b| Some((b.id.clone(), b.accent.clone()?)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glob_matcher_handles_camera_dcim_patterns() {
        assert!(glob_match_ci("*MSDCF", "100MSDCF"));
        assert!(glob_match_ci("*NIKON", "100NIKON"));
        assert!(glob_match_ci("*NCZ_*", "100NCZ_8"));
        assert!(glob_match_ci("*NZ*", "100NZ6_3"));
        assert!(glob_match_ci("*ND*", "100ND850"));
        assert!(!glob_match_ci("*NIKON", "100MSDCF"));
    }

    #[test]
    fn loads_builtin_and_merges_external_toml_with_error_tolerance() {
        let tmp = tempfile::tempdir().unwrap();
        let profiles = tmp.path().join("profiles");
        fs::create_dir_all(&profiles).unwrap();

        // External custom brand
        fs::write(
            profiles.join("canon.toml"),
            r##"
id = "canon"
name = "CANON"
badge = "CANON"
accent = "#E11D48"

[card]
dcim_globs = ["*CANON"]
badge_sd = "CANON SD"

[media]
raw_exts = ["cr3", "cr2"]
max_preview_mb = 16

[[cameras]]
id = "canon-r5-mk2"
label = "EOS R5 Mark II"
aliases = ["Canon EOS R5m2"]
"##,
        )
        .unwrap();

        // Intentionally broken file must not break loading
        fs::write(profiles.join("broken.toml"), "id = [invalid toml").unwrap();

        let loaded = LoadedProfiles::load(Some(profiles.clone()));
        assert_eq!(loaded.external_file_count, 1);
        assert_eq!(loaded.warnings.len(), 1);
        assert_eq!(loaded.warnings[0].file, "broken.toml");
        assert!(loaded.brands.iter().any(|b| b.id == "sony"));
        assert!(loaded.brands.iter().any(|b| b.id == "nikon"));
        assert!(loaded.brands.iter().any(|b| b.id == "canon"));

        // Path traversal must be rejected
        assert!(resolve_profile_asset(&profiles, "../secret.png").is_none());
        assert!(resolve_profile_asset(&profiles, "C:\\Windows\\win.ini").is_none());
    }

    #[test]
    fn probes_nikon_card_by_root_file_and_dcim_folder() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("NIKON001.DSC"), b"").unwrap();
        let probe = probe_camera_card(tmp.path());
        assert_eq!(probe.brand_id.as_deref(), Some("nikon"));
        assert_eq!(probe.brand_badge.as_deref(), Some("NIKON"));
        assert_eq!(
            probe.card_badge_label(Some(HardwareKind::Cfexpress)).as_deref(),
            Some("NIKON CFx")
        );

        let tmp2 = tempfile::tempdir().unwrap();
        fs::create_dir_all(tmp2.path().join("DCIM").join("100NCZ_8")).unwrap();
        let probe2 = probe_camera_card(tmp2.path());
        assert_eq!(probe2.brand_id.as_deref(), Some("nikon"));
        assert!(probe2.has_dcim);
    }

    #[test]
    fn full_template_parses_cleanly_and_is_never_loaded_as_active_brand() {
        let parsed: BrandProfile =
            toml::from_str(BUILTIN_TEMPLATE_TOML).expect("built-in full template must be valid TOML");
        assert!(!parsed.enabled);
        assert!(parsed.template);

        let tmp = tempfile::tempdir().unwrap();
        let profiles = tmp.path().join("profiles");
        let exported = export_sample_profile(&profiles, "template").unwrap();
        assert_eq!(
            exported.file_name().and_then(|s| s.to_str()),
            Some("_template.example.toml")
        );

        // 1) Exported _template.example.toml must be ignored cleanly (0 warnings, 0 external overrides)
        let loaded = LoadedProfiles::load(Some(profiles.clone()));
        assert_eq!(loaded.external_file_count, 0);
        assert!(loaded.warnings.is_empty());
        assert!(!loaded.brands.iter().any(|b| b.id == "canon"));

        // 2) Even if copied/renamed to canon.toml without flipping enabled/template, it must still be skipped
        let renamed = profiles.join("canon.toml");
        fs::copy(&exported, &renamed).unwrap();
        let loaded_still_disabled = LoadedProfiles::load(Some(profiles.clone()));
        assert_eq!(loaded_still_disabled.external_file_count, 0);
        assert!(loaded_still_disabled.warnings.is_empty());
        assert!(!loaded_still_disabled.brands.iter().any(|b| b.id == "canon"));

        // 3) Once user flips enabled = true and template = false, canon loads cleanly
        let activated = BUILTIN_TEMPLATE_TOML
            .replace("enabled = false", "enabled = true")
            .replace("template = true", "template = false");
        fs::write(&renamed, activated).unwrap();
        let loaded_active = LoadedProfiles::load(Some(profiles));
        assert_eq!(loaded_active.external_file_count, 1);
        assert!(loaded_active.warnings.is_empty());
        assert!(loaded_active.brands.iter().any(|b| b.id == "canon"));
    }
}
