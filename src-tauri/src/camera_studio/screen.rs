use super::{
    assets::{Body, Quad},
    document::{Document, Rect},
    layout::Align,
    render::resize_crop,
    text::{blend, dot, Font},
    CameraModelSpec,
};
use image::{RgbImage, RgbaImage};
use rayon::prelude::*;

pub fn scale_body(src: &RgbaImage, r: Rect) -> Result<RgbaImage, String> {
    let mut buf = RgbaImage::new(r.w.round().max(1.) as u32, r.h.round().max(1.) as u32);
    fast_image_resize::Resizer::new()
        .resize(src, &mut buf, None)
        .map_err(|e| e.to_string())?;
    Ok(buf)
}
pub fn composite(out: &mut RgbImage, src: &RgbaImage, r: Rect) -> Result<(), String> {
    let scaled;
    let buf = if src.dimensions() == (r.w.round() as u32, r.h.round() as u32) {
        src
    } else {
        scaled = scale_body(src, r)?;
        &scaled
    };
    let (x, y) = (r.x.round() as i32, r.y.round() as i32);
    for (i, j, p) in buf.enumerate_pixels() {
        if p[3] > 0 {
            dot(out, x + i as i32, y + j as i32, [p[0], p[1], p[2]], p[3]);
        }
    }
    Ok(())
}

pub fn draw(
    out: &mut RgbImage,
    r: Rect,
    photo: &RgbImage,
    d: &Document,
    camera: &CameraModelSpec,
    body: Option<&Body>,
    hud: &str,
) -> Result<(), String> {
    let quad = body.map_or(camera.screen_quad, |b| b.quad);
    if let Some(b) = body {
        if !b.bundled {
            composite(out, &b.image, r)?;
        }
    } else {
        super::hardware::paint(out, r, camera, &d.colorway_id)?
    }
    project(out, r, quad, photo, d, hud)?;
    if let Some(b) = body.filter(|b| b.bundled) {
        composite(out, &b.image, r)?
    }
    Ok(())
}

fn overlay(texture: &mut RgbImage, d: &Document, hud: &str) {
    let (w, h) = (texture.width() as f32, texture.height() as f32);
    let size = (h * 0.078).max(3.);
    let fh = h * 0.21;
    for (x, y, p) in texture.enumerate_pixels_mut() {
        let t = (x as f32 / w + y as f32 / h) * 0.5;
        if d.show_lcd_glass {
            if t < 0.52 {
                blend(&mut p.0, [255; 3], (36. * (1. - t / 0.52).powi(2)) as u8)
            } else {
                blend(&mut p.0, [0; 3], (30. * (t - 0.52) / 0.48) as u8)
            }
        }
        if d.show_lcd_hud {
            blend(&mut p.0, [0; 3], (158. * (1. - (h - y as f32) / fh)) as u8)
        }
    }
    if d.show_lcd_hud {
        let half = (w.min(h) * 0.085).max(3.) as i32;
        for i in 0..(half as f32 * 0.38).ceil() as i32 {
            for j in 0..(w * 0.006).ceil() as i32 {
                for sx in [-1, 1] {
                    for sy in [-1, 1] {
                        for (u, v) in [(i, j), (j, i)] {
                            dot(
                                texture,
                                w as i32 / 2 + sx * (half - u),
                                h as i32 / 2 + sy * (half - v),
                                [110, 231, 183],
                                200,
                            );
                        }
                    }
                }
            }
        }
        Font::new(size, [242; 3]).mono().draw(
            texture,
            hud,
            w * 0.5,
            h - size * 0.96,
            Align::Center,
            w * 0.96,
        );
    }
}

