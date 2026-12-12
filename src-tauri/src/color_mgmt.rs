use crate::raw_decode::apply_orientation;
use image::ImageDecoder;
use image::{DynamicImage, RgbImage};
use moxcms::{ColorProfile, Layout};
use rayon::prelude::*;
use std::io::Cursor;

/// Recognized input RGB color spaces extracted from embedded JPEG APP2 ICC_PROFILE markers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DetectedColorSpace {
    Srgb,
    AdobeRgb,
    DisplayP3,
    Unknown,
}

/// Extracts and concatenates all JPEG APP2 `ICC_PROFILE\0` chunks in sequence order.
pub fn extract_icc_profile_from_jpeg(jpeg: &[u8]) -> Option<Vec<u8>> {
    if jpeg.len() < 4 || jpeg[0] != 0xFF || jpeg[1] != 0xD8 {
        return None;
    }

    let mut chunks: Vec<(u8, Vec<u8>)> = Vec::new();
    let mut pos = 2usize;
    while pos + 4 <= jpeg.len() {
        while pos < jpeg.len() && jpeg[pos] == 0xFF {
            pos += 1;
        }
        if pos >= jpeg.len() {
            break;
        }
        let marker = jpeg[pos];
        pos += 1;
        if marker == 0xDA || marker == 0xD9 {
            break;
        }
        if marker == 0x01 || (0xD0..=0xD8).contains(&marker) {
            continue;
        }
        if pos + 2 > jpeg.len() {
            break;
        }
        let seg_len = u16::from_be_bytes([jpeg[pos], jpeg[pos + 1]]) as usize;
        if seg_len < 2 || pos + seg_len > jpeg.len() {
            break;
        }
        let payload = &jpeg[pos + 2..pos + seg_len];
        if marker == 0xE2 && payload.len() > 14 && payload.starts_with(b"ICC_PROFILE\0") {
            let seq = payload[12];
            chunks.push((seq, payload[14..].to_vec()));
        }
        pos += seg_len;
    }

    if chunks.is_empty() {
        return None;
    }
    chunks.sort_by_key(|(seq, _)| *seq);
    let total_len: usize = chunks.iter().map(|(_, b)| b.len()).sum();
    let mut icc = Vec::with_capacity(total_len);
    for (_, part) in chunks {
        icc.extend_from_slice(&part);
    }
    Some(icc)
}

/// Identifies common wide-gamut ICC profiles by inspecting the ICC `desc` tag or profile header bytes.
pub fn detect_icc_color_space(icc: &[u8]) -> DetectedColorSpace {
    if icc.len() < 128 {
        return DetectedColorSpace::Unknown;
    }
    // Extract ASCII-ish searchable description text from the ICC profile bytes
    let ascii: String = icc
        .iter()
        .map(|&b| {
            if b.is_ascii_graphic() || b == b' ' {
                b as char
            } else {
                ' '
            }
        })
        .collect();
    let lower = ascii.to_ascii_lowercase();

    if lower.contains("adobe rgb") || lower.contains("adobergb") {
        return DetectedColorSpace::AdobeRgb;
    }
    if lower.contains("display p3") || lower.contains("dci-p3") || lower.contains("apple p3") {
        return DetectedColorSpace::DisplayP3;
    }
    if lower.contains("srgb") || lower.contains("iec61966-2.1") {
        return DetectedColorSpace::Srgb;
    }
    DetectedColorSpace::Unknown
}

pub(crate) fn convert(rgb: &mut RgbImage, icc: &[u8]) -> Result<(), String> {
    let transform = ColorProfile::new_from_slice(icc)
        .and_then(|p| {
            p.create_transform_8bit(
                Layout::Rgb,
                &ColorProfile::new_srgb(),
                Layout::Rgb,
                Default::default(),
            )
        })
        .map_err(|e| e.to_string())?;
    rgb.as_mut().par_chunks_mut(3 * 16384).try_for_each_init(
        || vec![0u8; 3 * 16384],
        |tmp, chunk| {
            let buf = &mut tmp[..chunk.len()];
            buf.copy_from_slice(chunk);
            transform.transform(buf, chunk).map_err(|e| e.to_string())
        },
    )
}

pub(crate) fn decode_srgb(
    bytes: &[u8],
    orientation: u16,
) -> Result<(RgbImage, Option<String>), String> {
    let mut decoder = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| e.to_string())?
        .into_decoder()
        .map_err(|e| e.to_string())?;
    let (w, h) = decoder.dimensions();
    if u64::from(w) * u64::from(h) > 150_000_000 {
        return Err("照片超过 1.5 亿像素内存上限".into());
    }
    let profile = decoder.icc_profile();
    let mut pixels = apply_orientation(
        DynamicImage::from_decoder(decoder).map_err(|e| e.to_string())?,
        orientation,
    )
    .into_rgb8();
    let warning = match profile {
        Ok(Some(bytes)) => convert(&mut pixels, &bytes)
            .err()
            .map(|_| "无法转换输入 ICC，按 sRGB 显示".into()),
        Err(_) => Some("无法读取输入 ICC，按 sRGB 显示".into()),
        _ => None,
    };
    Ok((pixels, warning))
}

/// Exact linear sRGB EOTF (sRGB encoded [0,1] -> linear light [0,1]).
#[inline]
pub fn srgb_to_linear(c: f32) -> f32 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

