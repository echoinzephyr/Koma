use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use chrono::{DateTime, Local, Utc};
use image::{DynamicImage, ImageFormat, RgbImage};
use rayon::prelude::*;

use crate::cache::{encode_jpeg, resize_max_edge, ImageCache, ImageTier};
use crate::db::Database;
use crate::editor_export::{apply_edit_recipe, load_full_source_image};
use crate::io_scheduler::{Priority, Request};
use crate::jpeg_meta::inject_source_metadata;
use crate::models::{
    AssetKind, CreativeOutputRecord, CreativePreviewResult, CreativeRequest, ExifSummary,
    MediaAsset, PickFlag,
};

#[derive(Debug, Clone)]
struct FloatImage {
    w: usize,
    h: usize,
    /// Interleaved RGB in [0.0, 1.0], length = w * h * 3
    data: Vec<f32>,
}

impl FloatImage {
    fn from_rgb8(img: &RgbImage) -> Self {
        let w = img.width() as usize;
        let h = img.height() as usize;
        let raw = img.as_raw();
        let mut data = vec![0.0_f32; raw.len()];
        data.par_chunks_mut(4096 * 3)
            .enumerate()
            .for_each(|(ci, dst)| {
                let base = ci * 4096 * 3;
                let src = &raw[base..base + dst.len()];
                for i in 0..dst.len() {
                    dst[i] = src[i] as f32 * (1.0 / 255.0);
                }
            });
        Self { w, h, data }
    }

    fn to_rgb8(&self) -> RgbImage {
        let mut raw = vec![0u8; self.data.len()];
        raw.par_chunks_mut(4096 * 3)
            .enumerate()
            .for_each(|(ci, dst)| {
                let base = ci * 4096 * 3;
                let src = &self.data[base..base + dst.len()];
                for i in 0..dst.len() {
                    dst[i] = (src[i].clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
                }
            });
        RgbImage::from_raw(self.w as u32, self.h as u32, raw).expect("valid rgb8 buffer")
    }

    fn crop(&self, x0: usize, y0: usize, cw: usize, ch: usize) -> Self {
        let mut data = vec![0.0_f32; cw * ch * 3];
        data.par_chunks_mut(cw * 3)
            .enumerate()
            .for_each(|(y, dst_row)| {
                let src_start = ((y0 + y) * self.w + x0) * 3;
                dst_row.copy_from_slice(&self.data[src_start..src_start + cw * 3]);
            });
        Self { w: cw, h: ch, data }
    }
}

#[derive(Debug, Clone)]
struct GrayImage {
    w: usize,
    h: usize,
    data: Vec<f32>,
}

impl GrayImage {
    fn from_float_rgb(img: &FloatImage) -> Self {
        let mut data = vec![0.0_f32; img.w * img.h];
        data.par_chunks_mut(img.w)
            .enumerate()
            .for_each(|(y, dst)| {
                let row = &img.data[y * img.w * 3..(y + 1) * img.w * 3];
                for x in 0..img.w {
                    let i = x * 3;
                    dst[x] = 0.2126 * row[i] + 0.7152 * row[i + 1] + 0.0722 * row[i + 2];
                }
            });
        Self {
            w: img.w,
            h: img.h,
            data,
        }
    }

