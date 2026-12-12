import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  AssetHashResult,
  AttachCameraPhotoInput,
  CameraMatchResult,
  CameraModelSpec,
  CameraPackImportResult,
  ColorLabel,
  CustomCameraInput,
  ExifFrameFormat,
  ExifFrameSaveResult,
  ExifSummary,
  MediaAsset,
  CacheCategory,
  CacheStats,
  DetectedEditor,
  DriveInfo,
  EditRecipe,
  EjectDriveResult,
  ExportConfig,
  ExportProgress,
  ExportSummary,
  FfmpegStatus,
  McpStatusInfo,
  PickFlag,
  PreparedCameraPhotoMeta,
  RenameAssetsResult,
  ScanResult,
  StartupTarget,
  StorageVolumeProfile,
  StudioDraft,
  TransferFormat,
  TrashAssetsResult,
} from "../types/media";

export function getStartupPath(): Promise<StartupTarget | null> {
  return invoke<StartupTarget | null>("get_startup_path");
}

export function onFolderChanged(handler: (rootPath: string) => void): Promise<UnlistenFn> {
  return listen<{ rootPath: string }>("folder-changed", ({ payload }) => {
    handler(payload.rootPath);
  });
}

export function getDrives() {
  return invoke<{ epoch: number; drives: DriveInfo[] }>("get_drives");
}

export function ejectDrive(mountPath: string): Promise<EjectDriveResult> {
  return invoke<EjectDriveResult>("eject_drive", { mountPath });
}

export function closeExplorerWindowsForDrive(
  mountPath: string,
): Promise<number> {
  return invoke<number>("close_explorer_windows_for_drive", { mountPath });
}

export function requestCloseBlockerProcess(pid: number): Promise<boolean> {
  return invoke<boolean>("request_close_blocker_process", { pid });
}

export function onDriveProbed(handler: (epoch: number, drive: DriveInfo) => void) {
  return listen<{ epoch: number; drive: DriveInfo }>("drive-probed", ({ payload }) => {
    handler(payload.epoch, payload.drive);
  });
}

