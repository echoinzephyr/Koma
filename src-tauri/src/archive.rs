use crate::commands::AppState;
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use std::{io::Write, path::Path};
use tauri::State;

// One atomic file: either the built-in index or a metadata-free WebP.
// Independent of exported settings, image cache and removable source media.
const COVER: &str = "welcome.cover";

#[tauri::command]
pub fn previous_colors(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    state.db.previous_colors()
}

fn display(data: &[u8]) -> String {
    match data {
        [id @ 0..=3] => id.to_string(),
        bytes if bytes.get(8..12) == Some(b"WEBP") => {
            format!("data:image/webp;base64,{}", STANDARD.encode(bytes))
        }
        _ => "0".into(),
    }
}

fn store(root: &Path, data: &[u8]) -> Result<String, String> {
    let mut temp = tempfile::NamedTempFile::new_in(root).map_err(|e| e.to_string())?;
    temp.write_all(data).map_err(|e| e.to_string())?;
    temp.as_file().sync_all().map_err(|e| e.to_string())?;
    temp.persist(root.join(COVER)).map_err(|e| e.to_string())?;
    Ok(display(data))
}

fn import(root: &Path, path: &Path) -> Result<String, String> {
    let reader = ImageReader::open(path)
        .and_then(|r| r.with_guessed_format())
        .map_err(|e| e.to_string())?;
    if !matches!(
        reader.format(),
        Some(ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::WebP)
    ) {
        return Err("JPEG / PNG / WebP".into());
    }
    let mut decoder = reader.into_decoder().map_err(|e| e.to_string())?;
    let orientation = decoder.orientation().map_err(|e| e.to_string())?;
    let mut img = DynamicImage::from_decoder(decoder).map_err(|e| e.to_string())?;
    img.apply_orientation(orientation);
    if img.width().max(img.height()) > 2560 {
        img = img.thumbnail(2560, 2560);
    }
    let rgb = img.to_rgb8();
    let encoded = webp::Encoder::from_rgb(rgb.as_raw(), rgb.width(), rgb.height()).encode(92.);
    store(root, &encoded)
}

#[tauri::command]
pub async fn get_welcome_cover(state: State<'_, AppState>) -> Result<String, String> {
    let path = state.paths.data_root.join(COVER);
    tokio::task::spawn_blocking(move || display(&std::fs::read(path).unwrap_or_default()))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn import_welcome_cover(
    path: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let root = state.paths.data_root.clone();
    tokio::task::spawn_blocking(move || import(&root, Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn set_builtin_welcome_cover(index: u8, state: State<'_, AppState>) -> Result<String, String> {
    if index > 3 {
        return Err("Unknown cover".into());
    }
    store(&state.paths.data_root, &[index])
}

#[tauri::command]
pub fn reset_welcome_cover(state: State<'_, AppState>) -> Result<String, String> {
    set_builtin_welcome_cover(0, state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{db::Database, models::AppSettings};
    #[test]
    fn single_upgrade_and_new_profile() {
        let root = tempfile::tempdir().unwrap();
        let db = Database::open(&root.path().join("old.db")).unwrap();
        let mut prefs = AppSettings {
            surface_tone: "oled".into(),
            accent_theme: "custom".into(),
            custom_accent_color: "#FF88CC".into(),
            ui_zoom: 1.25,
            ..Default::default()
        };
        db.save_settings(&prefs).unwrap();
        db.migrate_archive_colors().unwrap();
        let new = db.get_settings().unwrap();
        assert_eq!(new.surface_tone, "paper");
        assert_eq!(new.accent_theme, "signal");
        assert_eq!(new.ui_zoom, 1.25);
        prefs.surface_tone = "studio".into();
        db.save_settings(&prefs).unwrap();
        db.migrate_archive_colors().unwrap();
        assert_eq!(db.get_settings().unwrap().surface_tone, "studio");
        assert_eq!(db.previous_colors().unwrap()["surfaceTone"], "oled");
        assert_eq!(
            db.previous_colors().unwrap()["customAccentColor"],
            "#FF88CC"
        );
        let fresh = Database::open(&root.path().join("new.db")).unwrap();
        fresh.migrate_archive_colors().unwrap();
        assert!(fresh.previous_colors().unwrap().is_null());
        assert_eq!(fresh.get_settings().unwrap().accent_theme, "signal");
    }

    #[test]
    fn cover_survives_missing_source_and_failed_replacement() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        let source = root.join("large.png");
        image::RgbImage::new(80, 3200).save(&source).unwrap();
        assert!(import(root, &source)
            .unwrap()
            .starts_with("data:image/webp;"));
        std::fs::remove_file(&source).unwrap();
        assert!(import(root, &source).is_err());
        let bytes = std::fs::read(root.join(COVER)).unwrap();
        assert_eq!(image::load_from_memory(&bytes).unwrap().height(), 2560);
        assert_eq!(store(root, &[3]).unwrap(), "3");
    }
}
