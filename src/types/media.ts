export type AssetKind =
  | "pairedRawJpg"
  | "pairedRawHif"
  | "rawOnly"
  | "jpgOnly"
  | "hifOnly"
  | "video";

export type PickFlag = "none" | "picked" | "rejected";

export interface ExifSummary {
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
  editRecipe?: EditRecipe | null;
  exportedBefore: boolean;
  isCreative?: boolean;
  creativeMode?: string | null;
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
  creativeAssets?: MediaAsset[];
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
  hasSonyVideo: boolean;
  totalBytes: number;
  freeBytes: number;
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
export type AccentTheme = "amber" | "lime";
export type SurfaceTone = "graphite" | "studio" | "oled";
export type UiFont = "noto" | "harmony" | "wenkai" | "system";
export type StartupBehavior = "welcome" | "lastFolder" | "autoSonyCard";
export type LoupeWheelAction = "zoom" | "navigate";
export type ExternalEditorPrefer = "raw" | "jpg";

export interface AppSettings {
  // 1. Browse & Appearance
  thumbFit: ThumbFit;
  groupByDate: boolean;
  showCardExif: boolean;
  showFormatBadge: boolean;
  defaultGridCols: number;
  defaultSortMode: SortMode;
  accentTheme: AccentTheme;
  surfaceTone: SurfaceTone;
  uiFont: UiFont;
  uiZoom: number;
  enableAnimations: boolean;
  startupBehavior: StartupBehavior;

  // 2. Culling & Controls
  autoAdvanceOnFlag: boolean;
  autoAdvanceOnRate: boolean;
  loupeWheelAction: LoupeWheelAction;
  loupeZoomScale: number;
  defaultFilmstripOpen: boolean;
  defaultCompareSync: boolean;

  // 3. Transfer & Export
  defaultTransferFormat: TransferFormat;
  shareJpegQuality: number;
  shareMaxLongEdge: number | null;
  defaultExportDir: string;
  creativeOutputDir: string;
  defaultExportOrg: FolderOrganization;
  defaultSkipExported: boolean;

  // 4. External Tools
  externalEditorPath: string;
  externalEditorPrefer: ExternalEditorPrefer;
  ffmpegPath: string;

  // 5. Cache & Storage
  customCacheDir: string;
  cacheLimitMb: number;
  recentFolders: string[];
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  thumbFit: "contain",
  groupByDate: true,
  showCardExif: true,
  showFormatBadge: true,
  defaultGridCols: 5,
  defaultSortMode: "timeDesc",
  accentTheme: "amber",
  surfaceTone: "graphite",
  uiFont: "noto",
  uiZoom: 1.0,
  enableAnimations: true,
  startupBehavior: "welcome",

  autoAdvanceOnFlag: true,
  autoAdvanceOnRate: false,
  loupeWheelAction: "zoom",
  loupeZoomScale: 2.2,
  defaultFilmstripOpen: true,
  defaultCompareSync: true,

  defaultTransferFormat: "jpgPreferred",
  shareJpegQuality: 92,
  shareMaxLongEdge: null,
  defaultExportDir: "",
  creativeOutputDir: "",
  defaultExportOrg: "byDateYmd",
  defaultSkipExported: true,

  externalEditorPath: "",
  externalEditorPrefer: "raw",
  ffmpegPath: "",

  customCacheDir: "",
  cacheLimitMb: 2048,
  recentFolders: [],
};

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

export type ViewMode = "grid" | "loupe" | "compare";
export type FormatFilter = "all" | "paired" | "raw" | "jpg" | "video" | "creative";
export type CreativeTool =
  | "doubleExposure"
  | "stack"
  | "exifFrame"
  | "hdr"
  | "focusStack";
export type DoubleExposureBlend =
  | "average"
  | "additive"
  | "lighten"
  | "darken"
  | "screen";
export type StackMode = "mean" | "max" | "median" | "min";

export interface CreativeRequest {
  tool: "doubleExposure" | "stack" | "hdr" | "focusStack";
  assetIds: string[];
  sourceRoot: string;
  blendMode: string;
  weight?: number;
  offsetX?: number;
  offsetY?: number;
  scale?: number;
  flipX?: boolean;
  autoAlign?: boolean;
  strength?: number;
  jpegQuality?: number;
  maxLongEdge?: number | null;
  outputDirOverride?: string | null;
}

export interface CreativePreviewResult {
  dataUrl: string;
  width: number;
  height: number;
  elapsedMs: number;
  alignedShifts: [number, number][];
}

export interface CreativeSaveResult {
  asset: MediaAsset;
  outputPath: string;
  outputDir: string;
  copiedToClipboard: boolean;
  elapsedMs: number;
}

export function creativeModeLabel(mode?: string | null): string {
  switch (mode) {
    case "doubleExposure":
      return "重曝";
    case "stackMean":
      return "慢门堆栈";
    case "stackMax":
      return "星轨叠加";
    case "stackMedian":
      return "去路人";
    case "stackMin":
      return "暗部堆栈";
    case "hdrFusion":
      return "HDR 融合";
    case "focusStack":
      return "景深合成";
    case "exifFrame":
      return "EXIF 相框";
    default:
      return "合成";
  }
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

export function mediaUrl(tier: "thumb" | "preview" | "full" | "video", assetId: string): string {
  // Tauri v2 on Windows maps custom URI schemes to http://<scheme>.localhost/
  const version = tier === "preview" ? "?v=2" : "";
  return `http://photoview.localhost/${tier}/${encodeURIComponent(assetId)}${version}`;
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

export function kindBadge(kind: AssetKind): { label: string; className: string } {
  switch (kind) {
    case "pairedRawJpg":
      return {
        label: "ARW+JPG",
        className: "bg-amber-500/20 text-amber-300 border-amber-500/40",
      };
    case "pairedRawHif":
      return {
        label: "ARW+HIF",
        className: "bg-orange-500/20 text-orange-300 border-orange-500/40",
      };
    case "rawOnly":
      return {
        label: "ARW",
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