export function onDrivesProbedComplete(handler: (epoch: number) => void) {
  return listen<number>("drives-probed-complete", ({ payload }) => handler(payload));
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

export async function setAssetsColorLabel(
  assetIds: string[],
  colorLabel: ColorLabel,
): Promise<void> {
  return invoke("set_assets_color_label", { assetIds, colorLabel });
}

export async function trashAssets(
  assetIds: string[],
): Promise<TrashAssetsResult> {
  return invoke<TrashAssetsResult>("trash_assets", { assetIds });
}

export async function batchRenameAssets(
  assetIds: string[],
  pattern: string,
  startIndex = 1,
): Promise<RenameAssetsResult> {
  return invoke<RenameAssetsResult>("batch_rename_assets", {
    assetIds,
    pattern,
    startIndex,
  });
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

export async function openInExternalEditor(
  assetIds: string[],
): Promise<number> {
  return invoke<number>("open_in_external_editor", { assetIds });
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

export async function getSystemAccentColor(): Promise<string | null> {
  return invoke<string | null>("get_system_accent_color");
}

export async function exportSettingsToFile(path: string): Promise<string> {
  return invoke<string>("export_settings_to_file", { path });
}

export async function importSettingsFromFile(path: string): Promise<AppSettings> {
  return invoke<AppSettings>("import_settings_from_file", { path });
}

export async function pickSaveSettingsDialog(): Promise<string | null> {
  const selected = await save({
    title: "导出 Koma 设置备份",
    defaultPath: "koma-settings.json",
    filters: [{ name: "JSON 配置文件", extensions: ["json"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickOpenSettingsDialog(): Promise<string | null> {
  const selected = await open({
    directory: false,
    multiple: false,
    title: "选择要导入的 Koma 设置 JSON 文件",
    filters: [{ name: "JSON 配置文件", extensions: ["json"] }],
  });
  return typeof selected === "string" ? selected : null;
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
  forceRefresh = false,
): Promise<FfmpegStatus> {
  return invoke<FfmpegStatus>("check_ffmpeg_status", {
    customPath: customPath && customPath.trim().length > 0 ? customPath : null,
    forceRefresh,
  });
}

export async function detectExternalEditors(): Promise<DetectedEditor[]> {
  return invoke<DetectedEditor[]>("detect_external_editors");
}

export async function getStorageProfiles(
  refresh = false,
): Promise<StorageVolumeProfile[]> {
  return invoke<StorageVolumeProfile[]>("get_storage_profiles", { refresh });
}

export async function getMcpStatus(): Promise<McpStatusInfo> {
  return invoke<McpStatusInfo>("get_mcp_status");
}

export async function computeAssetHashes(
  assetId: string,
): Promise<AssetHashResult> {
  return invoke<AssetHashResult>("compute_asset_hashes", { assetId });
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

export function getFrameOutputDir(): Promise<string> {
  return invoke<string>("get_frame_output_dir");
}

function splitBinaryResponse<T>(result: ArrayBuffer | number[]) {
  const bytes = result instanceof ArrayBuffer ? new Uint8Array(result) : Uint8Array.from(result);
  const ends = 4 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
  if (ends >= bytes.length) throw new Error("图像响应数据不完整");
  const metadata = JSON.parse(new TextDecoder().decode(bytes.subarray(4, ends))) as T;
  return { metadata, payload: bytes.slice(ends) };
}

export async function prepareExifFrameSource(assetId: string, fullSize = false) {
  const result = await invoke<ArrayBuffer | number[]>("prepare_exif_frame_source", {
    assetId,
    fullSize,
  });
  const { metadata, payload } = splitBinaryResponse<[number, number, boolean]>(result);
  return {
    size: metadata,
    image: new Blob([payload], { type: fullSize ? "image/png" : "image/jpeg" }),
  };
}

export async function saveExifFrame(
  payload: {
    assetId: string;
    outputFormat: ExifFrameFormat;
    outputDirOverride?: string | null;
    copyToClipboard: boolean;
  },
  imageBlob: Blob,
  signal?: AbortSignal,
): Promise<ExifFrameSaveResult> {
  const metadata = new TextEncoder().encode(JSON.stringify(payload));
  const header = new Uint8Array(4);
  new DataView(header.buffer).setUint32(0, metadata.byteLength, true);
  const body = await new Blob([header, metadata, imageBlob]).arrayBuffer();
  signal?.throwIfAborted();
  return invoke<ExifFrameSaveResult>("save_exif_frame", body);
}

export async function copyFilePathToClipboard(path: string): Promise<void> {
  return invoke("copy_file_path_to_clipboard", { path });
}

export async function studioListCameraModels(): Promise<CameraModelSpec[]> {
  return invoke<CameraModelSpec[]>("studio_list_camera_models");
}

export async function studioMatchCamera(
  assetId: string,
): Promise<CameraMatchResult> {
  return invoke<CameraMatchResult>("studio_match_camera", { assetId });
}

export async function studioImportCustomCamera(
  input: CustomCameraInput,
): Promise<CameraModelSpec> {
  return invoke<CameraModelSpec>("studio_import_custom_camera", { input });
}

export async function studioDeleteCustomCamera(
  cameraId: string,
): Promise<void> {
  return invoke("studio_delete_custom_camera", { cameraId });
}

export async function studioReadCustomCameraImage(
  cameraId: string,
): Promise<Blob> {
  const result = await invoke<ArrayBuffer | number[]>(
    "studio_read_custom_camera_image",
    { cameraId },
  );
  const bytes =
    result instanceof ArrayBuffer
      ? new Uint8Array(result)
      : Uint8Array.from(result);
  return new Blob([bytes], { type: "image/png" });
}

export async function studioListDrafts(): Promise<StudioDraft[]> {
  return invoke<StudioDraft[]>("studio_list_drafts");
}

export async function studioSaveDraft(
  draft: StudioDraft,
): Promise<StudioDraft> {
  return invoke<StudioDraft>("studio_save_draft", { draft });
}

export async function studioDeleteDraft(draftId: string): Promise<void> {
  return invoke("studio_delete_draft", { draftId });
}

export async function studioSaveExport(
  payload: {
    includeSourceMetadata: boolean;
    assetId: string;
    templateId: string;
    cameraId: string;
    outputFormat: ExifFrameFormat;
    outputDirOverride?: string | null;
    copyToClipboard: boolean;
  },
  imageBlob: Blob,
  signal?: AbortSignal,
): Promise<ExifFrameSaveResult> {
  const metadata = new TextEncoder().encode(JSON.stringify(payload));
  const header = new Uint8Array(4);
  new DataView(header.buffer).setUint32(0, metadata.byteLength, true);
  const body = await new Blob([header, metadata, imageBlob]).arrayBuffer();
  signal?.throwIfAborted();
  return invoke<ExifFrameSaveResult>("studio_save_export", body);
}

export async function pickCustomCameraPngDialog(): Promise<string | null> {
  const selected = await open({
    directory: false,
    multiple: false,
    title: "选择相机机背产品图（支持白底 JPG / PNG / WebP 自动抠图）",
    filters: [
      {
        name: "相机图片素材",
        extensions: ["png", "jpg", "jpeg", "webp"],
      },
    ],
  });
  return typeof selected === "string" ? selected : null;
}

export async function studioPrepareCameraPhoto(
  sourcePath: string,
  autoRemoveBg = true,
): Promise<{ meta: PreparedCameraPhotoMeta; image: Blob }> {
  const result = await invoke<ArrayBuffer | number[]>(
    "studio_prepare_camera_photo",
    {
      sourcePath,
      autoRemoveBg,
    },
  );
  const { metadata, payload } =
    splitBinaryResponse<PreparedCameraPhotoMeta>(result);
  return {
    meta: metadata,
    image: new Blob([payload], { type: "image/png" }),
  };
}

export async function studioAttachCameraPhoto(
  input: AttachCameraPhotoInput,
): Promise<CameraModelSpec> {
  return invoke<CameraModelSpec>("studio_attach_camera_photo", { input });
}

export async function studioClearCameraPhoto(
  cameraId: string,
): Promise<CameraModelSpec> {
  return invoke<CameraModelSpec>("studio_clear_camera_photo", { cameraId });
}

export async function studioImportCameraPack(
  folderPath: string,
  autoRemoveBg = true,
): Promise<CameraPackImportResult> {
  return invoke<CameraPackImportResult>("studio_import_camera_pack", {
    folderPath,
    autoRemoveBg,
  });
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

const visibleTickets = new Set<string>();
let promoteTimer: number | undefined;
export function prioritizeThumbnail(ticket: string) {
  visibleTickets.add(ticket);
  if (promoteTimer === undefined)
    promoteTimer = window.setTimeout(() => {
      const tickets = [...visibleTickets];
      visibleTickets.clear();
      promoteTimer = undefined;
      void invoke("promote_queued_thumbs", { tickets }).catch(() => {});
    }, 0);
}
