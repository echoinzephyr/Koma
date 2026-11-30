use std::path::Path;

use image::DynamicImage;
use rawler::imgop::develop::RawDevelop;

use crate::arw_fast::extract_arw_embedded_preview;

/// On-demand full-resolution Sony ARW decoder powered by pure-Rust `rawler`.
/// Used when the user requests 100% focus inspection or full-res Adjusted JPG export
/// for RAW-only ARW files. Automatically falls back to the embedded preview if an
/// exotic/brand-new Sony compression mode is not yet supported by `rawler`.
pub fn decode_arw_full_resolution(path: &Path, exif_orientation: u16) -> Result<(DynamicImage, bool), String> {
    match decode_with_rawler(path) {
        Ok(img) => Ok((apply_orientation(img, exif_orientation), true)),
        Err(raw_err) => {
            // Graceful fallback to embedded preview so the user never sees a broken image
            let preview = extract_arw_embedded_preview(path)
                .map_err(|pe| format!("RAW decode failed ({raw_err}); preview fallback failed ({pe})"))?;
            let img = image::load_from_memory(&preview.jpeg_bytes)
                .map_err(|e| format!("Failed to decode ARW fallback preview: {e}"))?;
            let orient = if preview.orientation > 1 {
                preview.orientation
            } else {
                exif_orientation
            };
            Ok((apply_orientation(img, orient), false))
        }
    }
}

fn decode_with_rawler(path: &Path) -> Result<DynamicImage, String> {
    let raw_image = rawler::decode_file(path)
        .map_err(|e| format!("rawler::decode_file failed: {e}"))?;
    let developer = RawDevelop::default();
    let developed = developer
        .develop_intermediate(&raw_image)
        .map_err(|e| format!("rawler develop_intermediate failed: {e}"))?;
    developed
        .to_dynamic_image()
        .ok_or_else(|| "rawler produced unsupported intermediate image".to_string())
}

pub fn apply_orientation(img: DynamicImage, orientation: u16) -> DynamicImage {
    match orientation {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}