/// Exact linear sRGB OETF (linear light [0,1] -> sRGB encoded [0,1]).
#[inline]
pub fn linear_to_srgb(c: f32) -> f32 {
    let c = c.clamp(0.0, 1.0);
    if c <= 0.0031308 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    }
}

/// Converts an `RgbImage` from Adobe RGB (1998) or Display P3 into sRGB using D65 linear 3x3 matrices.
pub fn convert_rgb_to_srgb(src: &RgbImage, space: DetectedColorSpace) -> RgbImage {
    // Matrices map linear source RGB (D65) -> linear sRGB (D65)
    // Derived from standard CIE xyY primaries (Adobe RGB 1998 / Display P3 -> Rec.709/sRGB).
    const ADOBE_TO_SRGB: [[f32; 3]; 3] = [
        [1.398355, -0.398355, 0.000000],
        [0.000000, 1.000000, 0.000000],
        [0.000000, -0.042929, 1.042929],
    ];
    const P3_TO_SRGB: [[f32; 3]; 3] = [
        [1.224_94, -0.224940, 0.000000],
        [-0.042057, 1.042057, 0.000000],
        [-0.019638, -0.078636, 1.098274],
    ];

    let (mat, is_adobe) = match space {
        DetectedColorSpace::AdobeRgb => (ADOBE_TO_SRGB, true),
        DetectedColorSpace::DisplayP3 => (P3_TO_SRGB, false),
        _ => return src.clone(),
    };

    let mut out = src.clone();
    out.as_mut().par_chunks_mut(3 * 4096).for_each(|chunk| {
        for px in chunk.chunks_exact_mut(3) {
            let r0 = px[0] as f32 / 255.0;
            let g0 = px[1] as f32 / 255.0;
            let b0 = px[2] as f32 / 255.0;

            let (lr, lg, lb) = if is_adobe {
                // Adobe RGB (1998) uses gamma 563/256 (~2.19921875)
                const ADOBE_GAMMA: f32 = 563.0 / 256.0;
                (
                    r0.powf(ADOBE_GAMMA),
                    g0.powf(ADOBE_GAMMA),
                    b0.powf(ADOBE_GAMMA),
                )
            } else {
                // Display P3 uses sRGB transfer curve
                (srgb_to_linear(r0), srgb_to_linear(g0), srgb_to_linear(b0))
            };

            let sr = mat[0][0] * lr + mat[0][1] * lg + mat[0][2] * lb;
            let sg = mat[1][0] * lr + mat[1][1] * lg + mat[1][2] * lb;
            let sb = mat[2][0] * lr + mat[2][1] * lg + mat[2][2] * lb;

            px[0] = (linear_to_srgb(sr) * 255.0 + 0.5) as u8;
            px[1] = (linear_to_srgb(sg) * 255.0 + 0.5) as u8;
            px[2] = (linear_to_srgb(sb) * 255.0 + 0.5) as u8;
        }
    });

    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    fn synthetic_icc(desc: &str) -> Vec<u8> {
        let mut buf = vec![0u8; 160];
        let bytes = desc.as_bytes();
        buf[128..128 + bytes.len().min(32)].copy_from_slice(&bytes[..bytes.len().min(32)]);
        buf
    }

    #[test]
    fn detects_adobe_rgb_display_p3_and_srgb_profiles() {
        assert_eq!(
            detect_icc_color_space(&synthetic_icc("Adobe RGB (1998)")),
            DetectedColorSpace::AdobeRgb
        );
        assert_eq!(
            detect_icc_color_space(&synthetic_icc("Display P3")),
            DetectedColorSpace::DisplayP3
        );
        assert_eq!(
            detect_icc_color_space(&synthetic_icc("sRGB IEC61966-2.1")),
            DetectedColorSpace::Srgb
        );
    }

    #[test]
    fn converts_adobe_rgb_and_display_p3_preserving_neutrals_and_expanding_gamut() {
        let mut img = RgbImage::new(2, 1);
        // Pure neutral mid-gray should stay neutral across matrices (row sums == 1.0)
        img.put_pixel(0, 0, Rgb([128, 128, 128]));
        // Saturated orange-red shifts noticeably from Adobe RGB to sRGB
        img.put_pixel(1, 0, Rgb([200, 60, 40]));

        let adobe_conv = convert_rgb_to_srgb(&img, DetectedColorSpace::AdobeRgb);
        let gray = adobe_conv.get_pixel(0, 0).0;
        assert!((gray[0] as i32 - gray[1] as i32).abs() <= 1);
        assert!((gray[1] as i32 - gray[2] as i32).abs() <= 1);

        let red = adobe_conv.get_pixel(1, 0).0;
        assert!(
            red[0] > 200,
            "Adobe RGB red should boost when mapped to sRGB"
        );

        let p3_conv = convert_rgb_to_srgb(&img, DetectedColorSpace::DisplayP3);
        let p3_gray = p3_conv.get_pixel(0, 0).0;
        assert!((p3_gray[0] as i32 - p3_gray[1] as i32).abs() <= 1);
        assert!((p3_gray[1] as i32 - p3_gray[2] as i32).abs() <= 1);
    }

    #[test]
    fn srgb_linear_roundtrip_is_accurate() {
        for v in [0.0_f32, 0.02, 0.18, 0.5, 0.85, 1.0] {
            let back = linear_to_srgb(srgb_to_linear(v));
            assert!(
                (back - v).abs() < 1e-4,
                "roundtrip mismatch for {v}: {back}"
            );
        }
    }
}
