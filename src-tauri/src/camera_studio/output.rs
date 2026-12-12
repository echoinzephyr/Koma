//! One full-size composite at a time. Preserve naming separately from source EXIF.
use super::{prepare_studio_output_dir, render::encode};
use crate::{
    io_scheduler::Request,
    models::{ExifFrameFormat, MediaAsset},
};
use image::RgbImage;
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::Instant,
};

pub static EXPORT: Mutex<()> = Mutex::new(());
#[test]
fn color_managed_output_preserves_only_requested_exif() {
    use crate::{
        camera_studio::{source, tests::source_asset},
        io_scheduler::Priority,
    };
    use image::{codecs::jpeg::JpegEncoder, ImageEncoder};
    use std::io::Cursor;
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let p = dir.join("wide.jpg");
    let mut jpg = Vec::new();
    let mut enc = JpegEncoder::new_with_quality(&mut jpg, 100);
    enc.set_icc_profile(moxcms::ColorProfile::new_adobe_rgb().encode().unwrap())
        .unwrap();
    enc.encode(
        &[180, 96, 62].repeat(48 * 32),
        48,
        32,
        image::ExtendedColorType::Rgb8,
    )
    .unwrap();
    let app1 = [
        255, 225, 0, 34, 69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 18, 1, 3, 0, 1,
        0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
    ];
    jpg.splice(2..2, app1);
    std::fs::write(&p, &jpg).unwrap();
    let mut a = source_asset(Some(&p), None);
    a.exif.orientation = 6;
    let io = Request::new(Priority::Interactive, &|| false);
    let src = source::load(&a, false, &io).unwrap();
    assert!(src.warning.is_none());
    assert!(src.pixels[(0, 0)][0] > 190);
    for (format, metadata) in [
        (ExifFrameFormat::Jpg, true),
        (ExifFrameFormat::Jpg, false),
        (ExifFrameFormat::Png, false),
        (ExifFrameFormat::Webp, false),
    ] {
        let output = Output {
            dir,
            prefix: "Koma_Studio",
            format,
            quality: 98,
            metadata,
        };
        let (path, _, _) = output.save(src.pixels.clone(), &a, &io, || Ok(())).unwrap();
        let bytes = std::fs::read(path).unwrap();
        let img = image::load_from_memory(&bytes).unwrap().into_rgb8();
        assert_eq!(img.dimensions(), (32, 48));
        assert!(img[(16, 24)]
            .0
            .iter()
            .zip(src.pixels[(0, 0)].0)
            .all(|(v, b)| v.abs_diff(b) <= 4));
        assert!(crate::color_mgmt::extract_icc_profile_from_jpeg(&bytes).is_none());
        let parsed = exif::Reader::new().read_from_container(&mut Cursor::new(bytes));
        if metadata {
            assert_eq!(
                parsed
                    .unwrap()
                    .get_field(exif::Tag::Orientation, exif::In::PRIMARY)
                    .unwrap()
                    .value
                    .get_uint(0),
                Some(1)
            );
        } else {
            assert!(parsed.is_err());
        }
    }
    assert_eq!(std::fs::read(&p).unwrap(), jpg);
}
pub struct Output<'a> {
    pub dir: &'a Path,
    pub prefix: &'a str,
    pub format: ExifFrameFormat,
    pub quality: u8,
    pub metadata: bool,
}
impl Output<'_> {
    pub fn save(
        &self,
        image: RgbImage,
        asset: &MediaAsset,
        io: &Request<'_>,
        check: impl Fn() -> Result<(), String>,
    ) -> Result<(PathBuf, u128, u128), String> {
        check()?;
        let t = Instant::now();
        let mut bytes = encode(image, self.format, self.quality)?;
        if self.format == ExifFrameFormat::Jpg && self.metadata {
            bytes = crate::jpeg_meta::inject_source_metadata_with_options(asset, bytes, false, io);
        }
        let encoded = t.elapsed().as_micros();
        check()?;
        let canonical = prepare_studio_output_dir(self.dir)?;
        let _turn = io.begin_export(&canonical).map_err(|e| e.to_string())?;
        let path = crate::exif_frame::persist_frame(
            self.format,
            Some(asset),
            &canonical,
            self.prefix,
            |file| {
                io.write(&canonical, file, &bytes)?;
                check().map_err(std::io::Error::other)
            },
        )?;
        Ok((
            self.dir.join(path.file_name().unwrap()),
            encoded,
            t.elapsed().as_micros() - encoded,
        ))
    }
}
