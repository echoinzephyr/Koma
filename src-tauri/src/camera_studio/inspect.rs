//! Native loupe and compare adjustments. Zoom and overlays stay on the same pixel grid.
use super::{
    document::Rect,
    preview::packet,
    render::{encode, resize_crop},
    source::{self, Stamp},
    text::blend,
};
use crate::{
    commands::AppState,
    editor_export::{apply_geometry, apply_tone, needs_tone},
    io_scheduler::{Priority, Request},
    models::{CropRect, EditRecipe, ExifFrameFormat, MediaAsset},
};
use image::{DynamicImage, RgbImage};
use rayon::prelude::*;
use serde::Deserialize;
use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tauri::State;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Inspect {
    slot: usize,
    asset_id: String,
    full: bool,
    recipe: Option<EditRecipe>,
    peak: Option<[f32; 3]>,
    clipping: bool,
    histogram: bool,
}

struct Base {
    id: String,
    epoch: u64,
    stamp: Stamp,
    requested_full: bool,
    source: source::Source,
}
#[derive(Default)]
pub struct Inspector {
    slots: [Arc<AtomicU64>; 10],
    bases: Arc<Mutex<VecDeque<Arc<Base>>>>,
}
impl Base {
    fn read(
        bases: &Mutex<VecDeque<Arc<Base>>>,
        a: &MediaAsset,
        epoch: u64,
        full: bool,
        io: &Request<'_>,
    ) -> Result<Arc<Self>, String> {
        let stamp = source::stamp(a)?;
        {
            let mut q = bases.lock().map_err(|e| e.to_string())?;
            if let Some(i) = q.iter().position(|b| {
                b.epoch == epoch && b.id == a.id && b.stamp == stamp && b.requested_full == full
            }) {
                let item = q.remove(i).unwrap();
                q.push_front(item.clone());
                return Ok(item);
            }
        }
        let mut clean = a.clone();
        clean.edit_recipe = None;
        let mut src = source::load(&clean, !full, io)?;
        let (w, h) = src.pixels.dimensions();
        if !full && w.max(h) > 2048 {
            let scale = 2048. / w.max(h) as f32;
            src.pixels = resize_crop(
                &src.pixels,
                Rect::new(0., 0., w as f32, h as f32),
                (w as f32 * scale).round() as u32,
                (h as f32 * scale).round() as u32,
                true,
            )?;
        }
        io.check().map_err(|e| e.to_string())?;
        let base = Arc::new(Base {
            id: a.id.clone(),
            epoch,
            stamp,
            requested_full: full,
            source: src,
        });
        let mut q = bases.lock().map_err(|e| e.to_string())?;
        q.push_front(base.clone());
        while q.len() > 12
            || q.iter()
                .map(|b| b.source.pixels.as_raw().len())
                .sum::<usize>()
                > 256 * 1024 * 1024
        {
            q.pop_back();
        }
        Ok(base)
    }
}
pub(super) fn histogram(rgb: &RgbImage) -> serde_json::Value {
    let mut bins = [[0u32; 256]; 3];
    let step = (rgb.width().max(rgb.height()) / 512).max(1) as usize;
    for y in (0..rgb.height()).step_by(step) {
        for x in (0..rgb.width()).step_by(step) {
            for (hist, &v) in bins.iter_mut().zip(&rgb.get_pixel(x, y).0) {
                hist[v as usize] += 1
            }
        }
    }
    let max = bins.iter().flatten().max().unwrap();
    serde_json::json!({"r":bins[0].as_slice(),"g":bins[1].as_slice(),"b":bins[2].as_slice(),"max":max})
}
pub(super) fn overlays(rgb: &mut RgbImage, clipping: bool, peak: Option<[f32; 3]>) {
    if !clipping && peak.is_none() {
        return;
    }
    let (w, h) = (rgb.width() as usize, rgb.height() as usize);
    let lum = peak.map(|_| {
        rgb.as_raw()
            .par_chunks_exact(3)
            .map(|p| ((77 * p[0] as u32 + 150 * p[1] as u32 + 29 * p[2] as u32) >> 8) as u8)
            .collect::<Vec<_>>()
    });
    rgb.as_mut()
        .par_chunks_exact_mut(w * 3)
        .enumerate()
        .for_each(|(y, row)| {
            for (x, p) in row.chunks_exact_mut(3).enumerate() {
                if clipping {
                    if p.iter().any(|&v| v >= 252) {
                        blend(p, [245, 56, 66], 199)
                    } else if p.iter().any(|&v| v <= 3) {
                        blend(p, [56, 133, 250], 191)
                    }
                }
                if let (Some(lum), Some(color)) = (&lum, peak) {
                    let l = x.saturating_sub(1);
                    let r = (x + 1).min(w - 1);
                    let t = y.saturating_sub(1);
                    let b = (y + 1).min(h - 1);
                    let f = |x: usize, y: usize| lum[y * w + x] as f32;
                    let dx = f(r, t) + 2. * f(r, y) + f(r, b) - f(l, t) - 2. * f(l, y) - f(l, b);
                    let dy = f(l, b) + 2. * f(x, b) + f(r, b) - f(l, t) - 2. * f(x, t) - f(r, t);
                    let s = (((dx * dx + dy * dy).sqrt() / 255. - 0.32) / 0.4).clamp(0., 1.);
                    if s > 0. {
                        blend(
                            p,
                            color.map(|c| (c * 255.).round() as u8),
                            (s * s * (3. - 2. * s) * 235.) as u8,
                        )
                    }
                }
            }
        });
}
#[tauri::command]
pub async fn inspect_photo(
    options: Inspect,
    state: State<'_, AppState>,
    inspector: State<'_, Inspector>,
) -> Result<tauri::ipc::Response, String> {
    let ticket = inspector
        .slots
        .get(options.slot)
        .ok_or("无效照片位置")?
        .clone();
    let req = ticket.fetch_add(1, Ordering::AcqRel) + 1;
    let registry = state.registry.clone();
    let epoch = registry.epoch();
    let bases = inspector.bases.clone();
    tokio::task::spawn_blocking(move || {
        let cancelled = || ticket.load(Ordering::Acquire) != req || registry.epoch() != epoch;
        let io = Request::new(Priority::Interactive, &cancelled);
        let check = || io.check().map_err(|e| e.to_string());
        let a = registry
            .get_visible_asset(&options.asset_id, epoch)
            .ok_or("照片已移除")?;
        let _budget = super::memory::reserve(&a, &io)?;
        let base = Base::read(&bases, &a, epoch, options.full, &io)?;
        check()?;
        let recipe = options.recipe.as_ref().filter(|r| !r.is_identity());
        let mut rgb = base.source.pixels.clone();
        if let Some(r) = recipe {
            rgb = apply_geometry(DynamicImage::ImageRgb8(rgb), r).into_rgb8();
        }
        check()?;
        #[cfg(windows)]
        let accelerated =
            if options.peak.is_some() || recipe.is_some_and(needs_tone) || options.clipping {
                super::gpu::adjust(
                    &rgb,
                    recipe,
                    options.histogram,
                    options.clipping,
                    options.peak,
                )
            } else {
                None
            };
        #[cfg(not(windows))]
        let accelerated: Option<(RgbImage, Option<serde_json::Value>)> = None;
        let gpu = accelerated.is_some();
        let (rgb, hist) = accelerated.unwrap_or_else(|| {
            if let Some(r) = recipe {
                rgb = apply_tone(DynamicImage::ImageRgb8(rgb), r).into_rgb8();
            }
            let hist = options.histogram.then(|| histogram(&rgb));
            overlays(&mut rgb, options.clipping, options.peak);
            (rgb, hist)
        });
        check()?;
        let meta = serde_json::json!({
        "gpu": gpu,
        "hist": hist,
        "w": rgb.width(),
        "h": rgb.height(),
        "full": base.source.full,
        "warning": base.source.warning
        });
        let bytes = encode(
            rgb,
            ExifFrameFormat::Jpg,
            if options.full { 98 } else { 94 },
        )?;
        check()?;
        if source::stamp(&a)? != base.stamp {
            return Err("原片已变更，请重新打开".into());
        }
        packet(meta, bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn close_inspector(slot: usize, inspector: State<'_, Inspector>) {
    if let Some(ticket) = inspector.slots.get(slot) {
        ticket.fetch_add(1, Ordering::Release);
    }
    if let Ok(mut cache) = inspector.bases.lock() {
        cache.clear()
    }
}
#[tauri::command]
pub fn adjust_crop(mut crop: CropRect, handle: String, dx: f32, dy: f32) -> CropRect {
    if handle == "move" {
        crop.x = (crop.x + dx).clamp(0., (1. - crop.w).max(0.));
        crop.y = (crop.y + dy).clamp(0., (1. - crop.h).max(0.));
    } else {
        let edge = |v: f32, limit: f32| v.clamp(0., limit.max(0.));
        if handle.contains('w') {
            let x = edge(crop.x + dx, crop.x + crop.w - 0.08);
            crop.w += crop.x - x;
            crop.x = x
        }
        if handle.contains('n') {
            let y = edge(crop.y + dy, crop.y + crop.h - 0.08);
            crop.h += crop.y - y;
            crop.y = y
        }
        if handle.contains('e') {
            crop.w = (crop.w + dx).min(1. - crop.x).max(0.08)
        }
        if handle.contains('s') {
            crop.h = (crop.h + dy).min(1. - crop.y).max(0.08)
        }
    }
    crop
}
#[test]
fn focus_edges_clipping_and_bins() {
    let rgb = RgbImage::from_fn(12, 10, |x, _| image::Rgb([if x < 6 { 0 } else { 255 }; 3]));
    let hist = histogram(&rgb);
    assert_eq!(hist["max"], 60);
    let mut marks = rgb.clone();
    overlays(&mut marks, true, Some([0., 1., 0.]));
    assert!(marks[(0, 0)][2] > marks[(0, 0)][0]);
    assert!(marks[(10, 0)][0] > marks[(10, 0)][1]);
    assert!(marks[(5, 5)][1] > 220);
    assert_eq!(rgb[(5, 5)].0, [0; 3]);
    let crop = adjust_crop(
        CropRect {
            x: 0.1,
            y: 0.1,
            w: 0.6,
            h: 0.5,
        },
        "move".into(),
        1.,
        1.,
    );
    assert!((crop.x - 0.4).abs() < 0.001 && crop.y == 0.5);
}
