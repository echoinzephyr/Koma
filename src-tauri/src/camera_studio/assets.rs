use super::{read_custom_camera_image, CameraModelSpec};
use crate::db::Database;
use image::RgbaImage;
use std::{
    path::Path,
    sync::{Arc, OnceLock},
};

pub type Quad = [[f32; 2]; 4];
pub struct Body {
    pub image: RgbaImage,
    pub aspect: f32,
    pub quad: Quad,
    pub bundled: bool,
}
const A6700: Quad = [
    [0.176203, 0.554633],
    [0.653951, 0.55325],
    [0.637602, 0.948824],
    [0.176203, 0.948824],
];
impl Body {
    pub fn from_bytes(bytes: &[u8], quad: Quad, bundled: bool) -> Result<Arc<Self>, String> {
        let image = image::load_from_memory(bytes)
            .map_err(|e| e.to_string())?
            .into_rgba8();
        let aspect = image.width() as f32 / image.height() as f32;
        Ok(Arc::new(Self {
            image,
            aspect,
            quad,
            bundled,
        }))
    }
    pub fn bundled(id: &str) -> Option<Arc<Self>> {
        static SONY: OnceLock<Option<Arc<Body>>> = OnceLock::new();
        if id != "sony-a6700" {
            return None;
        }
        SONY.get_or_init(|| {
            Self::from_bytes(
                include_bytes!("../../../src/assets/camera-bodies/sony-a6700.png"),
                A6700,
                true,
            )
            .ok()
        })
        .clone()
    }
    pub fn load(root: &Path, db: &Database, camera: &CameraModelSpec) -> Option<Arc<Self>> {
        if camera.custom_image_path.is_some() || camera.is_custom {
            if let Ok(body) = read_custom_camera_image(root, db, &camera.id)
                .and_then(|bytes| Self::from_bytes(&bytes, camera.screen_quad, false))
            {
                return Some(body);
            }
        }
        Self::bundled(&camera.id)
    }
}
