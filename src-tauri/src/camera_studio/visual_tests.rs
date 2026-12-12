use super::{
    assets::Body,
    document::{Document, Rect},
    render::Scene,
    *,
};
use image::{
    imageops::{replace, thumbnail},
    RgbImage,
};

#[test]
fn catalog_screens_are_bounded_and_convex() {
    let cameras = built_in_camera_models();
    assert_eq!(cameras.len(), 38);
    for c in cameras {
        let q = Body::bundled(&c.id).map_or(c.screen_quad, |b| b.quad);
        for i in 0..4 {
            let [a, b] = q[i];
            let [x, y] = q[(i + 1) % 4];
            let [u, v] = q[(i + 2) % 4];
            assert!(
                (0.0..=1.).contains(&a)
                    && (0.0..=1.).contains(&b)
                    && (x - a) * (v - y) > (y - b) * (u - x),
                "{}",
                c.id
            );
        }
    }
}

#[test]
#[ignore = "Generate the baseline first with node scripts/studio-reference.mjs"]
fn studio_reference_matrix() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join(".cache");
    let dir = root.join("studio-reference");
    let out = root.join("studio-native");
    std::fs::create_dir_all(&out).unwrap();
    let mut v: serde_json::Value =
        serde_json::from_slice(&std::fs::read(dir.join("reference.json")).unwrap()).unwrap();
    let path = dir.join("source.png");
    let mut asset = tests::source_asset(Some(&path), None);
    v["asset"]["exif"]["orientation"] = 1.into();
    asset.exif = serde_json::from_value(v["asset"]["exif"].clone()).unwrap();
    asset.captured_at = v["asset"]["capturedAt"].as_str().unwrap().into();
    let palette: Vec<String> = serde_json::from_value(v["colors"].clone()).unwrap();
    let source = image::open(path).unwrap().into_rgb8();
    let camera = built_in_camera_models()
        .into_iter()
        .find(|c| c.id == "sony-a6700")
        .unwrap();
    let body = Body::bundled(&camera.id).unwrap();
    let mut sheets = std::collections::HashMap::new();
    let rows = v["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 36);
    for (i, row) in rows.iter().enumerate() {
        let document: Document = serde_json::from_value(row["state"].clone()).unwrap();
        let name = format!("{}.png", row["name"].as_str().unwrap());
        let edge = row["edge"].as_u64().unwrap() as u32;
        let (image, plan) = Scene {
            document: &document,
            source: &source,
            camera: Some(&camera),
            body: Some(&body),
            asset: &asset,
            palette: &palette,
        }
        .render(edge, false)
        .unwrap();
        let photo: Rect = serde_json::from_value(row["box"].clone()).unwrap();
        let r = plan.photo;
        assert_eq!(row["width"], plan.width);
        assert_eq!(row["height"], plan.height);
        assert!(
            [r.x - photo.x, r.y - photo.y, r.w - photo.w, r.h - photo.h]
                .iter()
                .all(|v| v.abs() <= 1.),
            "{name} {r:?} {photo:?}"
        );
        let old = image::open(dir.join(&name)).unwrap().into_rgb8();
        let mad = old
            .as_raw()
            .iter()
            .zip(image.as_raw())
            .map(|(a, b)| a.abs_diff(*b) as u64)
            .sum::<u64>() as f64
            / image.as_raw().len() as f64;
        assert!(mad < 3.0, "{name} mean abs error {mad}");
        println!("{name} mean abs error {mad:0.2}");
        let sheet = sheets
            .entry(edge)
            .or_insert_with(|| RgbImage::new(4 * 360, 6 * 360));
        for (j, img) in [&old, &image].iter().enumerate() {
            let w = plan.width * 360 / edge;
            let h = plan.height * 360 / edge;
            replace(
                sheet,
                &thumbnail(*img, w, h),
                ((i / 3 % 2 * 2 + j) * 360) as i64,
                ((i / 6) * 360) as i64,
            );
        }

        image.save(out.join(name)).unwrap();
    }
    for (edge, sheet) in sheets {
        sheet.save(out.join(format!("sheet-{edge}.png"))).unwrap();
    }
}

#[test]
fn cached_layers_match_full_frames_and_flipped_crops() {
    let a = tests::source_asset(Some(Path::new("studio.jpg")), None);
    let src = RgbImage::from_fn(600, 400, |x, y| {
        image::Rgb([x as u8, y as u8, (x + y) as u8])
    });
    let camera = built_in_camera_models()
        .into_iter()
        .find(|m| m.id == "sony-a6700")
        .unwrap();
    let body = Body::bundled(&camera.id).unwrap();
    let mut layers = None;
    for preset in session::presets() {
        let mut doc = Document {
            template_id: preset.id,
            ..Default::default()
        };
        for i in 0..2 {
            doc.photo_offset_x = i as f32 * 0.5;
            doc.photo_flip_h = i == 1;
            doc.photo_zoom = 1. + i as f32 * 0.5;
            let scene = Scene {
                source: &src,
                asset: &a,
                document: &doc,
                camera: Some(&camera),
                body: Some(&body),
                palette: &[],
            };
            let full = scene.render(480, false).unwrap().0;
            let cached = scene.compose(480, false, Some(&mut layers)).unwrap().0;
            assert_eq!(
                cached
                    .as_raw()
                    .iter()
                    .zip(full.as_raw())
                    .filter(|(a, b)| a != b)
                    .count(),
                0,
                "{}",
                preset.name
            );
        }
    }
    let area = Rect::new(10., 20., 600., 600.);
    assert_eq!(area.fit(4000. / 6000.), Rect::new(110., 20., 400., 600.));
    for x in [-1., 0., 1.] {
        let crop = area.crop(
            (4000, 6000),
            &Document {
                photo_offset_y: x,
                ..Default::default()
            },
        );
        assert_eq!(crop.y, 1000. * (1. + x));
        assert_eq!(crop.h, 4000.);
    }
}

#[test]
fn each_camera_projects_an_lcd_inside_the_body() {
    let asset = tests::source_asset(Some(Path::new("body.jpg")), None);
    let src = RgbImage::from_pixel(200, 150, image::Rgb([10, 205, 45]));
    let doc = Document {
        show_lcd_hud: false,
        show_lcd_glass: false,
        ..Default::default()
    };
    for camera in built_in_camera_models() {
        let body = Body::bundled(&camera.id);
        let (out, layout) = Scene {
            source: &src,
            asset: &asset,
            document: &doc,
            camera: Some(&camera),
            body: body.as_deref(),
            palette: &[],
        }
        .render(640, false)
        .unwrap();
        let r = layout.camera.unwrap();
        let q = body.as_ref().map_or(camera.screen_quad, |b| b.quad);
        let center = |i: usize| q.iter().map(|v| v[i]).sum::<f32>() * 0.25;
        for [u, v] in q {
            let x = r.x + r.w * (u * 0.85 + center(0) * 0.15);
            let y = r.y + r.h * (v * 0.85 + center(1) * 0.15);
            let c = out.get_pixel(x.round() as u32, y.round() as u32);
            assert!(c[1] > 145 && c[0] < 80, "{} {x} {y} {c:?}", camera.id)
        }
    }
}
