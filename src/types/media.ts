export type AssetKind =
  | "pairedRawJpg"
  | "pairedRawHif"
  | "rawOnly"
  | "jpgOnly"
  | "hifOnly"
  | "video";

export type PickFlag = "none" | "picked" | "rejected";
export type ColorLabel = "none" | "red" | "yellow" | "green" | "blue" | "purple";

export const COLOR_LABEL_META: Record<
  Exclude<ColorLabel, "none">,
  { zh: string; en: string; dotClass: string; badgeClass: string }
> = {
  red: {
    zh: "红色",
    en: "Red",
    dotClass: "bg-rose-500",
    badgeClass: "bg-rose-500/20 text-rose-300 border-rose-500/40",
  },
  yellow: {
    zh: "黄色",
    en: "Yellow",
    dotClass: "bg-amber-400",
    badgeClass: "bg-amber-400/20 text-amber-200 border-amber-400/40",
  },
  green: {
    zh: "绿色",
    en: "Green",
    dotClass: "bg-emerald-400",
    badgeClass: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
  },
  blue: {
    zh: "蓝色",
    en: "Blue",
    dotClass: "bg-sky-400",
    badgeClass: "bg-sky-500/20 text-sky-300 border-sky-500/40",
  },
  purple: {
    zh: "紫色",
    en: "Purple",
    dotClass: "bg-violet-400",
    badgeClass: "bg-violet-500/20 text-violet-300 border-violet-500/40",
  },
};

export interface StartupTarget {
  folderPath: string;
  fileStem?: string | null;
}

export interface TrashAssetsResult {
  trashedAssets: number;
  trashedFiles: number;
  failedAssets: number;
  removedIds: string[];
  errors: string[];
}

export interface RenameAssetsResult {
  renamedAssets: number;
  renamedFiles: number;
  skippedAssets: number;
  errors: string[];
}

export interface ExifSummary {
  hasOriginalTime?: boolean;
  cameraModel?: string | null;
  lensModel?: string | null;
  focalLength?: string | null;
  aperture?: string | null;
  shutterSpeed?: string | null;
  iso?: number | null;
  width?: number | null;
  height?: number | null;
  orientation: number;
  durationSecs?: number | null;
  fps?: string | null;
  videoCodec?: string | null;
}

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EditRecipe {
  rotate90: number;
  straighten: number;
  crop: CropRect | null;
  exposure: number;
  temperature: number;
  tint: number;
  contrast: number;
  highlights: number;
  shadows: number;
  saturation: number;
}

export const DEFAULT_EDIT_RECIPE: EditRecipe = {
  rotate90: 0,
  straighten: 0,
  crop: null,
  exposure: 0,
  temperature: 0,
  tint: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  saturation: 0,
};

export function isRecipeIdentity(r: EditRecipe | null | undefined): boolean {
  if (!r) return true;
  return (
    ((r.rotate90 % 360) + 360) % 360 === 0 &&
    Math.abs(r.straighten) < 0.01 &&
    r.crop === null &&
    Math.abs(r.exposure) < 0.001 &&
    Math.abs(r.temperature) < 0.1 &&
    Math.abs(r.tint) < 0.1 &&
    Math.abs(r.contrast) < 0.1 &&
    Math.abs(r.highlights) < 0.1 &&
    Math.abs(r.shadows) < 0.1 &&
    Math.abs(r.saturation) < 0.1
  );
}

export interface MediaAsset {
  id: string;
  fingerprint: string;
  stem: string;
  folder: string;
  kind: AssetKind;
  rawPath?: string | null;
  jpgPath?: string | null;
  hifPath?: string | null;
  videoPath?: string | null;
  sidecarXml?: string | null;
  rawSizeBytes: number;
  jpgSizeBytes: number;
  totalSizeBytes: number;
  capturedAt: string;
  dateGroup: string;
  exif: ExifSummary;
  flag: PickFlag;
  rating: number;
  colorLabel?: ColorLabel;
  editRecipe?: EditRecipe | null;
  exportedBefore: boolean;
  offline?: boolean;
}

