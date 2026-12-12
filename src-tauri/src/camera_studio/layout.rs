use super::document::{Document, Rect, Template, Widget};
use serde::Serialize;
#[derive(Debug, Clone, Copy)]
pub enum Align {
    Left,
    Center,
    Right,
}
use Align::*;
#[derive(Debug, Clone, Copy)]
pub enum Label {
    Title,
    Brand,
    Model,
    Subtitle,
    CustomSubtitle,
    Params,
    Day,
    Year,
    Widget(Widget),
}
#[derive(Debug, Clone)]
pub struct Item {
    pub label: Label,
    pub x: f32,
    pub y: f32,
    pub size: f32,
    pub width: f32,
    pub align: Align,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    pub width: u32,
    pub height: u32,
    pub photo: Rect,
    pub camera: Option<Rect>,
    #[serde(skip)]
    pub items: Vec<Item>,
    #[serde(skip)]
    pub rule: Option<Rect>,
    #[serde(skip)]
    pub fold: Option<f32>,
}
fn centered(x: f32, y: f32, w: f32, h: f32) -> Rect {
    Rect::new(x - w / 2., y - h / 2., w, h)
}
pub fn layout(d: &Document, source: (u32, u32), ratio: f32, edge: u32) -> Layout {
    let (width, height) = d.dimensions(source, edge);
    let (w, h) = (width as f32, height as f32);
    let s = w.min(h);
    let p = s * d.photo_padding;
    let mut items = Vec::with_capacity(6);
    let mut rule = None;
    let mut fold = None;
    let mut text = |label, x, y, size, width, align| {
        let visible = match label {
            Label::Title | Label::Brand | Label::Model | Label::CustomSubtitle => {
                d.show_camera_title
            }
            Label::Subtitle => match d.template_id {
                Template::SideProfile => d.show_camera_title,
                _ => d.show_exif_line || !d.custom_subtitle.trim().is_empty(),
            },
            Label::Params => d.show_exif_line,
            Label::Widget(Widget::None) => false,
            _ => true,
        };
        if visible {
            items.push(Item {
                label,
                x,
                y,
                size,
                width,
                align,
            })
        }
    };
    let cam = |r: Rect| d.show_camera_body.then(|| r.fit(ratio.clamp(0.75, 2.1)));
    let scale = d.camera_scale;
    let extra = if d.exif_widget == Widget::None {
        Widget::ColorPalette
    } else {
        d.exif_widget
    };
    let (mut photo, camera) = match d.template_id {
        Template::MirrorTop | Template::MirrorBottom => {
            let top = d.template_id == Template::MirrorTop;
            let (mx, my) = (p * 0.068, p * 0.056);
            if w <= h * 1.08 {
                let zone = h * 0.35;
                let ph = h - zone - my * 2.1;
                let cy = if top { my } else { my + ph + my * 0.55 };
                let py = if top { my + zone + my * 0.35 } else { my };
                let pw = w - 2. * mx;
                let ty = cy
                    + zone
                        * if d.custom_subtitle.trim().is_empty() {
                            0.1
                        } else {
                            0.068
                        };
                text(Label::Title, w / 2., ty, (s * 0.036).max(16.), pw, Center);
                text(
                    Label::CustomSubtitle,
                    w / 2.,
                    cy + zone * 0.15,
                    s * 0.016,
                    pw,
                    Center,
                );
                text(
                    Label::Params,
                    w / 2.,
                    cy + zone * 0.92,
                    (s * 0.0175).max(11.),
                    pw,
                    Center,
                );
                text(
                    Label::Widget(d.exif_widget),
                    w - mx,
                    if top { py + ph - s * 0.045 } else { ty },
                    s,
                    w * 0.42,
                    Right,
                );
                (
                    Rect::new(mx, py, pw, ph),
                    cam(centered(
                        w / 2.,
                        cy + zone * 0.52,
                        pw * 0.54 * scale,
                        zone * 0.62 * scale,
                    )),
                )
            } else {
                let panel = w * 0.34;
                let px = if top { mx } else { w - mx - panel };
                let cx = px + panel / 2.;
                let x = if top { px + panel + mx * 0.6 } else { mx };
                text(
                    Label::Title,
                    cx,
                    h * 0.2,
                    (s * 0.038).max(16.),
                    panel,
                    Center,
                );
                text(
                    Label::CustomSubtitle,
                    cx,
                    h * 0.25,
                    s * 0.016,
                    panel,
                    Center,
                );
                text(
                    Label::Params,
                    cx,
                    h * 0.76,
                    (s * 0.018).max(11.),
                    panel,
                    Center,
                );
                text(
                    Label::Widget(d.exif_widget),
                    cx,
                    h * 0.86,
                    s,
                    panel * 0.9,
                    Center,
                );
                (
                    Rect::new(x, my, w - panel - mx * 2.5, h - 2. * my),
                    cam(centered(
                        cx,
                        h * 0.48,
                        panel * 0.86 * scale,
                        h * 0.38 * scale,
                    )),
                )
            }
        }
        Template::GalleryFootnote => {
            let (mx, my) = (p * 0.056, p * 0.054);
            let fh = (h * 0.165).max(s * 0.175);
            let pw = w - 2. * mx;
            let ph = h - my - fh - s * 0.024;
            let fy = my + ph + s * 0.02 + fh / 2.;
            let size = (s * 0.04).max(18.);
            text(Label::Brand, mx, fy - size * 0.22, size, pw * 0.29, Left);
            text(
                Label::Model,
                mx,
                fy + size * 0.45,
                (s * 0.015).max(10.),
                pw * 0.29,
                Left,
            );
            if d.show_exif_line {
                text(
                    Label::Widget(Widget::ParamStack),
                    w * 0.52,
                    fy,
                    s,
                    pw * 0.42,
                    Center,
                )
            }
            if d.exif_widget != Widget::ParamStack {
                text(
                    Label::Widget(d.exif_widget),
                    w - mx - s * 0.025,
                    my + s * 0.045,
                    s,
                    pw * 0.4,
                    Right,
                )
            }
            let body = cam(centered(0., fy, pw * 0.24 * scale, fh * 0.72 * scale)).map(|mut b| {
                b.x = w - mx - b.w;
                b
            });
            (Rect::new(mx, my, pw, ph), body)
        }
        Template::SideProfile => {
            let m = p * 0.055;
            let side = (w * 0.28).max(s * 0.34);
            let pw = w - side - m * 2.5;
            let sx = m + pw + m * 0.65;
            let cx = sx + side / 2.;
            rule = Some(Rect::new(sx - m * 0.32, m, 1., h - 2. * m));
            text(
                Label::Title,
                cx,
                m + s * 0.05,
                (s * 0.03).max(15.),
                side,
                Center,
            );
            text(
                Label::Subtitle,
                cx,
                m + s * 0.092,
                (s * 0.014).max(10.),
                side,
                Center,
            );
            if d.show_exif_line {
                text(
                    Label::Widget(Widget::ParamStack),
                    cx,
                    h * 0.76,
                    s * 0.92,
                    side * 0.96,
                    Center,
                )
            }
            text(
                Label::Widget(extra),
                cx,
                h - m - s * 0.04,
                s,
                side * 0.9,
                Center,
            );
            (
                Rect::new(m, m, pw, h - 2. * m),
                cam(centered(
                    cx,
                    h * 0.47,
                    side * 0.88 * scale,
                    h * 0.34 * scale,
                )),
            )
        }
        Template::EditorialSpread => {
            let split = (w * 0.62).round();
            let rw = w - split;
            let cx = split + rw / 2.;
            fold = Some(split);
            text(
                Label::Title,
                cx,
                h * 0.16,
                (s * 0.032).max(16.),
                rw * 0.94,
                Center,
            );
            text(
                Label::Params,
                cx,
                h * 0.72,
                (s * 0.016).max(11.),
                rw * 0.9,
                Center,
            );
            text(
                Label::Subtitle,
                cx,
                h * 0.775,
                (s * 0.014).max(10.),
                rw * 0.9,
                Center,
            );
            text(Label::Widget(extra), cx, h * 0.87, s, rw * 0.82, Center);
            (
                Rect::new(0., 0., split, h),
                cam(centered(cx, h * 0.45, rw * 0.76 * scale, h * 0.34 * scale)),
            )
        }
        Template::DailyJournal => {
            let mx = p * 0.068;
            let head = h * 0.125;
            let foot = h * 0.22;
            let py = head + s * 0.025;
            let ph = h - py - foot - s * 0.03;
            let pw = w - 2. * mx;
            let fy = py + ph + s * 0.03 + foot * 0.44;
            let size = (s * 0.032).max(16.);
            rule = Some(Rect::new(mx, head, pw, 1.));
            text(Label::Day, mx, head * 0.48, size, pw * 0.45, Left);
            text(
                Label::Year,
                mx,
                head * 0.48 + size * 0.72,
                (s * 0.015).max(10.),
                pw * 0.45,
                Left,
            );
            text(
                Label::Title,
                w - mx,
                head * 0.52,
                (s * 0.024).max(14.),
                pw * 0.53,
                Right,
            );
            let body =
                cam(centered(0., fy, pw * 0.34 * scale, foot * 0.72 * scale)).map(|mut b| {
                    b.x = mx;
                    b
                });
            let x = mx + body.map_or(0., |b| b.w + s * 0.038);
            let avail = w - mx - x;
            text(
                Label::Params,
                x,
                fy - s * 0.025,
                (s * 0.017).max(11.),
                avail,
                Left,
            );
            text(
                Label::Subtitle,
                x,
                fy + s * 0.008,
                (s * 0.0145).max(10.),
                avail,
                Left,
            );
            text(Label::Widget(extra), x, fy + s * 0.048, s, avail, Left);
            (Rect::new(mx, py, pw, ph), body)
        }
    };
    if d.photo_fit == "contain" {
        photo = photo.fit(source.0 as f32 / source.1.max(1) as f32)
    }
    Layout {
        width,
        height,
        photo,
        camera,
        items,
        rule,
        fold,
    }
}
