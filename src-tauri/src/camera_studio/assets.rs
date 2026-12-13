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
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Credit {
    pub author: &'static str,
    pub source_url: &'static str,
    pub license: &'static str,
    pub license_url: &'static str,
}

struct Photo {
    id: &'static str,
    finish: &'static str,
    bytes: &'static [u8],
    quad: Quad,
    credit: Credit,
    crop: Option<BackPlane>,
    decoded: OnceLock<Option<Arc<Body>>>,
}

// Multiply the calibration coordinates by scale to get original JPEG pixels.
// Mapping the rear plane discards the top face, table and straps without tinting the finish.
struct BackPlane {
    corners: Quad,
    scale: f32,
    size: (u32, u32),
    radii: [f32; 4],
}
const BY_SA4: &str = "https://creativecommons.org/licenses/by-sa/4.0/";
static PHOTOS: [Photo; 3] = [
    Photo {
        id: "sony-a6700", finish: "black",
        bytes: include_bytes!("../../../src/assets/camera-bodies/sony-a6700.png"),
        quad: A6700,
        credit: Credit {
            author: "Tsungam",
            source_url: "https://commons.wikimedia.org/wiki/File:Sony_Alpha_6700_(DSC_7824).jpg",
            license: "CC BY-SA 4.0", license_url: BY_SA4,
        },
        crop: None,
        decoded: OnceLock::new(),
    },
    Photo {
        id: "sony-a6000", finish: "black",
        bytes: include_bytes!("../../../src/assets/camera-bodies/sony-a6000.jpg"),
        quad: [[0.055,0.363],[0.619,0.363],[0.619,0.932],[0.055,0.932]],
        credit: Credit {
            author: "Jürgen Matern",
            source_url: "https://commons.wikimedia.org/wiki/File:Sony_Alpha_ILCE-6000_APS-C-frame_camera_rear.jpeg",
            license: "CC BY-SA 3.0", license_url: "https://creativecommons.org/licenses/by-sa/3.0/",
        },
        crop: Some(BackPlane {
            corners: [[87.,220.],[997.,220.],[1002.,727.],[88.,731.]],
            scale: 4., size: (2400,1344), radii: [25.,30.,118.,67.],
        }),
        decoded: OnceLock::new(),
    },
    Photo {
        id: "sony-fx30", finish: "cinema-gray",
        bytes: include_bytes!("../../../src/assets/camera-bodies/sony-fx30.jpg"),
        quad: [[0.126,0.290],[0.617,0.290],[0.617,0.945],[0.126,0.945]],
        credit: Credit {
            author: "Macflies",
            source_url: "https://commons.wikimedia.org/wiki/File:The_rear_side_of_the_ILME-FX30.jpg",
            license: "CC BY-SA 4.0", license_url: BY_SA4,
        },
        crop: Some(BackPlane {
            corners: [[57.,134.],[899.,142.],[878.,587.],[67.,579.]],
            scale: 6., size: (2400,1440), radii: [110.,82.,122.,58.],
        }),
        decoded: OnceLock::new(),
    },
];

impl Photo {
    fn decode(&self) -> Result<Arc<Body>, String> {
        let Some(plane) = &self.crop else {
            return Body::from_bytes(self.bytes, self.quad, true);
        };
        let src = image::load_from_memory(self.bytes)
            .map_err(|e| e.to_string())?
            .into_rgb8();
        let [tl, tr, br, bl] = plane.corners;
        let (w, h) = plane.size;
        let [a, _, b, _] = self.quad;
        let image = RgbaImage::from_fn(w, h, |x, y| {
            let (x, y) = (x as f32 + 0.5, y as f32 + 0.5);
            let (u, v) = (x / w as f32, y / h as f32);
            // A small overlap hides rounding at the LCD edge when downsampling.
            if u > a[0] + 0.001 && u < b[0] - 0.001 && v > a[1] + 0.002 && v < b[1] - 0.002 {
                return image::Rgba([0; 4]);
            }
            let corner = match (u < 0.5, v < 0.5) {
                (true, true) => 0,
                (false, true) => 1,
                (false, false) => 2,
                (true, false) => 3,
            };
            let r = plane.radii[corner];
            let dx = (r - x.min(w as f32 - x)).max(0.);
            let dy = (r - y.min(h as f32 - y)).max(0.);
            let alpha = (255. * (r + 0.5 - (dx * dx + dy * dy).sqrt()).clamp(0., 1.)) as u8;
            let coord = |i: usize| {
                plane.scale
                    * ((1. - v) * (tl[i] * (1. - u) + tr[i] * u)
                        + v * (bl[i] * (1. - u) + br[i] * u))
            };
            let image::Rgb([r, g, b]) =
                image::imageops::interpolate_bilinear(&src, coord(0), coord(1))
                    .unwrap_or(image::Rgb([0; 3]));
            image::Rgba([r, g, b, alpha])
        });
        Ok(Arc::new(Body {
            image,
            aspect: w as f32 / h as f32,
            quad: self.quad,
            bundled: true,
        }))
    }
}
fn photo(id: &str, finish: &str) -> Option<&'static Photo> {
    PHOTOS.iter().find(|p| p.id == id && p.finish == finish)
}
pub fn credit(id: &str, finish: &str) -> Option<&'static Credit> {
    photo(id, finish).map(|p| &p.credit)
}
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
    pub fn bundled(id: &str, finish: &str) -> Option<Arc<Self>> {
        let p = photo(id, finish)?;
        p.decoded.get_or_init(|| p.decode().ok()).clone()
    }
    pub fn load(
        root: &Path,
        db: &Database,
        camera: &CameraModelSpec,
        finish: &str,
    ) -> Option<Arc<Self>> {
        if camera.custom_image_path.is_some() || camera.is_custom {
            if let Ok(body) = read_custom_camera_image(root, db, &camera.id)
                .and_then(|bytes| Self::from_bytes(&bytes, camera.screen_quad, false))
            {
                return Some(body);
            }
        }
        if let Some(profile_img) = crate::profiles::profile_body_image_path(&camera.id) {
            if let Ok(bytes) = std::fs::read(&profile_img) {
                if let Ok(body) = Self::from_bytes(&bytes, camera.screen_quad, false) {
                    return Some(body);
                }
            }
        }
        Self::bundled(&camera.id, finish)
    }
}