    fn downsample2(&self) -> Self {
        let nw = (self.w / 2).max(1);
        let nh = (self.h / 2).max(1);
        let mut out = vec![0.0_f32; nw * nh];
        out.par_chunks_mut(nw).enumerate().for_each(|(y, dst)| {
            let sy = (y * 2).min(self.h - 1);
            let sy1 = (sy + 1).min(self.h - 1);
            for x in 0..nw {
                let sx = (x * 2).min(self.w - 1);
                let sx1 = (sx + 1).min(self.w - 1);
                dst[x] = 0.25
                    * (self.data[sy * self.w + sx]
                        + self.data[sy * self.w + sx1]
                        + self.data[sy1 * self.w + sx]
                        + self.data[sy1 * self.w + sx1]);
            }
        });
        Self {
            w: nw,
            h: nh,
            data: out,
        }
    }
}

/// Loads one input frame for preview (fast cache path) or full-resolution render.
fn load_frame(
    asset: &MediaAsset,
    cache: &ImageCache,
    preview_max_edge: Option<u32>,
    io: &Request<'_>,
) -> Result<RgbImage, String> {
    if let Some(edge) = preview_max_edge {
        let has_edits = asset
            .edit_recipe
            .as_ref()
            .map(|r| !r.is_identity())
            .unwrap_or(false);
        if !has_edits {
            if let Ok((bytes, _)) = cache.generate(asset, ImageTier::Preview, io) {
                if let Ok(img) = image::load_from_memory(&bytes) {
                    let resized = resize_max_edge(&img, edge);
                    return Ok(resized.to_rgb8());
                }
            }
        }
        let full = load_full_source_image(asset, io)?;
        let edited = match asset.edit_recipe.as_ref() {
            Some(r) if !r.is_identity() => apply_edit_recipe(full, r),
            _ => full,
        };
        return Ok(resize_max_edge(&edited, edge).to_rgb8());
    }

    let full = load_full_source_image(asset, io)?;
    let edited = match asset.edit_recipe.as_ref() {
        Some(r) if !r.is_identity() => apply_edit_recipe(full, r),
        _ => full,
    };
    Ok(edited.to_rgb8())
}

fn match_dimensions(img: RgbImage, target_w: u32, target_h: u32) -> RgbImage {
    if img.width() == target_w && img.height() == target_h {
        return img;
    }
    DynamicImage::ImageRgb8(img)
        .resize_exact(target_w, target_h, image::imageops::FilterType::Triangle)
        .to_rgb8()
}

/// Estimates integer translation `(dx, dy)` such that `target(x + dx, y + dy) ≈ reference(x, y)`
/// using a coarse-to-fine Gaussian pyramid over luminance.
pub fn estimate_translation(reference: &RgbImage, target: &RgbImage) -> (i32, i32) {
    let ref_f = FloatImage::from_rgb8(reference);
    let tgt_f = FloatImage::from_rgb8(target);
    estimate_translation_float(&ref_f, &tgt_f)
}

/// Computes Zero-Mean Normalized Cross-Correlation (ZNCC) in [-1.0, 1.0] between `r` and `t`
/// at integer shift `(dx, dy)` where `t(x + dx, y + dy) ≈ r(x, y)`.
/// Naturally invariant to global brightness/exposure changes (HDR brackets) and locks sharply onto
/// isolated bright subjects on dark backgrounds (telephoto moon / astrophotography).
fn zncc_at_shift(
    r: &GrayImage,
    t: &GrayImage,
    dx: i32,
    dy: i32,
    step: usize,
    min_overlap_ratio: f64,
) -> f64 {
    let x0 = (-dx).max(0) as usize;
    let x1 = (r.w as i32 - dx).min(r.w as i32).max(0) as usize;
    let y0 = (-dy).max(0) as usize;
    let y1 = (r.h as i32 - dy).min(r.h as i32).max(0) as usize;
    if x1 <= x0 + 4 || y1 <= y0 + 4 {
        return f64::NEG_INFINITY;
    }
    let overlap_area = ((x1 - x0) * (y1 - y0)) as f64;
    let total_area = (r.w * r.h) as f64;
    if overlap_area < total_area * min_overlap_ratio {
        return f64::NEG_INFINITY;
    }

    let mut sum_r = 0.0_f64;
    let mut sum_t = 0.0_f64;
    let mut sum_rr = 0.0_f64;
    let mut sum_tt = 0.0_f64;
    let mut sum_rt = 0.0_f64;
    let mut count = 0u64;

    let mut y = y0;
    while y < y1 {
        let ty = (y as i32 + dy) as usize;
        let r_row = &r.data[y * r.w..(y + 1) * r.w];
        let t_row = &t.data[ty * t.w..(ty + 1) * t.w];
        let mut x = x0;
        while x < x1 {
            let tx = (x as i32 + dx) as usize;
            let rv = r_row[x] as f64;
            let tv = t_row[tx] as f64;
            sum_r += rv;
            sum_t += tv;
            sum_rr += rv * rv;
            sum_tt += tv * tv;
            sum_rt += rv * tv;
            count += 1;
            x += step;
        }
        y += step;
    }

    if count < 16 {
        return f64::NEG_INFINITY;
    }
    let n = count as f64;
    let var_r = (sum_rr - (sum_r * sum_r) / n).max(0.0);
    let var_t = (sum_tt - (sum_t * sum_t) / n).max(0.0);
    let denom = (var_r * var_t).sqrt();
    if denom < 1e-7 {
        return f64::NEG_INFINITY;
    }
    let cov = sum_rt - (sum_r * sum_t) / n;
    cov / denom
}

/// Detects an isolated bright subject (e.g. moon, planet, bright bird on uniform sky)
/// and returns its intensity-weighted centroid `(cx, cy)`.
fn bright_subject_centroid(img: &GrayImage) -> Option<(f64, f64)> {
    let n = img.data.len() as f64;
    if n < 64.0 {
        return None;
    }
    let sum: f64 = img.data.iter().map(|&v| v as f64).sum();
    let mean = sum / n;
    let var: f64 = img
        .data
        .iter()
        .map(|&v| {
            let d = v as f64 - mean;
            d * d
        })
        .sum::<f64>()
        / n;
    let std = var.sqrt();
    if std < 0.015 {
        return None;
    }
    let thresh = (mean + 2.6 * std).min(0.92);
    let mut wx = 0.0_f64;
    let mut wy = 0.0_f64;
    let mut wsum = 0.0_f64;
    let mut hits = 0usize;
    for y in 0..img.h {
        let row = &img.data[y * img.w..(y + 1) * img.w];
        for x in 0..img.w {
            let v = row[x] as f64;
            if v >= thresh {
                let w = v - mean;
                wx += x as f64 * w;
                wy += y as f64 * w;
                wsum += w;
                hits += 1;
            }
        }
    }
    let ratio = hits as f64 / n;
    // Isolated subject should cover between 0.03% and 22% of the frame
    if hits >= 4 && (0.0003..=0.22).contains(&ratio) && wsum > 1e-6 {
        Some((wx / wsum, wy / wsum))
    } else {
        None
    }
}

fn refine_pyramid_zncc(
    ref_pyr: &[GrayImage],
    tgt_pyr: &[GrayImage],
    start_level: usize,
    init_dx: i32,
    init_dy: i32,
) -> ((i32, i32), f64) {
    let mut dx = init_dx;
    let mut dy = init_dy;
    let mut best_score = f64::NEG_INFINITY;

    for level in (0..=start_level).rev() {
        let r = &ref_pyr[level];
        let t = &tgt_pyr[level];
        if level < start_level {
            dx *= 2;
            dy *= 2;
        }
        let radius = if level == start_level { 4 } else { 3 };
        let step = if level == 0 && r.w.max(r.h) > 1400 {
            2
        } else {
            1
        };

        let candidates: Vec<(i32, i32)> = (-radius..=radius)
            .flat_map(|oy| (-radius..=radius).map(move |ox| (dx + ox, dy + oy)))
            .collect();

        let scored: Vec<((i32, i32), f64)> = candidates
            .into_par_iter()
            .map(|(cdx, cdy)| {
                let s = zncc_at_shift(r, t, cdx, cdy, step, 0.35);
                ((cdx, cdy), s)
            })
            .collect();

        let mut lvl_best_dx = dx;
        let mut lvl_best_dy = dy;
        let mut lvl_best_score = f64::NEG_INFINITY;
        for ((cdx, cdy), score) in scored {
            if score > lvl_best_score {
                lvl_best_score = score;
                lvl_best_dx = cdx;
                lvl_best_dy = cdy;
            }
        }
        dx = lvl_best_dx;
        dy = lvl_best_dy;
        best_score = lvl_best_score;

        // Final full-density ±1px polish at native level if we used stride 2
        if level == 0 && step > 1 {
            let polish: Vec<(i32, i32)> = (-1..=1)
                .flat_map(|oy| (-1..=1).map(move |ox| (dx + ox, dy + oy)))
                .collect();
            for (cdx, cdy) in polish {
                let score = zncc_at_shift(r, t, cdx, cdy, 1, 0.35);
                if score > best_score {
                    best_score = score;
                    dx = cdx;
                    dy = cdy;
                }
            }
        }
    }

    ((dx, dy), best_score)
}

fn estimate_translation_float(reference: &FloatImage, target: &FloatImage) -> (i32, i32) {
    let mut ref_pyr = vec![GrayImage::from_float_rgb(reference)];
    let mut tgt_pyr = vec![GrayImage::from_float_rgb(target)];

    // Build pyramid down to ~96..130px long edge for fast global ±40% search
    while ref_pyr.last().unwrap().w.max(ref_pyr.last().unwrap().h) > 130 && ref_pyr.len() < 7 {
        ref_pyr.push(ref_pyr.last().unwrap().downsample2());
        tgt_pyr.push(tgt_pyr.last().unwrap().downsample2());
    }

    let top = ref_pyr.len() - 1;
    let r_top = &ref_pyr[top];
    let t_top = &tgt_pyr[top];

    // Stage 1: Global coarse ZNCC search across ±40% of frame (handles huge telephoto drift!)
    let max_dx = ((r_top.w as f32) * 0.42).round().max(6.0) as i32;
    let max_dy = ((r_top.h as f32) * 0.42).round().max(6.0) as i32;
    let coarse_stride = if r_top.w.max(r_top.h) > 96 { 2 } else { 1 };

    let mut grid_candidates = Vec::new();
    let mut oy = -max_dy;
    while oy <= max_dy {
        let mut ox = -max_dx;
        while ox <= max_dx {
            grid_candidates.push((ox, oy));
            ox += coarse_stride;
        }
        oy += coarse_stride;
    }

    let coarse_scored: Vec<((i32, i32), f64)> = grid_candidates
        .into_par_iter()
        .map(|(cdx, cdy)| {
            let s = zncc_at_shift(r_top, t_top, cdx, cdy, 1, 0.35);
            ((cdx, cdy), s)
        })
        .collect();

    let mut seeds: Vec<(i32, i32)> = Vec::new();
    if let Some(&((best_dx, best_dy), score)) = coarse_scored
        .iter()
        .max_by(|a, b| a.1.total_cmp(&b.1))
    {
        if score.is_finite() {
            seeds.push((best_dx, best_dy));
        }
    }

    // Stage 1b: Bright-subject centroid seed from a mid-res level (keeps tiny moons crisp!)
    let mid_lvl = ref_pyr
        .iter()
        .enumerate()
        .rev()
        .find(|(_, g)| g.w.max(g.h) >= 200)
        .map(|(i, _)| i)
        .unwrap_or(0);
    if let (Some((rx, ry)), Some((tx, ty))) = (
        bright_subject_centroid(&ref_pyr[mid_lvl]),
        bright_subject_centroid(&tgt_pyr[mid_lvl]),
    ) {
        let scale_to_top = (1u32 << (top - mid_lvl)) as f64;
        let cdx = ((tx - rx) / scale_to_top).round() as i32;
        let cdy = ((ty - ry) / scale_to_top).round() as i32;
        if cdx.abs() <= max_dx && cdy.abs() <= max_dy {
            let far_from_existing = seeds
                .iter()
                .all(|&(sx, sy)| (sx - cdx).abs() > 3 || (sy - cdy).abs() > 3);
            if far_from_existing {
                seeds.push((cdx, cdy));
            }
        }
    }

    if seeds.is_empty() {
        seeds.push((0, 0));
    }

    // Stage 2: Refine candidate seeds down to full resolution and pick the best ZNCC match
    let mut final_shift = (0, 0);
    let mut final_score = f64::NEG_INFINITY;
    for (sdx, sdy) in seeds {
        let (shift, score) = refine_pyramid_zncc(&ref_pyr, &tgt_pyr, top, sdx, sdy);
        if score > final_score {
            final_score = score;
            final_shift = shift;
        }
    }

    final_shift
}

/// Aligns a list of same-sized `FloatImage`s to frame 0 by integer translation and crops to their
/// common overlap region so no black borders remain.
fn align_and_crop_frames(frames: Vec<FloatImage>) -> (Vec<FloatImage>, Vec<(i32, i32)>) {
    if frames.len() <= 1 {
        return (frames, vec![(0, 0)]);
    }
    let w = frames[0].w as i32;
    let h = frames[0].h as i32;
    let mut shifts = Vec::with_capacity(frames.len());
    shifts.push((0, 0));
    for f in frames.iter().skip(1) {
        shifts.push(estimate_translation_float(&frames[0], f));
    }

    // Valid reference coords (x, y) satisfy 0 <= x + dx < w for all shifts (dx, dy)
    let mut min_x = 0i32;
    let mut max_x = w;
    let mut min_y = 0i32;
    let mut max_y = h;
    for &(dx, dy) in &shifts {
        min_x = min_x.max(-dx);
        max_x = max_x.min(w - dx);
        min_y = min_y.max(-dy);
        max_y = max_y.min(h - dy);
    }

    let cw = (max_x - min_x).max(1) as usize;
    let ch = (max_y - min_y).max(1) as usize;

    // Allow up to 50% total span across handheld telephoto sequences while guarding degenerate collapses
    if cw < (w as usize * 45) / 100 || ch < (h as usize * 45) / 100 {
        let zero_shifts = vec![(0, 0); frames.len()];
        return (frames, zero_shifts);
    }

    let aligned: Vec<FloatImage> = frames
        .into_iter()
        .zip(shifts.iter())
        .map(|(img, &(dx, dy))| {
            let sx = (min_x + dx).max(0) as usize;
            let sy = (min_y + dy).max(0) as usize;
            img.crop(sx, sy, cw, ch)
        })
        .collect();

    (aligned, shifts)
}

#[inline]
fn sample_bilinear_float(img: &FloatImage, x: f32, y: f32) -> Option<[f32; 3]> {
    if x < 0.0 || y < 0.0 || x > (img.w - 1) as f32 || y > (img.h - 1) as f32 {
        return None;
    }
    let x0 = x.floor() as usize;
    let y0 = y.floor() as usize;
    let x1 = (x0 + 1).min(img.w - 1);
    let y1 = (y0 + 1).min(img.h - 1);
    let fx = x - x0 as f32;
    let fy = y - y0 as f32;

    let i00 = (y0 * img.w + x0) * 3;
    let i10 = (y0 * img.w + x1) * 3;
    let i01 = (y1 * img.w + x0) * 3;
    let i11 = (y1 * img.w + x1) * 3;

    let mut out = [0.0_f32; 3];
    for c in 0..3 {
        let top = img.data[i00 + c] * (1.0 - fx) + img.data[i10 + c] * fx;
        let bot = img.data[i01 + c] * (1.0 - fx) + img.data[i11 + c] * fx;
        out[c] = top * (1.0 - fy) + bot * fy;
    }
    Some(out)
}

/// Canon/Nikon-style 2-photo Double Exposure blending with interactive overlay transform.
pub fn blend_double_exposure(
    base_img: &RgbImage,
    overlay_img: &RgbImage,
    blend_mode: &str,
    weight: f32,
    offset_x: f32,
    offset_y: f32,
    scale: f32,
    flip_x: bool,
) -> RgbImage {
    let base = FloatImage::from_rgb8(base_img);
    let overlay_matched = match_dimensions(overlay_img.clone(), base_img.width(), base_img.height());
    let over = FloatImage::from_rgb8(&overlay_matched);

    let w = base.w;
    let h = base.h;
    let alpha = weight.clamp(0.0, 1.0);
    let inv_scale = 1.0 / scale.clamp(0.4, 2.5);
    let cx = (w as f32 - 1.0) * 0.5;
    let cy = (h as f32 - 1.0) * 0.5;
    let shift_x = offset_x.clamp(-1.0, 1.0) * w as f32;
    let shift_y = offset_y.clamp(-1.0, 1.0) * h as f32;
    let is_identity_xform =
        !flip_x && shift_x.abs() < 0.25 && shift_y.abs() < 0.25 && (scale - 1.0).abs() < 0.001;

    let mut out = vec![0.0_f32; w * h * 3];
    out.par_chunks_mut(w * 3).enumerate().for_each(|(y, dst)| {
        let base_row = &base.data[y * w * 3..(y + 1) * w * 3];
        for x in 0..w {
            let idx = x * 3;
            let b = [base_row[idx], base_row[idx + 1], base_row[idx + 2]];

            let sample = if is_identity_xform {
                let oi = (y * w + x) * 3;
                Some([over.data[oi], over.data[oi + 1], over.data[oi + 2]])
            } else {
                let mut sx = (x as f32 - cx - shift_x) * inv_scale + cx;
                let sy = (y as f32 - cy - shift_y) * inv_scale + cy;
                if flip_x {
                    sx = (w as f32 - 1.0) - sx;
                }
                sample_bilinear_float(&over, sx, sy)
            };

            let Some(o) = sample else {
                dst[idx] = b[0];
                dst[idx + 1] = b[1];
                dst[idx + 2] = b[2];
                continue;
            };

            for c in 0..3 {
                let res = match blend_mode {
                    // Canon/Nikon Additive: direct exposure accumulation scaled by overlay weight
                    "additive" => (b[c] + o[c] * alpha).min(1.0),
                    // Canon/Nikon Bright / Lighten
                    "lighten" => {
                        let m = b[c].max(o[c]);
                        b[c] * (1.0 - alpha) + m * alpha
                    }
                    // Canon/Nikon Dark / Darken
                    "darken" => {
                        let m = b[c].min(o[c]);
                        b[c] * (1.0 - alpha) + m * alpha
                    }
                    // Soft optical Screen
                    "screen" => {
                        let s = 1.0 - (1.0 - b[c]) * (1.0 - o[c]);
                        b[c] * (1.0 - alpha) + s * alpha
                    }
                    // Canon/Nikon Average (default): balanced double exposure
                    _ => b[c] * (1.0 - alpha) + o[c] * alpha,
                };
                dst[idx + c] = res.clamp(0.0, 1.0);
            }
        }
    });

    FloatImage { w, h, data: out }.to_rgb8()
}

/// Multi-frame pixel stacking (`mean` / `max` / `median` / `min`) with optional translation align.
pub fn stack_frames(
    frames_rgb: Vec<RgbImage>,
    mode: &str,
    auto_align: bool,
) -> Result<(RgbImage, Vec<(i32, i32)>), String> {
    if frames_rgb.len() < 2 {
        return Err("堆栈至少需要选择 2 张照片".into());
    }
    let tw = frames_rgb[0].width();
    let th = frames_rgb[0].height();
    let float_frames: Vec<FloatImage> = frames_rgb
        .into_iter()
        .map(|im| FloatImage::from_rgb8(&match_dimensions(im, tw, th)))
        .collect();

    let (frames, shifts) = if auto_align {
        align_and_crop_frames(float_frames)
    } else {
        let s = vec![(0, 0); float_frames.len()];
        (float_frames, s)
    };

    let w = frames[0].w;
    let h = frames[0].h;
    let n = frames.len();
    let len = w * h * 3;

    let out_data = match mode {
        "max" => {
            let mut acc = frames[0].data.clone();
            for f in &frames[1..] {
                acc.par_chunks_mut(4096 * 3)
                    .enumerate()
                    .for_each(|(ci, dst)| {
                        let base = ci * 4096 * 3;
                        let src = &f.data[base..base + dst.len()];
                        for i in 0..dst.len() {
                            if src[i] > dst[i] {
                                dst[i] = src[i];
                            }
                        }
                    });
            }
            acc
        }
        "min" => {
            let mut acc = frames[0].data.clone();
            for f in &frames[1..] {
                acc.par_chunks_mut(4096 * 3)
                    .enumerate()
                    .for_each(|(ci, dst)| {
                        let base = ci * 4096 * 3;
                        let src = &f.data[base..base + dst.len()];
                        for i in 0..dst.len() {
                            if src[i] < dst[i] {
                                dst[i] = src[i];
                            }
                        }
                    });
            }
            acc
        }
        "median" => {
            let mut acc = vec![0.0_f32; len];
            let mid = n / 2;
            let even = n % 2 == 0;
            acc.par_chunks_mut(w * 3)
                .enumerate()
                .for_each(|(y, dst_row)| {
                    let row_off = y * w * 3;
                    let mut vals = vec![0.0_f32; n];
                    for i in 0..w * 3 {
                        for k in 0..n {
                            vals[k] = frames[k].data[row_off + i];
                        }
                        if even {
                            let (_, hi, _) = vals.select_nth_unstable_by(mid, |a, b| a.total_cmp(b));
                            let hi_v = *hi;
                            let lo_v = vals[..mid]
                                .iter()
                                .copied()
                                .fold(f32::NEG_INFINITY, f32::max);
                            dst_row[i] = 0.5 * (lo_v + hi_v);
                        } else {
                            let (_, med, _) =
                                vals.select_nth_unstable_by(mid, |a, b| a.total_cmp(b));
                            dst_row[i] = *med;
                        }
                    }
                });
            acc
        }
        // "mean" default: simulated ND long exposure & high-ISO denoising
        _ => {
            let mut acc = frames[0].data.clone();
            for f in &frames[1..] {
                acc.par_chunks_mut(4096 * 3)
                    .enumerate()
                    .for_each(|(ci, dst)| {
                        let base = ci * 4096 * 3;
                        let src = &f.data[base..base + dst.len()];
                        for i in 0..dst.len() {
                            dst[i] += src[i];
                        }
                    });
            }
            let inv_n = 1.0 / n as f32;
            acc.par_chunks_mut(4096 * 3).for_each(|dst| {
                for v in dst.iter_mut() {
                    *v *= inv_n;
                }
            });
            acc
        }
    };

    Ok((FloatImage { w, h, data: out_data }.to_rgb8(), shifts))
}

// ============================================================================
// Shared Burt-Adelson Multi-Scale Gaussian & Laplacian Pyramid Engine
// Powers both Mertens Exposure Fusion (HDR) and Micro Focus Stacking!
// ============================================================================

const PYR_K: [f32; 5] = [0.0625, 0.25, 0.375, 0.25, 0.0625];

fn blur_5tap_rgb(img: &FloatImage) -> FloatImage {
    let w = img.w;
    let h = img.h;
    let mut tmp = vec![0.0_f32; w * h * 3];

    // Horizontal pass
    tmp.par_chunks_mut(w * 3).enumerate().for_each(|(y, dst)| {
        let src = &img.data[y * w * 3..(y + 1) * w * 3];
        for x in 0..w {
            let mut acc = [0.0_f32; 3];
            for (ki, &kw) in PYR_K.iter().enumerate() {
                let sx = (x as isize + ki as isize - 2).clamp(0, (w - 1) as isize) as usize;
                let si = sx * 3;
                acc[0] += src[si] * kw;
                acc[1] += src[si + 1] * kw;
                acc[2] += src[si + 2] * kw;
            }
            let di = x * 3;
            dst[di] = acc[0];
            dst[di + 1] = acc[1];
            dst[di + 2] = acc[2];
        }
    });

    // Vertical pass
    let mut out = vec![0.0_f32; w * h * 3];
    out.par_chunks_mut(w * 3).enumerate().for_each(|(y, dst)| {
        let y_idx = [
            (y as isize - 2).clamp(0, (h - 1) as isize) as usize,
            (y as isize - 1).clamp(0, (h - 1) as isize) as usize,
            y,
            (y + 1).min(h - 1),
            (y + 2).min(h - 1),
        ];
        for x in 0..w {
            let mut acc = [0.0_f32; 3];
            for k in 0..5 {
                let si = (y_idx[k] * w + x) * 3;
                let kw = PYR_K[k];
                acc[0] += tmp[si] * kw;
                acc[1] += tmp[si + 1] * kw;
                acc[2] += tmp[si + 2] * kw;
            }
            let di = x * 3;
            dst[di] = acc[0];
            dst[di + 1] = acc[1];
            dst[di + 2] = acc[2];
        }
    });

    FloatImage { w, h, data: out }
}

fn downsample_rgb(img: &FloatImage) -> FloatImage {
    let blurred = blur_5tap_rgb(img);
    let nw = (img.w + 1) / 2;
    let nh = (img.h + 1) / 2;
    let mut data = vec![0.0_f32; nw * nh * 3];
    data.par_chunks_mut(nw * 3).enumerate().for_each(|(y, dst)| {
        let sy = (y * 2).min(blurred.h - 1);
        for x in 0..nw {
            let sx = (x * 2).min(blurred.w - 1);
            let si = (sy * blurred.w + sx) * 3;
            let di = x * 3;
            dst[di] = blurred.data[si];
            dst[di + 1] = blurred.data[si + 1];
            dst[di + 2] = blurred.data[si + 2];
        }
    });
    FloatImage {
        w: nw,
        h: nh,
        data,
    }
}

fn upsample_rgb(img: &FloatImage, target_w: usize, target_h: usize) -> FloatImage {
    let mut data = vec![0.0_f32; target_w * target_h * 3];
    let sx_scale = if target_w > 1 {
        (img.w - 1) as f32 / (target_w - 1) as f32
    } else {
        0.0
    };
    let sy_scale = if target_h > 1 {
        (img.h - 1) as f32 / (target_h - 1) as f32
    } else {
        0.0
    };
    data.par_chunks_mut(target_w * 3)
        .enumerate()
        .for_each(|(y, dst)| {
            let fy_pos = y as f32 * sy_scale;
            let y0 = (fy_pos.floor() as usize).min(img.h - 1);
            let y1 = (y0 + 1).min(img.h - 1);
            let fy = fy_pos - y0 as f32;
            for x in 0..target_w {
                let fx_pos = x as f32 * sx_scale;
                let x0 = (fx_pos.floor() as usize).min(img.w - 1);
                let x1 = (x0 + 1).min(img.w - 1);
                let fx = fx_pos - x0 as f32;
                let i00 = (y0 * img.w + x0) * 3;
                let i10 = (y0 * img.w + x1) * 3;
                let i01 = (y1 * img.w + x0) * 3;
                let i11 = (y1 * img.w + x1) * 3;
                let di = x * 3;
                for c in 0..3 {
                    let top = img.data[i00 + c] * (1.0 - fx) + img.data[i10 + c] * fx;
                    let bot = img.data[i01 + c] * (1.0 - fx) + img.data[i11 + c] * fx;
                    dst[di + c] = top * (1.0 - fy) + bot * fy;
                }
            }
        });
    FloatImage {
        w: target_w,
        h: target_h,
        data,
    }
}

fn blur_5tap_gray(img: &GrayImage) -> GrayImage {
    let w = img.w;
    let h = img.h;
    let mut tmp = vec![0.0_f32; w * h];
    tmp.par_chunks_mut(w).enumerate().for_each(|(y, dst)| {
        let src = &img.data[y * w..(y + 1) * w];
        for x in 0..w {
            let mut acc = 0.0_f32;
            for (ki, &kw) in PYR_K.iter().enumerate() {
                let sx = (x as isize + ki as isize - 2).clamp(0, (w - 1) as isize) as usize;
                acc += src[sx] * kw;
            }
            dst[x] = acc;
        }
    });
    let mut out = vec![0.0_f32; w * h];
    out.par_chunks_mut(w).enumerate().for_each(|(y, dst)| {
        let y_idx = [
            (y as isize - 2).clamp(0, (h - 1) as isize) as usize,
            (y as isize - 1).clamp(0, (h - 1) as isize) as usize,
            y,
            (y + 1).min(h - 1),
            (y + 2).min(h - 1),
        ];
        for x in 0..w {
            let mut acc = 0.0_f32;
            for k in 0..5 {
                acc += tmp[y_idx[k] * w + x] * PYR_K[k];
            }
            dst[x] = acc;
        }
    });
    GrayImage { w, h, data: out }
}

fn downsample_gray(img: &GrayImage) -> GrayImage {
    let blurred = blur_5tap_gray(img);
    let nw = (img.w + 1) / 2;
    let nh = (img.h + 1) / 2;
    let mut data = vec![0.0_f32; nw * nh];
    data.par_chunks_mut(nw).enumerate().for_each(|(y, dst)| {
        let sy = (y * 2).min(blurred.h - 1);
        for x in 0..nw {
            let sx = (x * 2).min(blurred.w - 1);
            dst[x] = blurred.data[sy * blurred.w + sx];
        }
    });
    GrayImage {
        w: nw,
        h: nh,
        data,
    }
}

fn pyramid_fuse(frames: &[FloatImage], weights: &[GrayImage], levels: usize) -> FloatImage {
    let base_w = frames[0].w;
    let base_h = frames[0].h;
    let mut dims = vec![(base_w, base_h)];
    for _ in 1..levels {
        let &(pw, ph) = dims.last().unwrap();
        if pw <= 16 || ph <= 16 {
            break;
        }
        dims.push(((pw + 1) / 2, (ph + 1) / 2));
    }
    let actual_levels = dims.len();

    let mut blended_pyr: Vec<FloatImage> = dims
        .iter()
        .map(|&(w, h)| FloatImage {
            w,
            h,
            data: vec![0.0_f32; w * h * 3],
        })
        .collect();

    for (frame, weight) in frames.iter().zip(weights.iter()) {
        // Build Gaussian pyramids for this frame & weight
        let mut g_img = Vec::with_capacity(actual_levels);
        let mut g_w = Vec::with_capacity(actual_levels);
        g_img.push(frame.clone());
        g_w.push(weight.clone());
        for _ in 1..actual_levels {
            g_img.push(downsample_rgb(g_img.last().unwrap()));
            g_w.push(downsample_gray(g_w.last().unwrap()));
        }

        // Accumulate weighted Laplacian levels + coarsest Gaussian residual
        for lvl in 0..actual_levels {
            let w_map = &g_w[lvl];
            let acc = &mut blended_pyr[lvl];
            if lvl + 1 == actual_levels {
                let src = &g_img[lvl];
                acc.data
                    .par_chunks_mut(acc.w * 3)
                    .enumerate()
                    .for_each(|(y, dst)| {
                        let src_row = &src.data[y * acc.w * 3..(y + 1) * acc.w * 3];
                        let w_row = &w_map.data[y * acc.w..(y + 1) * acc.w];
                        for x in 0..acc.w {
                            let wt = w_row[x];
                            let i = x * 3;
                            dst[i] += src_row[i] * wt;
                            dst[i + 1] += src_row[i + 1] * wt;
                            dst[i + 2] += src_row[i + 2] * wt;
                        }
                    });
            } else {
                let up = upsample_rgb(&g_img[lvl + 1], acc.w, acc.h);
                let src = &g_img[lvl];
                acc.data
                    .par_chunks_mut(acc.w * 3)
                    .enumerate()
                    .for_each(|(y, dst)| {
                        let src_row = &src.data[y * acc.w * 3..(y + 1) * acc.w * 3];
                        let up_row = &up.data[y * acc.w * 3..(y + 1) * acc.w * 3];
                        let w_row = &w_map.data[y * acc.w..(y + 1) * acc.w];
                        for x in 0..acc.w {
                            let wt = w_row[x];
                            let i = x * 3;
                            dst[i] += (src_row[i] - up_row[i]) * wt;
                            dst[i + 1] += (src_row[i + 1] - up_row[i + 1]) * wt;
                            dst[i + 2] += (src_row[i + 2] - up_row[i + 2]) * wt;
                        }
                    });
            }
        }
    }

    // Reconstruct from coarsest level to finest
    let mut cur = blended_pyr.pop().unwrap();
    while let Some(lap) = blended_pyr.pop() {
        let up = upsample_rgb(&cur, lap.w, lap.h);
        let mut next = vec![0.0_f32; lap.w * lap.h * 3];
        next.par_chunks_mut(lap.w * 3)
            .enumerate()
            .for_each(|(y, dst)| {
                let lr = &lap.data[y * lap.w * 3..(y + 1) * lap.w * 3];
                let ur = &up.data[y * lap.w * 3..(y + 1) * lap.w * 3];
                for i in 0..lap.w * 3 {
                    dst[i] = lr[i] + ur[i];
                }
            });
        cur = FloatImage {
            w: lap.w,
            h: lap.h,
            data: next,
        };
    }

    cur
}

fn normalize_weights(weights: &mut [GrayImage]) {
    let w = weights[0].w;
    let h = weights[0].h;
    let n = weights.len();
    let mut sums = vec![0.0_f32; w * h];
    for wt in weights.iter() {
        for i in 0..sums.len() {
            sums[i] += wt.data[i];
        }
    }
    let fallback = 1.0 / n as f32;
    for wt in weights.iter_mut() {
        wt.data.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
            let srow = &sums[y * w..(y + 1) * w];
            for x in 0..w {
                row[x] = if srow[x] > 1e-7 {
                    row[x] / srow[x]
                } else {
                    fallback
                };
            }
        });
    }
}

