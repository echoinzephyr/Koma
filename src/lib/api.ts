import { Channel, invoke as tauriInvoke, type InvokeArgs } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AlbumItemMeta,
  AlbumSummary,
  AppSettings,
  AssetHashResult,
  AttachCameraPhotoInput,
  CameraModelSpec,
  CameraPackImportResult,
  ColorLabel,
  CustomCameraInput,
  ExifSummary,
  MediaAsset,
  CacheCategory,
  CacheStats,
  DetectedEditor,
  DownloadedUpdateInfo,
  DriveInfo,
  EditRecipe,
  EjectDriveResult,
  ExportConfig,
  ExportProgress,
  ExportSummary,
  FfmpegStatus,
  McpStatusInfo,
  OpenAlbumResult,
  PickFlag,
  PreparedCameraPhotoMeta,
  ProfilesSummary,
  RenameAssetsResult,
  ScanResult,
  StartupTarget,
  StorageVolumeProfile,
  StudioDraft,
  TransferFormat,
  TrashAssetsResult,
  UpdateCheckResult,
  UpdateDownloadProgress,
  UpdateEnvironment,
} from "../types/media";

let activeWrites = 0;
export const hasActiveWrites = () => activeWrites > 0;

async function invoke<T>(command: string, args?: InvokeArgs): Promise<T> {
  const writing = /^(save_|set_|update_|trash_|batch_|start_batch_|export_|reorder_|add_|remove_|create_|delete_|rename_|import_)/.test(command);
  if (writing) activeWrites++;
  try {
    return await tauriInvoke<T>(command, args);
  } finally {
    if (writing) activeWrites--;
  }
}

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

