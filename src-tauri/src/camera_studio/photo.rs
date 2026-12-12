use std::io::Cursor;
use std::path::Path;

use image::imageops::{self, FilterType};
use image::{DynamicImage, ImageFormat, ImageReader, Rgba, RgbaImage};

use super::{luminance, PreparedCameraPhotoMeta};

const MAX_PHOTO_EDGE: u32 = 1600;
const LCD_GRID_EDGE: u32 = 120;
const DEFAULT_SCREEN_QUAD: [[f32; 2]; 4] = [[0.10, 0.28], [0.66, 0.28], [0.66, 0.88], [0.10, 0.88]];

pub fn process_camera_photo(
    source_path: &Path,
    auto_remove_bg: bool,
) -> Result<(Vec<u8>, PreparedCameraPhotoMeta), String> {
    let reader = ImageReader::open(source_path)
        .and_then(ImageReader::with_guessed_format)
        .map_err(|e| format!("读取相机图片失败: {e}"))?;
    if !matches!(
        reader.format(),
        Some(ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP)
    ) {
        return Err("相机图片必须为 JPG、JPEG、PNG 或 WebP 格式".into());
    }
    let mut image = reader
        .decode()
        .map_err(|e| format!("解码相机图片失败: {e}"))?
        .into_rgba8();
    cap_photo_size(&mut image);
    let removed_background = auto_remove_bg && remove_studio_background(&mut image);
    let mut image = crop_to_subject(image);
    cap_photo_size(&mut image);
    let meta = PreparedCameraPhotoMeta {
        width: image.width(),
        height: image.height(),
        aspect_ratio: image.width() as f32 / image.height() as f32,
        removed_background,
        detected_screen_quad: detect_dark_lcd_quad(&image),
    };
    let mut png = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(image)
        .write_to(&mut png, ImageFormat::Png)
        .map_err(|e| format!("编码相机 PNG 失败: {e}"))?;
    Ok((png.into_inner(), meta))
}

fn scaled_dimensions(width: u32, height: u32, max_edge: u32) -> (u32, u32) {
    let scale = max_edge as f32 / width.max(height) as f32;
    let scale_dimension = |size| ((size as f32 * scale).round() as u32).max(1);
    (scale_dimension(width), scale_dimension(height))
}

fn cap_photo_size(image: &mut RgbaImage) {
    if image.width().max(image.height()) > MAX_PHOTO_EDGE {
        let (width, height) = scaled_dimensions(image.width(), image.height(), MAX_PHOTO_EDGE);
        // Resize in premultiplied alpha so color from transparent pixels cannot bleed into edges.
        for Rgba(rgba) in image.pixels_mut() {
            let alpha = u16::from(rgba[3]);
            for channel in &mut rgba[..3] {
                *channel = ((u16::from(*channel) * alpha + 127) / 255) as u8;
            }
        }
        *image = imageops::resize(image, width, height, FilterType::Triangle);
        for Rgba(rgba) in image.pixels_mut() {
            let alpha = u16::from(rgba[3]);
            if alpha > 0 {
                for channel in &mut rgba[..3] {
                    *channel = ((u16::from(*channel) * 255 + alpha / 2) / alpha).min(255) as u8;
                }
            }
        }
    }
}

fn border_pixels(width: usize, height: usize) -> impl Iterator<Item = usize> {
    let bottom = (height - 1) * width;
    (0..width)
        .chain(bottom..bottom + width * usize::from(height > 1))
        .chain((1..height - 1).flat_map(move |y| {
            let left = y * width;
            [Some(left), (width > 1).then_some(left + width - 1)]
                .into_iter()
                .flatten()
        }))
}

fn neighbors(index: usize, width: usize, len: usize) -> impl Iterator<Item = usize> {
    let x = index % width;
    [
        (x > 0).then(|| index - 1),
        (x + 1 < width).then_some(index + 1),
        index.checked_sub(width),
        (index + width < len).then_some(index + width),
    ]
    .into_iter()
    .flatten()
}

fn rgb(pixel: &Rgba<u8>) -> [u8; 3] {
    [pixel[0], pixel[1], pixel[2]]
}

fn rgb_distance_squared(a: [u8; 3], b: [u8; 3]) -> u32 {
    a.into_iter()
        .zip(b)
        .map(|(a, b)| u32::from(a.abs_diff(b)).pow(2))
        .sum()
}

