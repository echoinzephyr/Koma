use super::{
    document::{Document, Rect, Template},
    layout::layout,
    StudioDraft,
};
use crate::{
    models::{AssetKind, MediaAsset},
    protocol::MediaRegistry,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, VecDeque},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preset {
    pub id: Template,
    pub thumbnail: super::layout::Layout,
    pub name: &'static str,
    pub subtitle: &'static str,
    pub default_orientation: &'static str,
    pub default_aspect: &'static str,
}
pub fn presets() -> Vec<Preset> {
    use Template::*;
    [
        (
            MirrorTop,
            "镜中景",
            "机身实景屏幕居上 / 全幅作品承底",
            "portrait",
            "3:4",
        ),
        (
            GalleryFootnote,
            "光影注脚",
            "画廊留白主图 / 品牌字标与双行参数",
            "landscape",
            "4:3",
        ),
        (
            MirrorBottom,
            "倒置镜中景",
            "大图视觉优先 / 机身与参数落款居中",
            "portrait",
            "3:4",
        ),
        (
            SideProfile,
            "侧影",
            "非对称双栏编排 / 机身与参数侧边陈列",
            "landscape",
            "16:9",
        ),
        (
            EditorialSpread,
            "光的对页",
            "画册对页构图 / 满幅影像与留白页眉",
            "landscape",
            "4:3",
        ),
        (
            DailyJournal,
            "一日手记",
            "摄影手记卡片 / 日期印章与画面色卡",
            "portrait",
            "4:5",
        ),
    ]
    .into_iter()
    .map(
        |(id, name, subtitle, default_orientation, default_aspect)| Preset {
            id,
            name,
            subtitle,
            default_orientation,
            default_aspect,
            thumbnail: layout(
                &Document {
                    template_id: id,
                    orientation: default_orientation.into(),
                    aspect_preset: default_aspect.into(),
                    ..Default::default()
                },
                (1800, 1200),
                1.5,
                640,
            ),
        },
    )
    .collect()
}

