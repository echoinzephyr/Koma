//! Working pixels are upright sRGB. Full-resolution exports never read a preview tier.
use crate::{
    editor_export::{apply_edit_recipe, load_source_with_resolution},
    io_scheduler::Request,
    models::{AssetKind, MediaAsset},
};
use image::{DynamicImage, RgbImage};
use std::{path::Path, time::SystemTime};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Stamp(u64, SystemTime);
pub fn stamp(asset: &MediaAsset) -> Result<Stamp, String> {
    let p = asset
        .jpg_path
        .as_deref()
        .or(asset.hif_path.as_deref())
        .or(asset.raw_path.as_deref())
        .ok_or("没有照片文件")?;
    let m =
        std::fs::metadata(p).map_err(|e| format!("{} 读取失败，请检查存储设备 {e}", asset.stem))?;
    Ok(Stamp(m.len(), m.modified().map_err(|e| e.to_string())?))
}
#[derive(Default, serde::Serialize, Clone, Copy)]
pub struct Timings {
    pub read: u128,
    pub decode: u128,
    pub adjust: u128,
}

pub struct Source {
    pub timings: Timings,
    pub pixels: RgbImage,
    pub full: bool,
    pub warning: Option<String>,
}
pub fn decode(bytes: &[u8], orientation: u16) -> Result<Source, String> {
    let (pixels, warning) = crate::color_mgmt::decode_srgb(bytes, orientation)?;
    Ok(Source {
        timings: Timings::default(),
        pixels,
        warning,
        full: true,
    })
}

pub fn load(asset: &MediaAsset, quick: bool, io: &Request<'_>) -> Result<Source, String> {
    let check = || io.check().map_err(|e| e.to_string());
    check()?;
    let start = std::time::Instant::now();
    let mut read = 0;
    let mut src = match asset.kind {
        AssetKind::PairedRawJpg | AssetKind::JpgOnly => {
            let bytes = io
                .read(Path::new(asset.jpg_path.as_deref().ok_or("没有 JPG 文件")?))
                .map_err(|e| e.to_string())?;
            read = start.elapsed().as_micros();
            check()?;
            decode(&bytes, asset.exif.orientation)?
        }
        AssetKind::RawOnly if quick => {
            let preview = crate::arw_fast::extract_arw_with_io(
                Path::new(asset.raw_path.as_deref().ok_or("没有 RAW 文件")?),
                io,
            );
            read = start.elapsed().as_micros();
            if let Ok(preview) = preview {
                let mut src = decode(
                    &preview.jpeg_bytes,
                    if preview.orientation > 1 {
                        preview.orientation
                    } else {
                        asset.exif.orientation
                    },
                )?;
                src.full = false;
                src
            } else {
                return load(asset, false, io);
            }
        }
        _ => {
            let (image, full) = load_source_with_resolution(asset, io)?;
            Source {
                timings: Timings::default(),
                pixels: image.into_rgb8(),
                full,
                warning: None,
            }
        }
    };
    check()?;
    let decoded = start.elapsed().as_micros();
    if let Some(recipe) = asset.edit_recipe.as_ref().filter(|r| !r.is_identity()) {
        src.pixels = apply_edit_recipe(DynamicImage::ImageRgb8(src.pixels), recipe).into_rgb8();
    }
    check()?;
    src.timings = Timings {
        read,
        decode: decoded - read,
        adjust: start.elapsed().as_micros() - decoded,
    };
    Ok(src)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::color_mgmt::convert;
    use moxcms::ColorProfile;
    #[test]
    fn embedded_profiles_convert_using_trcs_and_primaries() {
        for (p, space) in [
            (
                ColorProfile::new_adobe_rgb(),
                crate::color_mgmt::DetectedColorSpace::AdobeRgb,
            ),
            (
                ColorProfile::new_display_p3(),
                crate::color_mgmt::DetectedColorSpace::DisplayP3,
            ),
        ] {
            let mut rgb =
                RgbImage::from_raw(3, 1, vec![180, 96, 62, 70, 164, 95, 128, 128, 128]).unwrap();
            let reference = crate::color_mgmt::convert_rgb_to_srgb(&rgb, space);
            convert(&mut rgb, &p.encode().unwrap()).unwrap();
            assert!(
                rgb.as_raw()
                    .iter()
                    .zip(reference.as_raw())
                    .all(|(a, b)| a.abs_diff(*b) <= 3),
                "{rgb:?} {reference:?}"
            );
        }
    }
}