/// Natural Mertens Exposure Fusion HDR (highlight protection + shadow lift without halos).
pub fn fuse_hdr_mertens(
    frames_rgb: Vec<RgbImage>,
    auto_align: bool,
    strength: f32,
) -> Result<(RgbImage, Vec<(i32, i32)>), String> {
    if frames_rgb.len() < 2 {
        return Err("曝光融合 HDR 至少需要 2 张不同曝光的照片".into());
    }
    let tw = frames_rgb[0].width();
    let th = frames_rgb[0].height();
    let float_frames: Vec<FloatImage> = frames_rgb
        .into_iter()
        .map(|im| FloatImage::from_rgb8(&match_dimensions(im, tw, th)))
        .collect();

    let (frames, shifts) = if auto_align {
        align_and_crop_frames(float_frames)
    } else {
        let s = vec![(0, 0); float_frames.len()];
        (float_frames, s)
    };

    let w = frames[0].w;
    let h = frames[0].h;
    let exp_w = strength.clamp(0.4, 1.8);
    let sigma2_inv = 1.0 / (2.0 * 0.2 * 0.2);

    let mut weights: Vec<GrayImage> = frames
        .iter()
        .map(|f| {
            let gray = GrayImage::from_float_rgb(f);
            let mut wdata = vec![0.0_f32; w * h];
            wdata.par_chunks_mut(w).enumerate().for_each(|(y, dst)| {
                let ym = y.saturating_sub(1);
                let yp = (y + 1).min(h - 1);
                for x in 0..w {
                    let xm = x.saturating_sub(1);
                    let xp = (x + 1).min(w - 1);
                    let g = gray.data[y * w + x];
                    let lap = (4.0 * g
                        - gray.data[ym * w + x]
                        - gray.data[yp * w + x]
                        - gray.data[y * w + xm]
                        - gray.data[y * w + xp])
                        .abs();

                    let idx = (y * w + x) * 3;
                    let r = f.data[idx];
                    let gr = f.data[idx + 1];
                    let b = f.data[idx + 2];
                    let mean = (r + gr + b) * (1.0 / 3.0);
                    let sat = (((r - mean).powi(2) + (gr - mean).powi(2) + (b - mean).powi(2))
                        * (1.0 / 3.0))
                        .sqrt();

                    let dr = r - 0.5;
                    let dg = gr - 0.5;
                    let db = b - 0.5;
                    let well = (-(dr * dr + dg * dg + db * db) * sigma2_inv).exp();

                    dst[x] = (lap + 1e-3).powf(0.8 * exp_w)
                        * (sat + 1e-3).powf(0.75 * exp_w)
                        * (well + 1e-4)
                        + 1e-6;
                }
            });
            GrayImage { w, h, data: wdata }
        })
        .collect();

    normalize_weights(&mut weights);
    let fused = pyramid_fuse(&frames, &weights, 5);
    Ok((fused.to_rgb8(), shifts))
}

