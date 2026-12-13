//! Vector camera backs. All body details are rendered in camera-local coordinates.
mod sony;
use super::{
    document::Rect,
    layout::Align,
    text::{blend, hex, Font, Rgb},
    CameraModelSpec,
};
use image::RgbImage;
use tiny_skia::{
    Color, FillRule, GradientStop, LinearGradient, Paint, PathBuilder, Pixmap, Point, SpreadMode,
    Transform,
};

struct Chassis(Pixmap);
fn shade(rgb: Rgb, t: i16) -> Rgb {
    rgb.map(|v| (v as i16 + t).clamp(0, 255) as u8)
}
impl Chassis {
    fn shape(&mut self, points: &[[f32; 2]], c: Rgb, vertical: bool) {
        let mut path = PathBuilder::new();
        path.move_to(points[0][0], points[0][1]);
        for p in &points[1..] {
            path.line_to(p[0], p[1])
        }
        path.close();
        if let Some(p) = path.finish() {
            self.fill(p, c, vertical)
        }
    }
    fn fill(&mut self, path: tiny_skia::Path, c: Rgb, vertical: bool) {
        let b = path.bounds();
        let a = Point::from_xy(b.left(), b.top());
        let end = if vertical {
            Point::from_xy(a.x, b.bottom())
        } else {
            Point::from_xy(b.right(), a.y)
        };
        let stops = [(0., -14), (0.09, 22), (0.44, 5), (0.88, -9), (1., -20)].map(|(k, v)| {
            let [r, g, b] = shade(c, v);
            GradientStop::new(k, Color::from_rgba8(r, g, b, 255))
        });
        if let Some(shader) =
            LinearGradient::new(a, end, stops.into(), SpreadMode::Pad, Transform::identity())
        {
            let paint = Paint {
                shader,
                ..Default::default()
            };
            self.0.fill_path(
                &path,
                &paint,
                FillRule::Winding,
                Transform::identity(),
                None,
            );
        }
    }
    fn rect(&mut self, x: f32, y: f32, w: f32, h: f32, r: f32, c: Rgb) {
        if w <= 0. || h <= 0. {
            return;
        }
        let r = r.min(w * 0.5).min(h * 0.5);
        let mut p = PathBuilder::new();
        p.move_to(x + r, y);
        p.line_to(x + w - r, y);
        p.quad_to(x + w, y, x + w, y + r);
        p.line_to(x + w, y + h - r);
        p.quad_to(x + w, y + h, x + w - r, y + h);
        p.line_to(x + r, y + h);
        p.quad_to(x, y + h, x, y + h - r);
        p.line_to(x, y + r);
        p.quad_to(x, y, x + r, y);
        p.close();
        if let Some(p) = p.finish() {
            self.fill(p, c, false)
        }
    }
    fn circle(&mut self, x: f32, y: f32, r: f32, c: Rgb) {
        if let Some(p) = PathBuilder::from_circle(x, y, r) {
            self.fill(p, c, true)
        }
    }
    fn button(&mut self, x: f32, y: f32, r: f32) {
        self.circle(x, y, r, [9, 9, 11]);
        self.circle(x, y, r * 0.83, [59, 60, 64]);
    }
    fn dial(&mut self, x: f32, y: f32, w: f32, h: f32, c: Rgb) {
        self.rect(x, y, w, h, w * 0.05, c);
        for i in 1..16 {
            self.rect(x + i as f32 * w / 16., y, w * 0.021, h, 0., shade(c, -20))
        }
    }
}

