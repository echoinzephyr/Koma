use std::fs::{self, File};
use std::io::Read;
use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use chrono::{Local, NaiveDateTime, TimeZone};

use crate::arw_fast::extract_arw_with_io;
use crate::io_scheduler::Request;
use crate::models::MediaAsset;

/// Extracted raw JPEG metadata segments (each includes `0xFF <marker> <len_hi> <len_lo> <payload>`).
#[derive(Debug, Default)]
struct ExtractedSegments {
    exif_app1: Option<Vec<u8>>,
    icc_app2: Vec<Vec<u8>>,
}

/// Injects original EXIF (with Orientation normalized to 1) and ICC color profile segments
/// from the source JPG/ARW into a freshly encoded JPEG byte buffer.
/// Never fails hard: if metadata cannot be extracted, returns the encoded JPEG unchanged.
pub fn inject_source_metadata(
    asset: &MediaAsset,
    encoded_jpeg: Vec<u8>,
    io: &Request<'_>,
) -> Vec<u8> {
    inject_source_metadata_with_options(asset, encoded_jpeg, true, io)
}

/// Injects original EXIF (with Orientation normalized to 1) and optionally ICC color profile segments
/// from the source JPG/ARW into a freshly encoded JPEG byte buffer.
/// Pass `preserve_source_icc = false` when pixels were re-developed into sRGB (e.g. via `rawler`)
/// so a camera Adobe RGB ICC profile from an embedded preview is never stamped onto sRGB pixels.
pub fn inject_source_metadata_with_options(
    asset: &MediaAsset,
    encoded_jpeg: Vec<u8>,
    preserve_source_icc: bool,
    io: &Request<'_>,
) -> Vec<u8> {
    if encoded_jpeg.len() < 4 || encoded_jpeg[0] != 0xFF || encoded_jpeg[1] != 0xD8 {
        return encoded_jpeg;
    }

    let mut segs = extract_segments_for_asset(asset, io);
    if !preserve_source_icc {
        segs.icc_app2.clear();
    }
    if segs.exif_app1.is_none() && segs.icc_app2.is_empty() {
        return encoded_jpeg;
    }

    inject_segments_into_jpeg(&encoded_jpeg, &segs)
}

fn extract_segments_for_asset(asset: &MediaAsset, io: &Request<'_>) -> ExtractedSegments {
    // 1. Prefer paired original JPG (fastest & carries full Sony EXIF + ICC)
    if let Some(jp) = asset.jpg_path.as_deref() {
        if let Some(head) = read_file_prefix(Path::new(jp), 512 * 1024, io) {
            let segs = extract_segments_from_jpeg(&head);
            if segs.exif_app1.is_some() || !segs.icc_app2.is_empty() {
                return segs;
            }
        }
    }

    // 2. For RAW-only (.ARW), extract EXIF/ICC from Sony's embedded preview JPEG
    if let Some(rp) = asset.raw_path.as_deref() {
        if let Ok(preview) = extract_arw_with_io(Path::new(rp), io) {
            let segs = extract_segments_from_jpeg(&preview.jpeg_bytes);
            if segs.exif_app1.is_some() || !segs.icc_app2.is_empty() {
                return segs;
            }
        }
    }

    ExtractedSegments::default()
}

fn read_file_prefix(path: &Path, max_bytes: usize, io: &Request<'_>) -> Option<Vec<u8>> {
    io.with_file(path, |file| {
        let mut bytes = Vec::with_capacity(max_bytes.min(131_072));
        file.take(max_bytes as u64).read_to_end(&mut bytes)?;
        Ok(bytes)
    })
    .ok()
}