/// Macro Focus Stacking via multi-scale Laplacian sharpness energy pyramid fusion.
pub fn fuse_focus_stack(
    frames_rgb: Vec<RgbImage>,
    auto_align: bool,
    sharpness_power: f32,
) -> Result<(RgbImage, Vec<(i32, i32)>), String> {
    if frames_rgb.len() < 2 {
        return Err("景深合成至少需要 2 张不同焦平面的照片".into());
    }
    let tw = frames_rgb[0].width();
    let th = frames_rgb[0].height();
    let float_frames: Vec<FloatImage> = frames_rgb
        .into_iter()
        .map(|im| FloatImage::from_rgb8(&match_dimensions(im, tw, th)))
        .collect();

    let (frames, shifts) = if auto_align {
        align_and_crop_frames(float_frames)
    } else {
        let s = vec![(0, 0); float_frames.len()];
        (float_frames, s)
    };

    let w = frames[0].w;
    let h = frames[0].h;
    let power = (1.5 + sharpness_power.clamp(0.5, 2.5) * 2.0).clamp(2.0, 6.5);

    let mut weights: Vec<GrayImage> = frames
        .iter()
        .map(|f| {
            let gray = GrayImage::from_float_rgb(f);
            // Modified Laplacian (Nayar focus measure) — sharper & more noise-resistant than standard Laplacian
            let mut energy = vec![0.0_f32; w * h];
            energy.par_chunks_mut(w).enumerate().for_each(|(y, dst)| {
                let ym = y.saturating_sub(1);
                let yp = (y + 1).min(h - 1);
                for x in 0..w {
                    let xm = x.saturating_sub(1);
                    let xp = (x + 1).min(w - 1);
                    let c = gray.data[y * w + x];
                    let lx = (2.0 * c - gray.data[y * w + xm] - gray.data[y * w + xp]).abs();
                    let ly = (2.0 * c - gray.data[ym * w + x] - gray.data[yp * w + x]).abs();
                    dst[x] = lx + ly;
                }
            });
            // Smooth local focus measure with two 5-tap passes so focus regions are cohesive
            let smoothed = blur_5tap_gray(&blur_5tap_gray(&GrayImage {
                w,
                h,
                data: energy,
            }));
            let powered: Vec<f32> = smoothed
                .data
                .par_iter()
                .map(|&v| (v + 1e-4).powf(power))
                .collect();
            GrayImage {
                w,
                h,
                data: powered,
            }
        })
        .collect();

    normalize_weights(&mut weights);
    let fused = pyramid_fuse(&frames, &weights, 5);
    Ok((fused.to_rgb8(), shifts))
}