fn estimate_backdrop(image: &RgbaImage) -> Option<[u8; 3]> {
    let (width, height) = (image.width().min(4), image.height().min(4));
    let mut channels = [[0; 64]; 3];
    let mut count = 0;
    for left in [0, image.width() - width] {
        for top in [0, image.height() - height] {
            for y in top..top + height {
                for x in left..left + width {
                    let pixel = image.get_pixel(x, y);
                    for (channel, values) in channels.iter_mut().enumerate() {
                        values[count] = pixel[channel];
                    }
                    count += 1;
                }
            }
        }
    }
    let mut backdrop = [0; 3];
    for (values, median) in channels.iter_mut().zip(&mut backdrop) {
        let values = &mut values[..count];
        values.sort_unstable();
        // Allow a few outliers from compression while checking all four corners.
        let tail = count / 16;
        if values[count - 1 - tail] - values[tail] >= 35 {
            return None;
        }
        *median = values[count / 2];
    }
    Some(backdrop)
}

fn remove_studio_background(image: &mut RgbaImage) -> bool {
    let (width, height) = (image.width() as usize, image.height() as usize);
    let len = width * height;
    let pixel_xy = |index: usize| ((index % width) as u32, (index / width) as u32);
    let (mut transparent, mut perimeter) = (0, 0);
    for index in border_pixels(width, height) {
        let (x, y) = pixel_xy(index);
        transparent += usize::from(image.get_pixel(x, y)[3] < 20);
        perimeter += 1;
    }
    if transparent * 20 >= perimeter {
        return false;
    }
    let Some(backdrop) = estimate_backdrop(image) else {
        return false;
    };

    let bright = luminance(backdrop) > 210;
    let is_backdrop = |index| {
        let (x, y) = pixel_xy(index);
        let color @ [r, g, b] = rgb(image.get_pixel(x, y));
        rgb_distance_squared(color, backdrop) <= 38 * 38
            || (bright && luminance(color) > 225 && r.max(g).max(b) - r.min(g).min(b) < 24)
    };
    let mut visited = vec![false; len];
    let mut queue = Vec::new();
    let mut visit = |index: usize, queue: &mut Vec<usize>| {
        if !visited[index] && is_backdrop(index) {
            visited[index] = true;
            queue.push(index);
        }
    };
    for index in border_pixels(width, height) {
        visit(index, &mut queue);
    }
    let mut head = 0;
    while let Some(&index) = queue.get(head) {
        for adjacent in neighbors(index, width, len) {
            visit(adjacent, &mut queue);
        }
        head += 1;
    }
    let cleared = queue.len();
    for &index in &queue {
        let (x, y) = pixel_xy(index);
        *image.get_pixel_mut(x, y) = Rgba([0; 4]);
    }

    // Reuse the queue to walk two rings outward from the removed background.
    let mut ring_start = 0;
    for _ in 0..2 {
        let ring_end = queue.len();
        for offset in ring_start..ring_end {
            for adjacent in neighbors(queue[offset], width, len) {
                if visited[adjacent] {
                    continue;
                }
                visited[adjacent] = true;
                queue.push(adjacent);
                let (x, y) = pixel_xy(adjacent);
                let pixel = image.get_pixel_mut(x, y);
                let distance = (rgb_distance_squared(rgb(pixel), backdrop) as f32).sqrt();
                let opacity = ((distance - 24.0) / 51.0).clamp(0.0, 1.0);
                if opacity < 1.0 {
                    pixel[3] = (f32::from(pixel[3]) * opacity).round() as u8;
                    if bright && pixel[3] > 0 {
                        for (channel, bg) in pixel.0[..3].iter_mut().zip(backdrop.map(f32::from)) {
                            // Unmix the studio backdrop from the partially covered pixel.
                            *channel = (bg + (f32::from(*channel) - bg) / opacity)
                                .clamp(0.0, 255.0)
                                .round() as u8;
                        }
                    }
                }
            }
        }
        ring_start = ring_end;
    }
    cleared * 50 >= len
}

fn crop_to_subject(image: RgbaImage) -> RgbaImage {
    let (mut left, mut top) = image.dimensions();
    let (mut right, mut bottom) = (0, 0);
    for (x, y, pixel) in image.enumerate_pixels() {
        if pixel[3] >= 20 {
            left = left.min(x);
            top = top.min(y);
            right = right.max(x + 1);
            bottom = bottom.max(y + 1);
        }
    }
    if left >= right || top >= bottom {
        return image;
    }
    let (width, height) = (right - left, bottom - top);
    let margin = ((width.max(height) as f32 * 0.015).round() as u32).max(4);
    let mut cropped = RgbaImage::new(width + 2 * margin, height + 2 * margin);
    let (source_left, source_top) = (left.saturating_sub(margin), top.saturating_sub(margin));
    let source_width = (right + margin).min(image.width()) - source_left;
    let source_height = (bottom + margin).min(image.height()) - source_top;
    let subject = imageops::crop_imm(&image, source_left, source_top, source_width, source_height);
    imageops::replace(
        &mut cropped,
        &*subject,
        i64::from(margin - (left - source_left)),
        i64::from(margin - (top - source_top)),
    );
    cropped
}