/// Scans JPEG APP markers before SOS (`0xFFDA`) and extracts `Exif\0\0` (APP1) + `ICC_PROFILE\0` (APP2).
fn extract_segments_from_jpeg(jpeg: &[u8]) -> ExtractedSegments {
    let mut out = ExtractedSegments::default();
    if jpeg.len() < 4 || jpeg[0] != 0xFF || jpeg[1] != 0xD8 {
        return out;
    }

    let mut pos = 2usize;
    while pos + 4 <= jpeg.len() {
        // Skip fill 0xFF bytes
        while pos < jpeg.len() && jpeg[pos] == 0xFF {
            pos += 1;
        }
        if pos >= jpeg.len() {
            break;
        }
        let marker = jpeg[pos];
        pos += 1;

        // End of headers / entropy-coded scan start
        if marker == 0xDA || marker == 0xD9 {
            break;
        }
        // Standalone markers without length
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

        if marker == 0xE1 && out.exif_app1.is_none() && payload.starts_with(b"Exif\0\0") {
            let mut seg = Vec::with_capacity(2 + seg_len);
            seg.push(0xFF);
            seg.push(0xE1);
            seg.extend_from_slice(&jpeg[pos..pos + seg_len]);
            // Pixels in rendered JPEG are already physically upright; force EXIF Orientation = 1
            normalize_app1_orientation_to_1(&mut seg);
            out.exif_app1 = Some(seg);
        } else if marker == 0xE2 && payload.starts_with(b"ICC_PROFILE\0") {
            let mut seg = Vec::with_capacity(2 + seg_len);
            seg.push(0xFF);
            seg.push(0xE2);
            seg.extend_from_slice(&jpeg[pos..pos + seg_len]);
            out.icc_app2.push(seg);
        }

        pos += seg_len;
    }

    out
}

/// Normalizes TIFF tag `0x0112` (Orientation) inside a JPEG APP1 (`FF E1 <len> Exif\0\0 <TIFF>`)
/// segment to `1` (Normal) in-place, preserving every other EXIF tag untouched.
fn normalize_app1_orientation_to_1(app1: &mut [u8]) {
    // 0..2: FF E1, 2..4: length, 4..10: "Exif\0\0", 10..: TIFF header
    if app1.len() < 18 || &app1[4..10] != b"Exif\0\0" {
        return;
    }
    let tiff = &mut app1[10..];
    let le = match &tiff[0..2] {
        b"II" => true,
        b"MM" => false,
        _ => return,
    };
    let read_u16 = |b: &[u8]| {
        if le {
            u16::from_le_bytes([b[0], b[1]])
        } else {
            u16::from_be_bytes([b[0], b[1]])
        }
    };
    let read_u32 = |b: &[u8]| {
        if le {
            u32::from_le_bytes([b[0], b[1], b[2], b[3]])
        } else {
            u32::from_be_bytes([b[0], b[1], b[2], b[3]])
        }
    };

    if read_u16(&tiff[2..4]) != 42 {
        return;
    }

    let ifd0_off = read_u32(&tiff[4..8]) as usize;
    patch_ifd_orientation(tiff, ifd0_off, le);
}

fn patch_ifd_orientation(tiff: &mut [u8], ifd_off: usize, le: bool) {
    if ifd_off + 2 > tiff.len() {
        return;
    }
    let count = if le {
        u16::from_le_bytes([tiff[ifd_off], tiff[ifd_off + 1]]) as usize
    } else {
        u16::from_be_bytes([tiff[ifd_off], tiff[ifd_off + 1]]) as usize
    };
    let entries_start = ifd_off + 2;
    for i in 0..count {
        let e = entries_start + i * 12;
        if e + 12 > tiff.len() {
            break;
        }
        let tag = if le {
            u16::from_le_bytes([tiff[e], tiff[e + 1]])
        } else {
            u16::from_be_bytes([tiff[e], tiff[e + 1]])
        };
        let field_type = if le {
            u16::from_le_bytes([tiff[e + 2], tiff[e + 3]])
        } else {
            u16::from_be_bytes([tiff[e + 2], tiff[e + 3]])
        };
        // Tag 0x0112 = Orientation, type 3 = SHORT (u16)
        if tag == 0x0112 && field_type == 3 {
            let one = if le {
                1u16.to_le_bytes()
            } else {
                1u16.to_be_bytes()
            };
            tiff[e + 8] = one[0];
            tiff[e + 9] = one[1];
            tiff[e + 10] = 0;
            tiff[e + 11] = 0;
        }
    }
}

