use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use chrono::Local;
use image::codecs::webp::WebPEncoder;
use image::{ColorType, DynamicImage};

use crate::cache::{encode_jpeg, resize_max_edge, ImageCache, ImageTier};
use crate::editor_export::{apply_edit_recipe, load_source_with_resolution};
use crate::io_scheduler::{Priority, Request};
use crate::jpeg_meta::inject_source_metadata;
use crate::models::{ExifFrameFormat, MediaAsset};

/// Loads a photo with its non-destructive edit recipe applied.
/// When `max_edge` is `Some`, prefers the cached preview tier for fast UI/MCP responses.
pub fn load_edited_source(
    asset: &MediaAsset,
    cache: &ImageCache,
    max_edge: Option<u32>,
    io: &Request<'_>,
) -> Result<(DynamicImage, bool), String> {
    let recipe = asset.edit_recipe.as_ref().filter(|r| !r.is_identity());
    if let Some(edge) = max_edge {
        if let Ok((bytes, _)) = cache.generate(asset, ImageTier::Preview, io) {
            if let Ok(img) = image::load_from_memory(&bytes) {
                let img = match recipe {
                    Some(r) => apply_edit_recipe(img, r),
                    None => img,
                };
                return Ok((resize_max_edge(&img, edge), false));
            }
        }
    }
    io.check().map_err(|err| err.to_string())?;
    let (img, full) = load_source_with_resolution(asset, io)
        .map_err(|err| format!("无法读取素材 {}: {err}", asset.stem))?;
    let img = match recipe {
        Some(r) => apply_edit_recipe(img, r),
        None => img,
    };
    let out = match max_edge {
        Some(edge) => resize_max_edge(&img, edge),
        None => img,
    };
    Ok((out, full))
}

/// Renders an edited JPEG preview capped to `max_edge` (used by read-only MCP preview).
pub fn render_preview_jpeg(
    asset: &MediaAsset,
    cache: &ImageCache,
    max_edge: Option<u32>,
    io: &Request<'_>,
) -> Result<(Vec<u8>, bool), String> {
    let (img, full) = load_edited_source(asset, cache, max_edge, io)?;
    let bytes = encode_jpeg(&img, 92)?;
    Ok((bytes, full))
}

/// Validates target directory (refuses Sony camera cards), optionally transcodes WebP or injects EXIF for JPG,
/// and atomically writes the framed image to disk.
pub fn save_exif_frame_to_disk(
    image_bytes: Vec<u8>,
    format: ExifFrameFormat,
    primary_asset: Option<&MediaAsset>,
    output_dir: &Path,
) -> Result<PathBuf, String> {
    fs::create_dir_all(output_dir)
        .map_err(|e| format!("无法创建相框输出目录 {}: {e}", output_dir.display()))?;

    let canonical = fs::canonicalize(output_dir).unwrap_or_else(|_| output_dir.to_path_buf());
    let mount = crate::storage_device::mount(&canonical)
        .map(PathBuf::from)
        .or_else(|| canonical.ancestors().last().map(Path::to_path_buf))
        .unwrap_or_else(|| canonical.clone());
    if crate::drives::probe_camera_card_structure(&mount).is_camera_card() {
        return Err("为保护原始底片，不能将相框图片保存到相机存储卡，请选择本地磁盘目录".into());
    }
    crate::storage_device::check_directory_writable(&canonical)
        .map_err(|e| format!("相框输出目录不可写: {e}"))?;

    write_frame_to_disk(image_bytes, format, primary_asset, output_dir, "Koma_相框", true)
}

/// Writes an image atomically to a directory the caller has already checked.
pub(crate) fn write_frame_to_disk(
    image_bytes: Vec<u8>,
    format: ExifFrameFormat,
    primary_asset: Option<&MediaAsset>,
    output_dir: &Path,
    filename_prefix: &str,
    include_source_metadata: bool,
) -> Result<PathBuf, String> {
    let io = Request::new(Priority::Interactive, &|| false);
    let final_bytes = match format {
        ExifFrameFormat::Jpg => match primary_asset.filter(|_| include_source_metadata) {
            Some(asset) => inject_source_metadata(asset, image_bytes, &io),
            None => image_bytes,
        },
        ExifFrameFormat::Png => image_bytes,
        ExifFrameFormat::Webp
            if matches!(
                image::guess_format(&image_bytes),
                Ok(image::ImageFormat::WebP)
            ) =>
        {
            image_bytes
        }
        ExifFrameFormat::Webp => {
            let decoded =
                image::load_from_memory_with_format(&image_bytes, image::ImageFormat::Png)
                    .map_err(|e| format!("解码相框 PNG 失败: {e}"))?;
            let rgb = decoded.into_rgb8();
            let mut out = Vec::with_capacity((rgb.width() * rgb.height() / 2) as usize);
            WebPEncoder::new_lossless(&mut out)
                .encode(
                    rgb.as_raw(),
                    rgb.width(),
                    rgb.height(),
                    ColorType::Rgb8.into(),
                )
                .map_err(|e| format!("WebP 编码失败: {e}"))?;
            out
        }
    };

    persist_frame(format, primary_asset,output_dir,filename_prefix,|temp|{
        Request::new(Priority::Background,&||false).write(output_dir,temp,&final_bytes)
    })
}