// Invert the bilinear map for each LCD pixel. One sample per pixel avoids seams at triangle edges.
pub fn project(
    out: &mut RgbImage,
    r: Rect,
    quad: Quad,
    photo: &RgbImage,
    d: &Document,
    hud: &str,
) -> Result<(), String> {
    if !super::valid_screen_quad(&quad) {
        return Err("机身屏幕四角无效".into());
    }
    let pts = quad.map(|[x, y]| [r.x + r.w * x, r.y + r.h * y]);
    let [a, b, c, e] = pts;
    let length = |[x, y]: [f32; 2], [u, v]: [f32; 2]| (x - u).hypot(y - v);
    let w = (length(a, b) + length(e, c)) * 0.5;
    let h = (length(a, e) + length(b, c)) * 0.5;
    let crop = Rect::new(0., 0., w, h).crop(photo.dimensions(), d);
    let mut texture = resize_crop(
        photo,
        crop,
        w.round().max(2.) as u32,
        h.round().max(2.) as u32,
        false,
    )?;
    if d.photo_flip_h {
        image::imageops::flip_horizontal_in_place(&mut texture);
    }
    if d.photo_flip_v {
        image::imageops::flip_vertical_in_place(&mut texture);
    }
    overlay(&mut texture, d, hud);
    let low = |i: usize| {
        pts.iter()
            .map(|p| p[i])
            .fold(f32::MAX, f32::min)
            .floor()
            .max(0.) as usize
    };
    let high = |i: usize| {
        pts.iter()
            .map(|p| p[i])
            .fold(f32::MIN, f32::max)
            .ceil()
            .max(0.) as usize
    };
    let (x0, x1, y0, y1) = (low(0), high(0).min(out.width() as usize), low(1), high(1));
    let (ax, ay) = (b[0] - a[0], b[1] - a[1]);
    let (bx, by) = (e[0] - a[0], e[1] - a[1]);
    let (cx, cy) = (c[0] - b[0] - bx, c[1] - b[1] - by);
    let det = ax * by - ay * bx;
    if det.abs() < 1e-7 {
        return Ok(());
    }
    let stride = out.width() as usize * 3;
    out.as_mut()
        .par_chunks_mut(stride)
        .enumerate()
        .for_each(|(y, row)| {
            if y < y0 || y >= y1 {
                return;
            }
            let dy = y as f32 + 0.5 - a[1];
            for x in x0..x1 {
                let dx = x as f32 + 0.5 - a[0];
                let mut u = (dx * by - dy * bx) / det;
                let mut v = (dy * ax - dx * ay) / det;
                if cx.abs() + cy.abs() > 0.001 {
                    for _ in 0..4 {
                        let px = ax * u + bx * v + cx * u * v - dx;
                        let py = ay * u + by * v + cy * u * v - dy;
                        let (ux, uy, vx, vy) = (ax + cx * v, ay + cy * v, bx + cx * u, by + cy * u);
                        let denom = ux * vy - uy * vx;
                        u -= (px * vy - py * vx) / denom;
                        v -= (py * ux - px * uy) / denom;
                    }
                }
                if !(0.0..=1.).contains(&u) || !(0.0..=1.).contains(&v) {
                    continue;
                }
                let fx = (u * texture.width() as f32 - 0.5).clamp(0., texture.width() as f32 - 1.);
                let fy =
                    (v * texture.height() as f32 - 0.5).clamp(0., texture.height() as f32 - 1.);
                let (i, j) = (fx as u32, fy as u32);
                let (k, l) = (
                    (i + 1).min(texture.width() - 1),
                    (j + 1).min(texture.height() - 1),
                );
                let (tx, ty) = (fx - i as f32, fy - j as f32);
                let p = &mut row[x * 3..x * 3 + 3];
                for (ch, channel) in p.iter_mut().enumerate() {
                    let sample = |xx, yy| texture.get_pixel(xx, yy)[ch] as f32;
                    *channel = (((1. - tx) * sample(i, j) + tx * sample(k, j)) * (1. - ty)
                        + ((1. - tx) * sample(i, l) + tx * sample(k, l)) * ty)
                        .round() as u8;
                }
                if u.min(1. - u).min(v.min(1. - v) * h / w) < 0.006 {
                    blend(p, [0; 3], 140);
                }
            }
        });
    Ok(())
}
