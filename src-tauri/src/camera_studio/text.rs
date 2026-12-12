use super::layout::Align;
use cosmic_text::{
    Attrs, Buffer, Color, Family, FontSystem, Metrics, Shaping, SwashCache, Weight, Wrap,
};
use image::RgbImage;
use std::sync::{Mutex, OnceLock};

pub type Rgb = [u8; 3];
pub fn hex(s: &str) -> Rgb {
    let v = u32::from_str_radix(s.trim_start_matches('#'), 16).unwrap_or_default();
    [(v >> 16) as u8, (v >> 8) as u8, v as u8]
}
pub fn blend(dst: &mut [u8], src: Rgb, alpha: u8) {
    let a = alpha as u32;
    for (d, s) in dst.iter_mut().zip(src) {
        *d = ((*d as u32 * (255 - a) + s as u32 * a + 127) / 255) as u8;
    }
}
pub fn dot(img: &mut RgbImage, x: i32, y: i32, src: Rgb, a: u8) {
    if let Some(px) = img.get_pixel_mut_checked(x as u32, y as u32) {
        blend(&mut px.0, src, a)
    }
}
pub struct Font {
    pub color: Rgb,
    pub size: f32,
    pub bold: bool,
    pub mono: bool,
    pub vertical: bool,
    pub accent: Option<(String, Rgb)>,
}
impl Font {
    pub fn new(size: f32, color: Rgb) -> Self {
        Self {
            size,
            color,
            bold: false,
            mono: false,
            vertical: false,
            accent: None,
        }
    }
    pub fn mono(mut self) -> Self {
        self.mono = true;
        self
    }
    pub fn bold(mut self) -> Self {
        self.bold = true;
        self
    }
    pub fn draw(&self, img: &mut RgbImage, value: &str, x: f32, y: f32, align: Align, limit: f32) {
        self.draw_measured(img, value, x, y, align, limit);
    }
    pub fn draw_measured(
        &self,
        img: &mut RgbImage,
        value: &str,
        x: f32,
        y: f32,
        align: Align,
        limit: f32,
    ) -> f32 {
        if value.trim().is_empty() || limit <= 0. {
            return 0.;
        }
        let value = value.replace(['\r', '\n', '\t'], " ");
        let mut lock = fonts().lock().unwrap_or_else(|e| e.into_inner());
        let (system, cache) = &mut *lock;
        if cache.image_cache.len() > 4096 {
            *cache = SwashCache::new()
        }
        let attrs = Attrs::new()
            .family(Family::Name(if self.mono {
                "Consolas"
            } else {
                "Segoe UI"
            }))
            .weight(if self.bold {
                Weight::BOLD
            } else {
                Weight::NORMAL
            });
        let mut size = self.size.max(1.);
        let mut buffer = Buffer::new(system, Metrics::new(size, size * 1.25));
        buffer.set_wrap(system, Wrap::None);
        if let Some((token, [r, g, b])) = &self.accent {
            if let Some((head, tail)) = value.split_once(token) {
                buffer.set_rich_text(
                    system,
                    [
                        (head, attrs.clone()),
                        (token.as_str(), attrs.clone().color(Color::rgb(*r, *g, *b))),
                        (tail, attrs.clone()),
                    ],
                    &attrs,
                    Shaping::Advanced,
                    None,
                );
            } else {
                buffer.set_text(system, &value, &attrs, Shaping::Advanced);
            }
        } else {
            buffer.set_text(system, &value, &attrs, Shaping::Advanced);
        }
        let mut width = buffer.layout_runs().next().map_or(0., |r| r.line_w);
        let original_width = width;
        if width > limit {
            size = (size * limit / width).max(1.);
            buffer.set_metrics(system, Metrics::new(size, size * 1.25));
            width = buffer.layout_runs().next().map_or(0., |r| r.line_w);
        }
        let dx = match align {
            Align::Left => 0.,
            Align::Center => width / 2.,
            Align::Right => width,
        };
        let [r, g, b] = self.color;
        let mid_y = size * 0.625;
        buffer.draw(system, cache, Color::rgb(r, g, b), |px, py, _, _, color| {
            let [r, g, b, a] = color.as_rgba();
            let u = px as f32 - dx;
            let v = py as f32 - mid_y;
            let (xx, yy) = if self.vertical {
                (x + v, y - u)
            } else {
                (x + u, y + v)
            };
            dot(img, xx.round() as i32, yy.round() as i32, [r, g, b], a)
        });
        original_width
    }
}
fn fonts() -> &'static Mutex<(FontSystem, SwashCache)> {
    static FONTS: OnceLock<Mutex<(FontSystem, SwashCache)>> = OnceLock::new();
    FONTS.get_or_init(|| Mutex::new((FontSystem::new(), SwashCache::new())))
}

#[test]
fn shapes_chinese_and_alpha_and_clips_to_canvas() {
    let mut img = RgbImage::new(180, 60);
    Font::new(25., [255; 3]).draw(&mut img, "海边 α6700", 90., 30., Align::Center, 179.);
    assert!(img.pixels().filter(|p| p[0] > 100).count() > 150);
}
