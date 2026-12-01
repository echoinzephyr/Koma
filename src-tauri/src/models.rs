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

    pub fn from_str(s: &str) -> Self {
        match s {
            "picked" => PickFlag::Picked,
            "rejected" => PickFlag::Rejected,
            _ => PickFlag::None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExifSummary {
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
    pub edit_recipe: Option<EditRecipe>,
    pub exported_before: bool,
    #[serde(default)]
    pub is_creative: bool,
    #[serde(default)]
    pub creative_mode: Option<String>,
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
    pub assets: Vec<MediaAsset>,
    #[serde(default)]
    pub creative_assets: Vec<MediaAsset>,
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
    pub has_dcim: bool,
    pub has_sony_video: bool,
    pub total_bytes: u64,
    pub free_bytes: u64,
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
    pub accent_theme: String,            // "amber" | "lime"
    pub surface_tone: String,            // "graphite" | "studio" | "oled"
    pub ui_font: String,                 // "noto" | "harmony" | "wenkai" | "system"
    pub ui_zoom: f64,                    // 1.0 | 1.1 | 1.15 | 1.25
    pub enable_animations: bool,
    pub startup_behavior: String,        // "welcome" | "lastFolder" | "autoSonyCard"

    // 2. Culling & Controls
    pub auto_advance_on_flag: bool,
    pub auto_advance_on_rate: bool,
    pub loupe_wheel_action: String,      // "zoom" | "navigate"
    pub loupe_zoom_scale: f32,           // 1.5 | 2.0 | 2.2 | 3.0
    pub default_filmstrip_open: bool,
    pub default_compare_sync: bool,

    // 3. Transfer & Export
    pub default_transfer_format: String, // "jpgPreferred" | "rawAndJpg" | "rawOnly"
    pub share_jpeg_quality: u8,          // 80..=100
    pub share_max_long_edge: Option<u32>,
    pub default_export_dir: String,
    pub creative_output_dir: String,
    pub default_export_org: String,      // "byDateYmd" | "byYearAndDate" | "flat"
    pub default_skip_exported: bool,

    // 4. External Tools
    pub external_editor_path: String,
    pub external_editor_prefer: String,  // "raw" | "jpg"
    pub ffmpeg_path: String,

    // 5. Cache & Storage
    pub custom_cache_dir: String,
    pub cache_limit_mb: u64,
    pub recent_folders: Vec<String>,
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
            accent_theme: "amber".to_string(),
            surface_tone: "graphite".to_string(),
            ui_font: "noto".to_string(),
            ui_zoom: 1.0,
            enable_animations: true,
            startup_behavior: "welcome".to_string(),

            auto_advance_on_flag: true,
            auto_advance_on_rate: false,
            loupe_wheel_action: "zoom".to_string(),
            loupe_zoom_scale: 2.2,
            default_filmstrip_open: true,
            default_compare_sync: true,

            default_transfer_format: "jpgPreferred".to_string(),
            share_jpeg_quality: 92,
            share_max_long_edge: None,
            default_export_dir: String::new(),
            creative_output_dir: String::new(),
            default_export_org: "byDateYmd".to_string(),
            default_skip_exported: true,

            external_editor_path: String::new(),
            external_editor_prefer: "raw".to_string(),
            ffmpeg_path: String::new(),

            custom_cache_dir: String::new(),
            cache_limit_mb: 2048,
            recent_folders: Vec::new(),
        }
    }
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreativeOutputRecord {
    pub id: String,
    pub output_path: String,
    pub mode: String,
    pub source_root: String,
    pub source_stems: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreativeRequest {
    /// "doubleExposure" | "stack" | "hdr" | "focusStack"
    pub tool: String,
    pub asset_ids: Vec<String>,
    pub source_root: String,
    /// Double Exposure: "average" | "additive" | "lighten" | "darken" | "screen"
    /// Stack: "mean" | "max" | "median" | "min"
    #[serde(default)]
    pub blend_mode: String,
    /// Double Exposure overlay weight 0.0..=1.0
    #[serde(default = "default_half")]
    pub weight: f32,
    /// Double Exposure normalized overlay offset [-0.5..=0.5]
    #[serde(default)]
    pub offset_x: f32,
    #[serde(default)]
    pub offset_y: f32,
    /// Double Exposure overlay scale [0.5..=2.0]
    #[serde(default = "default_one")]
    pub scale: f32,
    #[serde(default)]
    pub flip_x: bool,
    /// Auto translation alignment for Stack / HDR / Focus Stack
    #[serde(default)]
    pub auto_align: bool,
    /// HDR fusion natural contrast strength [0.5..=1.5] or Focus sharpness exponent [1.0..=5.0]
    #[serde(default = "default_one")]
    pub strength: f32,
    /// Output options (used for save)
    #[serde(default = "default_quality")]
    pub jpeg_quality: u8,
    #[serde(default)]
    pub max_long_edge: Option<u32>,
    #[serde(default)]
    pub output_dir_override: Option<String>,
}

fn default_half() -> f32 {
    0.5
}
fn default_one() -> f32 {
    1.0
}
fn default_quality() -> u8 {
    94
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreativePreviewResult {
    /// Base64 data URL ("data:image/jpeg;base64,...")
    pub data_url: String,
    pub width: u32,
    pub height: u32,
    pub elapsed_ms: u64,
    pub aligned_shifts: Vec<(i32, i32)>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreativeSaveResult {
    pub asset: MediaAsset,
    pub output_path: String,
    pub output_dir: String,
    pub copied_to_clipboard: bool,
    pub elapsed_ms: u64,
}