/// Runs any multi-frame creative tool (`doubleExposure`, `stack`, `hdr`, `focusStack`)
/// at preview or full resolution.
pub fn execute_creative_pipeline(
    req: &CreativeRequest,
    assets: &[MediaAsset],
    cache: &ImageCache,
    preview_max_edge: Option<u32>,
) -> Result<(RgbImage, Vec<(i32, i32)>), String> {
    if assets.is_empty() {
        return Err("没有有效的输入照片".into());
    }
    let io = Request::new(Priority::Interactive, &|| false);

    match req.tool.as_str() {
        "doubleExposure" => {
            if assets.len() < 2 {
                return Err("多重曝光需要选择 2 张照片".into());
            }
            let base = load_frame(&assets[0], cache, preview_max_edge, &io)?;
            let over = load_frame(&assets[1], cache, preview_max_edge, &io)?;
            let out = blend_double_exposure(
                &base,
                &over,
                &req.blend_mode,
                req.weight,
                req.offset_x,
                req.offset_y,
                req.scale,
                req.flip_x,
            );
            Ok((out, vec![(0, 0), (0, 0)]))
        }
        "stack" => {
            if assets.len() < 2 {
                return Err("多张堆栈至少需要 2 张照片".into());
            }
            let mut frames = Vec::with_capacity(assets.len());
            for a in assets.iter().take(30) {
                frames.push(load_frame(a, cache, preview_max_edge, &io)?);
            }
            stack_frames(frames, &req.blend_mode, req.auto_align)
        }
        "hdr" => {
            if assets.len() < 2 {
                return Err("曝光融合 HDR 至少需要 2 张照片".into());
            }
            let mut frames = Vec::with_capacity(assets.len());
            for a in assets.iter().take(9) {
                frames.push(load_frame(a, cache, preview_max_edge, &io)?);
            }
            fuse_hdr_mertens(frames, req.auto_align, req.strength)
        }
        "focusStack" => {
            if assets.len() < 2 {
                return Err("微距景深合成至少需要 2 张照片".into());
            }
            let mut frames = Vec::with_capacity(assets.len());
            for a in assets.iter().take(24) {
                frames.push(load_frame(a, cache, preview_max_edge, &io)?);
            }
            fuse_focus_stack(frames, req.auto_align, req.strength)
        }
        other => Err(format!("不支持的创意工坊模式: {other}")),
    }
}