/// Inserts extracted APP1 (EXIF) and APP2 (ICC) right after SOI (+ optional JFIF APP0).
fn inject_segments_into_jpeg(encoded: &[u8], segs: &ExtractedSegments) -> Vec<u8> {
    let mut insert_pos = 2usize;
    // Keep JFIF APP0 (`FF E0`) right after SOI if the encoder wrote one
    if encoded.len() >= 6 && encoded[2] == 0xFF && encoded[3] == 0xE0 {
        let app0_len = u16::from_be_bytes([encoded[4], encoded[5]]) as usize;
        if app0_len >= 2 && 4 + app0_len <= encoded.len() {
            insert_pos = 4 + app0_len;
        }
    }

    let extra_len = segs.exif_app1.as_ref().map(|v| v.len()).unwrap_or(0)
        + segs.icc_app2.iter().map(|v| v.len()).sum::<usize>();
    let mut out = Vec::with_capacity(encoded.len() + extra_len);
    out.extend_from_slice(&encoded[..insert_pos]);
    if let Some(exif) = &segs.exif_app1 {
        out.extend_from_slice(exif);
    }
    for icc in &segs.icc_app2 {
        out.extend_from_slice(icc);
    }
    out.extend_from_slice(&encoded[insert_pos..]);
    out
}

/// Restores the target file's modified timestamp (`mtime`) to match either the source file
/// or the asset's EXIF `captured_at` timestamp so OS Explorer / LocalSend / galleries preserve the date.
pub fn sync_file_mtime(dst: &Path, src_path: Option<&Path>, captured_at: &str) {
    let target_time = resolve_original_time(src_path, captured_at);
    let Some(t) = target_time else { return };
    if let Ok(file) = fs::OpenOptions::new().write(true).open(dst) {
        let _ = file.set_modified(t);
    }
}

pub fn sync_open_file_mtime(file: &File, src_path: Option<&Path>, captured_at: &str) {
    let Some(t) = resolve_original_time(src_path, captured_at) else {
        return;
    };
    let _ = file.set_modified(t);
}

fn resolve_original_time(src_path: Option<&Path>, captured_at: &str) -> Option<SystemTime> {
    // 1. Prefer EXIF captured_at timestamp (exact shutter time)
    if let Some(st) = parse_captured_at_to_system_time(captured_at) {
        return Some(st);
    }
    // 2. Fallback to source file's OS modified timestamp
    src_path
        .and_then(|p| fs::metadata(p).ok())
        .and_then(|m| m.modified().ok())
}

