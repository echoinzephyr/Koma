//! Independent EXIF frames share working pixels, typography, codecs and output protection.
use super::{
    document::{Document, Rect},
    layout::Align,
    preview::packet,
    render::{draw_photo, encode, resize_crop},
    source,
    text::Font,
    *,
};
use crate::{
    commands::{copy_frame_path, finish_frame_save, AppState},
    io_scheduler::Priority,
    models::ExifFrameSaveResult,
};
use image::{Rgb, RgbImage};
use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Instant,
};
use tauri::State;

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Style {
    GalleryWhite,
    DarkroomBlack,
    Polaroid,
    BlurBackdrop,
}
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Padding {
    Compact,
    Standard,
    Wide,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    style: Style,
    padding: Padding,
    max_long_edge: Option<u32>,
    inset: f64,
    caption_scale: f32,
    caption_offset: f32,
    show_camera: bool,
    show_lens: bool,
    show_date: bool,
    show_params: bool,
    custom_text: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Save {
    output_format: ExifFrameFormat,
    quality: u8,
    copy_to_clipboard: bool,
    output_dir_override: Option<String>,
    include_source_metadata: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Dimensions {
    photo_w: u32,
    photo_h: u32,
    pad: u32,
    bottom: u32,
    total_w: u32,
    total_h: u32,
}
impl Options {
    fn layout(&self, (w, h): (u32, u32)) -> Result<Dimensions, String> {
        if self.custom_text.len() > 4096
            || !(0.5..=2.).contains(&self.inset)
            || !(0.6..=1.8).contains(&self.caption_scale)
            || !(-0.25..=0.25).contains(&self.caption_offset)
            || self
                .max_long_edge
                .is_some_and(|e| !(640..=12000).contains(&e))
        {
            return Err("相框参数超出范围".into());
        }
        let edge = self.max_long_edge.unwrap_or(u32::MAX);
        let mult = match self.padding {
            Padding::Compact => 0.042,
            Padding::Standard => 0.06,
            Padding::Wide => 0.085,
        };
        let size = |s: f64| {
            let photo_w = (w as f64 * s).round().max(1.) as u32;
            let photo_h = (h as f64 * s).round().max(1.) as u32;
            let short = photo_w.min(photo_h) as f64;
            let pad = (short * mult * self.inset).round().max(18.) as u32;
            let (a, b) = if self.style == Style::Polaroid {
                (0.2, 2.9)
            } else {
                (0.145, 2.2)
            };
            let bottom = (short * a).max(pad as f64 * b).round() as u32;
            Dimensions {
                photo_w,
                photo_h,
                pad,
                bottom,
                total_w: photo_w + 2 * pad,
                total_h: photo_h + pad + bottom,
            }
        };
        let fits = |r: &Dimensions| r.total_w.max(r.total_h) <= edge;
        if fits(&size(1.)) {
            return Ok(size(1.));
        }
        let (mut lo, mut hi) = (0., 1.);
        for _ in 0..24 {
            let t = (lo + hi) * 0.5;
            if fits(&size(t)) {
                lo = t
            } else {
                hi = t
            }
        }
        Ok(size(lo))
    }

    fn render(
        &self,
        a: &MediaAsset,
        src: &RgbImage,
        info: &Dimensions,
        preview: bool,
    ) -> Result<(RgbImage, bool), String> {
        let scale = if preview {
            (1400. / info.total_w.max(info.total_h) as f32).min(1.)
        } else {
            1.
        };
        let px = |n: u32| (n as f32 * scale).round().max(1.) as u32;
        let (w, h) = (px(info.total_w), px(info.total_h));
        if w as u64 * h as u64 > 150_000_000 {
            return Err("相框超过内存预算，请减小长边".into());
        }
        let (x, y) = (px(info.pad) as f32, px(info.pad) as f32);
        let (pw, ph) = (px(info.photo_w) as f32, px(info.photo_h) as f32);
        let short = pw.min(ph);
        let bottom = px(info.bottom) as f32;
        let dark = matches!(self.style, Style::DarkroomBlack | Style::BlurBackdrop);
        let blur = self.style == Style::BlurBackdrop;
        let mut image = if blur {
            // Blur a small cover sample at the same physical radius as the output.
            let long = w.max(h) as f32;
            let crop = Rect::new(0., 0., w as f32, h as f32).crop(
                src.dimensions(),
                &Document {
                    photo_zoom: 1.16,
                    ..Default::default()
                },
            );
            let mut bg = resize_crop(
                src,
                crop,
                (w as f32 * 192. / long).round() as u32,
                (h as f32 * 192. / long).round() as u32,
                true,
            )?;
            let sigma = (short * 0.045).max(16. * scale) * 192. / long;
            #[cfg(windows)]
            let blurred = super::gpu::blur(&bg, sigma);
            #[cfg(not(windows))]
            let blurred: Option<RgbImage> = None;
            bg = blurred.unwrap_or_else(|| image::imageops::blur(&bg, sigma));
            let bh = bg.height() as f32;
            for (_, j, p) in bg.enumerate_pixels_mut() {
                let shade = (1. - (bh - j as f32) * h as f32 / (bh * bottom * 1.3)).max(0.) * 0.58;
                let gray = p[0] as f32 * 0.2126 + p[1] as f32 * 0.7152 + p[2] as f32 * 0.0722;
                for (c, t) in p.0.iter_mut().zip([10., 12., 18.]) {
                    *c =
                        ((gray + (*c as f32 - gray) * 1.18) * 0.45 * (1. - shade) + t * shade) as u8
                }
            }
            resize_crop(
                &bg,
                Rect::new(0., 0., bg.width() as f32, bg.height() as f32),
                w,
                h,
                true,
            )?
        } else {
            RgbImage::from_pixel(
                w,
                h,
                Rgb(if dark {
                    [17, 19, 24]
                } else if self.style == Style::Polaroid {
                    [249, 248, 244]
                } else {
                    [255; 3]
                }),
            )
        };
        let doc = Document {
            photo_fit: if blur { "cover" } else { "contain" }.into(),
            photo_shadow: if blur { 65. } else { 0. },
            photo_radius: 17.5,
            ..Default::default()
        };
        draw_photo(&mut image, src, Rect::new(x, y, pw, ph), &doc, false, !dark)?;
        let e = &a.exif;
        let camera = if self.show_camera {
            e.camera_model.as_deref().unwrap_or("").trim()
        } else {
            ""
        };
        let lens = if self.show_lens {
            e.lens_model.as_deref().unwrap_or("").trim()
        } else {
            ""
        };
        let date = if self.show_date && e.has_original_time {
            a.date_group.as_str()
        } else {
            ""
        };
        let custom = self.custom_text.trim();
        let params = if self.show_params {
            [
                e.focal_length.clone(),
                e.aperture.clone(),
                e.shutter_speed.clone(),
                e.iso.map(|v| format!("ISO {v}")),
            ]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join("  ·  ")
        } else {
            String::new()
        };
        let primary = if dark { [244, 244, 240] } else { [24, 24, 27] };
        let secondary = if dark {
            [171, 175, 185]
        } else {
            [120, 120, 124]
        };
        let p = short * 0.028 * self.caption_scale;
        let s = short * 0.02 * self.caption_scale;
        let footer = (y + ph) as u32;
        let mid = bottom * (0.5 + self.caption_offset);
        let mut overflow = false;
        if footer >= h {
            return Ok((image, true));
        }
        let mut strip = image::imageops::crop_imm(&image, 0, footer, w, h - footer).to_image();
        let mut text = |font: Font, value: &str, x: f32, dy: f32, align: Align, limit: f32| {
            if value.is_empty() {
                return 0.;
            }
            let width = font.draw_measured(&mut strip, value, x, mid + dy, align, limit);
            overflow |= width > limit
                || mid + dy - font.size * 0.5 < 0.
                || mid + dy + font.size * 0.5 > bottom;
            width.min(limit)
        };
        let join = |a: &str, b: &str, sep: &str| {
            [a, b]
                .into_iter()
                .filter(|v| !v.is_empty())
                .collect::<Vec<_>>()
                .join(sep)
        };
        let title = |first: &str, second: &str| {
            [first, second, a.stem.as_str()]
                .into_iter()
                .find(|v| !v.is_empty())
                .unwrap_or_default()
                .to_owned()
        };
        if self.style == Style::Polaroid {
            let cx = w as f32 * 0.5;
            let sub = join(lens, &params, "   |   ");
            let last = join(if !custom.is_empty() { camera } else { "" }, date, "  ·  ");
            let dy = if !sub.is_empty() && !last.is_empty() {
                -0.95 * p
            } else if !sub.is_empty() {
                -0.55 * p
            } else {
                0.
            };
            text(
                Font::new(p, primary).bold(),
                &title(custom, camera),
                cx,
                dy,
                Align::Center,
                pw,
            );
            text(
                Font::new(s, secondary).mono(),
                &sub,
                cx,
                if last.is_empty() { 0.65 * p } else { 0. },
                Align::Center,
                pw,
            );
            text(
                Font::new(s * 0.92, secondary),
                &last,
                cx,
                0.98 * p,
                Align::Center,
                pw,
            );
        } else {
            let sub = if !custom.is_empty() && !camera.is_empty() {
                custom
            } else {
                lens
            };
            let left = if !params.is_empty() || !date.is_empty() {
                pw * 0.53
            } else {
                pw
            };
            text(
                Font::new(p, primary).bold(),
                &title(camera, custom),
                x,
                if sub.is_empty() { 0. } else { -0.65 * s },
                Align::Left,
                left,
            );
            text(Font::new(s, secondary), sub, x, 0.58 * p, Align::Left, left);
            let right = w as f32 - x;
            let m = text(
                Font::new(p * 0.88, primary).mono().bold(),
                &params,
                right,
                if date.is_empty() { 0. } else { -0.62 * s },
                Align::Right,
                pw * 0.42,
            );
            let n = text(
                Font::new(s * 0.95, secondary).mono(),
                date,
                right,
                if params.is_empty() { 0. } else { 0.58 * p },
                Align::Right,
                pw * 0.42,
            );
            if m.max(n) > 0. {
                let start = (right - m.max(n) - short * 0.022) as u32;
                for i in start..(start + (short * 0.0028).round().max(2.) as u32).min(w) {
                    for j in (mid - p * 0.725) as u32..((mid + p * 0.725) as u32).min(h - footer) {
                        strip.put_pixel(
                            i,
                            j,
                            Rgb(if dark { [251, 191, 36] } else { [217, 119, 6] }),
                        )
                    }
                }
            }
        }
        image::imageops::replace(&mut image, &strip, 0, footer as i64);
        Ok((image, overflow))
    }
}

struct Cached {
    asset: MediaAsset,
    stamp: source::Stamp,
    epoch: u64,
    pixels: RgbImage,
    original: (u32, u32),
    full: bool,
    warning: Option<String>,
}
#[derive(Default)]
pub struct Frames {
    cache: Arc<Mutex<Option<Cached>>>,
    ticket: Arc<AtomicU64>,
}
#[tauri::command]
pub fn close_native_frame(frames: State<'_, Frames>) {
    frames.ticket.fetch_add(1, Ordering::AcqRel);
    let cache = frames.cache.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(mut c) = cache.lock() {
            *c = None
        }
    });
}
#[tauri::command]
pub async fn native_frame_preview(
    asset_id: String,
    options: Options,
    original: bool,
    state: State<'_, AppState>,
    frames: State<'_, Frames>,
) -> Result<tauri::ipc::Response, String> {
    let registry = state.registry.clone();
    let epoch = registry.epoch();
    let ticket = frames.ticket.clone();
    let request = ticket.fetch_add(1, Ordering::AcqRel) + 1;
    let cache = frames.cache.clone();
    tokio::task::spawn_blocking(move || {
        let cancel = || registry.epoch() != epoch || ticket.load(Ordering::Acquire) != request;
        let io = Request::new(Priority::Interactive, &cancel);
        let a = registry
            .get_visible_asset(&asset_id, epoch)
            .ok_or("照片已移除")?;
        let stamp = source::stamp(&a)?;
        let mut cache = cache.lock().map_err(|e| e.to_string())?;
        io.check().map_err(|e| e.to_string())?;
        if !cache.as_ref().is_some_and(|c| {
            c.asset.id == asset_id
                && c.stamp == stamp
                && c.epoch == epoch
                && c.asset.edit_recipe == a.edit_recipe
        }) {
            let _budget = super::memory::reserve(&a, &io)?;
            let src = source::load(&a, false, &io)?;
            let original = src.pixels.dimensions();
            let scale = 1400. / original.0.max(original.1) as f32;
            let w = original.0 as f32;
            let h = original.1 as f32;
            let pixels = if scale < 1. {
                resize_crop(
                    &src.pixels,
                    Rect::new(0., 0., w, h),
                    (w * scale).round() as u32,
                    (h * scale).round() as u32,
                    false,
                )?
            } else {
                src.pixels
            };
            *cache = Some(Cached {
                asset: a.clone(),
                stamp,
                epoch,
                pixels,
                original,
                full: src.full,
                warning: src.warning,
            });
        }
        let c = cache.as_ref().unwrap();
        let info = options.layout(c.original)?;
        let (image, overflow) = if original {
            (c.pixels.clone(), false)
        } else {
            options.render(&a, &c.pixels, &info, true)?
        };
        io.check().map_err(|e| e.to_string())?;
        packet(
            serde_json::json!({
            "info": info,
            "full": c.full,
            "warning": c.warning,
            "textOverflow": overflow
            }),
            encode(image, ExifFrameFormat::Jpg, 95)?,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn native_frame_save(
    asset_id: String,
    options: Options,
    save: Save,
    state: State<'_, AppState>,
    frames: State<'_, Frames>,
) -> Result<ExifFrameSaveResult, String> {
    let registry = state.registry.clone();
    let epoch = registry.epoch();
    let dir = state.paths.frame_output_dir(
        &state.db.get_settings()?,
        save.output_dir_override.as_deref(),
    );
    let cache = frames.cache.clone();
    tokio::task::spawn_blocking(move || {
        let start = Instant::now();
        let cancel = || registry.epoch() != epoch;
        let io = Request::new(Priority::Background, &cancel);
        let a = registry
            .get_visible_asset(&asset_id, epoch)
            .ok_or("照片已移除")?;
        let stamp = source::stamp(&a)?;
        let full = cache
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .filter(|c| {
                c.asset.id == asset_id
                    && c.epoch == epoch
                    && c.stamp == stamp
                    && c.asset.edit_recipe == a.edit_recipe
            })
            .ok_or("照片发生变化，请重新预览")?
            .full;
        let _guard = output::EXPORT.lock().unwrap_or_else(|e| e.into_inner());
        let _budget = super::memory::reserve(&a, &io)?;
        let src = source::load(&a, false, &io)?;
        if full != src.full {
            return Err("原片解码结果变化，请重新预览".into());
        }
        let info = options.layout(src.pixels.dimensions())?;
        let (image, _) = options.render(&a, &src.pixels, &info, false)?;
        drop(src);
        let output = output::Output {
            dir: &dir,
            prefix: "Koma_相框",
            format: save.output_format,
            quality: save.quality,
            metadata: save.include_source_metadata,
        };
        let (path, _, _) = output.save(image, &a, &io, || {
            io.check().map_err(|e| e.to_string())?;
            if source::stamp(&a)? != stamp {
                return Err("原片已变更".into());
            }
            Ok(())
        })?;
        Ok(finish_frame_save(
            &path,
            &dir,
            |p| copy_frame_path(p, save.copy_to_clipboard),
            start,
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[test]
fn native_layout_and_styles() {
    let mut o = Options {
        style: Style::GalleryWhite,
        padding: Padding::Standard,
        max_long_edge: None,
        inset: 1.,
        caption_scale: 1.,
        caption_offset: 0.,
        show_camera: true,
        show_lens: true,
        show_date: true,
        show_params: true,
        custom_text: "海边".into(),
    };
    let d = o.layout((9504, 6336)).unwrap();
    assert_eq!((d.photo_w, d.photo_h), (9504, 6336));
    o.style = Style::Polaroid;
    o.padding = Padding::Wide;
    for edge in [2560, 4000] {
        o.max_long_edge = Some(edge);
        for dims in [(9600, 6400), (6400, 9600)] {
            let r = o.layout(dims).unwrap();
            assert_eq!(r.total_w.max(r.total_h), edge);
        }
    }
    let a = super::tests::source_asset(Some(Path::new("test.jpg")), None);
    for style in [
        Style::GalleryWhite,
        Style::DarkroomBlack,
        Style::Polaroid,
        Style::BlurBackdrop,
    ] {
        o.style = style;
        let img = RgbImage::new(800, 600);
        let d = o.layout(img.dimensions()).unwrap();
        assert_eq!(
            o.render(&a, &img, &d, false).unwrap().0.dimensions(),
            (d.total_w, d.total_h)
        );
    }
}
