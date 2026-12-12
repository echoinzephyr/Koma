use super::{
    assets::Body,
    document::{Document, Rect, Template},
    labels::Labels,
    layout::{layout, Layout},
    text::{blend, dot, hex},
    CameraModelSpec,
};
use crate::models::{ExifFrameFormat, MediaAsset};
use fast_image_resize::{FilterType, ResizeAlg, ResizeOptions, Resizer};
use image::{DynamicImage, RgbImage};
use rayon::prelude::*;
use std::io::Cursor;

pub fn resize_crop(
    src: &RgbImage,
    rect: Rect,
    w: u32,
    h: u32,
    fast: bool,
) -> Result<RgbImage, String> {
    resize_band(src, rect, w.max(1), h.max(1), fast, 0, h.max(1))
}

fn resize_band(
    src: &RgbImage,
    rect: Rect,
    w: u32,
    h: u32,
    fast: bool,
    first: u32,
    rows: u32,
) -> Result<RgbImage, String> {
    let mut result = RgbImage::new(w, rows);
    let x = rect.x.max(0.) as f64;
    let y = rect.y.max(0.) as f64;
    // Sample from the entire source so Lanczos can reach across strip boundaries.
    let height = (rect.h as f64).min(src.height() as f64 - y);
    let top = y + height * first as f64 / h as f64;
    let opts = ResizeOptions::new()
        .crop(
            x,
            top,
            (rect.w as f64).min(src.width() as f64 - x),
            (height * rows as f64 / h as f64).min(src.height() as f64 - top),
        )
        .resize_alg(ResizeAlg::Convolution(if fast {
            FilterType::Bilinear
        } else {
            FilterType::Lanczos3
        }));
    Resizer::new()
        .resize(src, &mut result, &opts)
        .map_err(|e| e.to_string())?;
    Ok(result)
}

#[test]
fn lanczos_strips_match_whole_crop() {
    let src = RgbImage::from_fn(507, 419, |x, y| {
        image::Rgb([x as u8, y as u8, (x * y) as u8])
    });
    let crop = Rect::new(2.4, 3.3, 491.5, 413.2);
    for (w, h) in [(375, 251), (680, 568)] {
        let full = resize_crop(&src, crop, w, h, false).unwrap();
        for first in (0..h).step_by(79) {
            let rows = (h - first).min(79);
            let strip = resize_band(&src, crop, w, h, false, first, rows).unwrap();
            let mut max = 0;
            let mut sum = 0u64;
            for (x, y, pixel) in strip.enumerate_pixels() {
                let expected = full.get_pixel(x, first + y);
                for (v, b) in pixel.0.iter().zip(expected.0) {
                    let diff = v.abs_diff(b);
                    max = max.max(diff);
                    sum += u64::from(diff);
                }
            }
            let avg = sum as f64 / (rows * w * 3) as f64;
            // SIMD coefficient quantization can differ between passes.
            assert!(
                max <= 2 && avg < 0.02,
                "{w}x{h} at {first} max {max} avg {avg}"
            );
        }
    }
}

fn background(img: &mut RgbImage, d: &Document) {
    let mut seed = 133791u32;
    let base = hex(&d.canvas_bg);
    let grain = 28. / 255. * (d.paper_grain * 0.0055).min(0.65);
    let tile: Vec<_> = (0..160 * 160)
        .map(|_| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            let v = (seed >> 24) as f32;
            base.map(|c| (c as f32 + (v - c as f32) * grain).round() as u8)
        })
        .collect();
    let stride = img.width() as usize * 3;
    img.as_mut()
        .par_chunks_mut(stride)
        .enumerate()
        .for_each(|(y, row)| {
            let start = y % 160 * 160;
            for (x, p) in row.chunks_exact_mut(3).enumerate() {
                p.copy_from_slice(&tile[start + x % 160]);
            }
        })
}

pub fn draw_photo(
    out: &mut RgbImage,
    photo: &RgbImage,
    area: Rect,
    d: &Document,
    fast: bool,
    light: bool,
) -> Result<(), String> {
    paint_photo(out, Some(photo), area, d, fast, light, true)
}