export function saveSelectionRecipes(
  recipes: Record<string, EditRecipe | null>,
): Promise<void> {
  return invoke("save_selection_recipes", { recipes });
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

export async function getSystemPrefersDark(): Promise<boolean | null> {
  return invoke<boolean | null>("get_system_prefers_dark");
}

export async function getUpdateEnvironment(): Promise<UpdateEnvironment> {
  return invoke<UpdateEnvironment>("get_update_environment");
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  return invoke("check_for_updates");
}

export function downloadUpdateAsset(version: string, automatic: boolean): Promise<DownloadedUpdateInfo> {
  return invoke("download_update_asset", { version, automatic });
}

export function deferUpdate(): Promise<void> {
  return invoke("defer_update");
}

export async function cancelUpdateDownload(): Promise<void> {
  return invoke<void>("cancel_update_download");
}

export async function installDownloadedUpdate(): Promise<void> {
  return invoke<void>("install_downloaded_update");
}

export function onUpdateDownloadProgress(
  handler: (progress: UpdateDownloadProgress) => void,
): Promise<UnlistenFn> {
  return listen<UpdateDownloadProgress>("update-download-progress", ({ payload }) => {
    handler(payload);
  });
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

export async function getCameraProfilesSummary(): Promise<ProfilesSummary> {
  return invoke<ProfilesSummary>("get_camera_profiles_summary");
}

export async function reloadCameraProfiles(): Promise<ProfilesSummary> {
  return invoke<ProfilesSummary>("reload_camera_profiles");
}

export async function openProfilesDir(): Promise<string> {
  return invoke<string>("open_profiles_dir");
}

export async function exportSampleProfile(brandId: string): Promise<string> {
  return invoke<string>("export_sample_profile", { brandId });
}

export async function listAlbums(): Promise<AlbumSummary[]> {
  return invoke<AlbumSummary[]>("list_albums");
}

export async function createAlbum(
  title: string,
  subtitle: string,
  assetIds: string[],
): Promise<AlbumSummary> {
  return invoke<AlbumSummary>("create_album", { title, subtitle, assetIds });
}

export async function updateAlbum(
  albumId: string,
  patch: { title?: string; subtitle?: string; coverAssetId?: string },
): Promise<AlbumSummary> {
  return invoke<AlbumSummary>("update_album", {
    albumId,
    title: patch.title ?? null,
    subtitle: patch.subtitle ?? null,
    coverAssetId: patch.coverAssetId ?? null,
  });
}

export async function deleteAlbum(albumId: string): Promise<void> {
  return invoke("delete_album", { albumId });
}

export async function reorderAlbums(albumIds: string[]): Promise<AlbumSummary[]> {
  return invoke<AlbumSummary[]>("reorder_albums", { albumIds });
}

export async function addAssetsToAlbum(
  albumId: string,
  assetIds: string[],
): Promise<AlbumSummary> {
  return invoke<AlbumSummary>("add_assets_to_album", { albumId, assetIds });
}

export async function removeAssetsFromAlbum(
  albumId: string,
  fingerprints: string[],
): Promise<AlbumSummary> {
  return invoke<AlbumSummary>("remove_assets_from_album", {
    albumId,
    fingerprints,
  });
}

export async function openAlbum(albumId: string): Promise<OpenAlbumResult> {
  return invoke<OpenAlbumResult>("open_album", { albumId });
}

export async function saveAlbumPhotobookPrefs(
  albumId: string,
  patch: {
    bookStyle?: string;
    coverLayout?: number;
    paperTone?: string;
    clothColor?: string | null;
    clearClothColor?: boolean;
    chaptersJson?: string;
  },
): Promise<AlbumSummary> {
  return invoke<AlbumSummary>("save_album_photobook_prefs", {
    albumId,
    bookStyle: patch.bookStyle ?? null,
    coverLayout: patch.coverLayout ?? null,
    paperTone: patch.paperTone ?? null,
    clothColor: patch.clothColor ?? null,
    clearClothColor: patch.clearClothColor ?? false,
    chaptersJson: patch.chaptersJson ?? null,
  });
}

export async function reorderAlbumItems(
  albumId: string,
  fingerprints: string[],
): Promise<void> {
  return invoke("reorder_album_items", { albumId, fingerprints });
}

export async function updateAlbumItemMeta(
  albumId: string,
  fingerprint: string,
  patch: {
    caption?: string | null;
    clearCaption?: boolean;
    focalX?: number | null;
    focalY?: number | null;
    clearFocal?: boolean;
    fitMode?: string | null;
    clearFitMode?: boolean;
  },
): Promise<AlbumItemMeta> {
  return invoke<AlbumItemMeta>("update_album_item_meta", {
    albumId,
    fingerprint,
    caption: patch.caption ?? null,
    clearCaption: patch.clearCaption ?? false,
    focalX: patch.focalX ?? null,
    focalY: patch.focalY ?? null,
    clearFocal: patch.clearFocal ?? false,
    fitMode: patch.fitMode ?? null,
    clearFitMode: patch.clearFitMode ?? false,
  });
}

export async function pickPhotobookSaveFileDialog(
  title: string,
  defaultPath: string,
  filterName: string,
  extensions: string[],
): Promise<string | null> {
  const selected = await save({
    title,
    defaultPath,
    filters: [{ name: filterName, extensions }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function savePhotobookExportFile(
  targetPath: string,
  bytes: Uint8Array,
): Promise<string> {
  return invoke<string>("save_photobook_export_file", {
    targetPath,
    bytes: Array.from(bytes),
  });
}

export async function savePhotobookExportBatch(
  targetDir: string,
  files: { fileName: string; bytes: Uint8Array }[],
): Promise<string[]> {
  return invoke<string[]>("save_photobook_export_batch", {
    targetDir,
    files: files.map((f) => ({
      fileName: f.fileName,
      bytes: Array.from(f.bytes),
    })),
  });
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

export function splitBinaryResponse<T>(result: ArrayBuffer | number[]) {
  const bytes = result instanceof ArrayBuffer ? new Uint8Array(result) : Uint8Array.from(result);
  const ends = 4 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
  if (ends >= bytes.length) throw new Error("图像响应数据不完整");
  const metadata = JSON.parse(new TextDecoder().decode(bytes.subarray(4, ends))) as T;
  return { metadata, payload: bytes.slice(ends) };
}

export async function copyFilePathToClipboard(path: string): Promise<void> {
  return invoke("copy_file_path_to_clipboard", { path });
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

export async function studioListDrafts(): Promise<StudioDraft[]> {
  return invoke<StudioDraft[]>("studio_list_drafts");
}

export async function studioDeleteDraft(draftId: string): Promise<void> {
  return invoke("studio_delete_draft", { draftId });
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

export function studioPrepareCameraPhoto(sourcePath: string, autoRemoveBg: boolean) {
  return invoke<PreparedCameraPhotoMeta>("studio_prepare_camera_photo", {
    sourcePath,
    autoRemoveBg,
  });
}

export async function studioCalibrate(
  quad: import("../types/media").ScreenQuad,
  straighten = false,
) {
  const bytes = await invoke<ArrayBuffer>("studio_calibrate", { quad, straighten });
  const { metadata, payload } = splitBinaryResponse<{ quad: typeof quad; valid: boolean }>(bytes);
  return { ...metadata, image: new Blob([payload], { type: "image/jpeg" }) };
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
