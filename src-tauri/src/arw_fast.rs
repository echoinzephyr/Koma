use std::collections::HashSet;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

#[derive(Debug, Clone)]
pub struct ExtractedPreview {
    pub jpeg_bytes: Vec<u8>,
    pub orientation: u16,
}

#[derive(Debug, Clone, Copy)]
struct JpegSpan {
    offset: u64,
    length: u64,
}

/// Build a compact TIFF containing only the two metadata directories and fields
/// used by the scanner. Offsets in the original may be beyond the RAW payload.
pub fn read_scan_exif(mut input: impl std::io::Read + std::io::Seek) -> Option<exif::Exif> {
    use std::io::SeekFrom;
    let mut head = [0; 8];
    input.read_exact(&mut head).ok()?;
    let le = match &head[..2] {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let word = |b: &[u8]| {
        let v = [b[0], b[1]];
        if le {
            u16::from_le_bytes(v)
        } else {
            u16::from_be_bytes(v)
        }
    };
    let long = |b: &[u8]| {
        let v = [b[0], b[1], b[2], b[3]];
        if le {
            u32::from_le_bytes(v)
        } else {
            u32::from_be_bytes(v)
        }
    };
    let enc = |v: u32| if le { v.to_le_bytes() } else { v.to_be_bytes() };
    if word(&head[2..]) != 42 {
        return None;
    }
    let mut offset = long(&head[4..]);
    let mut out = head.to_vec();
    out[4..8].copy_from_slice(&enc(8));
    let mut link = None;
    for level in 0..2 {
        if offset == 0 {
            break;
        }
        input.seek(SeekFrom::Start(offset.into())).ok()?;
        let mut n = [0; 2];
        input.read_exact(&mut n).ok()?;
        let count = usize::from(word(&n));
        if count > 4096 {
            return None;
        }
        let mut table = vec![0; count * 12];
        input.read_exact(&mut table).ok()?;
        let mut seen_tags = HashSet::new();
        let entries: Vec<_> = table
            .chunks_exact(12)
            .filter(|e| {
                matches!(
                    word(e),
                    0x100
                        | 0x101
                        | 0x10f
                        | 0x110
                        | 0x112
                        | 0x132
                        | 0x829a
                        | 0x829d
                        | 0x8827
                        | 0x9003
                        | 0x9004
                        | 0x920a
                        | 0xa002
                        | 0xa003
                        | 0xa434
                ) || (level == 0 && word(e) == 0x8769)
            })
            .filter(|e| seen_tags.insert(word(e)))
            .collect();
        let base = out.len();
        if let Some(pos) = link.take() {
            out[pos..pos + 4].copy_from_slice(&enc(base as u32))
        }
        let n = entries.len() as u16;
        let n = if le { n.to_le_bytes() } else { n.to_be_bytes() };
        out.extend(n);
        out.resize(base + 6 + entries.len() * 12, 0);
        offset = 0;
        for (i, e) in entries.into_iter().enumerate() {
            let pos = base + 2 + i * 12;
            out[pos..pos + 12].copy_from_slice(e);
            let ptr = pos + 8;
            if word(e) == 0x8769 {
                offset = long(&e[8..]);
                link = Some(ptr);
                out[ptr..ptr + 4].fill(0);
                continue;
            }
            let unit = match word(&e[2..]) {
                1 | 2 | 7 => 1,
                3 => 2,
                4 | 9 => 4,
                5 | 10 => 8,
                _ => return None,
            };
            let len = (long(&e[4..]) as usize).checked_mul(unit)?;
            if len > 4096 {
                return None;
            }
            if len > 4 {
                let start = out.len();
                out[ptr..ptr + 4].copy_from_slice(&enc(start as u32));
                input.seek(SeekFrom::Start(long(&e[8..]).into())).ok()?;
                out.resize(start + len, 0);
                input.read_exact(&mut out[start..]).ok()?;
            }
        }
    }
    exif::Reader::new().read_raw(out).ok()
}

// A TIFF strip can begin with SOI but contain lossless CFA data rather than a
// displayable JPEG. Inspect its frame header before allocating the payload.
fn jpeg_display_edge(file: &mut (impl Read + Seek), span: JpegSpan) -> Option<u16> {
    let end = span.offset.checked_add(span.length)?;
    file.seek(SeekFrom::Start(span.offset)).ok()?;
    let mut soi = [0; 2];
    file.read_exact(&mut soi).ok()?;
    if soi != [0xff, 0xd8] {
        return None;
    }
    let mut pos = span.offset + 2;
    for _ in 0..64 {
        if pos + 4 > end {
            return None;
        }
        let mut header = [0; 4];
        file.read_exact(&mut header).ok()?;
        let length = u64::from(u16::from_be_bytes([header[2], header[3]]));
        if header[0] != 0xff || length < 2 || pos + 2 + length > end {
            return None;
        }
        match header[1] {
            // Only DCT JPEG formats supported by the display decoder.
            0xc0..=0xc2 if length >= 8 => {
                let mut frame = [0; 6];
                file.read_exact(&mut frame).ok()?;
                let height = u16::from_be_bytes([frame[1], frame[2]]);
                let width = u16::from_be_bytes([frame[3], frame[4]]);
                return (frame[0] == 8 && matches!(frame[5], 1 | 3) && width > 0 && height > 0)
                    .then_some(width.max(height));
            }
            0xc3 | 0xc5..=0xcf if !matches!(header[1], 0xc8 | 0xcc) => return None,
            0xda | 0xd9 => return None,
            _ => {}
        }
        pos += 2 + length;
        file.seek(SeekFrom::Start(pos)).ok()?;
    }
    None
}

fn read_preview(
    file: &mut (impl Read + Seek),
    span: JpegSpan,
    orientation: u16,
) -> std::io::Result<ExtractedPreview> {
    file.seek(SeekFrom::Start(span.offset))?;
    let mut jpeg_bytes = vec![0; span.length as usize];
    file.read_exact(&mut jpeg_bytes)?;
    Ok(ExtractedPreview {
        jpeg_bytes,
        orientation,
    })
}

/// Surgical seek-only Sony ARW (TIFF/IFD) embedded JPEG preview extractor.
/// Reads only TIFF IFD headers and one display JPEG
/// (typically ~150KB-400KB) instead of reading the entire 50MB-120MB RAW file from the SD card.
pub fn extract_arw_embedded_preview(path: &Path) -> Result<ExtractedPreview, String> {
    extract_arw_with_io(
        path,
        &crate::io_scheduler::Request::new(crate::io_scheduler::Priority::Interactive, &|| false),
    )
}

pub fn extract_arw_with_io(
    path: &Path,
    io: &crate::io_scheduler::Request<'_>,
) -> Result<ExtractedPreview, String> {
    io.with_file(path, |file| {
        Ok(extract_arw_from_reader(file, file.len()?, path))
    })
    .map_err(|e| format!("Failed to read ARW {}: {e}", path.display()))?
}

fn extract_arw_from_reader(
    file: &mut (impl Read + Seek),
    file_len: u64,
    path: &Path,
) -> Result<ExtractedPreview, String> {
    if file_len < 16 {
        return Err("File too small to be a valid RAW file".into());
    }

    let mut head16 = [0u8; 16];
    file.read_exact(&mut head16)
        .map_err(|e| format!("Failed to read RAW header: {e}"))?;

    // Fast path 1: Fujifilm `.RAF` ("FUJIFILMCCD-RAW ") stores embedded JPEG offset/length at bytes 84..92
    if &head16[..15] == b"FUJIFILMCCD-RAW" && file_len >= 96 {
        file.seek(SeekFrom::Start(84))
            .map_err(|e| format!("Failed to seek RAF header: {e}"))?;
        let mut raf_meta = [0u8; 8];
        file.read_exact(&mut raf_meta)
            .map_err(|e| format!("Failed to read RAF preview span: {e}"))?;
        let jpg_off = u32::from_be_bytes([raf_meta[0], raf_meta[1], raf_meta[2], raf_meta[3]]) as u64;
        let jpg_len = u32::from_be_bytes([raf_meta[4], raf_meta[5], raf_meta[6], raf_meta[7]]) as u64;
        const MAX_RAF_PREVIEW_BYTES: u64 = 32 * 1024 * 1024;
        if jpg_off > 0
            && jpg_len > 1024
            && jpg_len <= MAX_RAF_PREVIEW_BYTES
            && jpg_off.checked_add(jpg_len).is_some_and(|end| end <= file_len)
        {
            let mut jpeg_bytes = vec![0u8; jpg_len as usize];
            file.seek(SeekFrom::Start(jpg_off))
                .map_err(|e| format!("Failed to seek RAF JPEG: {e}"))?;
            file.read_exact(&mut jpeg_bytes)
                .map_err(|e| format!("Failed to read RAF JPEG: {e}"))?;
            if jpeg_bytes.starts_with(&[0xFF, 0xD8]) {
                return Ok(ExtractedPreview {
                    jpeg_bytes,
                    orientation: 1,
                });
            }
        }
    }

    // Fast path 2: ISO-BMFF Canon `.CR3` ("ftypcrx ") — scan first 8MB for embedded preview JPEG
    if &head16[4..8] == b"ftyp" {
        let probe_len = file_len.min(8 * 1024 * 1024) as usize;
        file.seek(SeekFrom::Start(0))
            .map_err(|e| format!("Failed to seek CR3: {e}"))?;
        let mut buf = vec![0u8; probe_len];
        file.read_exact(&mut buf)
            .map_err(|e| format!("Failed to read CR3 probe: {e}"))?;
        if let Some(best) = find_largest_embedded_jpeg(&buf) {
            return Ok(ExtractedPreview {
                jpeg_bytes: best,
                orientation: 1,
            });
        }
        return Err(format!("No embedded preview found in CR3 {}", path.display()));
    }

    // Fast path 3: Standard TIFF/IFD RAWs (ARW, CR2, NEF, NRW, DNG, ORF, PEF, SRW, 3FR, RW2)
    let header = &head16[0..8];
    let little_endian = match &header[0..2] {
        b"II" => true,
        b"MM" => false,
        _ => return Err("Not a supported TIFF/RAF/CR3 RAW file".into()),
    };

    let magic = read_u16(&header[2..4], little_endian);
    // Standard TIFF = 42, Panasonic RW2 = 85, Olympus ORF = 0x4F52 / 0x5352
    if !matches!(magic, 42 | 85 | 0x4F52 | 0x5352) {
        return Err(format!("Unsupported TIFF magic: {magic}"));
    }

    let first_ifd = read_u32(&header[4..8], little_endian) as u64;
    let mut visited = HashSet::new();
    let mut queue = vec![first_ifd];
    const MAX_PREVIEW_BYTES: u64 = 8 * 1024 * 1024;
    let mut spans: Vec<JpegSpan> = Vec::new();
    let mut orientation: u16 = 1;

    while let Some(ifd_offset) = queue.pop() {
        if ifd_offset == 0 || ifd_offset + 2 >= file_len || !visited.insert(ifd_offset) {
            continue;
        }
        if visited.len() > 32 {
            break;
        }

        if file.seek(SeekFrom::Start(ifd_offset)).is_err() {
            continue;
        }
        let mut count_buf = [0u8; 2];
        if file.read_exact(&mut count_buf).is_err() {
            continue;
        }
        let entry_count = read_u16(&count_buf, little_endian) as usize;
        if entry_count == 0 || entry_count > 512 {
            continue;
        }

        let entries_bytes_len = entry_count * 12;
        if ifd_offset + 2 + entries_bytes_len as u64 + 4 > file_len {
            continue;
        }
        let mut entries_buf = vec![0u8; entries_bytes_len + 4];
        if file.read_exact(&mut entries_buf).is_err() {
            continue;
        }

        let mut jpg_offset: Option<u64> = None;
        let mut jpg_length: Option<u64> = None;
        let mut strip_offset: Option<u64> = None;
        let mut strip_bytes: Option<u64> = None;
        let mut compression: Option<u16> = None;

        for i in 0..entry_count {
            let e = &entries_buf[i * 12..(i + 1) * 12];
            let tag = read_u16(&e[0..2], little_endian);
            let field_type = read_u16(&e[2..4], little_endian);
            let count = read_u32(&e[4..8], little_endian);
            let val_bytes = &e[8..12];

            match tag {
                // Orientation
                0x0112 => {
                    let o = read_tag_u32(field_type, val_bytes, little_endian) as u16;
                    if (1..=8).contains(&o) && orientation == 1 {
                        orientation = o;
                    }
                }
                // Compression (6 = old JPEG, 7 = JPEG)
                0x0103 => {
                    compression = Some(read_tag_u32(field_type, val_bytes, little_endian) as u16);
                }
                // StripOffsets / StripByteCounts (some Sony previews stored as JPEG strips)
                0x0111 if count == 1 => {
                    strip_offset = Some(read_tag_u32(field_type, val_bytes, little_endian) as u64);
                }
                0x0117 if count == 1 => {
                    strip_bytes = Some(read_tag_u32(field_type, val_bytes, little_endian) as u64);
                }
                // JPEGInterchangeFormat (PreviewImage / Thumbnail offset)
                0x0201 if count == 1 => {
                    jpg_offset = Some(read_tag_u32(field_type, val_bytes, little_endian) as u64);
                }
                // JPEGInterchangeFormatLength
                0x0202 if count == 1 => {
                    jpg_length = Some(read_tag_u32(field_type, val_bytes, little_endian) as u64);
                }
                // SubIFDs (0x014A) or ExifIFD (0x8769)
                0x014A => {
                    if count == 1 {
                        queue.push(read_u32(val_bytes, little_endian) as u64);
                    } else if count <= 16 {
                        let ptr = read_u32(val_bytes, little_endian) as u64;
                        if ptr + (count as u64) * 4 <= file_len
                            && file.seek(SeekFrom::Start(ptr)).is_ok()
                        {
                            let mut sub_buf = vec![0u8; (count as usize) * 4];
                            if file.read_exact(&mut sub_buf).is_ok() {
                                for c in 0..(count as usize) {
                                    queue.push(
                                        read_u32(&sub_buf[c * 4..(c + 1) * 4], little_endian)
                                            as u64,
                                    );
                                }
                            }
                        }
                    }
                }
                _ => {}
            }
        }

        if let (Some(offset), Some(length)) = (jpg_offset, jpg_length) {
            if (16..=MAX_PREVIEW_BYTES).contains(&length) && offset + length <= file_len {
                let span = JpegSpan { offset, length };
                // Sony's IFD0 commonly points directly at the 1616×1080 monitor image.
                if ifd_offset == first_ifd
                    && jpeg_display_edge(file, span).is_some_and(|n| (1024..=2560).contains(&n))
                {
                    if let Ok(preview) = read_preview(file, span, orientation) {
                        return Ok(preview);
                    }
                }
                spans.push(span);
            }
        }

        if matches!(compression, Some(6) | Some(7)) {
            if let (Some(offset), Some(length)) = (strip_offset, strip_bytes) {
                if (16..=MAX_PREVIEW_BYTES).contains(&length) && offset + length <= file_len {
                    spans.push(JpegSpan { offset, length });
                }
            }
        }

        // Next IFD pointer
        let next_ifd = read_u32(
            &entries_buf[entries_bytes_len..entries_bytes_len + 4],
            little_endian,
        ) as u64;
        if next_ifd != 0 {
            queue.push(next_ifd);
        }
    }

    let mut previews = spans
        .into_iter()
        .filter_map(|span| jpeg_display_edge(file, span).map(|edge| (span, edge)))
        .collect::<Vec<_>>();
    // Pick a monitor-sized JPEG first, then the largest small preview, then a
    // full-resolution JPEG. RAW CFA strips never enter the candidate list.
    previews.sort_by_key(|(span, edge)| {
        let size_class = if (1024..=2560).contains(edge) {
            0
        } else if *edge < 1024 {
            1
        } else {
            2
        };
        (size_class, edge.abs_diff(1616), span.length)
    });
    for (span, _) in previews {
        if let Ok(preview) = read_preview(file, span, orientation) {
            return Ok(preview);
        }
    }

    Err(format!(
        "No embedded JPEG preview found in {}",
        path.display()
    ))
}

/// Surgical seek-only Sony JPG embedded preview extractor.
/// Scans JPEG APP2 (Sony MPF 1616x1080 preview) without reading the entire 15-30MB full-res JPG,
/// cutting SD card I/O by 50x-100x when generating grid thumbnails.
pub fn extract_jpg_mpf_preview(
    path: &Path,
    io: &crate::io_scheduler::Request<'_>,
) -> Result<Vec<u8>, String> {
    io.with_file(path, |file| Ok(extract_mpf_from_reader(file, file.len()?)))
        .map_err(|e| e.to_string())?
}

fn extract_mpf_from_reader(
    file: &mut (impl Read + Seek),
    file_len: u64,
) -> Result<Vec<u8>, String> {
    if file_len < 64 {
        return Err("JPG too small".into());
    }

    let mut soi = [0u8; 2];
    file.read_exact(&mut soi).map_err(|e| e.to_string())?;
    if soi != [0xFF, 0xD8] {
        return Err("Not a JPEG".into());
    }

    // Walk JPEG markers until SOS (0xFFDA) looking for APP2 (0xFFE2) with "MPF\0"
    let mut pos: u64 = 2;
    for _ in 0..48 {
        if pos + 4 >= file_len {
            break;
        }
        file.seek(SeekFrom::Start(pos)).map_err(|e| e.to_string())?;
        let mut hdr = [0u8; 4];
        if file.read_exact(&mut hdr).is_err() {
            break;
        }
        if hdr[0] != 0xFF {
            break;
        }
        let marker = hdr[1];
        if marker == 0xDA || marker == 0xD9 {
            break;
        }
        let seg_len = u16::from_be_bytes([hdr[2], hdr[3]]) as u64;
        if seg_len < 2 {
            break;
        }

        if marker == 0xE2 && (16..=65535).contains(&seg_len) {
            let payload_len = (seg_len - 2) as usize;
            let mut payload = vec![0u8; payload_len];
            if file.read_exact(&mut payload).is_ok() && payload.starts_with(b"MPF\0") {
                // MPF offsets are relative to the start of the TIFF header inside APP2 (pos + 4 + 4 = pos + 8)
                let mpf_base = pos + 8;
                if let Some((off, len)) = parse_mpf_preview_span(&payload[4..], mpf_base, file_len)
                {
                    file.seek(SeekFrom::Start(off)).map_err(|e| e.to_string())?;
                    let mut preview = vec![0u8; len as usize];
                    if file.read_exact(&mut preview).is_ok() && preview.starts_with(&[0xFF, 0xD8]) {
                        return Ok(preview);
                    }
                }
            }
        }

        pos += 2 + seg_len;
    }

    Err("No MPF embedded preview in JPG".into())
}

fn parse_mpf_preview_span(tiff: &[u8], mpf_base: u64, file_len: u64) -> Option<(u64, u64)> {
    if tiff.len() < 8 {
        return None;
    }
    let le = match &tiff[0..2] {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    if read_u16(&tiff[2..4], le) != 42 {
        return None;
    }
    let ifd_off = read_u32(&tiff[4..8], le) as usize;
    if ifd_off + 2 > tiff.len() {
        return None;
    }
    let count = read_u16(&tiff[ifd_off..ifd_off + 2], le) as usize;
    let mut num_images: usize = 0;
    let mut mp_entry_off: Option<usize> = None;

    for i in 0..count {
        let base = ifd_off + 2 + i * 12;
        if base + 12 > tiff.len() {
            break;
        }
        let tag = read_u16(&tiff[base..base + 2], le);
        let val = read_u32(&tiff[base + 8..base + 12], le) as usize;
        match tag {
            0xB001 => num_images = val,
            0xB002 => mp_entry_off = Some(val),
            _ => {}
        }
    }

    let entry_off = mp_entry_off?;
    let mut best: Option<(u64, u64)> = None;
    // Skip index 0 (main full-res JPEG); check subsequent MP entries (monitor/preview image)
    for idx in 1..num_images.min(8) {
        let e = entry_off + idx * 16;
        if e + 16 > tiff.len() {
            break;
        }
        let size = read_u32(&tiff[e + 4..e + 8], le) as u64;
        let rel_off = read_u32(&tiff[e + 8..e + 12], le) as u64;
        if rel_off == 0 || !(4096..=4 * 1024 * 1024).contains(&size) {
            continue;
        }
        let abs_off = mpf_base + rel_off;
        if abs_off + size <= file_len && best.is_none_or(|(_, bs)| size > bs) {
            best = Some((abs_off, size));
        }
    }
    best
}

fn find_largest_embedded_jpeg(buf: &[u8]) -> Option<Vec<u8>> {
    let mut best: Option<&[u8]> = None;
    let mut pos = 0usize;
    while pos + 4 < buf.len() {
        if buf[pos] == 0xFF && buf[pos + 1] == 0xD8 && buf[pos + 2] == 0xFF {
            let mut end = pos + 3;
            while end + 1 < buf.len() {
                if buf[end] == 0xFF && buf[end + 1] == 0xD9 {
                    let slice = &buf[pos..=end + 1];
                    if slice.len() > 8 * 1024
                        && best.is_none_or(|prev| slice.len() > prev.len())
                    {
                        best = Some(slice);
                    }
                    pos = end + 2;
                    break;
                }
                end += 1;
            }
            if end + 1 >= buf.len() {
                break;
            }
        } else {
            pos += 1;
        }
    }
    best.map(|s| s.to_vec())
}

fn read_u16(b: &[u8], le: bool) -> u16 {
    if le {
        u16::from_le_bytes([b[0], b[1]])
    } else {
        u16::from_be_bytes([b[0], b[1]])
    }
}

fn read_u32(b: &[u8], le: bool) -> u32 {
    if le {
        u32::from_le_bytes([b[0], b[1], b[2], b[3]])
    } else {
        u32::from_be_bytes([b[0], b[1], b[2], b[3]])
    }
}

fn read_tag_u32(field_type: u16, val_bytes: &[u8], le: bool) -> u32 {
    match field_type {
        3 => read_u16(&val_bytes[0..2], le) as u32, // SHORT
        4 => read_u32(val_bytes, le),               // LONG
        1 => val_bytes[0] as u32,                   // BYTE
        _ => read_u32(val_bytes, le),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn sparse_raw_scan_reads_only_metadata() {
        use std::io::{Cursor, Read, Seek, SeekFrom};
        struct Meter {
            src: Cursor<Vec<u8>>,
            bytes: usize,
        }
        impl Read for Meter {
            fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
                let n = self.src.read(out)?;
                self.bytes += n;
                Ok(n)
            }
        }
        impl Seek for Meter {
            fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
                self.src.seek(pos)
            }
        }
        for le in [true, false] {
            let w = |v: u16| if le { v.to_le_bytes() } else { v.to_be_bytes() };
            let l = |v: u32| if le { v.to_le_bytes() } else { v.to_be_bytes() };
            let mut buf = if le { b"II" } else { b"MM" }.to_vec();
            buf.extend(w(42));
            buf.extend(l(8));
            buf.extend(w(1));
            buf.extend(w(0x8769));
            buf.extend(w(4));
            buf.extend(l(1));
            buf.extend(l(4 * 1024 * 1024));
            buf.extend(l(0));
            buf.resize(4 * 1024 * 1024, 0);
            buf.extend(w(1));
            buf.extend(w(0x9003));
            buf.extend(w(2));
            buf.extend(l(20));
            buf.extend(l(4 * 1024 * 1024 + 18));
            buf.extend(l(0));
            buf.extend(b"2026:11:29 12:00:00\\0");
            buf.resize(8 * 1024 * 1024, 0);
            let mut meter = Meter {
                src: Cursor::new(buf),
                bytes: 0,
            };
            let expected = exif::Reader::new()
                .read_from_container(&mut std::io::BufReader::new(&mut meter))
                .unwrap();
            let whole = meter.bytes;
            meter.src.set_position(0);
            meter.bytes = 0;
            let actual = read_scan_exif(&mut meter).unwrap();
            let date = |e: &exif::Exif| {
                e.get_field(exif::Tag::DateTimeOriginal, exif::In::PRIMARY)
                    .unwrap()
                    .display_value()
                    .to_string()
            };
            assert_eq!(date(&expected), date(&actual));
            assert_eq!(whole, 8 * 1024 * 1024);
            assert!(meter.bytes <= 64);
            println!("TIFF input bytes: {whole} -> {}", meter.bytes);
        }
    }
    #[test]
    fn selects_monitor_jpeg_over_raw_strip_and_preserves_orientation() {
        // Build a minimal valid little-endian TIFF with IFD0 (Orientation=6 + small thumb)
        // and IFD1 (large embedded preview JPEG)
        let mut data = Vec::<u8>::new();
        // Header: II, 42, IFD0 offset = 8
        data.extend_from_slice(b"II");
        data.extend_from_slice(&42u16.to_le_bytes());
        data.extend_from_slice(&8u32.to_le_bytes());

        let small_jpg_offset = 256u32;
        let small_jpg_len = 3000u32;
        let large_jpg_offset = 4096u32;
        let large_jpg_len = 9000u32;

        // IFD0 at offset 8: 3 entries (Orientation=6, JPEGOffset, JPEGLen) + next IFD at 128
        data.extend_from_slice(&3u16.to_le_bytes());
        // Entry 1: Orientation (0x0112), SHORT (3), count 1, value 6
        data.extend_from_slice(&0x0112u16.to_le_bytes());
        data.extend_from_slice(&3u16.to_le_bytes());
        data.extend_from_slice(&1u32.to_le_bytes());
        data.extend_from_slice(&6u16.to_le_bytes());
        data.extend_from_slice(&0u16.to_le_bytes());
        // Entry 2: JPEGInterchangeFormat (0x0201)
        data.extend_from_slice(&0x0201u16.to_le_bytes());
        data.extend_from_slice(&4u16.to_le_bytes());
        data.extend_from_slice(&1u32.to_le_bytes());
        data.extend_from_slice(&small_jpg_offset.to_le_bytes());
        // Entry 3: JPEGInterchangeFormatLength (0x0202)
        data.extend_from_slice(&0x0202u16.to_le_bytes());
        data.extend_from_slice(&4u16.to_le_bytes());
        data.extend_from_slice(&1u32.to_le_bytes());
        data.extend_from_slice(&small_jpg_len.to_le_bytes());
        // Next IFD = 128
        data.extend_from_slice(&128u32.to_le_bytes());

        data.resize(128, 0);
        // IFD1 at offset 128: 2 entries (large preview JPEG)
        data.extend_from_slice(&2u16.to_le_bytes());
        data.extend_from_slice(&0x0201u16.to_le_bytes());
        data.extend_from_slice(&4u16.to_le_bytes());
        data.extend_from_slice(&1u32.to_le_bytes());
        data.extend_from_slice(&large_jpg_offset.to_le_bytes());

        data.extend_from_slice(&0x0202u16.to_le_bytes());
        data.extend_from_slice(&4u16.to_le_bytes());
        data.extend_from_slice(&1u32.to_le_bytes());
        data.extend_from_slice(&large_jpg_len.to_le_bytes());
        data.extend_from_slice(&192u32.to_le_bytes());

        // A larger Sony lossless RAW strip also begins with SOI.
        let strip_offset = 16384u32;
        let strip_length = 24000u32;
        data.resize(192, 0);
        data.extend(3u16.to_le_bytes());
        for (tag, value) in [
            (0x0103u16, 7),
            (0x0111, strip_offset),
            (0x0117, strip_length),
        ] {
            data.extend(tag.to_le_bytes());
            data.extend(4u16.to_le_bytes());
            data.extend(1u32.to_le_bytes());
            data.extend(value.to_le_bytes());
        }
        data.extend(0u32.to_le_bytes());
        data.resize((strip_offset + strip_length) as usize, 0);
        for (offset, marker, width, height) in [
            (small_jpg_offset, 0xc0, 160u16, 120u16),
            (large_jpg_offset, 0xc0, 1616, 1080),
            (strip_offset, 0xc3, 256, 256),
        ] {
            let start = offset as usize;
            data[start..start + 8].copy_from_slice(&[
                0xff,
                0xd8,
                0xff,
                marker,
                0,
                11,
                8,
                height.to_be_bytes()[0],
            ]);
            data[start + 8] = height.to_be_bytes()[1];
            data[start + 9..start + 11].copy_from_slice(&width.to_be_bytes());
            data[start + 11] = 3;
        }

        let path = std::env::temp_dir().join(format!(
            "photoview_arw_test_{}.arw",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        fs::write(&path, &data).unwrap();

        let mut input = std::io::Cursor::new(&data);
        let exif = read_scan_exif(&mut input).unwrap();
        assert_eq!(
            exif.get_field(exif::Tag::Orientation, exif::In::PRIMARY)
                .unwrap()
                .value
                .get_uint(0),
            Some(6)
        );
        assert!(input.position() < small_jpg_offset as u64);
        let extracted = extract_arw_embedded_preview(&path).unwrap();
        assert_eq!(extracted.orientation, 6);
        assert_eq!(extracted.jpeg_bytes.len(), large_jpg_len as usize);
        assert_eq!(&extracted.jpeg_bytes[0..2], &[0xFF, 0xD8]);

        let _ = fs::remove_file(path);
    }
}