fn paint_photo(
    out: &mut RgbImage,
    photo: Option<&RgbImage>,
    area: Rect,
    d: &Document,
    fast: bool,
    light: bool,
    shadow: bool,
) -> Result<(), String> {
    let full = d.photo_fit == "contain";
    let x = area.x.round() as i32;
    let y = area.y.round() as i32;
    let w = ((area.x + area.w).round() as i32 - x).max(1);
    let h = ((area.y + area.h).round() as i32 - y).max(1);
    let crop = photo.map(|photo| {
        if full {
            Rect::new(0., 0., photo.width() as f32, photo.height() as f32)
        } else {
            area.crop(photo.dimensions(), d)
        }
    });
    let spread = d.template_id == Template::EditorialSpread;
    let radius = if full || spread {
        0.
    } else {
        (d.photo_radius * 0.0008 * out.width().min(out.height()) as f32)
            .round()
            .min(w.min(h) as f32 * 0.5)
    };
    let strength = if spread || !shadow {
        0.
    } else {
        d.photo_shadow
    };
    let alpha = strength * 0.01 * if light { 0.24 } else { 0.45 };
    let small = w.min(h) as f32;
    let sigma = (small * 0.03 * strength / 40.).max(4.);
    let shift = (small * 0.018 * strength / 40.).max(3.);
    let extent = if strength > 0. {
        (3. * sigma + shift).ceil() as i32
    } else {
        0
    };
    let lo = (x - extent).max(0);
    let hi = (x + w + extent).min(out.width() as i32);
    let stride = out.width() as usize * 3;
    let edge = (small * 0.0014).max(1.);
    // Bound the intermediate scaled image to ~12 MiB. Keep global coordinates
    // for corner masks and shadows, including the two outermost strips.
    let rows = (4_194_304 / w).max(1);
    for first in (0..h).step_by(rows as usize) {
        let end = (first + rows).min(h);
        let sy0 = if d.photo_flip_v { h - end } else { first };
        let scaled = photo
            .zip(crop)
            .map(|(src, crop)| {
                resize_band(
                    src,
                    crop,
                    w as u32,
                    h as u32,
                    fast,
                    sy0 as u32,
                    (end - first) as u32,
                )
            })
            .transpose()?;
        let clip = |v: i32| v.clamp(0, out.height() as i32) as usize;
        let start = clip(y + first - if first == 0 { extent } else { 0 });
        let stop = clip(y + end + if end == h { extent } else { 0 });
        out.as_mut()[start * stride..stop * stride]
            .par_chunks_mut(stride)
            .enumerate()
            .for_each(|(oy, row)| {
                let iy = (oy + start) as i32 - y;
                if iy < -extent || iy >= h + extent {
                    return;
                }
                let dy = (iy as f32 + 0.5 - h as f32 * 0.5).abs() - h as f32 * 0.5;
                for ox in lo..hi {
                    let ix = ox - x;
                    let dx = (ix as f32 + 0.5 - w as f32 * 0.5).abs() - w as f32 * 0.5;
                    let off = ox as usize * 3;
                    let dst = &mut row[off..off + 3];
                    if ix >= 0 && ix < w && iy >= 0 && iy < h {
                        let a = (dx + radius).max(0.);
                        let b = (dy + radius).max(0.);
                        let dist = if a > 0. && b > 0. {
                            (a * a + b * b).sqrt() - radius
                        } else {
                            dx.max(dy)
                        };
                        if dist < 0.5 {
                            let Some(scaled) = &scaled else { continue };
                            let sx = if d.photo_flip_h { w - 1 - ix } else { ix };
                            let sy = if d.photo_flip_v { h - 1 - iy } else { iy };
                            let color = scaled.get_pixel(sx as u32, (sy - sy0) as u32).0;
                            if dist < -0.5 {
                                dst.copy_from_slice(&color)
                            } else {
                                blend(dst, color, ((0.5 - dist) * 255.) as u8)
                            }
                            if dist > -edge * 0.5 {
                                blend(
                                    dst,
                                    if light { [0; 3] } else { [255; 3] },
                                    if light { 15 } else { 20 },
                                )
                            }
                            continue;
                        }
                    }
                    if alpha > 0. {
                        let yd = (iy as f32 + 0.5 - shift - h as f32 * 0.5).abs() - h as f32 * 0.5;
                        let k = (dx.max(0.).powi(2) + yd.max(0.).powi(2)) / (2. * sigma * sigma);
                        blend(dst, [0; 3], (128. * alpha * (-k).exp()) as u8)
                    }
                }
            });
    }
    Ok(())
}

// A single preview keeps the immutable paper, shadow and resampled camera.
// Crop changes only affect the main photo and LCD. Text glyphs live in the bounded Swash cache.
pub struct Layers {
    key: Document,
    edge: u32,
    paper: RgbImage,
    body: Option<Body>,
}