fn parse_captured_at_to_system_time(captured_at: &str) -> Option<SystemTime> {
    let trimmed = captured_at.trim();
    if trimmed.is_empty() {
        return None;
    }
    let naive = NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S")
        .or_else(|_| NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M:%S"))
        .ok()?;
    let dt = Local.from_local_datetime(&naive).earliest()?;
    let secs = dt.timestamp();
    if secs >= 0 {
        Some(UNIX_EPOCH + Duration::from_secs(secs as u64))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn make_synthetic_app1_with_orientation(orient: u16, date_str: &[u8; 20]) -> Vec<u8> {
        // Minimal Little-Endian TIFF with 2 IFD0 entries: Orientation (0x0112) & DateTime (0x0132)
        // Header (8) + IFD0 count (2) + 2*12 (24) + next_ifd (4) = 38 bytes; date string starts at offset 38
        let mut tiff = Vec::new();
        tiff.extend_from_slice(b"II");
        tiff.extend_from_slice(&42u16.to_le_bytes());
        tiff.extend_from_slice(&8u32.to_le_bytes());
        tiff.extend_from_slice(&2u16.to_le_bytes());
        // Entry 1: Orientation = orient (SHORT, count 1)
        tiff.extend_from_slice(&0x0112u16.to_le_bytes());
        tiff.extend_from_slice(&3u16.to_le_bytes());
        tiff.extend_from_slice(&1u32.to_le_bytes());
        tiff.extend_from_slice(&orient.to_le_bytes());
        tiff.extend_from_slice(&0u16.to_le_bytes());
        // Entry 2: DateTime (0x0132, ASCII, count 20, offset 38)
        tiff.extend_from_slice(&0x0132u16.to_le_bytes());
        tiff.extend_from_slice(&2u16.to_le_bytes());
        tiff.extend_from_slice(&20u32.to_le_bytes());
        tiff.extend_from_slice(&38u32.to_le_bytes());
        // Next IFD = 0
        tiff.extend_from_slice(&0u32.to_le_bytes());
        // Payload at offset 38
        tiff.extend_from_slice(date_str);

        let mut payload = b"Exif\0\0".to_vec();
        payload.extend_from_slice(&tiff);
        let seg_len = (payload.len() + 2) as u16;
        let mut seg = vec![0xFF, 0xE1];
        seg.extend_from_slice(&seg_len.to_be_bytes());
        seg.extend_from_slice(&payload);
        seg
    }

    #[test]
    fn injects_exif_and_icc_and_normalizes_orientation_to_1() {
        // Create a dummy source JPEG with Orientation=6 EXIF and an ICC APP2 marker
        let mut src_jpeg = vec![0xFF, 0xD8];
        src_jpeg.extend_from_slice(&make_synthetic_app1_with_orientation(
            6,
            b"2026:11:29 11:19:22\0",
        ));
        let icc_payload = b"ICC_PROFILE\0\x01\x01DUMMY_SRGB";
        src_jpeg.extend_from_slice(&[0xFF, 0xE2]);
        src_jpeg.extend_from_slice(&((icc_payload.len() + 2) as u16).to_be_bytes());
        src_jpeg.extend_from_slice(icc_payload);
        src_jpeg.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x02, 0xFF, 0xD9]);

        let segs = extract_segments_from_jpeg(&src_jpeg);
        assert!(segs.exif_app1.is_some());
        assert_eq!(segs.icc_app2.len(), 1);

        // Freshly encoded JPEG from `image` crate (no EXIF)
        let img = image::DynamicImage::ImageRgb8(image::RgbImage::new(8, 8));
        let fresh = crate::cache::encode_jpeg(&img, 90).unwrap();
        let injected = inject_segments_into_jpeg(&fresh, &segs);

        // Verify EXIF parses cleanly with Orientation == 1 and original date intact
        let parsed = exif::Reader::new()
            .read_from_container(&mut Cursor::new(&injected))
            .expect("injected JPEG must contain valid EXIF");
        let orient = parsed
            .get_field(exif::Tag::Orientation, exif::In::PRIMARY)
            .and_then(|f| f.value.get_uint(0));
        assert_eq!(orient, Some(1));
        let dt = parsed
            .get_field(exif::Tag::DateTime, exif::In::PRIMARY)
            .map(|f| f.display_value().to_string())
            .unwrap_or_default();
        assert!(dt.contains("2026-11-29"));

        // Verify ICC_PROFILE marker survived injection
        let re_extracted = extract_segments_from_jpeg(&injected);
        assert_eq!(re_extracted.icc_app2.len(), 1);

        // When source ICC is stripped (e.g. RAW developed to sRGB), EXIF stays intact without ICC
        let mut exif_only = segs;
        exif_only.icc_app2.clear();
        let injected_srgb = inject_segments_into_jpeg(&fresh, &exif_only);
        let re_srgb = extract_segments_from_jpeg(&injected_srgb);
        assert!(re_srgb.exif_app1.is_some());
        assert!(re_srgb.icc_app2.is_empty());
    }

    #[test]
    fn sync_file_mtime_restores_captured_timestamp() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sample.jpg");
        fs::write(&path, b"hello").unwrap();

        sync_file_mtime(&path, None, "2025-10-18T14:30:00");
        let modified = fs::metadata(&path).unwrap().modified().unwrap();
        let expected = parse_captured_at_to_system_time("2025-10-18T14:30:00").unwrap();
        let diff = modified
            .duration_since(expected)
            .or_else(|e| Ok::<Duration, ()>(e.duration()))
            .unwrap();
        assert!(diff.as_secs() <= 2);
    }
}