pub fn generate_creative_preview(
    req: &CreativeRequest,
    assets: &[MediaAsset],
    cache: &ImageCache,
) -> Result<CreativePreviewResult, String> {
    let start = Instant::now();
    let (img, shifts) = execute_creative_pipeline(req, assets, cache, Some(1200))?;
    let (w, h) = (img.width(), img.height());
    let jpeg = encode_jpeg(&DynamicImage::ImageRgb8(img), 86)?;
    let data_url = format!("data:image/jpeg;base64,{}", encode_base64(&jpeg));
    Ok(CreativePreviewResult {
        data_url,
        width: w,
        height: h,
        elapsed_ms: start.elapsed().as_millis() as u64,
        aligned_shifts: shifts,
    })
}

pub fn creative_mode_key(tool: &str, blend_mode: &str) -> String {
    match tool {
        "doubleExposure" => "doubleExposure".into(),
        "stack" => match blend_mode {
            "max" => "stackMax".into(),
            "median" => "stackMedian".into(),
            "min" => "stackMin".into(),
            _ => "stackMean".into(),
        },
        "hdr" => "hdrFusion".into(),
        "focusStack" => "focusStack".into(),
        "exifFrame" => "exifFrame".into(),
        other => other.to_string(),
    }
}

pub fn creative_filename_prefix(mode_key: &str) -> &'static str {
    match mode_key {
        "doubleExposure" => "Koma_重曝",
        "stackMean" => "Koma_慢门堆栈",
        "stackMax" => "Koma_星轨叠加",
        "stackMedian" => "Koma_去路人",
        "stackMin" => "Koma_暗部堆栈",
        "hdrFusion" => "Koma_HDR融合",
        "focusStack" => "Koma_景深合成",
        "exifFrame" => "Koma_相框",
        _ => "Koma_合成",
    }
}