pub fn paint(out: &mut RgbImage, r: Rect, c: &CameraModelSpec, finish: &str) -> Result<(), String> {
    let color = c
        .colorways
        .iter()
        .find(|f| f.id == finish)
        .or_else(|| c.colorways.first())
        .ok_or("机身没有配色")?;
    let body = hex(&color.body_hex);
    let plate = hex(&color.top_plate_hex);
    let grip = hex(&color.grip_hex);
    if c.brand == "SONY" && !c.is_custom && c.id != "sony-a6700" {
        return sony::paint(out, r, c, body, plate, grip);
    }
    let (w, h) = (r.w, r.h);
    let mut g = Chassis(Pixmap::new(w.ceil() as u32, h.ceil() as u32).ok_or("机身尺寸无效")?);
    let q = c.screen_quad;
    let t = h * (q[0][1].min(q[1][1]) - 0.022);
    let left = w * (q[0][0].min(q[3][0]) - 0.018);
    let right = w * (q[1][0].max(q[2][0]) + 0.018);
    let bottom = h * (q[2][1].max(q[3][1]) + 0.022);
    let evf = c.body_style == "evf_slr";
    let waist = c.body_style == "waist_level";
    let retro = c.brand == "FUJIFILM" || c.id.starts_with("nikon-zf");
    let top = (h * if waist {
        0.32
    } else if evf {
        0.19
    } else {
        0.11
    })
    .min(t - h * 0.06);
    if waist {
        g.rect(w * 0.23, 0., w * 0.54, top * 1.22, w * 0.05, grip);
        for i in 0..16 {
            g.rect(
                w * 0.23,
                top * (0.13 + 0.03 * i as f32),
                w * 0.54,
                top * 0.016,
                0.,
                [35, 36, 38],
            )
        }
        g.rect(w * 0.08, top * 0.7, w * 0.84, h * 0.26, w * 0.03, plate);
    } else if evf {
        let side = if retro { 0.105 } else { 0.128 };
        g.shape(
            &[
                [w * (0.445 - side), 0.015 * h],
                [w * (0.445 + side), 0.015 * h],
                [0.62 * w, top + h * 0.055],
                [0.27 * w, top + h * 0.055],
            ],
            plate,
            true,
        );
        g.dial(0.12 * w, h * 0.096, 0.145 * w, h * 0.12, plate);
        g.dial(0.68 * w, h * 0.093, 0.135 * w, h * 0.13, plate);
        if retro {
            g.dial(0.835 * w, h * 0.107, 0.089 * w, h * 0.1, plate)
        }
    } else {
        g.rect(0.32 * w, h * 0.07, 0.14 * w, h * 0.08, w * 0.007, plate);
        g.dial(0.56 * w, h * 0.048, 0.135 * w, h * 0.092, plate);
        g.dial(0.73 * w, h * 0.062, 0.115 * w, h * 0.08, plate);
    }
    g.rect(0., top, w, h - top, h * 0.065, body);
    g.rect(0., top, w, (t - top).max(h * 0.08), h * 0.03, plate);
    g.rect(
        right + 0.012 * w,
        t,
        (w - right) * 0.92,
        h - t - h * 0.02,
        w * 0.02,
        grip,
    );
    if evf || c.body_style == "rangefinder" {
        let (ex, ew, eh) = if evf {
            (0.335 * w, 0.22 * w, h * 0.202)
        } else {
            (0.06 * w, 0.165 * w, h * 0.145)
        };
        let ey = (t - eh - h * 0.015).max(0.);
        let rounded = if retro || c.brand == "LEICA" {
            eh * 0.5
        } else {
            eh * 0.16
        };
        g.rect(ex, ey, ew, eh, rounded, [14, 15, 17]);
        g.rect(
            ex + ew * 0.09,
            ey + eh * 0.13,
            ew * 0.82,
            eh * 0.74,
            rounded,
            [48, 49, 51],
        );
        g.rect(
            ex + ew * 0.2,
            ey + eh * 0.28,
            ew * 0.6,
            eh * 0.44,
            eh * 0.09,
            [16, 20, 35],
        );
        g.circle(ex + ew * 0.38, ey + eh * 0.43, eh * 0.08, [98, 120, 146]);
        g.button(
            w * if evf { 0.15 } else { 0.28 },
            (top + t) * 0.5,
            w * 0.017,
        );
    }
    if c.body_style == "cinema" || c.id == "sony-a6700" || c.brand == "LEICA" {
        g.circle(0.89 * w, (top + t) * 0.5, w * 0.015, [202, 33, 39])
    }
    if waist {
        g.shape(
            &q.map(|[a, b]| [w * (0.5 + (a - 0.5) * 1.09), h * (0.68 + (b - 0.68) * 1.11)]),
            [15, 15, 17],
            true,
        );
    } else {
        g.rect(left, t, right - left, bottom - t, w * 0.009, [11, 12, 14]);
        g.rect(
            left - w * 0.011,
            t + (bottom - t) * 0.36,
            w * 0.014,
            (bottom - t) * 0.28,
            1.,
            [44, 46, 48],
        );
    }
    if left > w * 0.085 {
        for k in [0.22, 0.49, 0.76] {
            g.button(
                left * 0.49,
                t + (bottom - t) * k,
                (left * 0.24).min(w * 0.023),
            )
        }
    }
    let cx = right + (w - right) * 0.49;
    let cy = t + (h - t) * 0.56;
    let wheel = ((w - right) * 0.32).min((h - t) * 0.18);
    if wheel > 1. {
        g.circle(cx, cy, wheel, [10, 11, 12]);
        g.circle(cx, cy, wheel * 0.9, [51, 52, 53]);
        for i in 0..40 {
            let angle = i as f32 * std::f32::consts::TAU / 40.;
            g.circle(
                cx + wheel * 0.83 * angle.cos(),
                cy + wheel * 0.83 * angle.sin(),
                wheel * 0.032,
                [19, 20, 21],
            );
        }
        g.button(cx, cy, wheel * 0.4);
        for x in [cx - wheel * 0.7, cx + wheel * 0.7] {
            for y in [t + (h - t) * 0.15, t + (h - t) * 0.87] {
                g.button(x, y, wheel * 0.28)
            }
        }
        if c.brand != "LEICA" {
            g.button(cx, t + (h - t) * 0.32, wheel * 0.24)
        }
    }
    for (i, p) in g.0.pixels().iter().enumerate() {
        if p.alpha() == 0 {
            continue;
        }
        let width = g.0.width() as usize;
        let x = r.x.round() as i32 + (i % width) as i32;
        let y = r.y.round() as i32 + (i / width) as i32;
        if let Some(dst) = out.get_pixel_mut_checked(x as u32, y as u32) {
            let px = p.demultiply();
            blend(&mut dst.0, [px.red(), px.green(), px.blue()], p.alpha());
        }
    }
    let silk = if plate[0] > 140 {
        [35, 35, 37]
    } else {
        [207, 209, 214]
    };
    let size = ((t - top) * 0.44).min(w * 0.024);
    Font::new(size, silk).bold().draw(
        out,
        &c.brand,
        r.x + w * 0.682,
        r.y + (top + t) * 0.5,
        Align::Center,
        w * 0.2,
    );
    if wheel > 6. {
        let labels = match c.brand.as_str() {
            "SONY" => ["DISP", "ISO", "WB"],
            "CANON" => ["INFO", "SET", ""],
            "NIKON" | "FUJIFILM" => ["", "OK", ""],
            _ => ["", "Fn", ""],
        };
        for (j, txt) in labels.iter().enumerate() {
            Font::new(wheel * 0.22, [222; 3]).bold().draw(
                out,
                txt,
                r.x + cx,
                r.y + cy + (j as f32 - 1.) * wheel * 0.57,
                Align::Center,
                wheel * 0.72,
            );
        }
    }
    Ok(())
}
