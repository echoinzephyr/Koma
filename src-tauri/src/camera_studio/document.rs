use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum Template {
    #[default]
    MirrorTop,
    MirrorBottom,
    GalleryFootnote,
    SideProfile,
    EditorialSpread,
    DailyJournal,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum Widget {
    #[default]
    None,
    TimeBig,
    EditorialDate,
    VerticalDate,
    RetroStamp,
    ParamStack,
    ColorPalette,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Document {
    pub version: u16,
    pub template_id: Template,
    pub orientation: String,
    pub aspect_preset: String,
    pub canvas_bg: String,
    pub paper_grain: f32,
    pub camera_id: String,
    pub manual_camera: bool,
    pub colorway_id: String,
    pub camera_scale: f32,
    pub show_camera_body: bool,
    pub show_lcd_hud: bool,
    pub show_lcd_glass: bool,
    pub show_camera_title: bool,
    pub show_exif_line: bool,
    pub custom_title: String,
    pub custom_subtitle: String,
    pub exif_widget: Widget,
    pub photo_radius: f32,
    pub photo_padding: f32,
    pub photo_shadow: f32,
    pub photo_flip_h: bool,
    pub photo_flip_v: bool,
    pub photo_zoom: f32,
    pub photo_offset_x: f32,
    pub photo_offset_y: f32,
    pub photo_fit: String,
}

impl Default for Document {
    fn default() -> Self {
        Self {
            version: 1,
            template_id: Template::MirrorTop,
            orientation: "portrait".into(),
            aspect_preset: "3:4".into(),
            canvas_bg: "#F7F6F2".into(),
            paper_grain: 18.,
            camera_id: String::new(),
            manual_camera: false,
            colorway_id: "black".into(),
            camera_scale: 1.,
            show_camera_body: true,
            show_lcd_hud: true,
            show_lcd_glass: true,
            show_camera_title: true,
            show_exif_line: true,
            custom_title: String::new(),
            custom_subtitle: String::new(),
            exif_widget: Widget::None,
            photo_radius: 8.,
            photo_padding: 1.,
            photo_shadow: 28.,
            photo_flip_h: false,
            photo_flip_v: false,
            photo_zoom: 1.,
            photo_offset_x: 0.,
            photo_offset_y: 0.,
            photo_fit: "cover".into(),
        }
    }
}

impl Document {
    pub fn validate(&self) -> Result<(), String> {
        if self.version != 1
            || !matches!(self.orientation.as_str(), "portrait" | "landscape")
            || !matches!(
                self.aspect_preset.as_str(),
                "auto" | "1:1" | "3:4" | "4:3" | "4:5" | "2:3" | "16:9"
            )
            || !matches!(self.photo_fit.as_str(), "cover" | "contain")
            || self.custom_title.len() > 4096
            || self.custom_subtitle.len() > 4096
            || self.camera_id.len() > 256
            || self.colorway_id.len() > 256
            || self.canvas_bg.len() != 7
            || !self.canvas_bg.starts_with('#')
            || !self.canvas_bg.as_bytes()[1..]
                .iter()
                .all(u8::is_ascii_hexdigit)
            || !(0.45..=1.6).contains(&self.photo_padding)
            || !(0.5..=1.6).contains(&self.camera_scale)
            || !(1.0..=3.).contains(&self.photo_zoom)
            || ![self.paper_grain, self.photo_radius, self.photo_shadow]
                .iter()
                .all(|v| (0.0..=100.).contains(v))
            || ![self.photo_offset_x, self.photo_offset_y]
                .iter()
                .all(|v| (-1.0..=1.).contains(v))
        {
            return Err("创意工坊文档版本或参数无效".into());
        }
        Ok(())
    }

    pub fn dimensions(&self, src: (u32, u32), edge: u32) -> (u32, u32) {
        let landscape = self.orientation == "landscape";
        let ratio: f64 = match self.aspect_preset.as_str() {
            "1:1" => 1.,
            "3:4" | "4:3" => 0.75,
            "4:5" => 0.8,
            "2:3" => 2. / 3.,
            "16:9" => 9. / 16.,
            _ => {
                let aspect = src.0.max(1) as f64 / src.1.max(1) as f64;
                if landscape {
                    1.0 / (aspect * 0.92).clamp(1.08, 1.65)
                } else {
                    (aspect * 0.72).clamp(0.62, 0.86)
                }
            }
        };
        let short = (edge as f64 * ratio).round().max(1.) as u32;
        if landscape {
            (edge, short)
        } else {
            (short, edge)
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}
impl Rect {
    pub fn new(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self { x, y, w, h }
    }
    pub fn fit(self, aspect: f32) -> Self {
        let w = self.w.min(self.h * aspect);
        let h = w / aspect;
        Self::new(self.x + (self.w - w) / 2., self.y + (self.h - h) / 2., w, h)
    }
    pub fn crop(self, src: (u32, u32), d: &Document) -> Self {
        let (w, h) = (src.0 as f32, src.1 as f32);
        let scale = (w / self.w).min(h / self.h) / d.photo_zoom;
        let (cw, ch) = (self.w * scale, self.h * scale);
        Self::new(
            (w - cw).max(0.) * (1. + d.photo_offset_x) / 2.,
            (h - ch).max(0.) * (1. + d.photo_offset_y) / 2.,
            cw,
            ch,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_ranges_and_keeps_legacy_aspects() {
        let mut d: Document =
            serde_json::from_str(r#"{"aspectPreset":"4:3","orientation":"landscape"}"#).unwrap();
        d.validate().unwrap();
        assert_eq!(d.dimensions((1000, 900), 3200), (3200, 2400));
        d.aspect_preset = "auto".into();
        assert_eq!(d.dimensions((1000, 2000), 1200), (1200, 1111));
        d.photo_zoom = 9.;
        assert!(d.validate().is_err());
        assert!(serde_json::from_str::<Document>(r#"{"templateId":"bad"}"#).is_err());
    }
}
