use std::path::Path;

use image::{DynamicImage, Rgb, RgbImage};
use rayon::prelude::*;

use crate::cache::{encode_jpeg, resize_max_edge};
use crate::color_mgmt::{
    convert_jpeg_image_to_srgb_if_needed, linear_to_srgb, srgb_to_linear,
};
use crate::hif_video::decode_hif_to_jpeg;
use crate::io_scheduler::Request;
use crate::jpeg_meta::inject_source_metadata_with_options;
use crate::models::{AssetKind, EditRecipe, MediaAsset};
use crate::raw_decode::{apply_orientation, decode_arw_full_resolution};

/// Loads the highest-quality source DynamicImage for an asset (decoding ARW via `rawler` when RAW-only),
/// applies the EditRecipe identically to the frontend WebGL2 shader, and encodes to JPEG.
pub fn render_adjusted_jpeg(
    asset: &MediaAsset,
    recipe: Option<&EditRecipe>,
    jpeg_quality: u8,
    max_long_edge: Option<u32>,
    io: &Request<'_>,
) -> Result<Vec<u8>, String> {
    let (base_img, converted_to_srgb) = load_source_for_export(asset, io)?;
    let processed = match recipe {
        Some(r) if !r.is_identity() => apply_edit_recipe(base_img, r),
        _ => base_img,
    };
    let final_img = match max_long_edge {
        Some(edge) if edge >= 320 => resize_max_edge(&processed, edge),
        _ => processed,
    };
    let encoded = encode_jpeg(&final_img, jpeg_quality)?;
    // Avoid stamping wide-gamut embedded ICC onto pixels already converted or developed to sRGB.
    let preserve_source_icc = !converted_to_srgb;
    Ok(inject_source_metadata_with_options(
        asset,
        encoded,
        preserve_source_icc,
        io,
    ))
}

fn load_source_for_export(
    asset: &MediaAsset,
    io: &Request<'_>,
) -> Result<(DynamicImage, bool), String> {
    let orient = asset.exif.orientation;
    match asset.kind {
        AssetKind::PairedRawJpg | AssetKind::JpgOnly => {
            let jp = asset
                .jpg_path
                .as_deref()
                .ok_or_else(|| "Missing JPG path".to_string())?;
            let bytes = io
                .read(Path::new(jp))
                .map_err(|e| format!("Failed to read JPG {jp}: {e}"))?;
            let img = image::load_from_memory(&bytes)
                .map_err(|e| format!("Failed to decode JPG {jp}: {e}"))?;
            let upright = apply_orientation(img, orient);
            Ok(convert_jpeg_image_to_srgb_if_needed(upright, &bytes))
        }
        AssetKind::RawOnly => {
            let (img, is_true_full) = load_source_with_resolution(asset, io)?;
            Ok((img, is_true_full))
        }
        _ => {
            let (img, _) = load_source_with_resolution(asset, io)?;
            Ok((img, false))
        }
    }
}

pub(crate) fn load_source_with_resolution(
    asset: &MediaAsset,
    io: &Request<'_>,
) -> Result<(DynamicImage, bool), String> {
    let orient = asset.exif.orientation;
    match asset.kind {
        AssetKind::PairedRawJpg | AssetKind::JpgOnly => {
            let jp = asset
                .jpg_path
                .as_deref()
                .ok_or_else(|| "Missing JPG path".to_string())?;
            let bytes = io
                .read(Path::new(jp))
                .map_err(|e| format!("Failed to read JPG {jp}: {e}"))?;
            let img = image::load_from_memory(&bytes)
                .map_err(|e| format!("Failed to decode JPG {jp}: {e}"))?;
            Ok((apply_orientation(img, orient), true))
        }
        AssetKind::PairedRawHif | AssetKind::HifOnly => {
            let hp = asset
                .hif_path
                .as_deref()
                .ok_or_else(|| "Missing HIF path".to_string())?;
            let jpeg_bytes = decode_hif_to_jpeg(Path::new(hp), None, 98, io)?;
            let img = image::load_from_memory(&jpeg_bytes)
                .map_err(|e| format!("Failed to decode HIF buffer: {e}"))?;
            Ok((apply_orientation(img, orient), true))
        }
        AssetKind::RawOnly => {
            let rp = asset
                .raw_path
                .as_deref()
                .ok_or_else(|| "Missing ARW path".to_string())?;
            decode_arw_full_resolution(Path::new(rp), orient, io)
        }
        AssetKind::Video => Err("Cannot render adjusted JPEG from a video asset".into()),
    }
}