fn detect_dark_lcd_quad(image: &RgbaImage) -> [[f32; 2]; 4] {
    let (mut grid_width, mut grid_height) = image.dimensions();
    if grid_width.max(grid_height) > LCD_GRID_EDGE {
        (grid_width, grid_height) = scaled_dimensions(grid_width, grid_height, LCD_GRID_EDGE);
    }
    let (width, height) = (grid_width as usize, grid_height as usize);
    if width < 3 || height < 3 {
        return DEFAULT_SCREEN_QUAD;
    }
    let grid = imageops::resize(image, grid_width, grid_height, FilterType::Triangle);
    let luma: Vec<_> = grid
        .pixels()
        .map(|pixel| luminance(rgb(pixel)) as u8)
        .collect();
    let mut dark = vec![u8::MAX; luma.len()];
    let x_start = (width * 5).div_ceil(100).max(1);
    let x_end = (width * 82 / 100 + 1).min(width - 1);
    let y_start = (height * 16).div_ceil(100).max(1);
    let y_end = (height * 95 / 100 + 1).min(height - 1);
    for y in 1..height - 1 {
        for x in 1..width - 1 {
            let index = y * width + x;
            let level = luma[index];
            if grid.get_pixel(x as u32, y as u32)[3] >= 200
                && level < 52
                && neighbors(index, width, luma.len()).all(|i| level.abs_diff(luma[i]) <= 12)
            {
                dark[index] = level;
            }
        }
    }

    let mut best = None;
    let mut stack = Vec::new();
    // Lower thresholds can separate a very dark LCD from a dark camera body.
    for threshold in [52, 40, 28, 16] {
        let mut unused = vec![false; dark.len()];
        for y in y_start..y_end {
            let row = y * width + x_start..y * width + x_end;
            for (eligible, &level) in unused[row.clone()].iter_mut().zip(&dark[row]) {
                *eligible = level < threshold;
            }
        }
        let continues_outside = |start: usize, stride: usize, length: usize| {
            let dark_pixels = (0..length)
                .filter(|offset| dark[start + offset * stride] < threshold)
                .count();
            dark_pixels * 2 >= length
        };
        for start in 0..dark.len() {
            if !unused[start] {
                continue;
            }
            unused[start] = false;
            stack.push(start);
            let (mut left, mut right, mut top, mut bottom) = (width, 0, height, 0);
            let mut count = 0;
            while let Some(index) = stack.pop() {
                let (x, y) = (index % width, index / width);
                left = left.min(x);
                top = top.min(y);
                right = right.max(x + 1);
                bottom = bottom.max(y + 1);
                count += 1;
                for adjacent in neighbors(index, width, dark.len()) {
                    if unused[adjacent] {
                        unused[adjacent] = false;
                        stack.push(adjacent);
                    }
                }
            }
            let (rect_width, rect_height) = (right - left, bottom - top);
            let area = rect_width * rect_height;
            let aspect = rect_width as f32 / rect_height as f32;
            if rect_width * 100 < width * 28
                || rect_height * 100 < height * 30
                || !(1.05..=1.95).contains(&aspect)
                || count * 100 < area * 65
                || best.is_some_and(|(best_area, _)| best_area >= area)
            {
                continue;
            }
            // Darkness continuing across several search boundaries usually belongs to the body.
            let clipped_sides = [
                left == x_start && continues_outside(top * width + left - 1, width, rect_height),
                right == x_end && continues_outside(top * width + right, width, rect_height),
                top == y_start && continues_outside((top - 1) * width + left, 1, rect_width),
                bottom == y_end && continues_outside(bottom * width + left, 1, rect_width),
            ];
            if clipped_sides.into_iter().filter(|&clipped| clipped).count() > 1 {
                continue;
            }
            let inset_x = rect_width as f32 * 0.015;
            let inset_y = rect_height as f32 * 0.015;
            let x1 = (left as f32 + inset_x) / width as f32;
            let y1 = (top as f32 + inset_y) / height as f32;
            let x2 = (right as f32 - inset_x) / width as f32;
            let y2 = (bottom as f32 - inset_y) / height as f32;
            best = Some((area, [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]));
        }
    }
    best.map_or(DEFAULT_SCREEN_QUAD, |(_, quad)| quad)
}
