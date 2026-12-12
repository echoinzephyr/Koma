mod catalog;
mod photo;

use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::fs;
use std::io::{self, BufReader, Cursor, Seek, Write};
use std::path::{Component, Path, PathBuf};

use chrono::Utc;
use image::{DynamicImage, ImageFormat};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::cache::ImageCache;
use crate::db::Database;
use crate::exif_frame::{load_edited_source, unpack_image_upload, write_frame_to_disk};
use crate::io_scheduler::Request;
use crate::models::{ExifFrameFormat, MediaAsset};

pub use photo::process_camera_photo;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraColorway {
    pub id: String,
    pub name: String,
    pub body_hex: String,
    pub top_plate_hex: String,
    pub grip_hex: String,
    pub accent_hex: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraModelSpec {
    pub id: String,
    pub brand: String,
    pub series: String,
    pub display_name: String,
    pub accent_token: Option<String>,
    pub accent_token_hex: Option<String>,
    pub exif_aliases: Vec<String>,
    pub body_style: String,
    pub colorways: Vec<CameraColorway>,
    pub aspect_ratio: f32,
    /// Normalized LCD corners in top-left, top-right, bottom-right, bottom-left order.
    pub screen_quad: [[f32; 2]; 4],
    pub custom_image_path: Option<String>,
    pub is_custom: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraMatchResult {
    pub matched: CameraModelSpec,
    pub confidence: String,
    pub raw_exif_model: Option<String>,
    pub raw_exif_make: Option<String>,
    pub palette_colors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomCameraInput {
    pub display_name: String,
    pub brand: String,
    pub source_png_path: String,
    pub screen_quad: [[f32; 2]; 4],
    pub exif_aliases: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedCameraPhotoMeta {
    pub width: u32,
    pub height: u32,
    pub aspect_ratio: f32,
    pub removed_background: bool,
    pub detected_screen_quad: [[f32; 2]; 4],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachCameraPhotoInput {
    pub camera_id: String,
    pub source_path: String,
    pub screen_quad: [[f32; 2]; 4],
    #[serde(default = "default_true")]
    pub auto_remove_bg: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraPackImportResult {
    pub matched_count: usize,
    pub skipped_count: usize,
    pub updated_cameras: Vec<CameraModelSpec>,
    pub unmatched_files: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct CameraPhotoOverride {
    pub camera_id: String,
    pub image_path: String,
    pub aspect_ratio: f32,
    pub screen_quad: [[f32; 2]; 4],
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioDraft {
    pub id: String,
    pub name: String,
    pub asset_id: String,
    pub template_id: String,
    pub camera_id: String,
    pub state_json: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioExportPayload {
    pub asset_id: String,
    pub template_id: String,
    pub camera_id: String,
    #[serde(default)]
    pub output_format: ExifFrameFormat,
    #[serde(default)]
    pub output_dir_override: Option<String>,
    #[serde(default)]
    pub include_source_metadata: bool,
    #[serde(default)]
    pub copy_to_clipboard: bool,
}

const DEFAULT_CAMERA_ID: &str = "sony-a7m4";
const DEFAULT_PALETTE: [&str; 5] = ["#242C30", "#50635E", "#8E9D87", "#C5B79C", "#EAE2D5"];

pub fn built_in_camera_models() -> Vec<CameraModelSpec> {
    catalog::models()
}

pub(crate) fn list_camera_models(db: &Database) -> Result<Vec<CameraModelSpec>, String> {
    let _images = db.camera_images.lock().map_err(|e| e.to_string())?;
    let mut models = db.list_custom_cameras()?;
    let mut overrides: BTreeMap<_, _> = db
        .list_camera_overrides()?
        .into_iter()
        .map(|ov| (ov.camera_id.clone(), ov))
        .collect();
    models.extend(built_in_camera_models().into_iter().map(|mut spec| {
        if let Some(ov) = overrides.remove(&spec.id) {
            spec.custom_image_path = Some(ov.image_path);
            spec.aspect_ratio = ov.aspect_ratio;
            spec.screen_quad = ov.screen_quad;
        }
        spec
    }));
    Ok(models)
}

fn normalize(value: &str) -> String {
    value
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_uppercase)
        .map(|c| if c == 'Α' { 'A' } else { c })
        .collect()
}

fn split_brand(value: &str) -> (Option<&'static str>, &str) {
    const PREFIXES: &[(&str, &str)] = &[
        ("SONY", "SONY"),
        ("FUJIFILM", "FUJIFILM"),
        ("FUJI", "FUJIFILM"),
        ("PANASONIC", "LUMIX"),
        ("LUMIX", "LUMIX"),
        ("NIKON", "NIKON"),
        ("CANON", "CANON"),
        ("LEICA", "LEICA"),
        ("HASSELBLAD", "HASSELBLAD"),
        ("RICOH", "RICOH"),
    ];
    for &(prefix, brand) in PREFIXES {
        if let Some(rest) = value.strip_prefix(prefix) {
            return (Some(brand), rest);
        }
    }
    (None, value)
}

fn aliases(camera: &CameraModelSpec) -> impl Iterator<Item = &str> {
    camera
        .exif_aliases
        .iter()
        .map(String::as_str)
        .chain(std::iter::once(camera.display_name.as_str()))
}

fn series_score(camera: &CameraModelSpec, model: &str, brand: Option<&str>) -> Option<usize> {
    let families: &[&str] = match camera.brand.as_str() {
        "SONY" => &[
            "ILCE7", "ILCE9", "ILCE6", "A7", "A9", "A6", "ALPHA7", "ALPHA9", "ALPHA6", "ZV",
            "ILMEFX", "FX",
        ],
        "FUJIFILM" => &["XT", "X100", "XH", "XS", "XE", "GFX"],
        "LUMIX" => &["DCS", "DCG", "S", "G"],
        "NIKON" => &["Z6", "Z5", "Z8", "ZF", "Z"],
        "CANON" => &["EOSR", "EOS6D", "R5", "R6", "R8", "6D"],
        "LEICA" => &["SL", "Q", "M"],
        "HASSELBLAD" => &["907X", "CFV", "X2D"],
        "RICOH" => &["GR"],
        _ => return None,
    };
    aliases(camera)
        .map(normalize)
        .filter_map(|alias| {
            let (_, alias) = split_brand(&alias);
            let same_family = families.iter().any(|&family| {
                (family.len() > 1 || brand.is_some())
                    && model.starts_with(family)
                    && alias.starts_with(family)
            });
            same_family.then(|| {
                model
                    .chars()
                    .zip(alias.chars())
                    .take_while(|(a, b)| a == b)
                    .count()
            })
        })
        .max()
}

pub fn match_camera_model(
    all_models: &[CameraModelSpec],
    model: Option<&str>,
    make: Option<&str>,
) -> (CameraModelSpec, &'static str) {
    let normalized = model.map(normalize).unwrap_or_default();
    let (model_brand, model_code) = split_brand(&normalized);
    let brand = model_brand.or_else(|| make.and_then(|make| split_brand(&normalize(make)).0));
    let exact = |camera: &&CameraModelSpec| {
        !normalized.is_empty()
            && aliases(camera).any(|alias| {
                let alias = normalize(alias);
                let (alias_brand, alias_code) = split_brand(&alias);
                alias == normalized
                    || (!model_code.is_empty()
                        && model_code == alias_code
                        && brand.is_none_or(|brand| {
                            brand == camera.brand
                                || (camera.is_custom
                                    && (camera.brand == "CUSTOM" || alias_brand == Some(brand)))
                        }))
            })
    };

    if let Some(camera) = all_models
        .iter()
        .filter(|camera| camera.is_custom)
        .find(exact)
        .or_else(|| {
            all_models
                .iter()
                .filter(|camera| !camera.is_custom)
                .find(exact)
        })
    {
        return (camera.clone(), "exact");
    }

    let built_in = all_models.iter().filter(|camera| !camera.is_custom);
    let candidates = built_in
        .clone()
        .filter(|camera| brand.is_none_or(|brand| camera.brand == brand));
    if let Some((_, _, camera)) = candidates
        .enumerate()
        .filter_map(|(index, camera)| {
            series_score(camera, model_code, brand).map(|score| (score, Reverse(index), camera))
        })
        .max_by_key(|&(score, index, _)| (score, index))
    {
        return (camera.clone(), "series");
    }
    if let Some(camera) = brand.and_then(|brand| built_in.clone().find(|c| c.brand == brand)) {
        return (camera.clone(), "brand");
    }

    let mut built_in = built_in;
    let fallback = built_in
        .find(|camera| camera.id == DEFAULT_CAMERA_ID)
        .cloned()
        .unwrap_or_else(|| catalog::models().remove(0));
    (fallback, "fallback")
}

pub(crate) fn match_camera_for_asset(
    asset: &MediaAsset,
    cache: &ImageCache,
    models: &[CameraModelSpec],
    io: &Request<'_>,
) -> CameraMatchResult {
    let mut model = asset
        .exif
        .camera_model
        .as_deref()
        .map(str::trim)
        .filter(|model| !model.is_empty())
        .map(str::to_owned);
    let mut make = None;

    for (path, raw) in [
        (asset.jpg_path.as_deref(), false),
        (asset.raw_path.as_deref(), true),
    ] {
        if let Some(exif) = path.and_then(|path| read_camera_exif(Path::new(path), raw, io)) {
            model = model.or_else(|| exif_text(&exif, exif::Tag::Model));
            make = make.or_else(|| exif_text(&exif, exif::Tag::Make));
        }
        if model.is_some() && make.is_some() {
            break;
        }
    }

    let (matched, confidence) = match_camera_model(models, model.as_deref(), make.as_deref());
    let palette_colors = load_edited_source(asset, cache, Some(240), io).map_or_else(
        |_| default_palette(5),
        |(image, _)| extract_palette_from_image(&image, 5),
    );
    CameraMatchResult {
        matched,
        confidence: confidence.into(),
        raw_exif_model: model,
        raw_exif_make: make,
        palette_colors,
    }
}

fn read_camera_exif(path: &Path, raw: bool, io: &Request<'_>) -> Option<exif::Exif> {
    use std::io::BufRead;

    let exif = io
        .with_file(path, |file| {
            let mut reader = BufReader::new(file);
            if raw && matches!(reader.fill_buf()?.get(..2), Some(b"II" | b"MM")) {
                return Ok(crate::arw_fast::read_scan_exif(reader));
            }
            reader.rewind()?;
            Ok(exif::Reader::new().read_from_container(&mut reader).ok())
        })
        .ok()
        .flatten();
    exif.or_else(|| {
        if !raw {
            return None;
        }
        let preview = crate::arw_fast::extract_arw_with_io(path, io).ok()?;
        exif::Reader::new()
            .read_from_container(&mut Cursor::new(preview.jpeg_bytes))
            .ok()
    })
}

fn exif_text(exif: &exif::Exif, tag: exif::Tag) -> Option<String> {
    let field = exif.get_field(tag, exif::In::PRIMARY)?;
    let exif::Value::Ascii(values) = &field.value else {
        return None;
    };
    let text = String::from_utf8_lossy(values.first()?);
    let text = text.trim_matches(|c: char| c == '\0' || c.is_whitespace());
    (!text.is_empty()).then(|| text.to_owned())
}

#[derive(Default)]
struct ColorBucket {
    count: u32,
    sum: [u32; 3],
}

fn luminance([r, g, b]: [u8; 3]) -> u32 {
    (54 * u32::from(r) + 183 * u32::from(g) + 19 * u32::from(b)) / 256
}

fn color_distance(a: [u8; 3], b: [u8; 3]) -> u32 {
    [2, 4, 3]
        .into_iter()
        .zip(a.into_iter().zip(b))
        .map(|(weight, (a, b))| weight * u32::from(a.abs_diff(b)).pow(2))
        .sum()
}

fn default_palette(count: usize) -> Vec<String> {
    DEFAULT_PALETTE
        .iter()
        .take(count)
        .map(|color| (*color).into())
        .collect()
}

pub fn extract_palette_from_image(img: &DynamicImage, count: usize) -> Vec<String> {
    if count == 0 || img.width() == 0 || img.height() == 0 {
        return default_palette(count);
    }
    let sample = if img.width().max(img.height()) > 120 {
        img.thumbnail(120, 120).into_rgba8()
    } else {
        img.to_rgba8()
    };
    let pixels: Vec<_> = sample
        .pixels()
        .filter(|pixel| pixel[3] >= 128)
        .map(|pixel| [pixel[0], pixel[1], pixel[2]])
        .collect();
    let is_extreme = |rgb: &[u8; 3]| {
        rgb.iter().all(|&value| value <= 7) || rgb.iter().all(|&value| value >= 248)
    };
    let non_extremes = pixels.iter().filter(|rgb| !is_extreme(rgb)).count();
    let keep_extremes = non_extremes * 10 < pixels.len();
    let mut buckets = BTreeMap::<[u8; 3], ColorBucket>::new();
    for rgb in pixels {
        if !keep_extremes && is_extreme(&rgb) {
            continue;
        }
        let [r, g, b] = rgb;
        let key = if r.max(g).max(b) - r.min(g).min(b) <= 22 {
            [8, (luminance(rgb) / 24) as u8, 0]
        } else {
            rgb.map(|value| value / 32)
        };
        let bucket = buckets.entry(key).or_default();
        bucket.count += 1;
        for (sum, value) in bucket.sum.iter_mut().zip(rgb) {
            *sum += u32::from(value);
        }
    }
    let mut candidates: Vec<_> = buckets
        .into_values()
        .map(|bucket| {
            (
                bucket
                    .sum
                    .map(|sum| ((sum + bucket.count / 2) / bucket.count) as u8),
                bucket.count,
            )
        })
        .collect();
    candidates.sort_unstable_by_key(|&(rgb, count)| (Reverse(count), luminance(rgb), rgb));
    let Some((primary, frequency)) = candidates.first().copied() else {
        return default_palette(count);
    };
    let mut selected = vec![(primary, frequency)];
    candidates.remove(0);
    while selected.len() < count {
        let next = candidates
            .iter()
            .enumerate()
            .filter_map(|(index, &(rgb, frequency))| {
                let distance = selected
                    .iter()
                    .map(|&(color, _)| color_distance(rgb, color))
                    .min()?;
                // Balance visual separation against the area occupied by each color.
                (distance >= 45 * 45)
                    .then_some((u64::from(distance) * u64::from(frequency), Reverse(index)))
            })
            .max();
        let Some((_, Reverse(index))) = next else {
            break;
        };
        selected.push(candidates.remove(index));
    }

    // Supply tints and shades of the dominant color for nearly monochromatic photos.
    for amount in (28..=255).step_by(28).chain(1..=255) {
        for endpoint in [0, 255] {
            if selected.len() == count {
                break;
            }
            let rgb = primary
                .map(|value| ((u32::from(value) * (255 - amount) + endpoint * amount) / 255) as u8);
            if !selected.iter().any(|&(color, _)| color == rgb) {
                selected.push((rgb, 0));
            }
        }
        if selected.len() == count {
            break;
        }
    }
    selected.sort_unstable_by_key(|&(rgb, count)| (Reverse(count), luminance(rgb), rgb));
    selected
        .into_iter()
        .map(|([r, g, b], _)| format!("#{r:02X}{g:02X}{b:02X}"))
        .collect()
}

pub fn unpack_studio_upload(body: &[u8]) -> Result<(StudioExportPayload, Vec<u8>), String> {
    let (payload, image) = unpack_image_upload(body, |payload: &StudioExportPayload, data| {
        match payload.output_format {
            ExifFrameFormat::Webp if matches!(image::guess_format(data), Ok(ImageFormat::WebP)) => {
                ExifFrameFormat::Webp
            }
            ExifFrameFormat::Webp => ExifFrameFormat::Png,
            format => format,
        }
    })?;
    const PNG_END: &[u8] = b"\0\0\0\0IEND\xAE\x42\x60\x82";
    if matches!(image::guess_format(&image), Ok(ImageFormat::Png)) && !image.ends_with(PNG_END) {
        return Err("创意工作室 PNG 数据不完整".into());
    }
    Ok((payload, image))
}

pub(crate) fn save_studio_export_to_disk(
    image_bytes: Vec<u8>,
    format: ExifFrameFormat,
    asset: Option<&MediaAsset>,
    output_dir: &Path,
    include_source_metadata: bool,
) -> Result<PathBuf, String> {
    let canonical = prepare_studio_output_dir(output_dir)?;
    let path = write_frame_to_disk(
        image_bytes, format, asset, &canonical, "Koma_Studio", include_source_metadata,
    )?;
    Ok(output_dir.join(path.file_name().expect("export filename")))
}

fn prepare_studio_output_dir(output_dir: &Path) -> Result<PathBuf, String> {
    let absolute =
        std::path::absolute(output_dir).map_err(|e| format!("创意工作室输出目录无效: {e}"))?;
    let mut existing = absolute.as_path();
    let canonical = loop {
        match existing.canonicalize() {
            Ok(dir) => break dir,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                existing = existing.parent().ok_or("创意工作室输出目录无效")?;
            }
            Err(e) => return Err(format!("无法检查创意工作室输出目录: {e}")),
        }
    };
    let remainder = absolute
        .strip_prefix(existing)
        .map_err(|e| format!("创意工作室输出目录无效: {e}"))?;
    if !canonical.is_dir()
        || remainder
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err("创意工作室输出目录无效".into());
    }

    // Resolve the existing parent before creating anything, including targets through symlinks.
    reject_camera_card(&canonical)?;
    let target = canonical.join(remainder);
    fs::create_dir_all(&target).map_err(|e| format!("无法创建创意工作室输出目录: {e}"))?;
    let target = target
        .canonicalize()
        .map_err(|e| format!("无法检查创意工作室输出目录: {e}"))?;
    reject_camera_card(&target)?;
    crate::storage_device::check_directory_writable(&target)
        .map_err(|e| format!("创意工作室输出目录不可写: {e}"))?;
    Ok(target)
}

fn reject_camera_card(path: &Path) -> Result<(), String> {
    let mount = crate::storage_device::mount(path).map(PathBuf::from);
    let is_card = path.ancestors().chain(mount.as_deref()).any(|root| {
        let (sony, dcim, _) = crate::drives::probe_sony_card_structure(root);
        sony || dcim
            || root
                .file_name()
                .is_some_and(|name| name.eq_ignore_ascii_case("DCIM"))
    });
    if is_card {
        Err("为保护原始底片，不能将创意工作室图片保存到相机存储卡，请选择本地磁盘目录".into())
    } else {
        Ok(())
    }
}

fn valid_screen_quad(quad: &[[f32; 2]; 4]) -> bool {
    quad.iter()
        .flatten()
        .all(|value| (0.0..=1.0).contains(value))
        && (0..4).all(|i| {
            let [a, b, c] = [quad[i], quad[(i + 1) % 4], quad[(i + 2) % 4]];
            let cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
            cross > 0.0
        })
}

fn validate_custom_camera_id(id: &str) -> Result<(), String> {
    let valid = id
        .strip_prefix("custom-")
        .and_then(|id| Uuid::parse_str(id).ok().map(|uuid| uuid.to_string() == id))
        .unwrap_or(false);
    if valid {
        Ok(())
    } else {
        Err("自定义相机 ID 无效".into())
    }
}

fn camera_image_dir(data_root: &Path, create_dirs: bool) -> io::Result<PathBuf> {
    let mut dir = data_root.canonicalize()?;
    for name in ["studio", "cameras"] {
        dir.push(name);
        if create_dirs {
            match fs::create_dir(&dir) {
                Ok(()) => {}
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
                Err(e) => return Err(e),
            }
        }
        if dir.canonicalize()? != dir || !dir.is_dir() {
            return Err(io::Error::other("相机图片目录无效"));
        }
    }
    Ok(dir)
}

fn override_file_name(id: &str) -> String {
    let sanitized: String = id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    format!("override_{sanitized}.png")
}

fn managed_png_path(data_root: &Path, stored: &str, expected_name: &str) -> io::Result<PathBuf> {
    let dir = camera_image_dir(data_root, false)?;
    let stored = Path::new(stored);
    let name = stored
        .file_name()
        .ok_or_else(|| io::Error::other("相机图片路径无效"))?;
    let parent = stored
        .parent()
        .and_then(|parent| parent.canonicalize().ok());
    // The standard filename can be resolved in the current directory after moving portable data.
    let portable_path = Path::new("studio").join("cameras").join(expected_name);
    let path = dir.join(name);
    if path.parent() != Some(dir.as_path())
        || (parent.as_ref() != Some(&dir) && !stored.ends_with(portable_path))
    {
        return Err(io::Error::other("相机图片路径无效"));
    }
    Ok(path)
}

fn check_managed_png(path: &Path) -> io::Result<()> {
    if !fs::symlink_metadata(path)?.is_file() || path.canonicalize()? != path {
        return Err(io::Error::other("相机图片路径无效"));
    }
    Ok(())
}

fn write_managed_png(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().expect("camera directory"))
        .map_err(|e| format!("创建相机临时文件失败: {e}"))?;
    temp.write_all(bytes)
        .and_then(|()| temp.as_file().sync_all())
        .map_err(|e| format!("写入相机 PNG 失败: {e}"))?;
    temp.persist(path)
        .map_err(|e| format!("保存相机 PNG 失败: {e}"))?;
    Ok(())
}

fn remove_managed_png(path: io::Result<PathBuf>) -> Result<(), String> {
    match path.and_then(|path| check_managed_png(&path).and_then(|()| fs::remove_file(path))) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("删除相机 PNG 失败: {e}")),
    }
}

// The caller holds camera_images across the file replacement and database update.
fn save_camera_photo(
    data_root: &Path,
    db: &Database,
    mut spec: CameraModelSpec,
    file_name: &str,
    png: &[u8],
) -> Result<CameraModelSpec, String> {
    let path = camera_image_dir(data_root, true)
        .map_err(|e| format!("无法准备相机图片目录: {e}"))?
        .join(file_name);
    let previous = match check_managed_png(&path).and_then(|()| fs::read(&path)) {
        Ok(bytes) => Some(bytes),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(format!("读取现有相机 PNG 失败: {e}")),
    };
    write_managed_png(&path, png)?;

    let image_path = path.to_string_lossy().into_owned();
    spec.custom_image_path = Some(image_path.clone());
    let saved = if spec.is_custom {
        db.upsert_custom_camera(&spec)
    } else {
        db.upsert_camera_override(&CameraPhotoOverride {
            camera_id: spec.id.clone(),
            image_path,
            aspect_ratio: spec.aspect_ratio,
            screen_quad: spec.screen_quad,
            updated_at: Utc::now().timestamp_millis(),
        })
    };
    if let Err(error) = saved {
        let rollback = match previous {
            Some(bytes) => write_managed_png(&path, &bytes),
            None => remove_managed_png(Ok(path)),
        };
        return match rollback {
            Ok(()) => Err(error),
            Err(rollback) => Err(format!("{error}\n恢复相机图片失败: {rollback}")),
        };
    }
    Ok(spec)
}

pub(crate) fn import_custom_camera(
    data_root: &Path,
    db: &Database,
    input: CustomCameraInput,
) -> Result<CameraModelSpec, String> {
    if input.display_name.trim().is_empty() {
        return Err("请输入相机名称".into());
    }
    if !valid_screen_quad(&input.screen_quad) {
        return Err(
            "屏幕四角必须在图片范围内，并按左上、右上、右下、左下的顺序围成凸四边形".into(),
        );
    }
    let (png, meta) = process_camera_photo(Path::new(&input.source_png_path), true)?;
    let id = format!("custom-{}", Uuid::new_v4());
    let file_name = format!("{id}.png");
    let mut exif_aliases: Vec<_> = input
        .exif_aliases
        .iter()
        .map(|alias| normalize(alias))
        .filter(|alias| !alias.is_empty())
        .collect();
    exif_aliases.sort_unstable();
    exif_aliases.dedup();
    let brand = split_brand(&normalize(&input.brand)).0.unwrap_or("CUSTOM");
    let spec = CameraModelSpec {
        id,
        brand: brand.into(),
        series: String::new(),
        display_name: input.display_name.trim().into(),
        accent_token: None,
        accent_token_hex: None,
        exif_aliases,
        body_style: "custom".into(),
        colorways: vec![catalog::custom_colorway()],
        aspect_ratio: meta.aspect_ratio,
        screen_quad: input.screen_quad,
        custom_image_path: None,
        is_custom: true,
    };
    let _images = db.camera_images.lock().map_err(|e| e.to_string())?;
    save_camera_photo(data_root, db, spec, &file_name, &png)
}

pub(crate) fn read_custom_camera_image(
    data_root: &Path,
    db: &Database,
    id: &str,
) -> Result<Vec<u8>, String> {
    let _images = db.camera_images.lock().map_err(|e| e.to_string())?;
    let override_name = override_file_name(id);
    let (stored, file_name) = if let Some(spec) = db.get_custom_camera(id)? {
        validate_custom_camera_id(id)?;
        let stored = spec.custom_image_path.ok_or("找不到相机图片")?;
        let file_name = if Path::new(&stored)
            .file_name()
            .is_some_and(|name| name == override_name.as_str())
        {
            override_name
        } else {
            format!("{id}.png")
        };
        (stored, file_name)
    } else {
        let ov = db
            .list_camera_overrides()?
            .into_iter()
            .find(|ov| ov.camera_id == id)
            .ok_or("找不到相机图片")?;
        (ov.image_path, override_name)
    };
    managed_png_path(data_root, &stored, &file_name)
        .and_then(|path| check_managed_png(&path).and_then(|()| fs::read(path)))
        .map_err(|e| format!("读取相机 PNG 失败: {e}"))
}

pub(crate) fn delete_custom_camera(
    data_root: &Path,
    db: &Database,
    id: &str,
) -> Result<(), String> {
    validate_custom_camera_id(id)?;
    let _images = db.camera_images.lock().map_err(|e| e.to_string())?;
    db.delete_custom_camera(id)?;
    let dir = match camera_image_dir(data_root, false) {
        Ok(dir) => dir,
        Err(error) => return remove_managed_png(Err(error)),
    };
    remove_managed_png(Ok(dir.join(format!("{id}.png"))))?;
    remove_managed_png(Ok(dir.join(override_file_name(id))))
}

pub(crate) fn attach_camera_photo(
    data_root: &Path,
    db: &Database,
    input: AttachCameraPhotoInput,
) -> Result<CameraModelSpec, String> {
    let built_in = built_in_camera_models()
        .into_iter()
        .find(|spec| spec.id == input.camera_id);
    if built_in.is_none() {
        validate_custom_camera_id(&input.camera_id)?;
        db.get_custom_camera(&input.camera_id)?
            .ok_or("找不到相机型号")?;
    }
    if !valid_screen_quad(&input.screen_quad) {
        return Err(
            "屏幕四角必须在图片范围内，并按左上、右上、右下、左下的顺序围成凸四边形".into(),
        );
    }
    let (png, meta) = process_camera_photo(Path::new(&input.source_path), input.auto_remove_bg)?;
    let _images = db.camera_images.lock().map_err(|e| e.to_string())?;
    let mut spec = match built_in {
        Some(spec) => spec,
        None => db
            .get_custom_camera(&input.camera_id)?
            .ok_or("找不到相机型号")?,
    };
    spec.aspect_ratio = meta.aspect_ratio;
    spec.screen_quad = input.screen_quad;
    let file_name = override_file_name(&spec.id);
    let spec = save_camera_photo(data_root, db, spec, &file_name, &png)?;
    if spec.is_custom {
        let _ = remove_managed_png(
            camera_image_dir(data_root, false).map(|dir| dir.join(format!("{}.png", spec.id))),
        );
    }
    Ok(spec)
}

pub(crate) fn clear_camera_photo(
    data_root: &Path,
    db: &Database,
    id: &str,
) -> Result<CameraModelSpec, String> {
    let spec = built_in_camera_models()
        .into_iter()
        .find(|spec| spec.id == id)
        .ok_or("找不到内置相机型号")?;
    let _images = db.camera_images.lock().map_err(|e| e.to_string())?;
    let Some(ov) = db
        .list_camera_overrides()?
        .into_iter()
        .find(|ov| ov.camera_id == id)
    else {
        return Ok(spec);
    };
    if let Some(stored) = db.delete_camera_override(id)? {
        let path = managed_png_path(data_root, &stored, &override_file_name(id));
        if let Err(error) = remove_managed_png(path) {
            db.upsert_camera_override(&ov)?;
            return Err(error);
        }
    }
    Ok(spec)
}

pub(crate) fn import_camera_pack(
    data_root: &Path,
    db: &Database,
    folder: &Path,
    auto_remove_bg: bool,
) -> Result<CameraPackImportResult, String> {
    const MAX_PACK_FILES: usize = 120;
    let folder_error = |e| format!("读取相机素材包目录失败: {e}");
    let mut files = BTreeSet::new();
    for entry in fs::read_dir(folder).map_err(folder_error)? {
        let entry = entry.map_err(folder_error)?;
        let path = entry.path();
        if path.extension().is_some_and(|extension| {
            ["png", "jpg", "jpeg", "webp"]
                .iter()
                .any(|ext| extension.eq_ignore_ascii_case(ext))
        }) && entry.file_type().map_err(folder_error)?.is_file()
        {
            files.insert(path);
            if files.len() > MAX_PACK_FILES {
                files.pop_last();
            }
        }
    }

    let models = built_in_camera_models();
    let mut updated_cameras = Vec::new();
    let mut unmatched_files = Vec::new();
    let mut updated_ids = HashSet::new();
    for path in files {
        let Some(stem) = path.file_stem() else {
            continue;
        };
        let stem = stem.to_string_lossy();
        let normalized_stem = normalize(&stem);
        let (mut spec, confidence) = models
            .iter()
            .find(|spec| normalize(&spec.id) == normalized_stem)
            .map_or_else(
                || match_camera_model(&models, Some(&stem), None),
                |spec| (spec.clone(), "exact"),
            );
        let prepared = (confidence == "exact" && !updated_ids.contains(&spec.id))
            .then(|| process_camera_photo(&path, auto_remove_bg).ok())
            .flatten();
        let Some((png, meta)) = prepared else {
            let name = path.file_name().expect("directory entry has a file name");
            unmatched_files.push(name.to_string_lossy().into_owned());
            continue;
        };
        spec.aspect_ratio = meta.aspect_ratio;
        spec.screen_quad = meta.detected_screen_quad;
        let file_name = override_file_name(&spec.id);
        let _images = db.camera_images.lock().map_err(|e| e.to_string())?;
        let saved = save_camera_photo(data_root, db, spec, &file_name, &png)?;
        updated_ids.insert(saved.id.clone());
        updated_cameras.push(saved);
    }
    Ok(CameraPackImportResult {
        matched_count: updated_cameras.len(),
        skipped_count: unmatched_files.len(),
        updated_cameras,
        unmatched_files,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::io_scheduler::Priority;
    use crate::models::{AssetKind, ColorLabel, ExifSummary, PickFlag};
    use image::codecs::jpeg::JpegEncoder;
    use image::{ImageEncoder, Rgb, RgbImage, Rgba, RgbaImage};
    use serde_json::json;
    use std::collections::HashSet;
    use std::sync::Arc;

    // Run explicitly with cargo test --lib studio_source_benchmark -- --ignored --nocapture.
    #[test]
    #[ignore = "24 MP pipeline timing, no performance thresholds"]
    fn studio_source_benchmark() {
        use crate::cache::{encode_jpeg, resize_max_edge};
        use std::time::Instant;

        let root = tempfile::tempdir().unwrap();
        let jpg = root.path().join("source.jpg");
        let fixture = RgbImage::from_fn(6000, 4000, |x, y| {
            let noise = x.wrapping_mul(2654435761) ^ y.wrapping_mul(2246822519);
            let n = ((noise ^ (noise >> 13)) & 15) as u8;
            Rgb([(x / 26) as u8 + n, (y / 18) as u8 + n, ((x + y) / 42) as u8 + n])
        });
        fs::write(&jpg, encode_jpeg(&fixture.into(), 94).unwrap()).unwrap();
        let asset = source_asset(Some(&jpg), None);
        let cache = ImageCache::new(
            Arc::new(crate::paths::AppPaths::from_root(root.path().join("data")).unwrap()),
            0,
        );
        let io = Request::new(Priority::Interactive, &|| false);
        for pass in 0..3 {
            let t = Instant::now();
            let (image, _) = load_edited_source(&asset, &cache, None, &io).unwrap();
            let decoded = t.elapsed();
            let preview = encode_jpeg(&resize_max_edge(&image, 1600), 95).unwrap();
            let preview_time = t.elapsed();
            let mut png = Cursor::new(Vec::new());
            image.write_to(&mut png, ImageFormat::Png).unwrap();
            let png_time = t.elapsed() - preview_time;
            let t = Instant::now();
            let (small, _) = load_edited_source(&asset, &cache, Some(1600), &io).unwrap();
            let cached = encode_jpeg(&small, 95).unwrap();
            let cached_time = t.elapsed();
            let t = Instant::now();
            let original = io.read(&jpg).unwrap();
            eprintln!(
                "pass {pass}: decode={decoded:.1?} preview={preview_time:.1?} cached={cached_time:.1?} png={png_time:.1?} direct={:.1?} bytes: preview={} cached={} png={} jpg={}",
                t.elapsed(), preview.len(), cached.len(), png.get_ref().len(), original.len()
            );
        }
    }

    const RECT: [[f32; 2]; 4] = [[0.1, 0.2], [0.8, 0.2], [0.8, 0.9], [0.1, 0.9]];

    fn valid_hex(color: &str) -> bool {
        color.len() == 7
            && color.starts_with('#')
            && color[1..]
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_lowercase())
    }

    #[test]
    fn catalog_has_unique_ids_valid_screen_geometry_and_required_finishes() {
        let models = built_in_camera_models();
        assert!(models.len() >= 37);
        assert_eq!(
            models
                .iter()
                .map(|m| &m.brand)
                .collect::<HashSet<_>>()
                .len(),
            8
        );
        assert_eq!(
            models.iter().map(|m| &m.id).collect::<HashSet<_>>().len(),
            models.len()
        );
        assert_eq!(
            models
                .iter()
                .find(|m| m.id == "lumix-s9")
                .unwrap()
                .colorways
                .len(),
            5
        );
        for id in [
            "sony-a7c2",
            "sony-a7cr",
            "fujifilm-x-t5",
            "fujifilm-x100vi",
            "nikon-zf",
            "nikon-zfc",
            "leica-q3",
            "leica-m11",
        ] {
            assert!((2..=4).contains(&models.iter().find(|m| m.id == id).unwrap().colorways.len()));
        }
        for camera in &models {
            assert!(valid_screen_quad(&camera.screen_quad), "{}", camera.id);
            assert!((1.1..=1.9).contains(&camera.aspect_ratio));
            assert!(!camera.is_custom);
            for alias in &camera.exif_aliases {
                let (matched, confidence) =
                    match_camera_model(&models, Some(alias), Some(&camera.brand));
                assert_eq!(
                    (matched.id, confidence),
                    (camera.id.clone(), "exact"),
                    "{alias}"
                );
            }
            for colorway in &camera.colorways {
                assert!([
                    &colorway.body_hex,
                    &colorway.top_plate_hex,
                    &colorway.grip_hex,
                    &colorway.accent_hex,
                ]
                .iter()
                .all(|color| valid_hex(color)));
            }
        }
        let tilted = models
            .iter()
            .find(|m| m.id == "hasselblad-907x-50c")
            .unwrap();
        let [tl, tr, br, bl] = tilted.screen_quad;
        assert_eq!(tilted.body_style, "waist_level");
        assert!(tr[0] - tl[0] < br[0] - bl[0]);
        assert_eq!(tilted.accent_token.as_deref(), Some("X"));
        assert_eq!(tilted.accent_token_hex.as_deref(), Some("#FF5A26"));
    }

    #[test]
    fn matching_normalizes_exif_and_falls_through_each_confidence_level() {
        let models = built_in_camera_models();
        let cases = [
            (
                "ilce 7_m4",
                "SONY",
                "sony-a7m4",
                "ILCE-7RM8",
                "sony-a7rm5",
                "sony-a7m4",
            ),
            (
                "x100vi",
                "FUJIFILM Corporation",
                "fujifilm-x100vi",
                "X-T6",
                "fujifilm-x-t5",
                "fujifilm-x-t5",
            ),
            (
                "DC-S5M2",
                "Panasonic",
                "lumix-s5-ii",
                "DC-G9M3",
                "lumix-g9-ii",
                "lumix-s5",
            ),
            (
                "NIKON Z 6_3",
                "NIKON CORPORATION",
                "nikon-z6iii",
                "Z8 II",
                "nikon-z8",
                "nikon-z6iii",
            ),
            (
                "Canon EOS R6 Mark II",
                "Canon",
                "canon-eos-r6m2",
                "EOS R6 Mark IV",
                "canon-eos-r6m2",
                "canon-eos-r5",
            ),
            (
                "LEICA Q3",
                "LEICA CAMERA AG",
                "leica-q3",
                "Q4",
                "leica-q3",
                "leica-q3",
            ),
            (
                "907X & CFV 50c",
                "Hasselblad",
                "hasselblad-907x-50c",
                "X2D 120C",
                "hasselblad-x2d-100c",
                "hasselblad-907x-50c",
            ),
            (
                "RICOH GR IIIx",
                "Ricoh Imaging",
                "ricoh-gr-iiix",
                "GR IV",
                "ricoh-gr-iii",
                "ricoh-gr-iii",
            ),
        ];
        for (model, make, exact_id, series_model, series_id, brand_id) in cases {
            for (model, make, id, expected) in [
                (Some(model), None, exact_id, "exact"),
                (Some(series_model), Some(make), series_id, "series"),
                (Some("Unrecognized"), Some(make), brand_id, "brand"),
                (None, Some(make), brand_id, "brand"),
            ] {
                let (actual, confidence) = match_camera_model(&models, model, make);
                assert_eq!(
                    (actual.id.as_str(), confidence),
                    (id, expected),
                    "{model:?}, {make:?}"
                );
            }
        }
        for (model, make, id) in [
            ("NIKON Z6III", None, "nikon-z6iii"),
            ("SONY α7 IV", None, "sony-a7m4"),
            ("Panasonic DC-S5M2", None, "lumix-s5-ii"),
            ("Canon EOS 6D Mark II", None, "canon-eos-6dm2"),
        ] {
            let (camera, confidence) = match_camera_model(&models, Some(model), make);
            assert_eq!((camera.id.as_str(), confidence), (id, "exact"));
        }
        for (catalog, model, make) in [
            (&models[..], Some("unknown"), Some("other")),
            (&models[..], None, None),
            (&[][..], None, None),
        ] {
            let (camera, confidence) = match_camera_model(catalog, model, make);
            assert_eq!(
                (camera.id.as_str(), confidence),
                (DEFAULT_CAMERA_ID, "fallback")
            );
        }

        let mut models = models;
        let mut custom = models[0].clone();
        custom.id = "custom".into();
        custom.is_custom = true;
        custom.display_name = "My camera".into();
        models.push(custom);
        let (camera, confidence) = match_camera_model(&models, Some("ILCE-7M4"), None);
        assert_eq!((camera.id.as_str(), confidence), ("custom", "exact"));
    }

    #[test]
    fn palette_picks_multiple_prominent_colors_and_ignores_extreme_dust() {
        let colors = [
            [192, 50, 44],
            [39, 124, 175],
            [104, 141, 80],
            [206, 169, 81],
            [105, 109, 112],
        ];
        let image = DynamicImage::ImageRgb8(RgbImage::from_fn(600, 100, |x, y| {
            Rgb(match y {
                0 => [0; 3],
                99 => [255; 3],
                _ => colors[(x / 120) as usize],
            })
        }));
        let palette = extract_palette_from_image(&image, 5);
        assert_eq!(palette.len(), 5);
        assert_eq!(palette.iter().collect::<HashSet<_>>().len(), 5);
        assert!(palette.iter().all(|color| valid_hex(color)));
        for expected in ["#C0322C", "#277CAF", "#688D50", "#CEA951", "#696D70"] {
            // Boundary pixels can blend during downsampling.
            let rgb = |color: &str| -> [u8; 3] {
                [1, 3, 5].map(|i| u8::from_str_radix(&color[i..i + 2], 16).unwrap())
            };
            assert!(palette
                .iter()
                .any(|color| color_distance(rgb(color), rgb(expected)) < 1_600));
        }
        assert!(!palette
            .iter()
            .any(|color| color == "#000000" || color == "#FFFFFF"));
        assert_eq!(palette, extract_palette_from_image(&image, 5));
        assert!(extract_palette_from_image(&image, 0).is_empty());
    }

    #[test]
    fn palette_handles_monochrome_bright_dark_and_empty_inputs() {
        for (value, dominant) in [(0, "#000000"), (255, "#FFFFFF"), (70, "#464646")] {
            let image = DynamicImage::ImageRgb8(RgbImage::from_pixel(40, 20, Rgb([value; 3])));
            let palette = extract_palette_from_image(&image, 5);
            assert_eq!(palette.first().map(String::as_str), Some(dominant));
            assert_eq!(palette.iter().collect::<HashSet<_>>().len(), 5);
            assert!(palette.iter().all(|color| valid_hex(color)));
        }
        assert_eq!(
            extract_palette_from_image(&DynamicImage::new_rgb8(0, 0), 5),
            DEFAULT_PALETTE
        );
    }

    fn png_bytes() -> Vec<u8> {
        let mut png = Cursor::new(Vec::new());
        DynamicImage::new_rgba8(36, 24)
            .write_to(&mut png, ImageFormat::Png)
            .unwrap();
        png.into_inner()
    }

    fn studio_camera_photo() -> RgbaImage {
        RgbaImage::from_fn(640, 440, |x, y| {
            let value = match (x, y) {
                (155..=419, 176..=352) => 20,
                (470..=489, 190..=195) => 250,
                (100..=539, 132..=385) | (260..=377, 90..=131) => 43,
                (99, 180..=359) => 221,
                _ => 252,
            };
            Rgba([value, value, value, 255])
        })
    }

    #[test]
    fn studio_matting_crops_feathers_and_detects_lcd_inside_dark_camera_body() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("rear.png");
        studio_camera_photo().save(&path).unwrap();

        let (png, meta) = process_camera_photo(&path, true).unwrap();
        let image = image::load_from_memory_with_format(&png, ImageFormat::Png)
            .unwrap()
            .into_rgba8();
        assert!(meta.removed_background);
        assert_eq!((meta.width, meta.height), (455, 310));
        assert_eq!(image.dimensions(), (meta.width, meta.height));
        assert_eq!(meta.aspect_ratio, 455.0 / 310.0);
        assert_eq!(image.get_pixel(0, 0)[3], 0);
        let feathered = image.get_pixel(7, 120);
        assert!((120..180).contains(&feathered[3]));
        assert!(feathered[0] < 215);
        assert_eq!(*image.get_pixel(380, 109), Rgba([250, 250, 250, 255]));

        let expected = [[63.0, 93.0], [328.0, 93.0], [328.0, 270.0], [63.0, 270.0]];
        for (point, corner) in meta.detected_screen_quad.iter().zip(expected) {
            assert!((point[0] - corner[0] / 455.0).abs() < 0.035, "{meta:?}");
            assert!((point[1] - corner[1] / 310.0).abs() < 0.035, "{meta:?}");
        }
        let (_, unmasked) = process_camera_photo(&path, false).unwrap();
        assert!(!unmasked.removed_background);
        assert!(unmasked.width >= 640 && unmasked.height >= 440);
    }

    #[test]
    fn existing_transparency_and_semitransparent_pixels_are_preserved() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("rear.png");
        let subject = Rgba([240, 230, 220, 128]);
        let soft_edge = Rgba([240, 230, 220, 15]);
        RgbaImage::from_fn(100, 80, |x, y| {
            if (10..90).contains(&x) && (10..70).contains(&y) {
                subject
            } else if (x, y) == (9, 13) {
                soft_edge
            } else {
                Rgba([255, 255, 255, 0])
            }
        })
        .save(&path)
        .unwrap();

        let (png, meta) = process_camera_photo(&path, true).unwrap();
        assert!(!meta.removed_background);
        assert_eq!((meta.width, meta.height), (88, 68));
        assert_eq!(
            meta.detected_screen_quad,
            [[0.10, 0.28], [0.66, 0.28], [0.66, 0.88], [0.10, 0.88]]
        );
        let cropped = image::load_from_memory(&png).unwrap().into_rgba8();
        assert_eq!(*cropped.get_pixel(4, 4), subject);
        assert_eq!(cropped.get_pixel(3, 4)[3], 0);
        assert_eq!(*cropped.get_pixel(3, 7), soft_edge);
    }

    #[test]
    fn webp_preparation_caps_the_long_edge_and_keeps_a_nonuniform_backdrop() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("rear.webp");
        RgbaImage::from_fn(1680, 400, |x, _| {
            if x < 840 {
                Rgba([230, 220, 210, 255])
            } else {
                Rgba([90, 110, 130, 255])
            }
        })
        .save(&path)
        .unwrap();
        let (_, meta) = process_camera_photo(&path, true).unwrap();
        assert_eq!(meta.width, 1600);
        assert!(!meta.removed_background);
    }

    fn jpeg_bytes(exif: Option<Vec<u8>>) -> Vec<u8> {
        let mut jpeg = Vec::new();
        let mut encoder = JpegEncoder::new_with_quality(&mut jpeg, 90);
        if let Some(exif) = exif {
            encoder.set_exif_metadata(exif).unwrap();
        }
        let image = RgbImage::from_pixel(36, 24, Rgb([70, 120, 130]));
        encoder.encode_image(&image).unwrap();
        jpeg
    }

    fn source_exif() -> Vec<u8> {
        let fields = [
            (exif::Tag::Make, b"Panasonic".to_vec()),
            (exif::Tag::Model, b"DC-S5M2".to_vec()),
        ]
        .map(|(tag, value)| exif::Field {
            tag,
            ifd_num: exif::In::PRIMARY,
            value: exif::Value::Ascii(vec![value]),
        });
        let mut writer = exif::experimental::Writer::new();
        for field in &fields {
            writer.push_field(field);
        }
        let mut tiff = Cursor::new(Vec::new());
        writer.write(&mut tiff, true).unwrap();
        tiff.into_inner()
    }

    fn source_asset(jpg_path: Option<&Path>, raw_path: Option<&Path>) -> MediaAsset {
        let path = jpg_path.or(raw_path).unwrap();
        MediaAsset {
            id: "asset-1".into(),
            fingerprint: path.file_name().unwrap().to_string_lossy().into_owned(),
            stem: "Trip_042".into(),
            folder: path.parent().unwrap().to_string_lossy().into_owned(),
            kind: if jpg_path.is_some() {
                AssetKind::JpgOnly
            } else {
                AssetKind::RawOnly
            },
            raw_path: raw_path.map(|p| p.to_string_lossy().into_owned()),
            jpg_path: jpg_path.map(|p| p.to_string_lossy().into_owned()),
            hif_path: None,
            video_path: None,
            sidecar_xml: None,
            raw_size_bytes: 0,
            jpg_size_bytes: 0,
            total_size_bytes: 0,
            captured_at: String::new(),
            date_group: String::new(),
            exif: ExifSummary::default(),
            flag: PickFlag::None,
            rating: 0,
            color_label: ColorLabel::None,
            edit_recipe: None,
            exported_before: false,
        }
    }

    #[test]
    fn asset_matching_reads_jpg_and_raw_exif_and_falls_back_on_decode_failure() {
        let root = tempfile::tempdir().unwrap();
        let jpg = root.path().join("source.jpg");
        let raw = root.path().join("source.dng");
        fs::write(&jpg, jpeg_bytes(Some(source_exif()))).unwrap();
        fs::write(&raw, source_exif()).unwrap();
        let cache = ImageCache::new(
            Arc::new(crate::paths::AppPaths::from_root(root.path().join("data")).unwrap()),
            0,
        );
        let io = Request::new(Priority::Interactive, &|| false);
        let models = built_in_camera_models();
        for (jpg_path, raw_path) in [(Some(jpg.as_path()), None), (None, Some(raw.as_path()))] {
            let result =
                match_camera_for_asset(&source_asset(jpg_path, raw_path), &cache, &models, &io);
            assert_eq!(result.confidence, "exact");
            assert_eq!(result.matched.id, "lumix-s5-ii");
            assert_eq!(result.raw_exif_model.as_deref(), Some("DC-S5M2"));
            assert_eq!(result.raw_exif_make.as_deref(), Some("Panasonic"));
            assert_eq!(result.palette_colors.len(), 5);
        }
        let mut asset = source_asset(Some(&root.path().join("missing.jpg")), None);
        asset.exif.camera_model = Some("X100VI".into());
        let result = match_camera_for_asset(&asset, &cache, &models, &io);
        assert_eq!(result.matched.id, "fujifilm-x100vi");
        assert_eq!(result.palette_colors, DEFAULT_PALETTE);
    }

    #[test]
    fn custom_camera_import_prepares_jpeg_and_persists_the_managed_png() {
        let root = tempfile::tempdir().unwrap();
        let db_path = root.path().join("studio.sqlite");
        let db = Database::open(&db_path).unwrap();
        let original = root.path().join("camera.jpeg");
        DynamicImage::ImageRgba8(studio_camera_photo())
            .into_rgb8()
            .save(&original)
            .unwrap();
        let input = CustomCameraInput {
            display_name: " My camera ".into(),
            brand: "FUJIFILM".into(),
            source_png_path: original.to_string_lossy().into_owned(),
            screen_quad: RECT,
            exif_aliases: vec!["X-T5".into(), "xt5".into(), String::new()],
        };
        let mut invalid = input.clone();
        invalid.screen_quad.swap(1, 2);
        assert!(import_custom_camera(root.path(), &db, invalid).is_err());
        assert!(!root.path().join("studio").exists());

        let (png, meta) = process_camera_photo(&original, true).unwrap();
        let mut spec = import_custom_camera(root.path(), &db, input).unwrap();
        assert!(spec.is_custom);
        assert!(meta.removed_background && meta.width < 640);
        assert_eq!(spec.aspect_ratio, meta.aspect_ratio);
        assert_eq!(spec.exif_aliases, ["XT5"]);
        assert_eq!(spec.display_name, "My camera");
        let stored = root
            .path()
            .join("studio")
            .join("cameras")
            .join(format!("{}.png", spec.id));
        assert_eq!(
            stored.canonicalize().unwrap(),
            Path::new(spec.custom_image_path.as_deref().unwrap())
        );
        fs::remove_file(&original).unwrap();
        assert_eq!(
            read_custom_camera_image(root.path(), &db, &spec.id).unwrap(),
            png
        );
        for invalid_id in [
            "../camera",
            "custom-..\\camera",
            "sony-a7m4",
            "custom-../../camera",
        ] {
            assert!(read_custom_camera_image(root.path(), &db, invalid_id).is_err());
            assert!(delete_custom_camera(root.path(), &db, invalid_id).is_err());
        }
        spec.display_name = "Renamed".into();
        db.upsert_custom_camera(&spec).unwrap();
        drop(db);

        let db = Database::open(&db_path).unwrap();
        let models = list_camera_models(&db).unwrap();
        assert_eq!(models[0].display_name, "Renamed");
        let (camera, confidence) =
            match_camera_model(&models, Some("fujifilm x-t5"), Some("Fujifilm"));
        assert_eq!(
            (camera.id.as_str(), confidence),
            (spec.id.as_str(), "exact")
        );
        assert_eq!(
            db.delete_custom_camera(&spec.id).unwrap(),
            spec.custom_image_path
        );
        assert!(read_custom_camera_image(root.path(), &db, &spec.id).is_err());
        db.upsert_custom_camera(&spec).unwrap();
        delete_custom_camera(root.path(), &db, &spec.id).unwrap();
        delete_custom_camera(root.path(), &db, &spec.id).unwrap();
        assert!(!stored.exists());
        assert!(db.list_custom_cameras().unwrap().is_empty());
    }

    #[test]
    fn built_in_photo_override_replaces_and_clears_without_creating_a_custom_camera() {
        let root = tempfile::tempdir().unwrap();
        let db_path = root.path().join("studio.sqlite");
        let db = Database::open(&db_path).unwrap();
        let source = root.path().join("rear.png");
        studio_camera_photo().save(&source).unwrap();
        let original = built_in_camera_models()
            .into_iter()
            .find(|spec| spec.id == "sony-a6700")
            .unwrap();
        let mut input: AttachCameraPhotoInput = serde_json::from_value(json!({
            "cameraId": original.id,
            "sourcePath": source,
            "screenQuad": RECT,
        }))
        .unwrap();
        assert!(input.auto_remove_bg);

        let spec = attach_camera_photo(root.path(), &db, input.clone()).unwrap();
        let override_path = PathBuf::from(spec.custom_image_path.unwrap());
        assert!(override_path.ends_with("studio/cameras/override_sony-a6700.png"));
        let original_png = fs::read(&override_path).unwrap();
        input.screen_quad = [[0.2, 0.3], [0.7, 0.3], [0.7, 0.8], [0.2, 0.8]];
        input.auto_remove_bg = false;

        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "CREATE TRIGGER reject_override_update BEFORE UPDATE ON camera_overrides
             BEGIN SELECT RAISE(ABORT, 'test rejection'); END;",
        )
        .unwrap();
        assert!(attach_camera_photo(root.path(), &db, input.clone()).is_err());
        assert_eq!(fs::read(&override_path).unwrap(), original_png);
        assert_eq!(db.list_camera_overrides().unwrap()[0].screen_quad, RECT);
        conn.execute_batch("DROP TRIGGER reject_override_update;")
            .unwrap();
        drop(conn);

        let replacement = attach_camera_photo(root.path(), &db, input).unwrap();
        assert_ne!(fs::read(&override_path).unwrap(), original_png);
        drop(db);

        let db = Database::open(&db_path).unwrap();
        let rows = db.list_camera_overrides().unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].screen_quad, replacement.screen_quad);
        assert!(db.list_custom_cameras().unwrap().is_empty());
        let catalog = list_camera_models(&db).unwrap();
        assert_eq!(catalog.len(), built_in_camera_models().len());
        let listed = catalog.iter().find(|spec| spec.id == original.id).unwrap();
        assert!(!listed.is_custom);
        assert_eq!(listed.custom_image_path, replacement.custom_image_path);
        assert_eq!(listed.screen_quad, replacement.screen_quad);
        assert_eq!(listed.aspect_ratio, replacement.aspect_ratio);
        assert_eq!(
            read_custom_camera_image(root.path(), &db, &original.id).unwrap(),
            fs::read(&override_path).unwrap()
        );

        let mut unsafe_override = rows[0].clone();
        unsafe_override.image_path = source.to_string_lossy().into_owned();
        db.upsert_camera_override(&unsafe_override).unwrap();
        assert!(read_custom_camera_image(root.path(), &db, &original.id).is_err());
        db.upsert_camera_override(&rows[0]).unwrap();

        for _ in 0..2 {
            let cleared = clear_camera_photo(root.path(), &db, &original.id).unwrap();
            assert_eq!(
                serde_json::to_value(cleared).unwrap(),
                serde_json::to_value(&original).unwrap()
            );
        }
        assert!(!override_path.exists());
        assert!(db.list_camera_overrides().unwrap().is_empty());
        assert!(read_custom_camera_image(root.path(), &db, &original.id).is_err());
    }

    #[test]
    fn custom_photo_attachment_replaces_the_managed_png_without_an_override_row() {
        let root = tempfile::tempdir().unwrap();
        let db = Database::open(&root.path().join("studio.sqlite")).unwrap();
        let source = root.path().join("rear.png");
        studio_camera_photo().save(&source).unwrap();
        let source_path = source.to_string_lossy().into_owned();
        let created = import_custom_camera(
            root.path(),
            &db,
            CustomCameraInput {
                display_name: "Personal camera".into(),
                brand: "Sony".into(),
                source_png_path: source_path.clone(),
                screen_quad: RECT,
                exif_aliases: Vec::new(),
            },
        )
        .unwrap();
        let updated = attach_camera_photo(
            root.path(),
            &db,
            AttachCameraPhotoInput {
                camera_id: created.id.clone(),
                source_path,
                screen_quad: RECT,
                auto_remove_bg: false,
            },
        )
        .unwrap();
        assert!(updated.is_custom);
        assert_eq!(updated.id, created.id);
        assert_ne!(updated.aspect_ratio, created.aspect_ratio);
        assert!(db.list_camera_overrides().unwrap().is_empty());
        assert_eq!(db.list_custom_cameras().unwrap().len(), 1);
        assert!(read_custom_camera_image(root.path(), &db, &updated.id).is_ok());
        assert!(!Path::new(created.custom_image_path.as_ref().unwrap()).exists());
        delete_custom_camera(root.path(), &db, &updated.id).unwrap();
        assert!(!Path::new(updated.custom_image_path.as_ref().unwrap()).exists());
    }

    #[test]
    fn camera_pack_only_imports_images_with_exact_built_in_ids_or_aliases() {
        let root = tempfile::tempdir().unwrap();
        let db = Database::open(&root.path().join("studio.sqlite")).unwrap();
        let pack = root.path().join("pack");
        fs::create_dir(&pack).unwrap();
        let rear = studio_camera_photo();
        DynamicImage::ImageRgba8(rear.clone())
            .into_rgb8()
            .save(pack.join("ILCE-6700.jpg"))
            .unwrap();
        rear.save(pack.join("lumix-s5.png")).unwrap();
        DynamicImage::ImageRgba8(rear.clone())
            .into_rgb8()
            .save(pack.join("ILCE-6999.jpg"))
            .unwrap();
        rear.save(pack.join("unrelated.webp")).unwrap();
        fs::write(pack.join("leica-q3.jpeg"), b"invalid image").unwrap();
        fs::write(pack.join("README.txt"), b"description").unwrap();
        fs::create_dir(pack.join("subfolder")).unwrap();
        rear.save(pack.join("subfolder/nikon-zf.png")).unwrap();

        let result = import_camera_pack(root.path(), &db, &pack, true).unwrap();
        assert_eq!(result.matched_count, 2);
        assert_eq!(result.skipped_count, 3);
        assert_eq!(
            result.unmatched_files,
            ["ILCE-6999.jpg", "leica-q3.jpeg", "unrelated.webp"]
        );
        assert_eq!(db.list_camera_overrides().unwrap().len(), 2);
        let expected = [
            ("sony-a6700", "ILCE-6700.jpg"),
            ("lumix-s5", "lumix-s5.png"),
        ];
        for (spec, (id, source)) in result.updated_cameras.iter().zip(expected) {
            assert_eq!(spec.id, id);
            assert!(!spec.is_custom);
            let (png, meta) = process_camera_photo(&pack.join(source), true).unwrap();
            assert!(meta.removed_background);
            assert_eq!(spec.aspect_ratio, meta.aspect_ratio);
            assert_eq!(spec.screen_quad, meta.detected_screen_quad);
            assert_eq!(read_custom_camera_image(root.path(), &db, id).unwrap(), png);
        }
    }

    #[test]
    fn migrated_sqlite_drafts_round_trip_upsert_order_limit_and_delete() {
        let root = tempfile::tempdir().unwrap();
        let db_path = root.path().join("studio.sqlite");
        {
            let old_db = rusqlite::Connection::open(&db_path).unwrap();
            old_db.pragma_update(None, "user_version", 2).unwrap();
        }
        let db = Database::open(&db_path).unwrap();
        assert_eq!(db.schema_version().unwrap(), 3);
        assert!(db.list_custom_cameras().unwrap().is_empty());
        assert!(db.list_camera_overrides().unwrap().is_empty());
        assert!(db.list_studio_drafts().unwrap().is_empty());
        for i in 0..52 {
            let draft = StudioDraft {
                id: i.to_string(),
                name: "镜中景".into(),
                asset_id: "asset-1".into(),
                template_id: "mirror_top".into(),
                camera_id: "nikon-zf".into(),
                state_json: json!({ "frame": i }).to_string(),
                updated_at: i,
            };
            let saved = db.save_studio_draft(&draft).unwrap();
            assert_eq!(saved.updated_at, i);
            assert_eq!(saved.state_json, draft.state_json);
        }
        let drafts = db.list_studio_drafts().unwrap();
        assert_eq!(drafts.len(), 50);
        assert_eq!(drafts.first().unwrap().id, "51");
        assert_eq!(drafts.last().unwrap().id, "2");
        assert!(drafts
            .windows(2)
            .all(|pair| pair[0].updated_at > pair[1].updated_at));
        let mut latest = drafts[1].clone();
        latest.name = "重命名".into();
        latest.updated_at = 99;
        db.save_studio_draft(&latest).unwrap();
        drop(db);

        let db = Database::open(&db_path).unwrap();
        let reloaded = db.list_studio_drafts().unwrap();
        assert_eq!(
            serde_json::to_value(&reloaded[0]).unwrap(),
            serde_json::to_value(&latest).unwrap()
        );
        db.delete_studio_draft(&latest.id).unwrap();
        db.delete_studio_draft(&latest.id).unwrap();
        assert_eq!(db.list_studio_drafts().unwrap()[0].id, "51");
    }

    fn upload(metadata: serde_json::Value, image: &[u8]) -> Vec<u8> {
        let metadata = serde_json::to_vec(&metadata).unwrap();
        let mut body = (metadata.len() as u32).to_le_bytes().to_vec();
        body.extend_from_slice(&metadata);
        body.extend_from_slice(image);
        body
    }

    #[test]
    fn export_binary_upload_validates_lengths_json_format_and_truncation() {
        let metadata =
            json!({ "assetId": "asset-1", "templateId": "mirror_top", "cameraId": "leica-q3" });
        let jpg = jpeg_bytes(None);
        let mut body = upload(metadata.clone(), &jpg);
        let (payload, bytes) = unpack_studio_upload(&body).unwrap();
        assert_eq!(bytes, jpg);
        assert_eq!(payload.asset_id, "asset-1");
        assert_eq!(payload.template_id, "mirror_top");
        assert_eq!(payload.camera_id, "leica-q3");
        assert!(!payload.include_source_metadata);
        assert_eq!(payload.output_format, ExifFrameFormat::Jpg);
        assert_eq!(payload.output_dir_override, None);
        assert!(!payload.copy_to_clipboard);
        body.pop();
        assert!(unpack_studio_upload(&body).is_err());
        assert!(unpack_studio_upload(&[0xff; 4]).is_err());
        assert!(unpack_studio_upload(&[0; 3]).is_err());
        assert!(unpack_studio_upload(&upload(json!({"assetId": "asset-1"}), &jpg)).is_err());

        let png = png_bytes();
        for format in ["png", "webp"] {
            let mut metadata = metadata.clone();
            metadata["outputFormat"] = json!(format);
            metadata["outputDirOverride"] = json!("C:/exports");
            metadata["copyToClipboard"] = json!(true);
            let (payload, bytes) = unpack_studio_upload(&upload(metadata.clone(), &png)).unwrap();
            assert_eq!(payload.output_format.extension(), format);
            assert_eq!(payload.output_dir_override.as_deref(), Some("C:/exports"));
            assert!(payload.copy_to_clipboard);
            assert_eq!(bytes, png);
            assert!(unpack_studio_upload(&upload(metadata.clone(), &jpg)).is_err());
            assert!(unpack_studio_upload(&upload(metadata, &png[..png.len() - 8])).is_err());
        }
        let mut webp = Cursor::new(Vec::new());
        DynamicImage::new_rgba8(36, 24)
            .write_to(&mut webp, ImageFormat::WebP)
            .unwrap();
        let webp = webp.into_inner();
        let mut metadata = metadata;
        metadata["outputFormat"] = json!("webp");
        let (_, bytes) = unpack_studio_upload(&upload(metadata.clone(), &webp)).unwrap();
        assert_eq!(bytes, webp);
        assert!(unpack_studio_upload(&upload(metadata, &webp[..webp.len() - 1])).is_err());
    }

    #[test]
    fn export_rejects_sony_and_dcim_cards_before_making_directories() {
        let root = tempfile::tempdir().unwrap();
        for (card_name, signature) in [
            ("sony", "PRIVATE/M4ROOT/CLIP"),
            ("sony-dcim", "DCIM/100MSDCF"),
            ("camera", "DCIM/100CANON"),
        ] {
            let card = root.path().join(card_name);
            fs::create_dir_all(card.join(signature)).unwrap();
            for output in [&card, &card.join("another/folder")] {
                let error =
                    save_studio_export_to_disk(png_bytes(), ExifFrameFormat::Png, None, output, false)
                        .unwrap_err();
                assert!(error.contains("相机存储卡"));
            }
            assert!(!card.join("another").exists());
            assert_eq!(fs::read_dir(&card).unwrap().count(), 1);
        }
    }

    #[test]
    fn export_writes_unique_files_and_injects_source_jpeg_exif() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("source.jpg");
        fs::write(&source, jpeg_bytes(Some(source_exif()))).unwrap();
        let asset = source_asset(Some(&source), None);
        let output = root.path().join("out/nested");
        let first = save_studio_export_to_disk(
            jpeg_bytes(None),
            ExifFrameFormat::Jpg,
            Some(&asset),
            &output,
            true,
        )
        .unwrap();
        let next = save_studio_export_to_disk(
            jpeg_bytes(None),
            ExifFrameFormat::Jpg,
            Some(&asset),
            &output,
            false,
        )
        .unwrap();
        assert_ne!(first, next);
        assert_eq!(fs::read(&next).unwrap(), jpeg_bytes(None));
        assert!(next.file_name().unwrap().to_string_lossy().starts_with("Koma_Studio_Trip_042_"));
        assert_eq!(first.parent(), Some(output.as_path()));
        assert!(first
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("Koma_Studio_Trip_042_"));
        let exif = exif::Reader::new()
            .read_from_container(&mut Cursor::new(fs::read(first).unwrap()))
            .unwrap();
        assert_eq!(
            exif_text(&exif, exif::Tag::Model).as_deref(),
            Some("DC-S5M2")
        );
        let png = png_bytes();
        let path =
            save_studio_export_to_disk(png.clone(), ExifFrameFormat::Png, Some(&asset), &output, false)
                .unwrap();
        assert_eq!(fs::read(path).unwrap(), png);
        let path =
            save_studio_export_to_disk(png, ExifFrameFormat::Webp, Some(&asset), &output, false).unwrap();
        assert_eq!(image::open(&path).unwrap().width(), 36);
        let webp = fs::read(path).unwrap();
        let native =
            save_studio_export_to_disk(webp.clone(), ExifFrameFormat::Webp, Some(&asset), &output, false)
                .unwrap();
        assert_eq!(fs::read(native).unwrap(), webp);
    }
}