export interface DateBucket {
  date: string;
  count: number;
}

export interface ScanStats {
  totalGroups: number;
  totalFiles: number;
  pairedCount: number;
  rawOnlyCount: number;
  jpgOnlyCount: number;
  hifOnlyCount: number;
  videoCount: number;
  totalBytes: number;
  scanMs: number;
}

export interface ScanResult {
  rootPath: string;
  isSonyCard: boolean;
  assets: MediaAsset[];
  cameraBrand?: string | null;
  cameraBadge?: string | null;
  dateBuckets: DateBucket[];
  stats: ScanStats;
  ffmpegAvailable: boolean;
}

export interface DriveInfo {
  letter: string;
  mountPath: string;
  probing?: boolean;
  probeTimedOut?: boolean;
  label: string;
  driveType: string;
  isRemovable: boolean;
  isSonyCard: boolean;
  hasDcim: boolean;
  cameraBrand?: string | null;
  cameraBadge?: string | null;
  cardBadgeLabel?: string | null;
  hasSonyVideo: boolean;
  totalBytes: number;
  freeBytes: number;
  hardwareKind?: StorageHardwareKind | null;
  busType?: string;
  physicalKey?: string;
  canEject?: boolean;
  ejectBlockReason?: string | null;
}

export interface ProfileWarning {
  file: string;
  message: string;
}

export interface LoadedBrandInfo {
  id: string;
  name: string;
  badge: string;
  accent: string;
  rawExts: string[];
  cameraCount: number;
  fromExternal: boolean;
}

export interface ProfilesSummary {
  profilesDir: string;
  brands: LoadedBrandInfo[];
  externalFileCount: number;
  warnings: ProfileWarning[];
}

export interface EjectBlocker {
  pid: number;
  processName: string;
  exePath?: string | null;
  samplePaths: string[];
  isExplorer: boolean;
  explorerWindowCount: number;
  canCloseGently: boolean;
}

export interface EjectDriveResult {
  ejected: boolean;
  letter: string;
  mountPath: string;
  ejectedLetters: string[];
  method: string;
  message: string;
  vetoReason?: string | null;
  blockers: EjectBlocker[];
}

