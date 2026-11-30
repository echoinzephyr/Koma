import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  ExifSummary,
  MediaAsset,
  CacheCategory,
  CacheStats,
  DetectedEditor,
  DriveInfo,
  EditRecipe,
  ExportConfig,
  ExportProgress,
  ExportSummary,
  FfmpegStatus,
  PickFlag,
  ScanResult,
  TransferFormat,
} from "../types/media";

export async function getDrives(): Promise<DriveInfo[]> {
  return invoke<DriveInfo[]>("get_drives");
}

export async function scanFolder(
  path: string,
  onPage?: (assets: MediaAsset[]) => void,
): Promise<ScanResult> {
  const firstPage = onPage ? new Channel<MediaAsset[]>() : undefined;
  if (firstPage && onPage) firstPage.onmessage = onPage;
  return invoke<ScanResult>("scan_folder", { path, firstPage });
}

export function prefetchAssets(
  assetIds: string[],
  tier: "thumb" | "preview" | "full" = "preview",
): void {
  if (assetIds.length === 0) return;
  void invoke("prefetch_assets", { assetIds, tier }).catch(() => {});
}

export async function setAssetsFlag(
  assetIds: string[],
  flag: PickFlag,
): Promise<void> {
  return invoke("set_assets_flag", { assetIds, flag });
}

export async function setAssetsRating(
  assetIds: string[],
  rating: number,
): Promise<void> {
  return invoke("set_assets_rating", { assetIds, rating });
}

export async function saveAssetsEditRecipe(
  assetIds: string[],
  recipe: EditRecipe | null,
): Promise<void> {
  return invoke("save_assets_edit_recipe", { assetIds, recipe });
}

export async function startBatchExport(
  config: ExportConfig,
): Promise<ExportSummary> {
  return invoke<ExportSummary>("start_batch_export", { config });
}

export async function cancelBatchExport(): Promise<void> {
  return invoke("cancel_batch_export");
}

export function onExportProgress(
  handler: (progress: ExportProgress) => void,
): Promise<UnlistenFn> {
  return listen<ExportProgress>("export-progress", (event) => {
    handler(event.payload);
  });
}

export async function revealInExplorer(path: string): Promise<void> {
  return invoke("reveal_in_explorer", { path });
}

export async function openInExternalEditor(assetId: string): Promise<void> {
  return invoke("open_in_external_editor", { assetId });
}

export async function getAppSettings(): Promise<AppSettings> {
  return invoke<AppSettings>("get_app_settings");
}

export async function saveAppSettings(
  settings: AppSettings,
): Promise<AppSettings> {
  return invoke<AppSettings>("save_app_settings", { settings });
}

export async function resetAppSettings(): Promise<AppSettings> {
  return invoke<AppSettings>("reset_app_settings");
}

export async function clearRecentFolders(): Promise<AppSettings> {
  return invoke<AppSettings>("clear_recent_folders");
}

export async function clearExportHistory(): Promise<number> {
  return invoke<number>("clear_export_history");
}

export async function getCacheStats(): Promise<CacheStats> {
  return invoke<CacheStats>("get_cache_stats");
}

export async function clearImageCache(): Promise<CacheStats> {
  return invoke<CacheStats>("clear_image_cache");
}

export async function clearCacheCategory(
  category: CacheCategory,
): Promise<CacheStats> {
  return invoke<CacheStats>("clear_cache_category", { category });
}

export async function enforceCacheLimit(): Promise<
  [number, number, CacheStats]
> {
  return invoke<[number, number, CacheStats]>("enforce_cache_limit");
}

export async function checkFfmpegStatus(
  customPath?: string,
): Promise<FfmpegStatus> {
  return invoke<FfmpegStatus>("check_ffmpeg_status", {
    customPath: customPath && customPath.trim().length > 0 ? customPath : null,
  });
}

export async function detectExternalEditors(): Promise<DetectedEditor[]> {
  return invoke<DetectedEditor[]>("detect_external_editors");
}

export async function copyAssetsToClipboard(
  assetIds: string[],
  format: TransferFormat,
): Promise<{ fileCount: number; paths: string[] }> {
  return invoke<{ fileCount: number; paths: string[] }>(
    "copy_assets_to_clipboard",
    { assetIds, format },
  );
}

export async function startDragAssets(
  assetIds: string[],
  format: TransferFormat,
): Promise<number> {
  return invoke<number>("start_drag_assets", { assetIds, format });
}

export async function pickFolderDialog(title: string): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title,
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickExecutableDialog(
  title: string,
): Promise<string | null> {
  const selected = await open({
    directory: false,
    multiple: false,
    title,
    filters: [{ name: "可执行程序", extensions: ["exe"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export function videoDetails(ids: string[]) {
  return invoke<[string, string, ExifSummary][]>("video_details", { ids });
}

const abandonedTickets = new Set<string>();
let cancelTimer: number | undefined;
export function releaseThumbnail(ticket: string) {
  abandonedTickets.add(ticket);
  if (cancelTimer === undefined)
    cancelTimer = window.setTimeout(() => {
      const tickets = [...abandonedTickets];
      abandonedTickets.clear();
      cancelTimer = undefined;
      void invoke("cancel_queued_thumbs", { tickets }).catch(() => {});
    }, 16);
}
