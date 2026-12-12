use super::{
    document::{Document, Widget},
    layout::{Align, Item, Label},
    text::{blend, hex, Font, Rgb},
    CameraModelSpec,
};
use crate::models::MediaAsset;
use chrono::NaiveDateTime;
use image::RgbImage;

pub struct Labels {
    title: String,
    brand: String,
    model: String,
    subtitle: String,
    params: [String; 4],
    line: String,
    pub hud: String,
    date: Option<NaiveDateTime>,
    accent: Option<(String, Rgb)>,
    pub light: bool,
    primary: Rgb,
    secondary: Rgb,
    muted: Rgb,
}
fn choose(override_text: &str, default: &str) -> String {
    if override_text.trim().is_empty() {
        default.trim().into()
    } else {
        override_text.trim().into()
    }
}
impl Labels {
    pub fn new(asset: &MediaAsset, d: &Document, camera: Option<&CameraModelSpec>) -> Self {
        let e = &asset.exif;
        let f = e
            .focal_length
            .as_deref()
            .unwrap_or("")
            .trim()
            .trim_end_matches("mm")
            .trim();
        let a = e
            .aperture
            .as_deref()
            .unwrap_or("")
            .trim()
            .trim_start_matches(['F', 'f', '/']);
        let t = e
            .shutter_speed
            .as_deref()
            .unwrap_or("")
            .trim()
            .trim_end_matches('s');
        let iso = e
            .iso
            .filter(|i| *i > 0)
            .map(|i| i.to_string())
            .unwrap_or_default();
        let params = [f, a, t, &iso].map(|s| choose(s, "--"));
        let line = [
            (!f.is_empty()).then(|| format!("{f}mm")),
            (!a.is_empty()).then(|| format!("f/{a}")),
            (!t.is_empty()).then(|| format!("{t}s")),
            (!iso.is_empty()).then(|| format!("ISO {iso}")),
        ]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join("   ");
        let hud = [
            (!t.is_empty()).then(|| format!("{t}s")),
            (!a.is_empty()).then(|| format!("F{a}")),
            (!iso.is_empty()).then(|| format!("ISO {iso}")),
        ]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join("   ");
        let date = if e.has_original_time {
            NaiveDateTime::parse_from_str(&asset.captured_at, "%Y-%m-%dT%H:%M:%S")
                .or_else(|_| NaiveDateTime::parse_from_str(&asset.captured_at, "%Y-%m-%d %H:%M:%S"))
                .ok()
        } else {
            None
        };
        let date_str = date
            .map(|v| v.format("%Y / %m / %d").to_string())
            .unwrap_or_default();
        let name = camera
            .map(|c| c.display_name.as_str())
            .unwrap_or_else(|| e.camera_model.as_deref().unwrap_or(""));
        let [r, g, b] = hex(&d.canvas_bg);
        let light = (299 * r as u32 + 587 * g as u32 + 114 * b as u32) >= 137700;
        let [primary, secondary, muted] = if light {
            ["18191D", "525660", "848995"]
        } else {
            ["F4F5F8", "B7BCC8", "7E8494"]
        }
        .map(hex);
        Self {
            params,
            line,
            hud,
            date,
            light,
            primary,
            secondary,
            muted,
            accent: camera.and_then(|c| {
                Some((
                    c.accent_token.clone()?,
                    hex(c.accent_token_hex.as_deref().unwrap_or("FF5A26")),
                ))
            }),
            title: choose(&d.custom_title, name),
            brand: choose(
                &d.custom_title,
                camera.map(|c| c.brand.as_str()).unwrap_or(""),
            ),
            model: choose(&d.custom_subtitle, name),
            subtitle: choose(
                &d.custom_subtitle,
                &choose(e.lens_model.as_deref().unwrap_or(""), &date_str),
            ),
        }
    }
    fn date(&self, fmt: &str) -> String {
        self.date
            .map(|t| t.format(fmt).to_string())
            .unwrap_or_default()
    }
    pub fn draw(&self, img: &mut RgbImage, d: &Document, items: &[Item], palette: &[String]) {
        use Label::{Brand, CustomSubtitle, Day, Model, Params, Subtitle, Title, Year};
        for &Item {
            x,
            y,
            size: s,
            width: w,
            align,
            label,
        } in items
        {
            let mut draw = |font: Font, value: &str| font.draw(img, value, x, y, align, w);

            match label {
                Title | Brand => {
                    let mut font = Font::new(s, self.primary).bold();
                    font.accent = self.accent.clone();
                    draw(
                        font,
                        if matches!(label, Title) {
                            &self.title
                        } else {
                            &self.brand
                        },
                    )
                }
                Model => draw(Font::new(s, self.muted), &self.model),
                Subtitle => draw(Font::new(s, self.muted), &self.subtitle),
                CustomSubtitle => draw(Font::new(s, self.secondary), &d.custom_subtitle),
                Params => draw(Font::new(s, self.secondary).mono(), &self.line),
                Day => draw(
                    Font::new(s, self.primary).bold(),
                    &self.date("%b %d").to_uppercase(),
                ),
                Year => draw(Font::new(s, self.muted).mono(), &self.date("%Y   %H:%M")),
                Label::Widget(kind) => {
                    let start = |width: f32| match align {
                        Align::Left => x,
                        Align::Center => x - width / 2.,
                        Align::Right => x - width,
                    };
                    match kind {
                        Widget::None => {}
                        Widget::TimeBig => draw(
                            Font::new((s * 0.044).max(18.), self.primary).bold(),
                            &self.date("%H:%M"),
                        ),
                        Widget::RetroStamp => draw(
                            Font::new((s * 0.022).max(13.), hex("FF842B")).mono().bold(),
                            &self.date("'%y %m %d"),
                        ),
                        Widget::VerticalDate => {
                            let mut font = Font::new((s * 0.013).max(10.), self.secondary).mono();
                            font.vertical = true;
                            font.draw(img, &self.date("%Y-%m-%d   %H:%M"), x, y, Align::Center, w)
                        }
                        Widget::EditorialDate => {
                            let small = (s * 0.013).max(10.);
                            let large = (s * 0.023).max(15.);
                            Font::new(small, self.muted).mono().draw(
                                img,
                                &self.date("%b %Y").to_uppercase(),
                                x,
                                y - large * 0.65,
                                align,
                                w,
                            );
                            Font::new(large, self.primary).bold().draw(
                                img,
                                &self.date("%Y / %m / %d"),
                                x,
                                y + small * 0.55,
                                align,
                                w,
                            );
                        }
                        Widget::ParamStack => {
                            let cw = (w / 4.).min(s * 0.088);
                            let v = (s * 0.019).max(12.);
                            let u = (s * 0.012).max(9.5);
                            for (i, unit) in ["mm", "f", "s", "ISO"].iter().enumerate() {
                                let cx = start(4. * cw) + cw * (i as f32 + 0.5);
                                Font::new(v, self.primary).bold().draw(
                                    img,
                                    &self.params[i],
                                    cx,
                                    y - u * 0.65,
                                    Align::Center,
                                    cw,
                                );
                                Font::new(u, self.muted).mono().draw(
                                    img,
                                    unit,
                                    cx,
                                    y + v * 0.62,
                                    Align::Center,
                                    cw,
                                );
                            }
                        }
                        Widget::ColorPalette => {
                            let side = (s * 0.025).max(14.);
                            let gap = (side * 0.32).max(5.);
                            let sx = start(side * 5. + gap * 4.);
                            for (i, col) in palette.iter().take(5).enumerate() {
                                let cx = sx + i as f32 * (side + gap) + side / 2.;
                                let color = hex(col);
                                for iy in
                                    (y - side / 2.).floor() as i32..(y + side / 2.).ceil() as i32
                                {
                                    for ix in (cx - side / 2.).floor() as i32
                                        ..(cx + side / 2.).ceil() as i32
                                    {
                                        let dx =
                                            ((ix as f32 + 0.5 - cx).abs() - side * 0.25).max(0.);
                                        let dy =
                                            ((iy as f32 + 0.5 - y).abs() - side * 0.25).max(0.);
                                        if let Some(p) =
                                            img.get_pixel_mut_checked(ix as u32, iy as u32)
                                        {
                                            blend(
                                                &mut p.0,
                                                color,
                                                ((side * 0.25 + 0.5 - (dx * dx + dy * dy).sqrt())
                                                    * 255.)
                                                    as u8,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
