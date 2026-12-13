//! Sony rear elevations. Coordinates are measured in thousandths of body width.
//! The LCD bounds live in the catalog so the artwork and projector always agree.
use super::*;

const SEAM: Rgb = [9, 10, 12];
const RUBBER: Rgb = [30, 31, 34];
const GRAPHITE: Rgb = [52, 54, 57];
const SILK: Rgb = [226, 228, 225];
const REC: Rgb = [183, 49, 42];

struct Back {
    g: Chassis,
    scale: f32,
    labels: Vec<(&'static str, f32, f32, f32, Rgb)>,
}
impl Back {
    fn rect(&mut self, x: f32, y: f32, w: f32, h: f32, r: f32, color: Rgb) {
        let s = self.scale;
        self.g.rect(x * s, y * s, w * s, h * s, r * s, color);
    }
    fn disc(&mut self, x: f32, y: f32, r: f32, color: Rgb) {
        let s = self.scale;
        self.g.circle(x * s, y * s, r * s, color);
    }
    fn shape(&mut self, points: &[[f32; 2]], color: Rgb) {
        let points = points
            .iter()
            .map(|[x, y]| [x * self.scale, y * self.scale])
            .collect::<Vec<_>>();
        self.g.shape(&points, color, true);
    }
    fn print(&mut self, label: &'static str, x: f32, y: f32, size: f32, color: Rgb) {
        if !label.is_empty() && size * self.scale >= 2.8 {
            self.labels.push((label, x, y, size, color));
        }
    }
    fn key(&mut self, x: f32, y: f32, w: f32, label: &'static str) {
        let h = w.min(49.);
        self.rect(
            x - w / 2. - 4.,
            y - h / 2. - 3.,
            w + 8.,
            h + 10.,
            h / 2. + 5.,
            [69, 70, 73],
        );
        self.rect(
            x - w / 2. - 3.,
            y - h / 2. - 4.,
            w + 6.,
            h + 8.,
            h / 2. + 4.,
            SEAM,
        );
        self.rect(
            x - w / 2. + 2.,
            y - h / 2. + 1.,
            w - 4.,
            h - 4.,
            h / 2.,
            GRAPHITE,
        );
        self.rect(
            x - w / 2. + 5.,
            y - h / 2. + 3.,
            w - 10.,
            h - 9.,
            h / 2.,
            [39, 40, 43],
        );
        self.print(
            label,
            x,
            y - 1.,
            if label.len() > 3 { 16. } else { 20. },
            SILK,
        );
    }
    fn screw(&mut self, x: f32, y: f32) {
        self.disc(x, y, 10., SEAM);
        self.disc(x, y, 8., [70, 71, 75]);
        self.rect(x - 5., y - 1.5, 10., 3., 1., SEAM);
        self.rect(x - 1.5, y - 5., 3., 10., 1., SEAM);
    }
    fn roller(&mut self, x: f32, y: f32, w: f32, h: f32) {
        self.rect(x - 6., y + 3., w + 12., h + 4., 9., SEAM);
        self.rect(x, y, w, h, 6., [72, 73, 75]);
        let grooves = (w / 9.).round() as i32;
        for i in 0..grooves {
            let xx = x + 2. + i as f32 * (w - 3.) / grooves as f32;
            self.rect(xx, y + 2., 6., h - 4., 2., [33, 34, 35]);
            self.rect(xx, y + 4., 1.4, h - 9., 0.6, [103, 104, 104]);
        }
    }
    fn finder(&mut self, x: f32, y: f32, w: f32, h: f32) {
        let l = x - w / 2.;
        self.rect(l - 4., y + 3., w + 8., h, 37., SEAM);
        self.rect(l, y, w, h - 3., 36., [57, 58, 60]);
        self.rect(l + 4., y + 5., w - 8., h - 12., 33., RUBBER);
        self.rect(l + 16., y + 16., w - 32., h - 38., 26., [21, 22, 24]);
        let cy = y + h * 0.51;
        self.rect(x - w * 0.29, cy - h * 0.26, w * 0.58, h * 0.52, 13., SEAM);
        self.rect(
            x - w * 0.26,
            cy - h * 0.23,
            w * 0.52,
            h * 0.46,
            11.,
            [25, 36, 46],
        );
        self.disc(x, cy, h * 0.215, [19, 26, 33]);
        self.disc(x, cy, h * 0.16, [9, 15, 26]);
        self.disc(x - h * 0.06, cy - h * 0.09, h * 0.036, [107, 148, 157]);
        self.disc(x + h * 0.08, cy + h * 0.09, h * 0.018, [77, 63, 104]);
        self.rect(x - 24., y + 8., 48., 7., 3., SEAM);
        self.rect(x - 16., y + 10., 9., 2., 1., [94, 71, 87]);
    }
    fn stick(&mut self, x: f32, y: f32) {
        self.disc(x, y, 39., [65, 66, 68]);
        self.disc(x, y - 1., 36., SEAM);
        self.disc(x, y - 3., 29., GRAPHITE);
        self.disc(x, y - 4., 23., RUBBER);
        for i in -2..=2i32 {
            for j in -2..=2i32 {
                if i * i + j * j <= 5 {
                    self.disc(x + i as f32 * 8., y - 5. + j as f32 * 8., 2.7, [60, 61, 63]);
                }
            }
        }
    }
    fn wheel(&mut self, x: f32, y: f32, r: f32, video: bool) {
        self.disc(x, y + 2., r + 8., [58, 59, 62]);
        self.disc(x, y, r + 6., SEAM);
        self.disc(x, y, r, GRAPHITE);
        let tick = std::f32::consts::TAU / 48.;
        for i in 0..48 {
            let a = i as f32 * tick;
            let p = |a: f32, t: f32| [x + r * t * a.cos(), y + r * t * a.sin()];
            self.shape(&[p(a, 0.73), p(a + 0.012, 0.99), p(a + 0.091, 0.99)], SEAM);
        }
        self.disc(x, y, r * 0.46, SEAM);
        self.disc(x, y - 1., r * 0.422, [55, 56, 59]);
        self.disc(x, y - 2., r * 0.37, [43, 45, 46]);
        self.print("DISP", x, y - r * 0.59, 14., SILK);
        self.print(
            if video { "PEAK" } else { "ISO" },
            x + r * 0.59,
            y,
            12.,
            SILK,
        );
        self.print(
            if video { "SHUTTER" } else { "±" },
            x,
            y + r * 0.58,
            14.,
            SILK,
        );
        self.rect(x - r * 0.66, y - 7., 14., 12., 2., SILK);
        self.rect(x - r * 0.66 + 2., y - 5., 10., 8., 1., RUBBER);
    }
    fn playback(&mut self, x: f32, y: f32, dx: f32, custom: &'static str) {
        self.key(x, y, 45., "");
        self.rect(x - 12., y - 9., 24., 17., 1., SILK);
        self.rect(x - 10., y - 7., 20., 13., 1., RUBBER);
        self.shape(&[[x - 4., y - 5.], [x + 6., y], [x - 4., y + 5.]], SILK);
        self.key(x + dx, y, 45., custom);
        if custom.is_empty() {
            // Product Showcase: a foreground object inside focus marks.
            self.rect(x + dx - 11., y - 9., 22., 18., 2., SILK);
            self.rect(x + dx - 9., y - 7., 18., 14., 1., RUBBER);
            self.disc(x + dx, y, 5., SILK);
        }
        let bin = x + dx + 43.;
        self.rect(bin - 7., y - 5., 14., 15., 2., SILK);
        self.rect(bin - 5., y - 4., 10., 12., 1., RUBBER);
        self.rect(bin - 9., y - 9., 18., 2., 1., SILK);
        self.rect(bin - 3., y - 12., 6., 3., 1., SILK);
    }
    fn monitor(&mut self, l: f32, t: f32, r: f32, b: f32, hinged: bool, four_axis: bool) {
        let x = l - 31.;
        let y = t - 22.;
        let w = r - l + 69.;
        let h = b - t + 62.;
        if four_axis {
            self.rect(x - 11., y - 8., w + 22., h + 16., 18., [77, 78, 82]);
            self.rect(x - 7., y - 5., w + 14., h + 10., 14., SEAM);
        }
        self.rect(x - 4., y - 3., w + 9., h + 8., 16., SEAM);
        self.rect(x, y, w, h, 14., [63, 64, 66]);
        self.rect(x + 5., y + 5., w - 10., h - 10., 11., SEAM);
        self.rect(x + 9., y + 9., w - 18., h - 18., 8., [24, 25, 28]);
        self.rect(l - 3., t - 3., r - l + 6., b - t + 6., 2., [6, 8, 11]);
        self.print("SONY", (l + r) / 2., b + 18., 21., [193, 194, 196]);
        if hinged {
            let hw = (x - 9.).min(40.);
            for (start, end) in [(0., 0.34), (0.34, 0.67), (0.67, 1.)] {
                self.rect(
                    x - hw - 2.,
                    y + h * start,
                    hw,
                    h * (end - start) - 2.,
                    4.,
                    GRAPHITE,
                );
            }
        } else {
            self.rect(x + w + 3., y + h * 0.35, 10., h * 0.30, 4., SEAM);
        }
    }
}

pub(super) fn paint(
    out: &mut RgbImage,
    area: Rect,
    c: &CameraModelSpec,
    body: Rgb,
    plate: Rgb,
    grip: Rgb,
) -> Result<(), String> {
    let scale = area.w / 1000.;
    let h = area.h / scale;
    let pixmap = Pixmap::new(area.w.ceil() as u32, area.h.ceil() as u32).ok_or("机身尺寸无效")?;
    let mut g = Back {
        g: Chassis(pixmap),
        scale,
        labels: vec![],
    };
    let [[l, t], _, [r, b], _] = c.screen_quad.map(|[x, y]| [x * 1000., y * h]);
    let id = c.id.as_str();
    let alpha = c.body_style == "evf_slr";
    let aps = c.series == "Alpha 6000";
    let compact = c.series == "Alpha 7C";
    let cinema = c.series == "Cinema Line";
    let stacked = matches!(id, "sony-a1" | "sony-a9m3");
    let four_axis = matches!(id, "sony-a7rm5" | "sony-a7m5" | "sony-a9m3");
    let hinged = !(aps || matches!(id, "sony-a7m3" | "sony-a1"));
    let top = if alpha {
        h * 0.177
    } else if cinema {
        4.
    } else {
        h * 0.047
    };
    let ink = if plate[0] > 145 { [42, 43, 45] } else { SILK };
    if alpha {
        let apex = if stacked { 286. } else { 301. };
        g.shape(
            &[
                [240., top + 20.],
                [apex, 15.],
                [apex + 23., 4.],
                [530., 4.],
                [551., 14.],
                [607., top + 20.],
            ],
            plate,
        );
        g.rect(338., 0., 156., 19., 5., GRAPHITE);
        if stacked {
            g.roller(54., top - 65., 139., 37.);
            g.roller(46., top - 32., 156., 38.);
        }
        g.roller(
            638.,
            top - if id == "sony-a7m3" { 40. } else { 59. },
            143.,
            62.,
        );
        if !matches!(id, "sony-a7m3" | "sony-a7sm3" | "sony-a1") {
            g.rect(623., top - 17., 171., 13., 5., RUBBER);
            g.rect(743., top - 15., 35., 6., 2., [192, 192, 196]);
        }
        g.roller(825., top - 35., 115., 47.);
    } else if !cinema {
        g.rect(
            if compact || aps { 304. } else { 124. },
            9.,
            138.,
            39.,
            7.,
            GRAPHITE,
        );
        g.rect(
            if compact || aps { 316. } else { 136. },
            7.,
            114.,
            21.,
            3.,
            SEAM,
        );
        if compact || aps {
            g.roller(if aps { 663. } else { 631. }, 4., 128., 48.);
        }
        if c.series == "ZV" {
            g.rect(663., 8., 101., 33., 14., REC);
        }
        g.roller(819., 12., 119., 44.);
    }
    let edge = if cinema {
        35.
    } else if compact || aps {
        19.
    } else {
        29.
    };
    g.rect(3., top, 994., h - top, edge, SEAM);
    g.rect(5., top + 1., 989., h - top - 7., edge, body);
    g.rect(6., top + 2., 988., t - top - 25., edge, plate);
    g.rect(14., t - 32., 945., 4., 1., shade(body, -25));
    // Raised thumb rest and the recessed seam of the card door.
    let rest = if stacked {
        866.
    } else if cinema {
        849.
    } else {
        884.
    };
    g.rect(923., top + 18., 62., h - top - 39., 22., shade(grip, -16));
    g.rect(926., top + 21., 56., h - top - 46., 19., grip);
    g.rect(
        rest - 4.,
        top + 15.,
        986. - rest,
        h * 0.36 + 9.,
        30.,
        shade(grip, -19),
    );
    g.rect(rest, top + 17., 979. - rest, h * 0.36, 27., shade(grip, 8));
    g.rect(43., top + 3., 195., 1.8, 1., shade(plate, 38));
    if !cinema {
        g.rect(0., top + 32., 19., 49., 7., [112, 113, 115]);
        g.rect(981., top + 28., 19., 49., 7., [112, 113, 115]);
    }
    g.monitor(l, t, r, b, hinged, four_axis);

    if alpha {
        let large = matches!(id, "sony-a7rm5" | "sony-a7sm3" | "sony-a1" | "sony-a9m3");
        let cy = (top + t - 24.) / 2.;
        g.finder(
            if stacked { 411. } else { 418. },
            12.,
            if large { 259. } else { 235. },
            t - 42.,
        );
        g.key(73., cy, 46., "C3");
        g.key(192., cy, 88., "MENU");
        if stacked || id == "sony-a7m3" {
            g.key(590., cy, 42., "");
            g.disc(590., cy, 10., REC);
        } else {
            g.key(606., cy, 46., "C1");
        }
        g.key(716., cy, 88., "AF-ON");
        g.key(827., cy, 65., "AEL");
        g.roller(880., top + 6., 86., 29.);
        g.print("+", 716., cy + 39., 20., ink);
        for i in 0..4 {
            g.rect(
                820. + (i % 2) as f32 * 9.,
                cy + 33. + (i / 2) as f32 * 7.,
                6.,
                5.,
                1.,
                ink,
            );
        }
        let x = if stacked { 795. } else { 782. };
        g.stick(x, t + 29.);
        g.key(x, t + 118., 53., "Fn");
        let wy = (t + 150. + h - 92.) * 0.5;
        g.wheel(814., wy, ((h - 242. - t) * 0.44).min(98.), false);
        g.playback(749., h - 52., 126., "C4");
        g.screw(952., h - 35.);
        g.screw(26., top + 109.);
    } else if aps || compact {
        let entry = matches!(id, "sony-a6000" | "sony-a6100");
        let first_c = id == "sony-a7c";
        let cy = (top + t - 20.) * 0.5;
        let finder_w = if compact {
            192.
        } else if entry {
            208.
        } else {
            224.
        };
        g.finder(finder_w / 2. + 24., top + 4., finder_w, t - top - 32.);
        g.disc(finder_w + 51., cy, 22., RUBBER);
        g.disc(finder_w + 51., cy, 16., GRAPHITE);
        if aps {
            if id != "sony-a6600" {
                g.key(536., cy, 74., "");
                g.shape(
                    &[
                        [530., cy - 16.],
                        [546., cy - 16.],
                        [537., cy - 2.],
                        [545., cy - 2.],
                        [529., cy + 18.],
                        [533., cy + 3.],
                        [525., cy + 3.],
                    ],
                    SILK,
                );
            } else {
                g.key(535., cy, 45., "C3");
            }
            g.print(
                if id == "sony-a6000" { "AVCHD" } else { "4K" },
                395.,
                cy - 11.,
                22.,
                ink,
            );
            if id == "sony-a6000" {
                g.print("24.3 MEGAPIXELS", 397., cy + 17., 13., ink);
            }
            g.key(659., cy, 89., "MENU");
            if !entry {
                g.rect(745., cy - 36., 79., 74., 34., RUBBER);
                g.rect(774., cy - 28., 81., 14., 6., GRAPHITE);
                g.print("AF/MF", 788., cy - 48., 14., ink);
            }
            g.key(784., cy, 54., "AEL");
            g.disc(965., cy + 44., 22., SEAM);
            g.disc(965., cy + 44., 10., REC);
        } else {
            g.key(480., cy, 92., "MENU");
            if !first_c {
                g.key(617., cy, 48., "C1");
            }
            g.key(757., cy, 92., "AF-ON");
            g.roller(869., top + 7., 97., 35.);
        }
        g.key(762., t + 29., 49., "Fn");
        let wy = (t + 62. + h - 86.) * 0.5;
        g.wheel(818., wy, ((h - t - 145.) * 0.45).min(103.), false);
        let delete = match id {
            "sony-a6600" => "C4",
            "sony-a7c" => "C",
            _ => "C2",
        };
        g.playback(751., h - 49., 130., delete);
        if !entry && !first_c {
            g.screw(950., h - 31.);
        }
    } else if cinema {
        let y = top + 58.;
        g.key(137., y, 114., "");
        g.rect(139., y - 17., 9., 32., 3., SILK);
        g.print("I", 85., y - 34., 17., ink);
        g.print("O", 184., y - 34., 15., ink);
        g.key(260., y, 88., "MODE");
        g.rect(354., y - 6., 126., 12., 5., [109, 110, 110]);
        g.key(558., y, 89., "MENU");
        g.roller(691., 21., 120., 41.);
        g.print("FOCUS MAG", 767., t - 32., 15., ink);
        g.key(767., t + 16., 48., "5");
        g.key(767., t + 95., 48., "Fn");
        g.wheel(796., (t + 126. + h - 89.) / 2., 89., true);
        g.playback(750., h - 53., 97., "4");
        for i in 0..12 {
            g.rect(962., t + 6. + i as f32 * 21., 21., 9., 4., SEAM);
        }
        g.screw(946., h - 38.);
        g.screw(42., y);
    } else {
        let original = id == "sony-zv-e10";
        let full = id == "sony-zv-e1";
        let y = (top + t - 21.) * 0.5;
        let menu = if full {
            528.
        } else if original {
            649.
        } else {
            689.
        };
        g.key(menu, y, 91., "MENU");
        if full {
            g.key(676., y, 48., "C2");
            g.roller(818., top + 3., 114., 40.);
        }
        g.print("SONY", 178., y, 27., ink);
        g.key(797., t + 26., 52., "Fn");
        let wy = (t + 61. + h - 85.) * 0.5;
        g.wheel(833., wy, if full { 94. } else { 87. }, false);
        g.playback(783., h - 48., 100., "");
        g.screw(948., h - 33.);
    }
    // Fine, deterministic grain on the painted metal and coarser rubber grip.
    let stride = g.g.0.width() as usize;
    for (i, p) in g.g.0.pixels().iter().enumerate() {
        if p.alpha() == 0 {
            continue;
        }
        let (x, y) = (i % stride, i / stride);
        let hash = (x as u32).wrapping_mul(0x9e3779b9) ^ (y as u32).wrapping_mul(0x85ebca6b);
        let grain = (((hash ^ (hash >> 13)).wrapping_mul(0xc2b2ae35) >> 28) as i16) - 8;
        let u = x as f32 / scale;
        let v = y as f32 / scale;
        let on_rest = u > rest + 5. && u < 974. && v > top + 43. && v < top + h * 0.35;
        let amount = if on_rest {
            // Stippled rubber, with grazing light along each raised dimple.
            let row = (v / 7.).floor() as i32;
            let dx = (u + 3.5 * (row & 1) as f32) % 7. - 3.5;
            let dy = v % 7. - 3.5;
            grain
                + if dx * dx + dy * dy < 8. {
                    (-dy * 3.) as i16
                } else {
                    0
                }
        } else if u > 925. {
            grain
        } else {
            grain / 2
        };
        let px = p.demultiply();
        let rgb = shade([px.red(), px.green(), px.blue()], amount);
        if let Some(dst) = out.get_pixel_mut_checked(
            (area.x.round() as i32 + x as i32) as u32,
            (area.y.round() as i32 + y as i32) as u32,
        ) {
            blend(&mut dst.0, rgb, p.alpha());
        }
    }
    for (label, x, y, size, color) in g.labels {
        Font::new(size * scale, color).bold().draw(
            out,
            label,
            area.x + x * scale,
            area.y + y * scale,
            Align::Center,
            (label.len() as f32 * 0.69 + 0.45) * size * scale,
        );
    }
    Ok(())
}