pub fn save_creative_jpeg_to_disk(
    jpeg_bytes: Vec<u8>,
    primary_asset: Option<&MediaAsset>,
    output_dir: &Path,
    mode_key: &str,
    source_root: &str,
    source_stems: &[String],
    db: &Database,
) -> Result<(MediaAsset, PathBuf), String> {
    fs::create_dir_all(output_dir)
        .map_err(|e| format!("无法创建输出目录 {}: {e}", output_dir.display()))?;

    let io = Request::new(Priority::Interactive, &|| false);
    let final_bytes = match primary_asset {
        Some(asset) => inject_source_metadata(asset, jpeg_bytes, &io),
        None => jpeg_bytes,
    };

    let prefix = creative_filename_prefix(mode_key);
    let stem_hint = source_stems
        .first()
        .map(|s| sanitize_stem(s))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Photo".to_string());
    let stamp = Local::now().format("%Y%m%d_%H%M%S").to_string();
    let count_tag = if source_stems.len() >= 2 {
        format!("_{}张", source_stems.len())
    } else {
        String::new()
    };

    let mut file_name = format!("{prefix}_{stem_hint}{count_tag}_{stamp}.jpg");
    let mut dst_path = output_dir.join(&file_name);
    let mut seq = 1u32;
    while dst_path.exists() {
        file_name = format!("{prefix}_{stem_hint}{count_tag}_{stamp}_{seq}.jpg");
        dst_path = output_dir.join(&file_name);
        seq += 1;
    }

    fs::write(&dst_path, &final_bytes)
        .map_err(|e| format!("写入合成作品失败 {}: {e}", dst_path.display()))?;

    let now_ts = Utc::now().timestamp();
    let id_hash = blake3::hash(dst_path.to_string_lossy().as_bytes()).to_hex();
    let id = format!("cr_{}", &id_hash[..20]);
    let rec = CreativeOutputRecord {
        id: id.clone(),
        output_path: dst_path.to_string_lossy().to_string(),
        mode: mode_key.to_string(),
        source_root: source_root.to_string(),
        source_stems: source_stems.join(", "),
        created_at: now_ts,
    };
    db.insert_creative_output(&rec)?;

    let asset = build_creative_media_asset(&rec, primary_asset.map(|a| &a.exif), db)
        .ok_or_else(|| "已写入文件，但构建作品索引失败".to_string())?;
    Ok((asset, dst_path))
}

pub fn build_creative_media_asset(
    rec: &CreativeOutputRecord,
    fallback_exif: Option<&ExifSummary>,
    db: &Database,
) -> Option<MediaAsset> {
    let path = Path::new(&rec.output_path);
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() {
        return None;
    }
    let size = meta.len();
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| rec.id.clone());
    let folder = path
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    let (width, height) = image::ImageReader::open(path)
        .ok()
        .and_then(|mut r| {
            r.set_format(ImageFormat::Jpeg);
            r.into_dimensions().ok()
        })
        .map(|(w, h)| (Some(w), Some(h)))
        .unwrap_or((None, None));

    let dt = DateTime::from_timestamp(rec.created_at, 0)
        .map(|u| u.with_timezone(&Local))
        .unwrap_or_else(Local::now);
    let captured_at = dt.format("%Y-%m-%dT%H:%M:%S").to_string();
    let date_group = dt.format("%Y-%m-%d").to_string();

    let fp_input = format!("CREATIVE|{}|{}", rec.output_path.to_ascii_lowercase(), size);
    let fingerprint = blake3::hash(fp_input.as_bytes()).to_hex()[..24].to_string();

    let mut exif = fallback_exif.cloned().unwrap_or_default();
    exif.orientation = 1;
    if width.is_some() {
        exif.width = width;
        exif.height = height;
    }

    let mut flag = PickFlag::None;
    let mut rating = 0u8;
    let mut edit_recipe = None;
    let mut exported_before = false;
    if let Ok((states, exported)) = db.load_asset_states(std::slice::from_ref(&fingerprint)) {
        if let Some(st) = states.get(&fingerprint) {
            flag = st.flag;
            rating = st.rating;
            edit_recipe = st.edit_recipe.clone();
        }
        if exported.contains(&fingerprint) {
            exported_before = true;
        }
    }

    Some(MediaAsset {
        id: rec.id.clone(),
        fingerprint,
        stem,
        folder,
        kind: AssetKind::JpgOnly,
        raw_path: None,
        jpg_path: Some(rec.output_path.clone()),
        hif_path: None,
        video_path: None,
        sidecar_xml: None,
        raw_size_bytes: 0,
        jpg_size_bytes: size,
        total_size_bytes: size,
        captured_at,
        date_group,
        exif,
        flag,
        rating,
        edit_recipe,
        exported_before,
        is_creative: true,
        creative_mode: Some(rec.mode.clone()),
    })
}

fn sanitize_stem(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
        .take(24)
        .collect()
}

pub fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

