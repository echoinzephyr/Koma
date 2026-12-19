use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AssetKind {
    PairedRawJpg,
    PairedRawHif,
    RawOnly,
    JpgOnly,
    HifOnly,
    Video,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum PickFlag {
    #[default]
    None,
    Picked,
    Rejected,
}

impl PickFlag {
    pub fn as_str(&self) -> &'static str {
        match self {
            PickFlag::None => "none",
            PickFlag::Picked => "picked",
            PickFlag::Rejected => "rejected",
        }
    }

    #[expect(clippy::should_implement_trait, reason = "Preserve the infallible persisted-value parser")]
    pub fn from_str(s: &str) -> Self {
        match s {
            "picked" => PickFlag::Picked,
            "rejected" => PickFlag::Rejected,
            _ => PickFlag::None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ColorLabel {
    #[default]
    None,
    Red,
    Yellow,
    Green,
    Blue,
    Purple,
}

impl ColorLabel {
    pub fn as_str(&self) -> &'static str {
        match self {
            ColorLabel::None => "none",
            ColorLabel::Red => "red",
            ColorLabel::Yellow => "yellow",
            ColorLabel::Green => "green",
            ColorLabel::Blue => "blue",
            ColorLabel::Purple => "purple",
        }
    }

    #[expect(clippy::should_implement_trait, reason = "Preserve the infallible persisted-value parser")]
    pub fn from_str(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "red" => ColorLabel::Red,
            "yellow" => ColorLabel::Yellow,
            "green" => ColorLabel::Green,
            "blue" => ColorLabel::Blue,
            "purple" => ColorLabel::Purple,
            _ => ColorLabel::None,
        }
    }

    pub fn xmp_name(&self) -> Option<&'static str> {
        match self {
            ColorLabel::None => None,
            ColorLabel::Red => Some("Red"),
            ColorLabel::Yellow => Some("Yellow"),
            ColorLabel::Green => Some("Green"),
            ColorLabel::Blue => Some("Blue"),
            ColorLabel::Purple => Some("Purple"),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupTarget {
    pub folder_path: String,
    pub file_stem: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExifSummary {
    #[serde(default)]
    pub has_original_time: bool,
    pub camera_model: Option<String>,
    pub lens_model: Option<String>,
    pub focal_length: Option<String>,
    pub aperture: Option<String>,
    pub shutter_speed: Option<String>,
    pub iso: Option<u32>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub orientation: u16,
    pub duration_secs: Option<f64>,
    pub fps: Option<String>,
    pub video_codec: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CropRect {
    /// Normalized [0.0, 1.0] coordinates in rotated image space
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EditRecipe {
    /// 0, 90, 180, 270 clockwise
    #[serde(default)]
    pub rotate_90: i32,
    /// Fine straighten angle in degrees [-45.0, 45.0]
    #[serde(default)]
    pub straighten: f32,
    /// Optional normalized crop rectangle
    #[serde(default)]
    pub crop: Option<CropRect>,
    /// Exposure in EV [-2.5, 2.5]
    #[serde(default)]
    pub exposure: f32,
    /// White balance temperature [-100, 100] (negative=cooler, positive=warmer)
    #[serde(default)]
    pub temperature: f32,
    /// White balance tint [-100, 100] (negative=green, positive=magenta)
    #[serde(default)]
    pub tint: f32,
    /// Contrast [-100, 100]
    #[serde(default)]
    pub contrast: f32,
    /// Highlights [-100, 100]
    #[serde(default)]
    pub highlights: f32,
    /// Shadows [-100, 100]
    #[serde(default)]
    pub shadows: f32,
    /// Saturation [-100, 100]
    #[serde(default)]
    pub saturation: f32,
}

impl Default for EditRecipe {
    fn default() -> Self {
        Self {
            rotate_90: 0,
            straighten: 0.0,
            crop: None,
            exposure: 0.0,
            temperature: 0.0,
            tint: 0.0,
            contrast: 0.0,
            highlights: 0.0,
            shadows: 0.0,
            saturation: 0.0,
        }
    }
}

impl EditRecipe {
    pub fn is_identity(&self) -> bool {
        self.rotate_90.rem_euclid(360) == 0
            && self.straighten.abs() < 0.01
            && self.crop.is_none()
            && self.exposure.abs() < 0.001
            && self.temperature.abs() < 0.1
            && self.tint.abs() < 0.1
            && self.contrast.abs() < 0.1
            && self.highlights.abs() < 0.1
            && self.shadows.abs() < 0.1
            && self.saturation.abs() < 0.1
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaAsset {
    pub id: String,
    pub fingerprint: String,
    pub stem: String,
    pub folder: String,
    pub kind: AssetKind,
    pub raw_path: Option<String>,
    pub jpg_path: Option<String>,
    pub hif_path: Option<String>,
    pub video_path: Option<String>,
    pub sidecar_xml: Option<String>,
    pub raw_size_bytes: u64,
    pub jpg_size_bytes: u64,
    pub total_size_bytes: u64,
    pub captured_at: String,
    pub date_group: String,
    pub exif: ExifSummary,
    pub flag: PickFlag,
    pub rating: u8,
    #[serde(default)]
    pub color_label: ColorLabel,
    pub edit_recipe: Option<EditRecipe>,
    pub exported_before: bool,
    #[serde(default)]
    pub offline: bool,
}

impl MediaAsset {
    /// Primary visual file for quick thumbnail / preview extraction
    pub fn primary_preview_source(&self) -> Option<&str> {
        self.jpg_path
            .as_deref()
            .or(self.raw_path.as_deref())
            .or(self.hif_path.as_deref())
            .or(self.video_path.as_deref())
    }

    /// Best source file for external editor (prefers ARW RAW)
    pub fn external_editor_source(&self) -> Option<&str> {
        self.raw_path
            .as_deref()
            .or(self.jpg_path.as_deref())
            .or(self.hif_path.as_deref())
            .or(self.video_path.as_deref())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DateBucket {
    pub date: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanStats {
    pub total_groups: usize,
    pub total_files: usize,
    pub paired_count: usize,
    pub raw_only_count: usize,
    pub jpg_only_count: usize,
    pub hif_only_count: usize,
    pub video_count: usize,
    pub total_bytes: u64,
    pub scan_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub root_path: String,
    pub is_sony_card: bool,
    #[serde(default)]
    pub camera_brand: Option<String>,
    #[serde(default)]
    pub camera_badge: Option<String>,
    pub assets: Vec<MediaAsset>,
    pub date_buckets: Vec<DateBucket>,
    pub stats: ScanStats,
    pub ffmpeg_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveInfo {
    pub letter: String,
    pub mount_path: String,
    #[serde(default)]
    pub probing: bool,
    #[serde(default)]
    pub probe_timed_out: bool,
    pub label: String,
    pub drive_type: String,
    pub is_removable: bool,
    pub is_sony_card: bool,
    #[serde(default)]
    pub camera_brand: Option<String>,
    #[serde(default)]
    pub camera_badge: Option<String>,
    #[serde(default)]
    pub card_badge_label: Option<String>,
    pub has_dcim: bool,
    pub has_sony_video: bool,
    pub total_bytes: u64,
    pub free_bytes: u64,
    #[serde(default)]
    pub hardware_kind: Option<crate::storage_device::HardwareKind>,
    #[serde(default)]
    pub bus_type: String,
    #[serde(default)]
    pub physical_key: String,
    #[serde(default)]
    pub can_eject: bool,
    #[serde(default)]
    pub eject_block_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EjectBlocker {
    pub pid: u32,
    pub process_name: String,
    pub exe_path: Option<String>,
    pub sample_paths: Vec<String>,
    pub is_explorer: bool,
    pub explorer_window_count: usize,
    pub can_close_gently: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EjectDriveResult {
    pub ejected: bool,
    pub letter: String,
    pub mount_path: String,
    pub ejected_letters: Vec<String>,
    pub method: String,
    pub message: String,
    pub veto_reason: Option<String>,
    pub blockers: Vec<EjectBlocker>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportMode {
    RawAndJpg,
    RawOnly,
    JpgOnly,
    AdjustedJpg,
    RawAndAdjustedJpg,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FolderOrganization {
    Flat,
    ByDateYmd,
    ByYearAndDate,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConflictPolicy {
    SkipExisting,
    AutoRename,
    Overwrite,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportConfig {
    pub asset_ids: Vec<String>,
    pub target_dir: String,
    pub mode: ExportMode,
    pub organization: FolderOrganization,
    pub conflict_policy: ConflictPolicy,
    pub skip_previously_exported: bool,
    pub include_videos: bool,
    pub videos_in_subfolder: bool,
    pub include_sidecar_xml: bool,
    #[serde(default)]
    pub include_xmp_sidecar: bool,
    pub filename_prefix: String,
    pub move_originals: bool,
    /// JPEG quality for AdjustedJpg (70..=100)
    pub jpeg_quality: u8,
    /// Optional max long edge pixels for AdjustedJpg (None = full resolution)
    pub max_long_edge: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgress {
    pub completed: usize,
    pub total: usize,
    pub skipped: usize,
    pub failed: usize,
    pub current_file: String,
    pub bytes_written: u64,
    pub done: bool,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSummary {
    pub exported_assets: usize,
    pub exported_files: usize,
    pub skipped_assets: usize,
    pub failed_assets: usize,
    pub bytes_written: u64,
    pub elapsed_ms: u64,
    pub cancelled: bool,
    pub target_dir: String,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    // 1. Browse & Appearance
    pub thumb_fit: String,               // "cover" | "contain"
    pub group_by_date: bool,
    pub show_card_exif: bool,
    pub show_format_badge: bool,
    pub default_grid_cols: u8,           // 3..=9
    pub default_sort_mode: String,       // "timeDesc" | "timeAsc" | "nameDesc" | "nameAsc" | "ratingDesc" | "sizeDesc" | "sizeAsc"
    pub accent_theme: String,            // "signal" | "amber" | "lime" | "sony" | "cyan" | "cobalt" | "rose" | "violet" | "silver" | "system" | "custom"
    pub custom_accent_color: String,     // "#RRGGBB"
    pub surface_tone: String,            // "system" | "paper" | "graphite" | "studio" | "midnight" | "oled" | "light"
    pub ui_language: String,             // "zh-CN" | "en"
    pub ui_font: String,                 // "noto" | "harmony" | "wenkai" | "system"
    pub ui_zoom: f64,                    // 0.9 | 1.0 | 1.1 | 1.15 | 1.25
    pub enable_animations: bool,
    pub startup_behavior: String,        // "welcome" | "lastFolder" | "autoSonyCard"
    pub welcome_cover_side: String,      // "right" | "left"
    pub welcome_cover_style: String,     // "original" | "bunko" | "cinema" | "ribbon" | "margin" | "bookshelf" | "photobook"
    pub bookshelf_display_mode: String,  // "real" | "infinite"
    pub album_open_view: String,         // "photobook" | "gallery"
    #[serde(default = "default_true")]
    pub show_photobook_tab: bool,
    pub photobook_default_style: String, // "spread" | "hardcover" | "annual"
    pub photobook_paper_tone: String,    // "warm" | "bright" | "dark" | "follow"

    // 2. Culling & Controls
    pub auto_advance_on_flag: bool,
    pub auto_advance_on_rate: bool,
    pub loupe_wheel_action: String,      // "zoom" | "navigate"
    pub loupe_zoom_scale: f32,           // 1.5 | 2.0 | 2.2 | 3.0
    pub default_filmstrip_open: bool,
    pub default_compare_sync: bool,
    pub focus_peaking_color: String,     // "lime" | "red" | "cyan" | "yellow"
    pub default_inspector_open: bool,
    pub show_loupe_exif_bar: bool,
    pub default_hide_rejected: bool,

    // 3. Transfer, EXIF Frame & Export
    pub default_transfer_format: String, // "jpgPreferred" | "rawAndJpg" | "rawOnly"
    pub share_jpeg_quality: u8,          // 80..=100
    pub share_max_long_edge: Option<u32>,
    pub default_export_dir: String,
    #[serde(alias = "creativeOutputDir")]
    pub frame_output_dir: String,
    #[serde(alias = "creativeDefaultFormat")]
    pub frame_default_format: String, // "jpg" | "png" | "webp"
    #[serde(alias = "creativeDefaultQuality")]
    pub frame_default_quality: u8, // 60..=100
    #[serde(alias = "creativeDefaultMaxLongEdge")]
    pub frame_default_max_long_edge: Option<u32>,
    pub default_export_mode: String,     // "rawAndJpg" | "rawOnly" | "jpgOnly" | "adjustedJpg" | "rawAndAdjustedJpg"
    pub default_include_xmp: bool,
    pub default_export_org: String,      // "byDateYmd" | "byYearAndDate" | "flat"
    pub default_skip_exported: bool,

    // 4. External Tools
    pub external_editor_path: String,
    pub external_editor_prefer: String,  // "raw" | "jpg"
    pub ffmpeg_path: String,

    // 5. Cache & Storage
    pub custom_cache_dir: String,
    pub mcp_gallery_enabled: bool,
    pub mechanical_volumes: Vec<String>,
    #[serde(default)]
    pub volume_profile_overrides: std::collections::HashMap<String, String>,
    pub cache_limit_mb: u64,
    pub recent_folders: Vec<String>,

    // 6. Updates
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,
    #[serde(default = "default_true")]
    pub auto_download_updates: bool,
    #[serde(default = "default_true")]
    pub auto_install_on_exit: bool,
    #[serde(default)]
    pub include_prerelease_updates: bool,
    #[serde(default)]
    pub update_mirror_url: String,
}

fn default_true() -> bool {
    true
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            thumb_fit: "contain".to_string(),
            group_by_date: true,
            show_card_exif: true,
            show_format_badge: true,
            default_grid_cols: 5,
            default_sort_mode: "timeDesc".to_string(),
            accent_theme: "signal".to_string(),
            custom_accent_color: "#38BDF8".to_string(),
            surface_tone: "paper".to_string(),
            ui_language: "zh-CN".to_string(),
            ui_font: "noto".to_string(),
            ui_zoom: 1.0,
            enable_animations: true,
            startup_behavior: "welcome".to_string(),
            welcome_cover_side: "right".to_string(),
            welcome_cover_style: "original".to_string(),
            bookshelf_display_mode: "real".to_string(),
            album_open_view: "photobook".to_string(),
            show_photobook_tab: true,
            photobook_default_style: "spread".to_string(),
            photobook_paper_tone: "warm".to_string(),

            auto_advance_on_flag: true,
            auto_advance_on_rate: false,
            loupe_wheel_action: "zoom".to_string(),
            loupe_zoom_scale: 2.2,
            default_filmstrip_open: true,
            default_compare_sync: true,
            focus_peaking_color: "lime".to_string(),
            default_inspector_open: true,
            show_loupe_exif_bar: true,
            default_hide_rejected: false,

            default_transfer_format: "jpgPreferred".to_string(),
            share_jpeg_quality: 92,
            share_max_long_edge: None,
            default_export_dir: String::new(),
            frame_output_dir: String::new(),
            frame_default_format: "jpg".to_string(),
            frame_default_quality: 94,
            frame_default_max_long_edge: None,
            default_export_mode: "rawAndJpg".to_string(),
            default_include_xmp: true,
            default_export_org: "byDateYmd".to_string(),
            default_skip_exported: true,

            external_editor_path: String::new(),
            external_editor_prefer: "raw".to_string(),
            ffmpeg_path: String::new(),

            custom_cache_dir: String::new(),
            mcp_gallery_enabled: false,
            mechanical_volumes: Vec::new(),
            volume_profile_overrides: std::collections::HashMap::new(),
            cache_limit_mb: 2048,
            recent_folders: Vec::new(),

            auto_check_updates: true,
            auto_download_updates: true,
            auto_install_on_exit: true,
            include_prerelease_updates: false,
            update_mirror_url: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageVolumeProfile {
    pub letter: String,
    pub mount_path: String,
    pub label: String,
    pub physical_key: String,
    pub drive_type: String,
    pub bus_type: String,
    pub detected_kind: crate::storage_device::HardwareKind,
    pub effective_media: crate::storage_device::Media,
    pub override_mode: String, // "auto" | "fast" | "constrained" | "mechanical"
    pub read_concurrency: usize,
    pub export_streams: usize,
    pub is_sony_card: bool,
    #[serde(default)]
    pub camera_brand: Option<String>,
    pub total_bytes: u64,
    pub free_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatusInfo {
    pub gallery_enabled: bool,
    pub pipe_name: String,
    pub binary_available: bool,
    pub binary_path: String,
    pub data_root: String,
    pub tools_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHashEntry {
    pub role: String,
    pub label: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub sha256: String,
    pub blake3: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetHashResult {
    pub asset_id: String,
    pub files: Vec<FileHashEntry>,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheStats {
    pub data_root: String,
    pub cache_root: String,
    pub thumbs_bytes: u64,
    pub thumbs_files: u64,
    pub previews_bytes: u64,
    pub previews_files: u64,
    pub full_bytes: u64,
    pub full_files: u64,
    pub share_bytes: u64,
    pub share_files: u64,
    pub webview2_bytes: u64,
    pub total_bytes: u64,
    pub total_files: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedEditor {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegStatus {
    pub available: bool,
    pub resolved_path: String,
    pub version_line: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExifFrameFormat {
    #[default]
    Jpg,
    Png,
    Webp,
}

impl ExifFrameFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Jpg => "jpg",
            Self::Png => "png",
            Self::Webp => "webp",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExifFrameSaveResult {
    pub output_path: String,
    pub output_dir: String,
    pub copied_to_clipboard: bool,
    pub clipboard_error: Option<String>,
    pub elapsed_ms: u64,
}