#[derive(Default)]
struct History {
    now: Document,
    undo: VecDeque<Document>,
    redo: Vec<Document>,
    gesture: Option<u64>,
}
impl History {
    fn commit(&mut self, d: Document, gesture: Option<u64>) -> Result<(), String> {
        d.validate()?;
        if self.now == d {
            return Ok(());
        }
        if gesture.is_none() || self.gesture != gesture {
            if self.undo.len() >= 80 {
                self.undo.pop_front();
            }
            self.undo.push_back(self.now.clone());
        }
        self.gesture = gesture;
        self.redo.clear();
        self.now = d;
        Ok(())
    }
    fn pan(
        &mut self,
        id: u64,
        src: (u32, u32),
        area: Rect,
        dx: f32,
        dy: f32,
    ) -> Result<(), String> {
        let mut doc = if self.gesture == Some(id) {
            self.undo.back().unwrap()
        } else {
            &self.now
        }
        .clone();
        if doc.photo_fit == "contain" {
            return Ok(());
        }
        let crop = area.crop(src, &doc);
        let shift = |start: f32, delta: f32, extent: f32, flip: bool| {
            if extent <= 0.001 {
                0.
            } else {
                (start + if flip { delta } else { -delta } / extent).clamp(-1., 1.)
            }
        };
        doc.photo_offset_x = shift(
            doc.photo_offset_x,
            dx,
            (src.0 as f32 - crop.w) * area.w / (2. * crop.w),
            doc.photo_flip_h,
        );
        doc.photo_offset_y = shift(
            doc.photo_offset_y,
            dy,
            (src.1 as f32 - crop.h) * area.h / (2. * crop.h),
            doc.photo_flip_v,
        );
        self.commit(doc, Some(id))
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Edit {
    Patch {
        fields: serde_json::Map<String, serde_json::Value>,
        gesture: Option<u64>,
    },
    Template {
        id: Template,
    },
    Pan {
        gesture: u64,
        dx: f32,
        dy: f32,
    },
    Undo,
    Redo,
    Reset,
    Select {
        id: String,
    },
    Draft {
        id: String,
    },
    Sync {
        ids: Vec<String>,
    },
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub session_id: String,
    pub revision: u64,
    pub active: String,
    pub ids: Vec<String>,
    pub document: Document,
    pub can_undo: bool,
    pub can_redo: bool,
}
pub struct Session {
    pub epoch: u64,
    pub id: String,
    pub active: String,
    pub ids: Vec<String>,
    pub revision: u64,
    history: HashMap<String, History>,
    fingerprints: HashMap<String, String>,
    pub geometry: Option<((u32, u32), f32, u32)>,
    pub ticket: Arc<AtomicU64>,
}
fn photo(reg: &MediaRegistry, id: &str, epoch: u64) -> Result<MediaAsset, String> {
    reg.get_visible_asset(id, epoch)
        .filter(|a| a.kind != AssetKind::Video)
        .ok_or_else(|| "照片不可用或图库已切换，请重新打开工坊".into())
}
fn restore(draft: &StudioDraft) -> Result<Document, String> {
    let value: serde_json::Value =
        serde_json::from_str(&draft.state_json).map_err(|e| e.to_string())?;
    if !value["cameraId"].is_string() || !value["templateId"].is_string() {
        return Err("无法识别草稿".into());
    }
    let legacy = value.get("version").is_none();
    let mut d: Document = serde_json::from_value(value).map_err(|e| e.to_string())?;
    if legacy {
        d.manual_camera = !d.camera_id.is_empty()
    }
    d.validate()?;
    Ok(d)
}
fn sync_style(dest: &mut Document, src: &Document) {
    let old = dest.clone();
    *dest = Document {
        photo_zoom: old.photo_zoom,
        photo_offset_x: old.photo_offset_x,
        photo_offset_y: old.photo_offset_y,
        photo_flip_h: old.photo_flip_h,
        photo_flip_v: old.photo_flip_v,
        photo_fit: old.photo_fit,
        camera_id: old.camera_id,
        manual_camera: old.manual_camera,
        colorway_id: old.colorway_id,
        ..src.clone()
    };
}
impl Session {
    pub fn new(reg: &MediaRegistry, mut ids: Vec<String>, active: String) -> Result<Self, String> {
        let mut s = Self {
            epoch: reg.epoch(),
            id: uuid::Uuid::new_v4().to_string(),
            active: active.clone(),
            ids: Vec::new(),
            revision: 0,
            history: HashMap::new(),
            fingerprints: HashMap::new(),
            geometry: None,
            ticket: Default::default(),
        };
        ids.push(active);
        for id in ids {
            s.add(reg, &id)?;
        }
        Ok(s)
    }
    fn add(&mut self, reg: &MediaRegistry, id: &str) -> Result<(), String> {
        if !self.history.contains_key(id) {
            let asset = photo(reg, id, self.epoch)?;
            let mut h = History::default();
            if let Some(prev) = self.history.get(&self.active) {
                sync_style(&mut h.now, &prev.now)
            }
            self.fingerprints.insert(id.into(), asset.fingerprint);
            self.history.insert(id.into(), h);
            self.ids.push(id.into());
        }
        Ok(())
    }
    pub fn snapshot(
        &self,
        reg: &MediaRegistry,
        id: &str,
    ) -> Result<(MediaAsset, Document), String> {
        let asset = photo(reg, id, self.epoch)?;
        if self.fingerprints.get(id) != Some(&asset.fingerprint) {
            return Err("照片已变更，请重新打开工坊".into());
        }
        Ok((asset, self.history[id].now.clone()))
    }
    pub fn view(&self) -> View {
        let h = &self.history[&self.active];
        View {
            session_id: self.id.clone(),
            revision: self.revision,
            active: self.active.clone(),
            ids: self.ids.clone(),
            document: h.now.clone(),
            can_undo: !h.undo.is_empty(),
            can_redo: !h.redo.is_empty(),
        }
    }
    pub fn apply(
        &mut self,
        reg: &MediaRegistry,
        edit: Edit,
        drafts: &[StudioDraft],
    ) -> Result<View, String> {
        let h = self.history.get_mut(&self.active).unwrap();
        match edit {
            Edit::Patch { fields, gesture } => {
                let mut v = serde_json::to_value(&h.now).unwrap();
                for (key, val) in fields {
                    if key == "version" || v.get(&key).is_none() {
                        return Err("未知的工坊参数".into());
                    }
                    v[key] = val;
                }
                h.commit(
                    serde_json::from_value(v).map_err(|e| e.to_string())?,
                    gesture,
                )?;
            }
            Edit::Template { id } => {
                let p = presets().into_iter().find(|p| p.id == id).unwrap();
                h.commit(
                    Document {
                        template_id: id,
                        orientation: p.default_orientation.into(),
                        aspect_preset: p.default_aspect.into(),
                        ..h.now.clone()
                    },
                    None,
                )?;
            }
            Edit::Pan { gesture, dx, dy } => {
                let (src, aspect, edge) = self.geometry.ok_or("预览尚未就绪")?;
                let plan = layout(&h.now, src, aspect, edge);
                h.pan(
                    gesture,
                    src,
                    plan.photo,
                    dx * plan.width as f32,
                    dy * plan.height as f32,
                )?;
            }
            Edit::Reset => h.commit(
                Document {
                    manual_camera: h.now.manual_camera,
                    camera_id: h.now.camera_id.clone(),
                    colorway_id: h.now.colorway_id.clone(),
                    ..Default::default()
                },
                None,
            )?,
            Edit::Undo => {
                if let Some(prev) = h.undo.pop_back() {
                    h.gesture = None;
                    h.redo.push(std::mem::replace(&mut h.now, prev));
                }
            }
            Edit::Redo => {
                if let Some(next) = h.redo.pop() {
                    h.gesture = None;
                    h.undo.push_back(std::mem::replace(&mut h.now, next));
                }
            }
            Edit::Select { id } => {
                self.add(reg, &id)?;
                self.snapshot(reg, &id)?;
                self.active = id;
                self.geometry = None;
            }
            Edit::Draft { id } => {
                let draft = drafts.iter().find(|d| d.id == id).ok_or("草稿不存在")?;
                let doc = restore(draft)?;
                self.add(reg, &draft.asset_id)?;
                self.snapshot(reg, &draft.asset_id)?;
                self.active = draft.asset_id.clone();
                self.history
                    .get_mut(&self.active)
                    .unwrap()
                    .commit(doc, None)?;
                self.geometry = None;
            }
            Edit::Sync { ids } => {
                let src = h.now.clone();
                for (id, h) in &mut self.history {
                    if id != &self.active && ids.contains(id) {
                        let mut d = h.now.clone();
                        sync_style(&mut d, &src);
                        h.commit(d, None)?;
                    }
                }
            }
        }
        self.revision += 1;
        self.ticket.fetch_add(1, Ordering::Release);
        Ok(self.view())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn gesture_uses_start_and_one_undo() {
        let mut h = History::default();
        let r = Rect::new(0., 0., 100., 100.);
        h.pan(42, (200, 100), r, 5., 0.).unwrap();
        h.pan(42, (200, 100), r, 10., 0.).unwrap();
        assert_eq!(h.now.photo_offset_x, -0.2);
        assert_eq!(h.undo.len(), 1);
        assert_eq!(h.undo[0], Document::default());
    }
    #[test]
    fn draft_versioning() {
        let mut draft = StudioDraft {
            id: "a".into(),
            name: "a".into(),
            asset_id: "a".into(),
            template_id: "mirror_top".into(),
            camera_id: "sony-a6700".into(),
            state_json: r#"{"templateId":"mirror_top","cameraId":"sony-a6700"}"#.into(),
            updated_at: 0,
        };
        assert!(restore(&draft).unwrap().manual_camera);
        draft.state_json = serde_json::to_string(&Document::default()).unwrap();
        assert!(!restore(&draft).unwrap().manual_camera);
        draft.state_json = draft.state_json.replace("\"version\":1", "\"version\":2");
        assert!(restore(&draft).is_err());
    }
}