pub(crate) fn persist_frame(
    format:ExifFrameFormat,primary_asset:Option<&MediaAsset>,output_dir:&Path,filename_prefix:&str,
    write:impl FnOnce(&mut tempfile::NamedTempFile)->std::io::Result<()>
)->Result<PathBuf,String>{
    let stem_hint = primary_asset
        .map(|a| sanitize_stem(&a.stem))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Photo".to_string());
    let stamp = Local::now().format("%Y%m%d_%H%M%S").to_string();
    let ext = format.extension();

    let mut temp = tempfile::NamedTempFile::new_in(output_dir)
        .map_err(|e| format!("无法创建相框临时文件: {e}"))?;
    write(&mut temp)
        .and_then(|()| temp.as_file().sync_all())
        .map_err(|e| format!("无法写入相框临时文件: {e}"))?;

    let mut seq = 0u32;
    loop {
        let suffix = if seq == 0 {
            String::new()
        } else {
            format!("_{seq}")
        };
        let dst = output_dir.join(format!(
            "{filename_prefix}_{stem_hint}_{stamp}{suffix}.{ext}"
        ));
        match temp.persist_noclobber(&dst) {
            Ok(_) => return Ok(dst),
            Err(error) if error.error.kind() == ErrorKind::AlreadyExists => {
                temp = error.file;
                seq = seq.checked_add(1).ok_or("相框文件名编号用尽")?;
            }
            Err(error) => {
                return Err(format!(
                    "写入相框文件失败 {}: {}",
                    dst.display(),
                    error.error
                ));
            }
        }
    }
}

fn sanitize_stem(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
        .take(24)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::codecs::png::PngEncoder;
    use image::{ExtendedColorType, ImageEncoder};

    #[test]
    fn partial_write_leaves_no_file_and_retry_can_succeed(){
        use std::io::{Write,Error};
        let root=tempfile::tempdir().unwrap();
        for kind in [ErrorKind::StorageFull,ErrorKind::Interrupted,ErrorKind::NotConnected]{
            let write=persist_frame(ExifFrameFormat::Jpg,None,root.path(),"Koma",|f|{
                f.write_all(&[0xff,0xd8])?;
                Err(Error::from(kind))
            });
            assert!(write.is_err());
            assert_eq!(fs::read_dir(root.path()).unwrap().count(),0);
        }
        let path=persist_frame(ExifFrameFormat::Jpg,None,root.path(),"Koma",|f|f.write_all(b"ok")).unwrap();
        assert_eq!(fs::read(path).unwrap(),b"ok");
    }
    #[test]
    fn save_exif_frame_writes_jpg_png_and_webp_atomically() {
        let dir = tempfile::tempdir().unwrap();
        let out_dir = dir.path().join("frames");

        let jpeg = encode_jpeg(&DynamicImage::new_rgb8(24, 16), 92).unwrap();
        let jpg_path = save_exif_frame_to_disk(jpeg, ExifFrameFormat::Jpg, None, &out_dir).unwrap();
        assert_eq!(jpg_path.extension().and_then(|e| e.to_str()), Some("jpg"));
        assert!(jpg_path.is_file());

        let rgb = image::RgbImage::from_pixel(24, 16, image::Rgb([80, 140, 200]));
        let mut png = Vec::new();
        PngEncoder::new(&mut png)
            .write_image(rgb.as_raw(), 24, 16, ExtendedColorType::Rgb8)
            .unwrap();
        let png_path =
            save_exif_frame_to_disk(png.clone(), ExifFrameFormat::Png, None, &out_dir).unwrap();
        assert_eq!(png_path.extension().and_then(|e| e.to_str()), Some("png"));
        assert!(png_path.is_file());

        let webp_path =
            save_exif_frame_to_disk(png, ExifFrameFormat::Webp, None, &out_dir).unwrap();
        assert_eq!(webp_path.extension().and_then(|e| e.to_str()), Some("webp"));
        let decoded = image::open(&webp_path).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (24, 16));
    }
}