pub fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if cleaned.len() % 4 != 0 {
        return Err("无效的 Base64 图像数据".into());
    }
    let val = |b: u8| -> Result<u8, String> {
        match b {
            b'A'..=b'Z' => Ok(b - b'A'),
            b'a'..=b'z' => Ok(b - b'a' + 26),
            b'0'..=b'9' => Ok(b - b'0' + 52),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err("Base64 字符非法".into()),
        }
    };
    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    for chunk in cleaned.chunks_exact(4) {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = val(chunk[2])?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3])?;
                out.push((c << 6) | d);
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    fn solid_rgb(w: u32, h: u32, px: [u8; 3]) -> RgbImage {
        RgbImage::from_pixel(w, h, Rgb(px))
    }

    #[test]
    fn double_exposure_modes_match_optical_formulas() {
        let a = solid_rgb(32, 32, [100, 50, 200]);
        let b = solid_rgb(32, 32, [200, 100, 50]);

        let avg = blend_double_exposure(&a, &b, "average", 0.5, 0.0, 0.0, 1.0, false);
        assert_eq!(avg.get_pixel(16, 16).0, [150, 75, 125]);

        let add = blend_double_exposure(&a, &b, "additive", 1.0, 0.0, 0.0, 1.0, false);
        assert_eq!(add.get_pixel(16, 16).0, [255, 150, 250]);

        let light = blend_double_exposure(&a, &b, "lighten", 1.0, 0.0, 0.0, 1.0, false);
        assert_eq!(light.get_pixel(16, 16).0, [200, 100, 200]);

        let dark = blend_double_exposure(&a, &b, "darken", 1.0, 0.0, 0.0, 1.0, false);
        assert_eq!(dark.get_pixel(16, 16).0, [100, 50, 50]);

        let scr = blend_double_exposure(&a, &b, "screen", 1.0, 0.0, 0.0, 1.0, false);
        // 1 - (1 - 100/255)*(1 - 200/255) = 0.8689 -> ~222
        assert!((scr.get_pixel(16, 16).0[0] as i32 - 222).abs() <= 2);
    }

    #[test]
    fn stack_modes_mean_max_min_and_median_tourist_removal() {
        let f1 = solid_rgb(24, 24, [40, 40, 40]);
        let mut f2 = solid_rgb(24, 24, [40, 40, 40]);
        let f3 = solid_rgb(24, 24, [40, 40, 40]);
        // Single-frame "tourist" outlier at center of f2
        f2.put_pixel(12, 12, Rgb([250, 250, 250]));

        let (med, _) = stack_frames(vec![f1.clone(), f2.clone(), f3.clone()], "median", false).unwrap();
        assert_eq!(med.get_pixel(12, 12).0, [40, 40, 40]);

        let (mx, _) = stack_frames(vec![f1.clone(), f2.clone(), f3.clone()], "max", false).unwrap();
        assert_eq!(mx.get_pixel(12, 12).0, [250, 250, 250]);

        let (mn, _) = stack_frames(vec![f1.clone(), f2.clone(), f3.clone()], "min", false).unwrap();
        assert_eq!(mn.get_pixel(12, 12).0, [40, 40, 40]);

        let (mean, _) = stack_frames(vec![f1, f2, f3], "mean", false).unwrap();
        // (40 + 250 + 40) / 3 = 110
        assert_eq!(mean.get_pixel(12, 12).0, [110, 110, 110]);
    }

    #[test]
    fn translation_alignment_recovers_handheld_shift() {
        let w = 160u32;
        let h = 120u32;
        let make = |sx: i32, sy: i32| {
            let mut img = RgbImage::new(w, h);
            for y in 0..h {
                for x in 0..w {
                    let gx = x as i32 - sx;
                    let gy = y as i32 - sy;
                    // Smooth textured feature pattern in center
                    let v = if (gx - 80).abs() < 26 && (gy - 60).abs() < 20 {
                        let pat = ((gx * 7 + gy * 11).rem_euclid(180) + 50) as u8;
                        pat
                    } else {
                        25
                    };
                    img.put_pixel(x, y, Rgb([v, v, v]));
                }
            }
            img
        };
        let r = make(0, 0);
        // Feature moved by (+6, -4) in target -> target(x+6, y-4) == ref(x, y)
        let t = make(6, -4);
        let (dx, dy) = estimate_translation(&r, &t);
        assert!((dx - 6).abs() <= 1, "expected dx≈6, got {dx}");
        assert!((dy + 4).abs() <= 1, "expected dy≈-4, got {dy}");
    }

    #[test]
    fn alignment_handles_large_telephoto_moon_drift_on_dark_sky() {
        let w = 240u32;
        let h = 160u32;
        let make_moon = |cx: i32, cy: i32| {
            let mut img = RgbImage::from_pixel(w, h, Rgb([4, 5, 8]));
            for y in 0..h as i32 {
                for x in 0..w as i32 {
                    let dx = x - cx;
                    let dy = y - cy;
                    let r2 = dx * dx + dy * dy;
                    if r2 <= 18 * 18 {
                        // Textured lunar disc with craters
                        let crater = if (dx + 5).pow(2) + (dy - 4).pow(2) < 25 {
                            -45
                        } else if (dx - 6).pow(2) + (dy + 3).pow(2) < 16 {
                            -35
                        } else {
                            0
                        };
                        let lum = (210 + crater - (r2 / 9)).clamp(60, 245) as u8;
                        img.put_pixel(x as u32, y as u32, Rgb([lum, lum.saturating_sub(4), lum.saturating_sub(12)]));
                    }
                }
            }
            img
        };

        // Frame 0: moon at (130, 80); Frame 1: drifted (-46, +30) (~20% of frame!)
        let f0 = make_moon(130, 80);
        let f1 = make_moon(84, 110);
        let (dx, dy) = estimate_translation(&f0, &f1);
        assert!((dx + 46).abs() <= 1, "expected dx≈-46, got {dx}");
        assert!((dy - 30).abs() <= 1, "expected dy≈+30, got {dy}");

        // Stacked mean should align both moons cleanly (no ghost moon at old position)
        let (stacked, shifts) = stack_frames(vec![f0, f1], "mean", true).unwrap();
        assert!((shifts[1].0 + 46).abs() <= 1);
        assert!(stacked.width() >= 180 && stacked.height() >= 120);
    }

    #[test]
    fn alignment_is_invariant_to_hdr_exposure_brackets() {
        let w = 180u32;
        let h = 120u32;
        let make_scene = |sx: i32, sy: i32, gain: f32| {
            let mut img = RgbImage::new(w, h);
            for y in 0..h as i32 {
                for x in 0..w as i32 {
                    let gx = x - sx;
                    let gy = y - sy;
                    let base = if (gx - 90).abs() < 34 && (gy - 60).abs() < 24 {
                        ((gx * 5 + gy * 9).rem_euclid(110) + 60) as f32
                    } else {
                        20.0
                    };
                    let v = (base * gain).clamp(0.0, 255.0) as u8;
                    img.put_pixel(x as u32, y as u32, Rgb([v, v, v]));
                }
            }
            img
        };
        let dark = make_scene(0, 0, 0.45);
        let bright_shifted = make_scene(24, -16, 1.55);
        let (dx, dy) = estimate_translation(&dark, &bright_shifted);
        assert!((dx - 24).abs() <= 1, "expected dx≈24, got {dx}");
        assert!((dy + 16).abs() <= 1, "expected dy≈-16, got {dy}");
    }

    #[test]
    fn hdr_exposure_fusion_retains_both_highlights_and_shadows() {
        let w = 64u32;
        let h = 64u32;
        // Dark exposure: bright sky (right half) is well-exposed (130), shadow (left) is crushed (10)
        let mut dark = RgbImage::new(w, h);
        // Bright exposure: shadow (left half) is well-exposed (135), sky (right) is blown (252)
        let mut bright = RgbImage::new(w, h);
        for y in 0..h {
            for x in 0..w {
                if x < w / 2 {
                    dark.put_pixel(x, y, Rgb([10, 12, 14]));
                    bright.put_pixel(x, y, Rgb([135, 130, 120]));
                } else {
                    dark.put_pixel(x, y, Rgb([125, 135, 150]));
                    bright.put_pixel(x, y, Rgb([252, 252, 252]));
                }
            }
        }
        let (fused, _) = fuse_hdr_mertens(vec![dark, bright], false, 1.0).unwrap();
        let left_lum = fused.get_pixel(12, 32).0[0];
        let right_lum = fused.get_pixel(52, 32).0[0];
        assert!(left_lum > 80, "shadows should be lifted, got {left_lum}");
        assert!(right_lum < 190, "highlights should be recovered, got {right_lum}");
    }

    #[test]
    fn focus_stack_keeps_sharp_detail_from_both_planes() {
        let w = 64u32;
        let h = 64u32;
        let mut near_sharp = RgbImage::new(w, h);
        let mut far_sharp = RgbImage::new(w, h);
        for y in 0..h {
            for x in 0..w {
                let checker = if ((x / 2) + (y / 2)) % 2 == 0 { 220 } else { 40 };
                if x < w / 2 {
                    near_sharp.put_pixel(x, y, Rgb([checker, checker, checker]));
                    far_sharp.put_pixel(x, y, Rgb([130, 130, 130])); // blurred left
                } else {
                    near_sharp.put_pixel(x, y, Rgb([130, 130, 130])); // blurred right
                    far_sharp.put_pixel(x, y, Rgb([checker, checker, checker]));
                }
            }
        }
        let (fused, _) = fuse_focus_stack(vec![near_sharp, far_sharp], false, 1.2).unwrap();
        // Both halves should preserve strong checkerboard contrast
        let left_diff = (fused.get_pixel(8, 32).0[0] as i32 - fused.get_pixel(10, 32).0[0] as i32).abs();
        let right_diff = (fused.get_pixel(48, 32).0[0] as i32 - fused.get_pixel(50, 32).0[0] as i32).abs();
        assert!(left_diff > 90, "left sharp plane lost: diff={left_diff}");
        assert!(right_diff > 90, "right sharp plane lost: diff={right_diff}");
    }

    #[test]
    fn base64_roundtrip_works() {
        let sample = b"Koma Creative Studio JPEG Bytes \x00\xff\x7f\x80";
        let enc = encode_base64(sample);
        let dec = decode_base64(&enc).unwrap();
        assert_eq!(dec, sample);
    }
}