pub fn apply_edit_recipe(mut img: DynamicImage, recipe: &EditRecipe) -> DynamicImage {
    // 1. Discrete 90-degree clockwise rotation
    img = match recipe.rotate_90.rem_euclid(360) {
        90 => img.rotate90(),
        180 => img.rotate180(),
        270 => img.rotate270(),
        _ => img,
    };

    // 2. Fine straighten rotation around center with bilinear sampling + auto-scale to avoid black corners
    if recipe.straighten.abs() >= 0.05 {
        img = straighten_bilinear(&img.to_rgb8(), recipe.straighten);
    }

    // 3. Normalized crop
    if let Some(crop) = recipe.crop {
        let (w, h) = (img.width(), img.height());
        let cx = (crop.x.clamp(0.0, 0.99) * w as f32).round() as u32;
        let cy = (crop.y.clamp(0.0, 0.99) * h as f32).round() as u32;
        let cw = (crop.w.clamp(0.01, 1.0) * w as f32).round() as u32;
        let ch = (crop.h.clamp(0.01, 1.0) * h as f32).round() as u32;
        let cw = cw.min(w.saturating_sub(cx)).max(1);
        let ch = ch.min(h.saturating_sub(cy)).max(1);
        img = img.crop_imm(cx, cy, cw, ch);
    }

    // 4. Color & Tone adjustments (parallel per-row via Rayon, exact match to WebGL2 fragment shader)
    let needs_tone = recipe.exposure.abs() >= 0.001
        || recipe.temperature.abs() >= 0.1
        || recipe.tint.abs() >= 0.1
        || recipe.contrast.abs() >= 0.1
        || recipe.highlights.abs() >= 0.1
        || recipe.shadows.abs() >= 0.1
        || recipe.saturation.abs() >= 0.1;

    if needs_tone {
        let mut rgb = img.to_rgb8();
        let exp_mult = 2.0_f32.powf(recipe.exposure);
        let temp = recipe.temperature / 100.0;
        let tint = recipe.tint / 100.0;
        let r_gain = 1.0 + temp * 0.22 + tint * 0.08;
        let g_gain = 1.0 - tint * 0.14;
        let b_gain = 1.0 - temp * 0.22 + tint * 0.08;
        let contrast = 1.0 + (recipe.contrast / 100.0) * 0.6;
        let hi_strength = (recipe.highlights / 100.0) * 0.35;
        let sh_strength = (recipe.shadows / 100.0) * 0.35;
        let sat = 1.0 + recipe.saturation / 100.0;

        let raw = rgb.as_mut();
        raw.par_chunks_mut(3 * 4096).for_each(|chunk| {
            for px in chunk.chunks_exact_mut(3) {
                // Physical linear-light exposure and white balance (exact match to WebGL2 shader)
                let mut r = srgb_to_linear(px[0] as f32 / 255.0) * exp_mult * r_gain;
                let mut g = srgb_to_linear(px[1] as f32 / 255.0) * exp_mult * g_gain;
                let mut b = srgb_to_linear(px[2] as f32 / 255.0) * exp_mult * b_gain;

                // Soft highlight roll-off in linear space before OETF
                let lin_lum = (0.2126 * r + 0.7152 * g + 0.0722 * b).max(0.0);
                let hi_mask = smoothstep(0.22, 1.0, lin_lum);
                let sh_mask = 1.0 - smoothstep(0.0, 0.28, lin_lum);
                let tone_mult = (1.0 + hi_strength * hi_mask + sh_strength * sh_mask).max(0.0);
                r *= tone_mult;
                g *= tone_mult;
                b *= tone_mult;

                // Back to sRGB perceptual space for contrast & saturation
                r = linear_to_srgb(r);
                g = linear_to_srgb(g);
                b = linear_to_srgb(b);

                r = (r - 0.5) * contrast + 0.5;
                g = (g - 0.5) * contrast + 0.5;
                b = (b - 0.5) * contrast + 0.5;

                let lum2 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
                r = lum2 + (r - lum2) * sat;
                g = lum2 + (g - lum2) * sat;
                b = lum2 + (b - lum2) * sat;

                px[0] = (r.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
                px[1] = (g.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
                px[2] = (b.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
            }
        });

        img = DynamicImage::ImageRgb8(rgb);
    }

    img
}

#[inline]
fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    let t = ((x - edge0) / (edge1 - edge0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn straighten_bilinear(src: &RgbImage, angle_deg: f32) -> DynamicImage {
    let (w, h) = (src.width(), src.height());
    let rad = angle_deg.to_radians();
    let cos_a = rad.cos();
    let sin_a = rad.sin();

    // Auto-zoom factor so rotated canvas stays completely filled with no black corners
    let abs_cos = cos_a.abs();
    let abs_sin = sin_a.abs();
    let aspect = w as f32 / h.max(1) as f32;
    let zoom = (abs_cos + abs_sin * aspect)
        .max(abs_cos + abs_sin / aspect)
        .max(1.0);

    let cx = (w as f32 - 1.0) * 0.5;
    let cy = (h as f32 - 1.0) * 0.5;
    let mut dst = vec![0u8; (w * h * 3) as usize];

    dst.par_chunks_mut((w * 3) as usize)
        .enumerate()
        .for_each(|(y, row)| {
            let dy = (y as f32 - cy) / zoom;
            for x in 0..w {
                let dx = (x as f32 - cx) / zoom;
                let sx = dx * cos_a + dy * sin_a + cx;
                let sy = -dx * sin_a + dy * cos_a + cy;
                let px = sample_bilinear(src, sx, sy);
                let idx = (x * 3) as usize;
                row[idx] = px[0];
                row[idx + 1] = px[1];
                row[idx + 2] = px[2];
            }
        });

    DynamicImage::ImageRgb8(RgbImage::from_raw(w, h, dst).unwrap())
}

#[inline]
fn sample_bilinear(img: &RgbImage, x: f32, y: f32) -> Rgb<u8> {
    let max_x = img.width().saturating_sub(1) as f32;
    let max_y = img.height().saturating_sub(1) as f32;
    let x = x.clamp(0.0, max_x);
    let y = y.clamp(0.0, max_y);

    let x0 = x.floor() as u32;
    let y0 = y.floor() as u32;
    let x1 = (x0 + 1).min(img.width().saturating_sub(1));
    let y1 = (y0 + 1).min(img.height().saturating_sub(1));

    let fx = x - x0 as f32;
    let fy = y - y0 as f32;

    let p00 = img.get_pixel(x0, y0).0;
    let p10 = img.get_pixel(x1, y0).0;
    let p01 = img.get_pixel(x0, y1).0;
    let p11 = img.get_pixel(x1, y1).0;

    let mut out = [0u8; 3];
    for c in 0..3 {
        let top = p00[c] as f32 * (1.0 - fx) + p10[c] as f32 * fx;
        let bot = p01[c] as f32 * (1.0 - fx) + p11[c] as f32 * fx;
        out[c] = (top * (1.0 - fy) + bot * fy + 0.5).clamp(0.0, 255.0) as u8;
    }
    Rgb(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::CropRect;

    #[test]
    fn applies_rotation_crop_and_exposure_accurately() {
        let mut rgb = RgbImage::new(100, 60);
        for p in rgb.pixels_mut() {
            *p = Rgb([100, 100, 100]);
        }
        let recipe = EditRecipe {
            rotate_90: 90,
            crop: Some(CropRect {
                x: 0.1,
                y: 0.1,
                w: 0.5,
                h: 0.5,
            }),
            exposure: 1.0, // +1 EV doubles brightness ~200
            ..Default::default()
        };

        let out = apply_edit_recipe(DynamicImage::ImageRgb8(rgb), &recipe);
        // After 90deg rotate: 60x100 -> 50% crop: 30x50
        assert_eq!(out.width(), 30);
        assert_eq!(out.height(), 50);
        let center = out.to_rgb8().get_pixel(15, 25).0;
        // In physical linear light, +1 EV doubles linear radiance of sRGB 100/255 (~0.127 -> ~0.255 -> sRGB ~138)
        assert!(
            center[0] >= 134 && center[0] <= 143,
            "expected linear +1 EV around 138, got {}",
            center[0]
        );
    }
}