pub struct Scene<'a> {
    pub document: &'a Document,
    pub asset: &'a MediaAsset,
    pub source: &'a RgbImage,
    pub camera: Option<&'a CameraModelSpec>,
    pub body: Option<&'a Body>,
    pub palette: &'a [String],
}
impl Scene<'_> {
    pub fn render(&self, edge: u32, fast: bool) -> Result<(RgbImage, Layout), String> {
        self.compose(edge, fast, None)
    }
    pub fn compose(
        &self,
        edge: u32,
        fast: bool,
        layers: Option<&mut Option<Layers>>,
    ) -> Result<(RgbImage, Layout), String> {
        let d = self.document;
        d.validate()?;
        if !(320..=4800).contains(&edge) {
            return Err("画布长边超出范围".into());
        }
        let aspect = self
            .body
            .map_or_else(|| self.camera.map_or(1.5, |c| c.aspect_ratio), |b| b.aspect);
        let mut plan = layout(d, self.source.dimensions(), aspect, edge);
        if self.camera.is_none() {
            plan.camera = None;
        }
        let labels = Labels::new(self.asset, d, self.camera);
        #[cfg(windows)]
        if layers.is_none() && !fast && edge >= 2048 {
            if let Some(mut out) = super::gpu::base(self, &plan, labels.light) {
                self.finish(&mut out, &plan, self.body, &labels)?;
                return Ok((out, plan));
            }
        }
        let (mut out, body) = if let Some(cache) = layers {
            let key = Document {
                photo_offset_x: 0.,
                photo_offset_y: 0.,
                photo_zoom: 1.,
                photo_flip_h: false,
                photo_flip_v: false,
                ..d.clone()
            };
            if cache
                .as_ref()
                .is_none_or(|c| c.key != key || c.edge != edge)
            {
                let mut paper = RgbImage::new(plan.width, plan.height);
                background(&mut paper, d);
                paint_photo(&mut paper, None, plan.photo, d, fast, labels.light, true)?;
                let body = if let (Some(r), Some(body)) = (plan.camera, self.body) {
                    Some(Body {
                        image: super::screen::scale_body(&body.image, r)?,
                        aspect: body.aspect,
                        bundled: body.bundled,
                        quad: body.quad,
                    })
                } else {
                    None
                };
                *cache = Some(Layers {
                    key,
                    edge,
                    paper,
                    body,
                })
            }
            let cached = cache.as_ref().unwrap();
            let mut out = cached.paper.clone();
            paint_photo(
                &mut out,
                Some(self.source),
                plan.photo,
                d,
                fast,
                labels.light,
                false,
            )?;
            (out, cached.body.as_ref())
        } else {
            let mut out = RgbImage::new(plan.width, plan.height);
            background(&mut out, d);
            draw_photo(&mut out, self.source, plan.photo, d, fast, labels.light)?;
            (out, self.body)
        };
        self.finish(&mut out, &plan, body, &labels)?;
        Ok((out, plan))
    }
    pub(super) fn finish(
        &self,
        out: &mut RgbImage,
        plan: &Layout,
        body: Option<&Body>,
        labels: &Labels,
    ) -> Result<(), String> {
        let d = self.document;
        if let Some(r) = plan.rule {
            for x in 0..r.w.round() as i32 {
                for y in 0..r.h.round() as i32 {
                    dot(
                        out,
                        r.x.round() as i32 + x,
                        r.y.round() as i32 + y,
                        if labels.light { [24, 25, 29] } else { [255; 3] },
                        32,
                    );
                }
            }
        }
        if let Some(fold) = plan.fold {
            for x in -16i32..18 {
                let a = 41. - (x - 1).abs() as f32 * 41. / 17.;
                for y in 0..out.height() as i32 {
                    dot(out, fold as i32 + x, y, [0; 3], a as u8)
                }
            }
        }
        if let (Some(r), Some(c)) = (plan.camera, self.camera) {
            super::screen::draw(out, r, self.source, d, c, body, &labels.hud)?;
        }
        labels.draw(out, d, &plan.items, self.palette);
        Ok(())
    }
}

pub fn encode(img: RgbImage, format: ExifFrameFormat, quality: u8) -> Result<Vec<u8>, String> {
    let q = quality.clamp(50, 100);
    match format {
        ExifFrameFormat::Jpg => {
            let mut bytes = Vec::new();
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, q)
                .encode(
                    img.as_raw(),
                    img.width(),
                    img.height(),
                    image::ExtendedColorType::Rgb8,
                )
                .map_err(|e| e.to_string())?;
            Ok(bytes)
        }
        ExifFrameFormat::Png => {
            let mut buf = Cursor::new(Vec::new());
            DynamicImage::ImageRgb8(img)
                .write_to(&mut buf, image::ImageFormat::Png)
                .map_err(|e| e.to_string())?;
            Ok(buf.into_inner())
        }
        ExifFrameFormat::Webp => webp::Encoder::from_rgb(img.as_raw(), img.width(), img.height())
            .encode_simple(false, q as f32)
            .map(|v| v.to_vec())
            .map_err(|e| format!("WebP 编码失败 {e:?}")),
    }
}
