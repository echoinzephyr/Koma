use std::path::Path;

use image::DynamicImage;
use rawler::imgop::develop::RawDevelop;

use crate::arw_fast::extract_arw_with_io;
use crate::io_scheduler::{ExternalRead, Request};

/// On-demand full-resolution Sony ARW decoder powered by pure-Rust `rawler`.
/// Used when the user requests 100% focus inspection or full-res Adjusted JPG export
/// for RAW-only ARW files. Automatically falls back to the embedded preview if an
/// exotic/brand-new Sony compression mode is not yet supported by `rawler`.
pub fn decode_arw_full_resolution(
    path: &Path,
    exif_orientation: u16,
    io: &Request<'_>,
) -> Result<(DynamicImage, bool), String> {
    match io
        .external(path, ExternalRead::Raw, || rawler::decode_file(path))
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
        .and_then(develop_raw)
    {
        Ok(img) => Ok((apply_orientation(img, exif_orientation), true)),
        Err(raw_err) => {
            // Graceful fallback to embedded preview so the user never sees a broken image
            let preview = extract_arw_with_io(path, io).map_err(|pe| {
                format!("RAW decode failed ({raw_err}); preview fallback failed ({pe})")
            })?;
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

fn develop_raw(raw_image: rawler::RawImage) -> Result<DynamicImage, String> {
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