export function isPathOnMount(
  path: string | null | undefined,
  mountPath: string,
): boolean {
  if (!path || !mountPath) return false;
  const p = path.trim().replace(/\//g, "\\").toUpperCase();
  const m = mountPath.trim().replace(/\//g, "\\").toUpperCase();
  const bare = m.replace(/\\+$/, "");
  const norm = bare ? `${bare}\\` : m;
  return p === bare || p.startsWith(norm);
}

export function driveDeviceBadge(drive: DriveInfo): {
  label: string;
  isCard: boolean;
} {
  if (drive.cardBadgeLabel) {
    return { label: drive.cardBadgeLabel, isCard: true };
  }
  if (drive.cameraBadge) {
    return {
      label: `${drive.cameraBadge} ${drive.hardwareKind === "cfexpress" ? "CFx" : "SD"}`,
      isCard: true,
    };
  }
  if (drive.isSonyCard && drive.hardwareKind === "cfexpress") {
    return { label: "SONY CFx", isCard: true };
  }
  if (drive.isSonyCard) {
    return { label: "SONY SD", isCard: true };
  }
  if (drive.hardwareKind === "cfexpress") {
    return { label: "CF / CFx", isCard: true };
  }
  if (drive.hardwareKind === "portableSsd") {
    return { label: "移动 SSD", isCard: false };
  }
  if (
    drive.hardwareKind === "hdd" &&
    (drive.busType === "USB" || drive.isRemovable || drive.canEject)
  ) {
    return { label: "移动 HDD", isCard: false };
  }
  if (drive.hardwareKind === "sdCard") {
    return { label: "SD / TF", isCard: true };
  }
  if (drive.hasDcim) {
    return { label: "DCIM", isCard: true };
  }
  if (drive.isRemovable || drive.canEject) {
    return { label: "可移动盘", isCard: false };
  }
  return { label: "本地磁盘", isCard: false };
}

export type ExportMode =
  | "rawAndJpg"
  | "rawOnly"
  | "jpgOnly"
  | "adjustedJpg"
  | "rawAndAdjustedJpg";

export type FolderOrganization = "flat" | "byDateYmd" | "byYearAndDate";
export type ConflictPolicy = "skipExisting" | "autoRename" | "overwrite";

export interface ExportConfig {
  assetIds: string[];
  targetDir: string;
  mode: ExportMode;
  organization: FolderOrganization;
  conflictPolicy: ConflictPolicy;
  skipPreviouslyExported: boolean;
  includeVideos: boolean;
  videosInSubfolder: boolean;
  includeSidecarXml: boolean;
  includeXmpSidecar: boolean;
  filenamePrefix: string;
  moveOriginals: boolean;
  jpegQuality: number;
  maxLongEdge: number | null;
}

export interface ExportProgress {
  completed: number;
  total: number;
  skipped: number;
  failed: number;
  currentFile: string;
  bytesWritten: number;
  done: boolean;
  cancelled: boolean;
}

export interface ExportSummary {
  exportedAssets: number;
  exportedFiles: number;
  skippedAssets: number;
  failedAssets: number;
  bytesWritten: number;
  elapsedMs: number;
  cancelled: boolean;
  targetDir: string;
  errors: string[];
}

export type ThumbFit = "cover" | "contain";
export type AccentTheme =
  | "signal"
  | "amber"
  | "lime"
  | "sony"
  | "nikon"
  | "cyan"
  | "cobalt"
  | "rose"
  | "violet"
  | "silver"
  | "system"
  | "custom";
export type SurfaceTone =
  | "system"
  | "paper"
  | "graphite"
  | "studio"
  | "midnight"
  | "oled"
  | "light";
export type UiLanguage = "zh-CN" | "en";
export type UiFont = "noto" | "harmony" | "wenkai" | "system";
export type StartupBehavior = "welcome" | "lastFolder" | "autoSonyCard";
export type WelcomeCoverStyle =
  | "original"
  | "bunko"
  | "cinema"
  | "ribbon"
  | "margin"
  | "bookshelf"
  | "photobook";

export type BookshelfDisplayMode = "real" | "infinite";
export type AlbumOpenView = "photobook" | "gallery";
export type PhotobookStyle = "spread" | "hardcover" | "annual";
export type PhotobookPaperTone = "warm" | "bright" | "dark" | "follow";

export interface AlbumItemMeta {
  caption?: string | null;
  focalX?: number | null;
  focalY?: number | null;
  fitMode?: "cover" | "contain" | string | null;
}

export interface AlbumSummary {
  id: string;
  title: string;
  subtitle: string;
  serialCode: string;
  itemCount: number;
  coverFingerprint?: string | null;
  hasCover: boolean;
  sortOrder: number;
  bookStyle?: PhotobookStyle | string;
  coverLayout?: 1 | 2 | 4 | number;
  paperTone?: PhotobookPaperTone | string;
  clothColor?: string | null;
  chaptersJson?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface OpenAlbumResult {
  album: AlbumSummary;
  scan: ScanResult;
  itemMetas: Record<string, AlbumItemMeta>;
  onlineCount: number;
  offlineCount: number;
  relinkedCount: number;
}
export type LoupeWheelAction = "zoom" | "navigate";
export type ExternalEditorPrefer = "raw" | "jpg";
export type FocusPeakingColor = "lime" | "red" | "cyan" | "yellow";

export interface AppSettings {
  // 1. Browse & Appearance
  thumbFit: ThumbFit;
  groupByDate: boolean;
  showCardExif: boolean;
  showFormatBadge: boolean;
  defaultGridCols: number;
  defaultSortMode: SortMode;
  accentTheme: AccentTheme;
  customAccentColor: string;
  surfaceTone: SurfaceTone;
  uiLanguage?: UiLanguage;
  uiFont: UiFont;
  uiZoom: number;
  enableAnimations: boolean;
  startupBehavior: StartupBehavior;
  welcomeCoverSide?: "right" | "left";
  welcomeCoverStyle?: WelcomeCoverStyle;
  bookshelfDisplayMode?: BookshelfDisplayMode;
  albumOpenView?: AlbumOpenView;
  showPhotobookTab?: boolean;
  photobookDefaultStyle?: PhotobookStyle;
  photobookPaperTone?: PhotobookPaperTone;

  // 2. Culling & Controls
  autoAdvanceOnFlag: boolean;
  autoAdvanceOnRate: boolean;
  loupeWheelAction: LoupeWheelAction;
  loupeZoomScale: number;
  defaultFilmstripOpen: boolean;
  defaultCompareSync: boolean;
  focusPeakingColor: FocusPeakingColor;
  defaultInspectorOpen: boolean;
  showLoupeExifBar: boolean;
  defaultHideRejected: boolean;

  // 3. Transfer, EXIF Frame & Export
  defaultTransferFormat: TransferFormat;
  shareJpegQuality: number;
  shareMaxLongEdge: number | null;
  defaultExportDir: string;
  frameOutputDir: string;
  frameDefaultFormat: ExifFrameFormat;
  frameDefaultQuality: number;
  frameDefaultMaxLongEdge: number | null;
  defaultExportMode: ExportMode;
  defaultIncludeXmp: boolean;
  defaultExportOrg: FolderOrganization;
  defaultSkipExported: boolean;

  // 4. External Tools
  externalEditorPath: string;
  externalEditorPrefer: ExternalEditorPrefer;
  ffmpegPath: string;

  // 5. Cache & Storage
  customCacheDir: string;
  mcpGalleryEnabled: boolean;
  mechanicalVolumes: string[];
  volumeProfileOverrides: Record<string, StorageOverrideMode>;
  cacheLimitMb: number;
  recentFolders: string[];
  // 6. Software Updates
  autoCheckUpdates: boolean;
  autoDownloadUpdates: boolean;
  autoInstallOnExit: boolean;
  includePrereleaseUpdates: boolean;
  updateMirrorUrl: string;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  thumbFit: "contain",
  groupByDate: true,
  showCardExif: true,
  showFormatBadge: true,
  defaultGridCols: 5,
  defaultSortMode: "timeDesc",
  accentTheme: "signal",
  customAccentColor: "#38BDF8",
  surfaceTone: "paper",
  uiLanguage: "zh-CN",
  uiFont: "noto",
  uiZoom: 1.0,
  enableAnimations: true,
  startupBehavior: "welcome",
  welcomeCoverSide: "right",
  welcomeCoverStyle: "original",
  bookshelfDisplayMode: "real",
  albumOpenView: "photobook",
  showPhotobookTab: true,
  photobookDefaultStyle: "spread",
  photobookPaperTone: "warm",

  autoAdvanceOnFlag: true,
  autoAdvanceOnRate: false,
  loupeWheelAction: "zoom",
  loupeZoomScale: 2.2,
  defaultFilmstripOpen: true,
  defaultCompareSync: true,
  focusPeakingColor: "lime",
  defaultInspectorOpen: true,
  showLoupeExifBar: true,
  defaultHideRejected: false,

  defaultTransferFormat: "jpgPreferred",
  shareJpegQuality: 92,
  shareMaxLongEdge: null,
  defaultExportDir: "",
  frameOutputDir: "",
  frameDefaultFormat: "jpg",
  frameDefaultQuality: 94,
  frameDefaultMaxLongEdge: null,
  defaultExportMode: "rawAndJpg",
  defaultIncludeXmp: true,
  defaultExportOrg: "byDateYmd",
  defaultSkipExported: true,

  externalEditorPath: "",
  externalEditorPrefer: "raw",
  ffmpegPath: "",

  customCacheDir: "",
  mcpGalleryEnabled: false,
  mechanicalVolumes: [],
  volumeProfileOverrides: {},
  cacheLimitMb: 2048,
  recentFolders: [],
  autoCheckUpdates: true,
  autoDownloadUpdates: true,
  autoInstallOnExit: true,
  includePrereleaseUpdates: false,
  updateMirrorUrl: "",
};

export type StorageHardwareKind =
  | "nvmeSsd"
  | "sataSsd"
  | "cfexpress"
  | "portableSsd"
  | "sdCard"
  | "hdd"
  | "network"
  | "unknown";

export type StorageMediaMode =
  | "fast"
  | "fastCard"
  | "constrained"
  | "mechanical";

export type StorageOverrideMode =
  | "auto"
  | "fast"
  | "constrained"
  | "mechanical";

export interface StorageVolumeProfile {
  letter: string;
  mountPath: string;
  label: string;
  physicalKey: string;
  driveType: string;
  busType: string;
  detectedKind: StorageHardwareKind;
  effectiveMedia: StorageMediaMode;
  overrideMode: StorageOverrideMode;
  readConcurrency: number;
  exportStreams: number;
  cameraBrand?: string | null;
  isSonyCard: boolean;
  totalBytes: number;
  freeBytes: number;
}

export interface McpStatusInfo {
  galleryEnabled: boolean;
  pipeName: string;
  binaryAvailable: boolean;
  binaryPath: string;
  dataRoot: string;
  toolsCount: number;
}

export interface FileHashEntry {
  role: "raw" | "jpg" | "hif" | "video" | "xml" | string;
  label: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  blake3: string;
}

export interface AssetHashResult {
  assetId: string;
  files: FileHashEntry[];
  elapsedMs: number;
}

export interface CacheStats {
  dataRoot: string;
  cacheRoot: string;
  thumbsBytes: number;
  thumbsFiles: number;
  previewsBytes: number;
  previewsFiles: number;
  fullBytes: number;
  fullFiles: number;
  shareBytes: number;
  shareFiles: number;
  webview2Bytes: number;
  totalBytes: number;
  totalFiles: number;
}

export type CacheCategory = "thumbs" | "previews" | "full" | "share" | "all";

export interface DetectedEditor {
  name: string;
  path: string;
}

export interface FfmpegStatus {
  available: boolean;
  resolvedPath: string;
  versionLine: string;
}

export type ViewMode = "grid" | "loupe" | "compare" | "photobook";
export type FormatFilter = "all" | "paired" | "raw" | "jpg" | "video";
export type ExifFrameFormat = "jpg" | "png" | "webp";

export interface ExifFrameSaveResult {
  outputPath: string;
  outputDir: string;
  copiedToClipboard: boolean;
  clipboardError: string | null;
  elapsedMs: number;
}

export interface CameraColorway {
  id: string;
  name: string;
  bodyHex: string;
  topPlateHex: string;
  gripHex: string;
  accentHex: string;
}

export type CameraBodyStyle =
  | "evf_slr"
  | "rangefinder"
  | "compact"
  | "waist_level"
  | "cinema"
  | "custom";

export type ScreenQuad = [
  [number, number],
  [number, number],
  [number, number],
  [number, number],
];

export interface CameraModelSpec {
  id: string;
  brand: string;
  series: string;
  displayName: string;
  accentToken?: string | null;
  accentTokenHex?: string | null;
  exifAliases: string[];
  bodyStyle: CameraBodyStyle | string;
  colorways: CameraColorway[];
  aspectRatio: number;
  screenQuad: ScreenQuad;
  customImagePath?: string | null;
  isCustom: boolean;
}

export interface CameraMatchResult {
  matched: CameraModelSpec;
  confidence: "exact" | "series" | "brand" | "fallback" | string;
  rawExifModel?: string | null;
  rawExifMake?: string | null;
  paletteColors: string[];
}

export interface CustomCameraInput {
  displayName: string;
  brand: string;
  sourcePngPath: string;
  screenQuad: ScreenQuad;
  exifAliases: string[];
}

export interface PreparedCameraPhotoMeta {
  width: number;
  height: number;
  aspectRatio: number;
  removedBackground: boolean;
  detectedScreenQuad: ScreenQuad;
}

export interface AttachCameraPhotoInput {
  cameraId: string;
  sourcePath: string;
  screenQuad: ScreenQuad;
  autoRemoveBg: boolean;
}

export interface CameraPackImportResult {
  matchedCount: number;
  skippedCount: number;
  updatedCameras: CameraModelSpec[];
  unmatchedFiles: string[];
}

export interface StudioDraft {
  id: string;
  name: string;
  assetId: string;
  templateId: string;
  cameraId: string;
  stateJson: string;
  updatedAt: number;
}

export type StudioTemplateId =
  | "mirror_top"
  | "mirror_bottom"
  | "gallery_footnote"
  | "side_profile"
  | "editorial_spread"
  | "daily_journal";

export type StudioExifWidgetId =
  | "none"
  | "time_big"
  | "editorial_date"
  | "vertical_date"
  | "retro_stamp"
  | "param_stack"
  | "color_palette";

export type StudioOrientation = "portrait" | "landscape";

export type StudioAspectPreset =
  | "3:4"
  | "4:5"
  | "2:3"
  | "1:1"
  | "4:3"
  | "16:9"
  | "auto";

export interface StudioCanvasState {
  manualCamera?: boolean;
  photoFit?: "cover" | "contain";
  templateId: StudioTemplateId;
  orientation: StudioOrientation;
  aspectPreset: StudioAspectPreset;
  canvasBg: string;
  paperGrain: number;
  cameraId: string;
  colorwayId: string;
  cameraScale: number;
  showCameraBody: boolean;
  showLcdHud: boolean;
  showLcdGlass: boolean;
  showCameraTitle: boolean;
  showExifLine: boolean;
  customTitle: string;
  customSubtitle: string;
  exifWidget: StudioExifWidgetId;
  photoRadius: number;
  photoPadding: number;
  photoShadow: number;
  photoFlipH: boolean;
  photoFlipV: boolean;
  photoZoom: number;
  photoOffsetX: number;
  photoOffsetY: number;
}

export function externalEditorLabel(path?: string | null): string {
  const trimmed = path?.trim();
  if (!trimmed) return "外部修图";
  const file = trimmed.split(/[\\/]/).pop() ?? "";
  const stem = file.replace(/\.exe$/i, "");
  const lower = stem.toLowerCase();
  if (lower.includes("photocraft")) return "PhotoCraft";
  if (lower.includes("lightcraft")) return "LightCraft";
  if (lower.includes("lightroom")) return "Lightroom";
  if (lower.includes("photoshop")) return "Photoshop";
  if (lower.includes("captureone")) return "Capture One";
  if (lower.includes("photolab")) return "DxO PhotoLab";
  if (lower === "photo") return "Affinity Photo";
  if (lower.includes("darktable")) return "darktable";
  if (lower.includes("rawtherapee")) return "RawTherapee";
  return stem || "外部修图";
}
export type FlagFilter = "all" | "picked" | "unflagged" | "hideRejected" | "rejected";
export type SortMode =
  | "timeDesc"
  | "timeAsc"
  | "nameAsc"
  | "nameDesc"
  | "ratingDesc"
  | "sizeDesc"
  | "sizeAsc";
export type TransferFormat = "jpgPreferred" | "rawAndJpg" | "rawOnly";

export function mediaUrl(
  tier: "thumb" | "preview" | "full" | "video",
  assetId: string,
): string {
  // Tauri v2 maps custom schemes to http://<scheme>.localhost/ on Windows
  // and <scheme>://localhost/ on macOS / Linux WebKit.
  const isWindows =
    typeof navigator === "undefined" || /Win/i.test(navigator.userAgent);
  const base = isWindows
    ? "http://photoview.localhost"
    : "photoview://localhost";
  const version = tier === "preview" ? "?v=2" : "";
  return `${base}/${tier}/${encodeURIComponent(assetId)}${version}`;
}

export function albumCoverUrl(albumId: string, version?: number): string {
  const isWindows =
    typeof navigator === "undefined" || /Win/i.test(navigator.userAgent);
  const base = isWindows
    ? "http://photoview.localhost"
    : "photoview://localhost";
  const suffix = version ? `?v=${version}` : "";
  return `${base}/album-cover/${encodeURIComponent(albumId)}${suffix}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatDuration(secs?: number | null): string {
  if (!secs || !Number.isFinite(secs)) return "";
  const total = Math.round(secs);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function rawExtensionLabel(rawPath?: string | null): string {
  if (!rawPath) return "RAW";
  const dot = rawPath.lastIndexOf(".");
  if (dot < 0 || dot >= rawPath.length - 1) return "RAW";
  return rawPath.slice(dot + 1).toUpperCase();
}

export function kindBadge(
  kind: AssetKind,
  rawPath?: string | null,
): { label: string; className: string } {
  const rawLabel = rawExtensionLabel(rawPath);
  switch (kind) {
    case "pairedRawJpg":
      return {
        label: `${rawLabel}+JPG`,
        className: "bg-amber-500/20 text-amber-300 border-amber-500/40",
      };
    case "pairedRawHif":
      return {
        label: `${rawLabel}+HIF`,
        className: "bg-orange-500/20 text-orange-300 border-orange-500/40",
      };
    case "rawOnly":
      return {
        label: rawLabel,
        className: "bg-sky-500/20 text-sky-300 border-sky-500/40",
      };
    case "jpgOnly":
      return {
        label: "JPG",
        className: "bg-zinc-500/25 text-zinc-200 border-zinc-400/30",
      };
    case "hifOnly":
      return {
        label: "HIF",
        className: "bg-purple-500/20 text-purple-300 border-purple-500/40",
      };
    case "video":
      return {
        label: "VIDEO",
        className: "bg-rose-500/25 text-rose-200 border-rose-500/40",
      };
  }
}

export type InstallMode = "installed" | "portable";
export type UpdateAssetKind = "nsis" | "nsisUser" | "msi" | "portable" | "unknown";

export interface UpdateAssetInfo {
  name: string;
  sizeBytes: number;
  sha256: string;
  kind: UpdateAssetKind;
}

export interface UpdateEnvironment {
  currentVersion: string;
  installMode: InstallMode;
  kind: UpdateAssetKind;
  pending: DownloadedUpdateInfo | null;
  lastInstall: { version: string; error: string | null } | null;
  issue: string | null;
  updatesDir: string;
  repoUrl: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  installMode: InstallMode;
  hasUpdate: boolean;
  latestVersion: string;
  releaseName: string;
  publishedAt: string;
  prerelease: boolean;
  releaseNotes: string;
  htmlUrl: string;
  recommendedAsset?: UpdateAssetInfo | null;
  issue: string | null;
}

export interface UpdateDownloadProgress {
  fileName: string;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  phase: "downloading" | "verifying" | "ready" | "cancelled";
}

export interface DownloadedUpdateInfo {
  fileName: string;
  filePath: string;
  version: string;
  deferred: boolean;
  silent: boolean;
  prerelease: boolean;
  kind: UpdateAssetKind;
}
