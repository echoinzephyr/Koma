import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask } from "@tauri-apps/plugin-dialog";
import { create } from "zustand";
import { normalizeUiLanguage, translate } from "../i18n";
import { applyAccentPaletteToDocument } from "../lib/accentTheme";
import {
  applySurfaceToneToDocument,
  detectBrowserPrefersDark,
  isLightSurfaceTone,
} from "../lib/surfaceTheme";
import * as api from "../lib/api";
import { DriveDiscovery } from "./driveDiscovery";
import { previewPhoto, selectedAssets, type QuickChanges } from "../lib/gallerySelection";
import { selectFilteredAssets } from "./filterAssets";
import {
  createUndoState,
  popRedo,
  popUndo,
  pushHistoryEntry,
  type AssetSnapshot,
  type UndoState,
} from "./undoHistory";
import {
  COLOR_LABEL_META,
  DEFAULT_APP_SETTINGS,
  DEFAULT_EDIT_RECIPE,
  externalEditorLabel,
  isPathOnMount,
  isRecipeIdentity,
  type AccentTheme,
  type AlbumItemMeta,
  type AlbumSummary,
  type AppSettings,
  type CacheCategory,
  type CacheStats,
  type ColorLabel,
  type DateBucket,
  type DownloadedUpdateInfo,
  type DriveInfo,
  type EditRecipe,
  type EjectDriveResult,
  type FlagFilter,
  type FormatFilter,
  type MediaAsset,
  type PickFlag,
  type ScanStats,
  type SortMode,
  type SurfaceTone,
  type TransferFormat,
  type UiFont,
  type UiLanguage,
  type UpdateAssetInfo,
  type UpdateCheckResult,
  type UpdateDownloadProgress,
  type UpdateEnvironment,
  type ViewMode,
} from "../types/media";

type GalleryPanel = "bar" | "float" | "row" | "edit" | "side";

import { shouldDownload } from "../lib/updatePolicy";
export { selectFilteredAssets } from "./filterAssets";

let scanSequence = 0;
const driveDiscovery = new DriveDiscovery();
let driveListeners: Promise<unknown> | undefined;
let driveRefresh: Promise<void> | undefined;
let startupSettingsLoaded = false;

function openStartupCard() {
  if (!startupSettingsLoaded) return;
  const store = usePhotoStore.getState();
  const path = driveDiscovery.takeStartupPath(store.settings.startupBehavior);
  if (path) void store.openFolder(path);
}

function applyAccentTheme(
  theme: AccentTheme,
  customHex?: string | null,
  systemHex?: string | null,
) {
  applyAccentPaletteToDocument(theme, customHex, systemHex);
}

function applySurfaceTone(tone: SurfaceTone, systemPrefersDark: boolean) {
  const resolved = applySurfaceToneToDocument(tone, systemPrefersDark);
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    const winTheme =
      tone === "system" ? null : isLightSurfaceTone(resolved) ? "light" : "dark";
    void getCurrentWindow()
      .setTheme(winTheme)
      .catch(() => {});
  }
}

function applyUiFont(font: UiFont) {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.font = font;
  }
}

function applyUiLanguage(lang?: UiLanguage | string) {
  if (typeof document !== "undefined") {
    const normalized = normalizeUiLanguage(lang);
    document.documentElement.lang = normalized;
    document.title = normalized === "en" ? "Koma — Optical Archive" : "Koma 拾帧";
  }
}

function applyMotionPreference(enabled: boolean) {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.motion = enabled ? "full" : "reduced";
  }
}

export interface StageStamp {
  id: number;
  text: string;
  tone: "picked" | "rejected" | "rating" | "neutral";
}

export type NavSource = "keyboard" | "filmstrip" | "click" | "enter" | "home";

export interface ToastItem {
  id: number;
  message: string;
  tone: "neutral" | "success" | "warn" | "error";
}

interface PhotoStoreState {
  // Drives & scan state
  drives: DriveInfo[];
  loadingDrives: boolean;
  ejectingMounts: string[];
  ejectBusyState: { driveLabel: string; result: EjectDriveResult } | null;
  scanning: boolean;
  rootPath: string | null;
  isSonyCard: boolean;
  cameraBrand: string | null;
  cameraBadge: string | null;
  ffmpegAvailable: boolean;
  assets: MediaAsset[];
  dateBuckets: DateBucket[];
  scanStats: ScanStats | null;
  albums: AlbumSummary[];
  activeAlbum: AlbumSummary | null;
  activeAlbumItemMetas: Record<string, AlbumItemMeta>;
  albumPickerOpen: boolean;
  albumPickerAssetIds: string[];

  // Filters & sorting
  formatFilter: FormatFilter;
  flagFilter: FlagFilter;
  colorLabelFilter: ColorLabel | "all";
  minRating: number;
  selectedDate: string | null;
  lensFilter: string | null;
  editedOnly: boolean;
  searchQuery: string;
  sortMode: SortMode;
  undoState: UndoState;

  // View & layout state
  viewMode: ViewMode;
  gridCols: number;
  multiSelectMode: boolean;
  burstStacking: boolean;
  expandedBurstKeys: string[];
  activeAssetId: string | null;
  selectedIds: string[];
  compareIds: string[];
  sidebarOpen: boolean;
  galleryPanel: GalleryPanel;
  toggleGalleryPanel: (mode: GalleryPanel) => void;
  rightPanelOpen: boolean;
  rightPanelTab: "exif" | "edit";
  filmstripOpen: boolean;
  zoomTrigger: number;
  compareSyncLocked: boolean;
  showBeforeAfter: boolean;
  focusPeaking: boolean;
  showClipping: boolean;
  transferFormat: TransferFormat;
  internalDragActive: boolean;

  // Motion & directional navigation signals
  navDirection: -1 | 0 | 1;
  navSeq: number;
  navSource: NavSource;
  rapidNav: boolean;
  edgeBounce: { side: "start" | "end"; seq: number } | null;
  stageStamp: StageStamp | null;

  // Modals & clipboard
  exportModalOpen: boolean;
  settingsModalOpen: boolean;
  shortcutsModalOpen: boolean;
  frameModalOpen: boolean;
  frameAssetIds: string[];
  frameOutputDirResolved: string;
  creativeStudioOpen: boolean;
  creativeStudioAssetId: string | null;
  copiedRecipe: EditRecipe | null;
  settings: AppSettings;
  systemAccentColor: string | null;
  systemPrefersDark: boolean;
  cacheStats: CacheStats | null;
  updatesInitialized: boolean;
  deferUpdate: () => Promise<void>;
  updateEnv: UpdateEnvironment | null;
  updateCheck: UpdateCheckResult | null;
  checkingUpdate: boolean;
  updateError: string | null;
  lastUpdateCheckedAt: number | null;
  updateDownloadProgress: UpdateDownloadProgress | null;
  downloadingUpdate: boolean;
  downloadedUpdate: DownloadedUpdateInfo | null;
  toasts: ToastItem[];

  // Actions
  init: () => Promise<void>;
  refreshDrives: () => Promise<void>;
  ejectDrive: (
    mountPath: string,
    skipMultiPartitionConfirm?: boolean,
  ) => Promise<boolean>;
  dismissEjectBusy: () => void;
  openFolder: (path: string) => Promise<void>;
  closeFolder: () => void;
  browseAndOpenFolder: () => Promise<void>;
  refreshAlbums: () => Promise<void>;
  openAlbum: (albumId: string, preferredView?: ViewMode) => Promise<void>;
  saveActiveAlbumPhotobookPrefs: (patch: {
    bookStyle?: string;
    coverLayout?: number;
    paperTone?: string;
    clothColor?: string | null;
    clearClothColor?: boolean;
    chaptersJson?: string;
  }) => Promise<AlbumSummary | null>;
  reorderActiveAlbumItems: (fingerprints: string[]) => Promise<void>;
  updateActiveAlbumItemMeta: (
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
  ) => Promise<void>;
  openAlbumPicker: (assetIds?: string[]) => void;
  closeAlbumPicker: () => void;
  createAlbumFromAssets: (
    title: string,
    subtitle: string,
    assetIds: string[],
  ) => Promise<AlbumSummary | null>;
  addAssetsToAlbum: (albumId: string, assetIds: string[]) => Promise<void>;
  removeAssetsFromActiveAlbum: (idsOverride?: string[]) => Promise<void>;
  setActiveAlbumCover: (assetId: string) => Promise<void>;
  updateAlbumMeta: (
    albumId: string,
    title: string,
    subtitle: string,
  ) => Promise<void>;
  deleteAlbum: (albumId: string) => Promise<void>;

  setFormatFilter: (f: FormatFilter) => void;
  setFlagFilter: (f: FlagFilter) => void;
  setColorLabelFilter: (c: ColorLabel | "all") => void;
  setMinRating: (r: number) => void;
  setSelectedDate: (d: string | null) => void;
  setLensFilter: (lens: string | null) => void;
  setEditedOnly: (v: boolean) => void;
  setSearchQuery: (q: string) => void;
  setSortMode: (s: SortMode) => void;
  resetFilters: () => void;

  setViewMode: (mode: ViewMode) => void;
  setGridCols: (cols: number) => void;
  setMultiSelectMode: (v: boolean) => void;
  toggleMultiSelectMode: () => void;
  toggleBurstStacking: () => void;
  toggleBurstExpanded: (key: string) => void;
  selectAsset: (
    id: string,
    mode?: "single" | "toggle" | "range",
    source?: NavSource,
  ) => void;
  setSelectedIds: (ids: string[], activeId?: string | null) => void;
  clearSelection: () => void;
  selectAllFiltered: () => void;
  navigate: (delta: number, source?: "keyboard" | "home") => void;
  openCompareWithSelection: () => void;
  openCompareWithIds: (ids: string[]) => void;
  toggleCompareSync: () => void;
  setSidebarOpen: (v: boolean) => void;
  setRightPanelOpen: (v: boolean) => void;
  setRightPanelTab: (tab: "exif" | "edit") => void;
  toggleFocusMode: () => void;
  setFilmstripOpen: (v: boolean) => void;
  triggerZoomToggle: () => void;
  setShowBeforeAfter: (v: boolean) => void;
  toggleFocusPeaking: () => void;
  toggleShowClipping: () => void;

  flagTargetAssets: (flag: PickFlag, idsOverride?: string[]) => Promise<void>;
  rateTargetAssets: (rating: number, idsOverride?: string[]) => Promise<void>;
  colorLabelTargetAssets: (
    colorLabel: ColorLabel,
    idsOverride?: string[],
  ) => Promise<void>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  trashTargetAssets: (idsOverride?: string[]) => Promise<void>;
  batchRenameTargetAssets: (
    pattern: string,
    startIndex?: number,
    idsOverride?: string[],
  ) => Promise<void>;
  rotateActive: (deltaDeg: number) => Promise<void>;
  updateActiveEditRecipe: (
    recipe: EditRecipe | null,
    persist?: boolean,
  ) => void;
  applyQuickChanges: (ids:string[], changes:QuickChanges) => Promise<boolean>;
  copyActiveRecipe: () => void;
  pasteRecipeToSelection: () => Promise<void>;
  setTransferFormat: (f: TransferFormat) => void;
  copySelectionToOsClipboard: (
    formatOverride?: TransferFormat,
    idsOverride?: string[],
  ) => Promise<void>;
  dragSelectionOut: (
    idsOverride?: string[],
    formatOverride?: TransferFormat,
  ) => Promise<void>;

  setExportModalOpen: (v: boolean) => void;
  setSettingsModalOpen: (v: boolean) => void;
  setShortcutsModalOpen: (v: boolean) => void;
  openExifFrame: (idsOverride?: string[]) => void;
  closeExifFrame: () => void;
  openCreativeStudio: (assetId?: string) => void;
  closeCreativeStudio: () => void;
  refreshFrameOutputDir: () => Promise<void>;
  openSelectionInExternalEditor: (idsOverride?: string[]) => Promise<void>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  refreshSystemAccentColor: () => Promise<string | null>;
  setSystemPrefersDark: (prefersDark: boolean) => void;
  refreshSystemTheme: () => Promise<boolean>;
  loadUpdateEnvironment: () => Promise<void>;
  checkForUpdates: (silent?: boolean) => Promise<UpdateCheckResult | null>;
  downloadUpdate: (asset: UpdateAssetInfo, automatic?: boolean) => Promise<DownloadedUpdateInfo | null>;
  cancelUpdateDownload: () => Promise<void>;
  installUpdate: () => Promise<void>;
  importSettingsFromFile: (path: string) => Promise<void>;
  refreshCacheStats: () => Promise<void>;
  clearCache: () => Promise<void>;
  clearCacheCategory: (category: CacheCategory) => Promise<void>;
  enforceCacheLimitNow: () => Promise<void>;
  clearRecentFolders: () => Promise<void>;
  clearExportHistory: () => Promise<void>;
  resetAllSettings: () => Promise<void>;
  markAssetsExported: (ids: string[]) => void;
  pushToast: (message: string, tone?: ToastItem["tone"]) => void;
}

let toastSeq = 1;
let stampSeq = 1;
let stampTimer: number | null = null;
let lastNavAt = 0;
let lastEdgeToastAt = 0;
const recipeTimers = new Map<string, number>();

function captureSnapshots(assets: MediaAsset[], ids: Set<string>): AssetSnapshot[] {
  return assets
    .filter((a) => ids.has(a.id))
    .map((a) => ({
      id: a.id,
      flag: a.flag,
      rating: a.rating,
      colorLabel: a.colorLabel ?? "none",
      editRecipe: a.editRecipe ? { ...a.editRecipe } : null,
    }));
}

export const usePhotoStore = create<PhotoStoreState>((set, get) => ({
  drives: [],
  loadingDrives: false,
  ejectingMounts: [],
  ejectBusyState: null,
  scanning: false,
  rootPath: null,
  isSonyCard: false,
  cameraBrand: null,
  cameraBadge: null,
  ffmpegAvailable: true,
  assets: [],
  dateBuckets: [],
  scanStats: null,
  albums: [],
  activeAlbum: null,
  activeAlbumItemMetas: {},
  albumPickerOpen: false,
  albumPickerAssetIds: [],

  formatFilter: "all",
  flagFilter: "all",
  colorLabelFilter: "all",
  minRating: 0,
  selectedDate: null,
  lensFilter: null,
  editedOnly: false,
  searchQuery: "",
  sortMode: "timeDesc",
  undoState: createUndoState(),

  viewMode: "grid",
  gridCols: 5,
  multiSelectMode: false,
  burstStacking: false,
  expandedBurstKeys: [],
  activeAssetId: null,
  selectedIds: [],
  compareIds: [],
  sidebarOpen: false,
  galleryPanel: "bar",
  rightPanelOpen: false,
  rightPanelTab: "exif",
  filmstripOpen: true,
  zoomTrigger: 0,
  compareSyncLocked: true,
  showBeforeAfter: false,
  focusPeaking: false,
  showClipping: false,
  transferFormat: "jpgPreferred",
  internalDragActive: false,

  navDirection: 0,
  navSeq: 0,
  navSource: "enter",
  rapidNav: false,
  edgeBounce: null,
  stageStamp: null,

  exportModalOpen: false,
  settingsModalOpen: false,
  shortcutsModalOpen: false,
  frameModalOpen: false,
  frameAssetIds: [],
  frameOutputDirResolved: "",
  creativeStudioOpen: false,
  creativeStudioAssetId: null,
  copiedRecipe: null,
  settings: { ...DEFAULT_APP_SETTINGS },
  systemAccentColor: null,
  systemPrefersDark: detectBrowserPrefersDark(),
  cacheStats: null,
  updatesInitialized: false,
  updateEnv: null,
  updateCheck: null,
  checkingUpdate: false,
  updateError: null,
  lastUpdateCheckedAt: null,
  updateDownloadProgress: null,
  downloadingUpdate: false,
  downloadedUpdate: null,
  toasts: [],

  init: async () => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      const settings = get().settings;
      const prefersDark = detectBrowserPrefersDark();
      set({ systemPrefersDark: prefersDark });
      applyAccentTheme(settings.accentTheme, settings.customAccentColor, null);
      applySurfaceTone(settings.surfaceTone, prefersDark);
      applyUiFont(settings.uiFont);
      applyUiLanguage(settings.uiLanguage);
      applyMotionPreference(settings.enableAnimations);
      return;
    }
    try {
      void get().refreshDrives();
      void get().refreshAlbums();
      const [rawSettings, sysAccent, sysDark] = await Promise.all([
        api.getAppSettings(),
        api.getSystemAccentColor().catch(() => null),
        api.getSystemPrefersDark().catch(() => null),
      ]);
      const prefersDark =
        typeof sysDark === "boolean" ? sysDark : detectBrowserPrefersDark();
      void api.getCacheStats().then((cacheStats) => set({ cacheStats })).catch(() => {});
      void api
        .getFrameOutputDir()
        .then((frameOutputDirResolved) => set({ frameOutputDirResolved }))
        .catch(() => {});
      const settings: AppSettings = { ...DEFAULT_APP_SETTINGS, ...rawSettings };
      applyAccentTheme(settings.accentTheme, settings.customAccentColor, sysAccent);
      applySurfaceTone(settings.surfaceTone, prefersDark);
      applyUiFont(settings.uiFont);
      applyUiLanguage(settings.uiLanguage);
      applyMotionPreference(settings.enableAnimations);
      set({
        settings,
        systemAccentColor: sysAccent,
        systemPrefersDark: prefersDark,
        gridCols: Math.max(3, Math.min(9, settings.defaultGridCols || 5)),
        sortMode: settings.defaultSortMode || "timeDesc",
        transferFormat: settings.defaultTransferFormat || "jpgPreferred",
        filmstripOpen: settings.defaultFilmstripOpen,
        compareSyncLocked: settings.defaultCompareSync,
        rightPanelOpen: settings.defaultInspectorOpen,
        flagFilter: settings.defaultHideRejected ? "hideRejected" : "all",
      });

      startupSettingsLoaded = true;
      void get().loadUpdateEnvironment().finally(() => set({ updatesInitialized: true }));
      // Highest priority: folder or single photo passed via CLI / OS "Open With"
      const cliTarget = await api.getStartupPath().catch(() => null);
      if (cliTarget?.folderPath) {
        await get().openFolder(cliTarget.folderPath);
        if (cliTarget.fileStem) {
          const match = get().assets.find(
            (a) => a.stem.toLowerCase() === cliTarget.fileStem!.toLowerCase(),
          );
          if (match) {
            set({
              activeAssetId: match.id,
              selectedIds: [match.id],
              viewMode: "loupe",
            });
          }
        }
        return;
      }

      if (
        scanSequence === 0 &&
        settings.startupBehavior === "lastFolder" &&
        settings.recentFolders.length > 0
      ) {
        void get().openFolder(settings.recentFolders[0]);
      } else {
        openStartupCard();
      }
    } catch (err) {
      get().pushToast(`初始化失败: ${String(err)}`, "error");
    }
  },

  refreshDrives: () => {
    if (driveRefresh) return driveRefresh;
    set({ loadingDrives: true });
    driveListeners ??= Promise.all([
      api.onDriveProbed((epoch, drive) => {
        const drives = driveDiscovery.probe({ epoch, drive });
        if (drives) set({ drives });
        openStartupCard();
      }),
      api.onDrivesProbedComplete((epoch) => {
        driveDiscovery.probe({ epoch });
      }),
    ]);
    driveRefresh = driveListeners
      .then(() => api.getDrives())
      .then(({ epoch, drives }) => {
        set({ drives: driveDiscovery.start(epoch, drives) });
        openStartupCard();
      })
      .catch(() => {})
      .finally(() => {
        driveRefresh = undefined;
        set({ loadingDrives: false });
      });
    return driveRefresh;
  },

  dismissEjectBusy: () => set({ ejectBusyState: null }),

  ejectDrive: async (mountPath: string, skipMultiPartitionConfirm = false) => {
    const norm = mountPath.trim().replace(/\//g, "\\").toUpperCase();
    const state = get();
    if (state.ejectingMounts.some((m) => m.toUpperCase() === norm)) {
      return false;
    }

    const drive = state.drives.find(
      (d) => d.mountPath.trim().replace(/\//g, "\\").toUpperCase() === norm,
    );
    const driveLabel = drive
      ? `${drive.label} (${drive.letter})`
      : mountPath.replace(/\\+$/, "");

    if (drive && !drive.canEject && drive.ejectBlockReason) {
      get().pushToast(drive.ejectBlockReason, "warn");
      return false;
    }

    const siblingDrives =
      drive?.physicalKey && drive.physicalKey.startsWith("DISK:")
        ? state.drives.filter((d) => d.physicalKey === drive.physicalKey)
        : drive
          ? [drive]
          : [];
    const affectedMounts =
      siblingDrives.length > 0
        ? siblingDrives.map((d) => d.mountPath)
        : [mountPath];

    if (!skipMultiPartitionConfirm && siblingDrives.length > 1) {
      const letters = siblingDrives.map((d) => d.letter).join("、");
      const confirmed = await ask(
        `该外置移动设备包含多个分区（${letters}），安全弹出将一并卸载这些分区。确认继续弹出吗？`,
        { title: "确认安全弹出多分区设备", kind: "warning" },
      );
      if (!confirmed) return false;
    }

    set((s) => ({
      ejectingMounts: [...s.ejectingMounts, norm],
    }));

    try {
      // If Koma currently has a folder/video open on this physical disk, close it first
      // so WebView2 releases any active <img>/<video> streams before Win32 locks the volume.
      const currentRoot = get().rootPath;
      if (
        currentRoot &&
        affectedMounts.some((m) => isPathOnMount(currentRoot, m))
      ) {
        get().closeFolder();
        await new Promise((resolve) => window.setTimeout(resolve, 100));
      }

      const res = await api.ejectDrive(mountPath);
      if (res.ejected) {
        set({ ejectBusyState: null });
        get().pushToast(res.message, "success");
        void get().refreshDrives();
      void get().refreshAlbums();
        return true;
      }

      set({ ejectBusyState: { driveLabel, result: res } });
      return false;
    } catch (err) {
      get().pushToast(`安全弹出失败：${String(err)}`, "error");
      return false;
    } finally {
      set((s) => ({
        ejectingMounts: s.ejectingMounts.filter((m) => m.toUpperCase() !== norm),
      }));
    }
  },

  openFolder: async (path: string) => {
    driveDiscovery.sourceChosen();
    const sequence = ++scanSequence;
    let partial = false;
    let finished = false;
    set({ scanning: true });
    try {
      const res = await api.scanFolder(path, (assets) => {
        if (sequence !== scanSequence || finished) return;
        partial = true;
        set({
          scanning: false,
          rootPath: path,
          activeAlbum: null,
          assets,
          scanStats: null,
          dateBuckets: [],
          activeAssetId: null,
          selectedIds: [],
          compareIds: [],
          viewMode: "grid",
          galleryPanel: "bar",
          selectedDate: null,
          lensFilter: null,
          editedOnly: false,
          expandedBurstKeys: [],
          formatFilter: "all",
          flagFilter: "all",
          minRating: 0,
          searchQuery: "",
        });
      });
      finished = true;
      if (sequence !== scanSequence) return;
      const settings = await api.getAppSettings();
      if (sequence !== scanSequence) return;
      const nextStateBase = {
        ...get(),
        scanning: false,
        rootPath: res.rootPath,
        isSonyCard: res.isSonyCard,
        cameraBrand: res.cameraBrand ?? null,
        cameraBadge: res.cameraBadge ?? null,
        ffmpegAvailable: res.ffmpegAvailable,
        assets: res.assets,
        dateBuckets: res.dateBuckets,
        scanStats: res.stats,
        selectedDate: null,
        formatFilter: "all" as FormatFilter,
        flagFilter: (settings.defaultHideRejected ? "hideRejected" : "all") as FlagFilter,
        minRating: 0,
        searchQuery: "",
      };
      const sortedTop = selectFilteredAssets(nextStateBase);
      if (partial) {
        const latest = new Map(get().assets.map((a) => [a.id, a]));
        set({
          assets: res.assets.map((a) => latest.get(a.id) ?? a),
          dateBuckets: res.dateBuckets,
          scanStats: res.stats,
          ffmpegAvailable: res.ffmpegAvailable,
          isSonyCard: res.isSonyCard,
          cameraBrand: res.cameraBrand ?? null,
          cameraBadge: res.cameraBadge ?? null,
          activeAlbum: null,
          activeAlbumItemMetas: {},
          settings,
        });
      } else
        set({
          scanning: false,
          rootPath: res.rootPath,
          isSonyCard: res.isSonyCard,
          cameraBrand: res.cameraBrand ?? null,
          cameraBadge: res.cameraBadge ?? null,
          activeAlbum: null,
          activeAlbumItemMetas: {},
          ffmpegAvailable: res.ffmpegAvailable,
          assets: res.assets,
          dateBuckets: res.dateBuckets,
          scanStats: res.stats,
          selectedDate: null,
          lensFilter: null,
          editedOnly: false,
          expandedBurstKeys: [],
          formatFilter: "all",
          flagFilter: settings.defaultHideRejected ? "hideRejected" : "all",
          minRating: 0,
          searchQuery: "",
          activeAssetId: null,
          selectedIds: [],
          compareIds: sortedTop.slice(0, 2).map((a) => a.id),
          viewMode: "grid",
          galleryPanel: "bar",
          settings,
        });
      if (res.ffmpegAvailable) {
        const ids = res.assets.filter((a) => a.videoPath).map((a) => a.id);
        void (async () => {
          for (let i = 0; i < ids.length && sequence === scanSequence; i += 4) {
            const details = await api.videoDetails(ids.slice(i, i + 4));
            if (sequence !== scanSequence) return;
            const indexed = new Map(
              details.map(([id, fp, exif]) => [id, { fp, exif }]),
            );
            if (indexed.size)
              set((state) => ({
                assets: state.assets.map((a) => {
                  const update = indexed.get(a.id);
                  return update?.fp === a.fingerprint
                    ? { ...a, exif: update.exif }
                    : a;
                }),
              }));
          }
        })().catch((e) => console.warn("读取视频参数失败", e));
      }
      get().pushToast(
        `已加载 ${res.stats.totalGroups} 张（含 ${res.stats.pairedCount} 张 RAW+JPG 合并），耗时 ${res.stats.scanMs}ms`,
        "success",
      );
      if (sortedTop.length > 0) {
        api.prefetchAssets(
          sortedTop.slice(0, 6).map((a) => a.id),
          "thumb",
        );
      }
    } catch (err) {
      if (sequence !== scanSequence) return;
      set({ scanning: false });
      get().pushToast(`扫描目录失败: ${String(err)}`, "error");
    }
  },

  closeFolder: () => {
    scanSequence += 1;
    driveDiscovery.sourceChosen();
    set({
      scanning: false,
      rootPath: null,
      isSonyCard: false,
      cameraBrand: null,
      cameraBadge: null,
      activeAlbum: null,
      activeAlbumItemMetas: {},
      assets: [],
      dateBuckets: [],
      scanStats: null,
      formatFilter: "all",
      flagFilter: "all",
      minRating: 0,
      selectedDate: null,
      lensFilter: null,
      editedOnly: false,
      searchQuery: "",
      viewMode: "grid",
      multiSelectMode: false,
      expandedBurstKeys: [],
      activeAssetId: null,
      selectedIds: [],
      compareIds: [],
      galleryPanel: "bar",
      rightPanelOpen: false,
      showBeforeAfter: false,
    });
    void get().refreshDrives();
    void get().refreshAlbums();
  },

  refreshAlbums: async () => {
    try {
      const albums = await api.listAlbums();
      set((state) => ({
        albums,
        activeAlbum: state.activeAlbum
          ? (albums.find((a) => a.id === state.activeAlbum!.id) ?? state.activeAlbum)
          : null,
      }));
    } catch {
      // ignore startup read failure
    }
  },

  openAlbum: async (albumId: string, preferredView?: ViewMode) => {
    driveDiscovery.sourceChosen();
    const sequence = ++scanSequence;
    set({ scanning: true });
    try {
      const res = await api.openAlbum(albumId);
      if (sequence !== scanSequence) return;
      const settings = get().settings;
      const targetView: ViewMode =
        preferredView ??
        (settings.albumOpenView === "gallery" ? "grid" : "photobook");
      const nextStateBase = {
        ...get(),
        scanning: false,
        rootPath: res.scan.rootPath,
        isSonyCard: false,
        cameraBrand: null,
        cameraBadge: null,
        activeAlbum: res.album,
        activeAlbumItemMetas: res.itemMetas ?? {},
        ffmpegAvailable: res.scan.ffmpegAvailable,
        assets: res.scan.assets,
        dateBuckets: res.scan.dateBuckets,
        scanStats: res.scan.stats,
        selectedDate: null,
        lensFilter: null,
        editedOnly: false,
        expandedBurstKeys: [],
        formatFilter: "all" as FormatFilter,
        flagFilter: (settings.defaultHideRejected ? "hideRejected" : "all") as FlagFilter,
        minRating: 0,
        searchQuery: "",
      };
      const sortedTop = selectFilteredAssets(nextStateBase);
      set({
        ...nextStateBase,
        activeAssetId: null,
        selectedIds: [],
        compareIds: sortedTop.slice(0, 2).map((a) => a.id),
        viewMode: targetView,
        galleryPanel: "bar",
      });

      const notes: string[] = [];
      if (res.relinkedCount > 0) {
        notes.push(`已自动重连 ${res.relinkedCount} 张本地副本`);
      }
      if (res.offlineCount > 0) {
        notes.push(`${res.offlineCount} 张原片离线`);
      }
      const suffix = notes.length > 0 ? `（${notes.join("，")}）` : "";
      get().pushToast(
        `已打开影集「${res.album.title}」共 ${res.scan.assets.length} 张${suffix}`,
        res.offlineCount > 0 ? "warn" : "success",
      );

      const onlineTop = sortedTop.filter((a) => !a.offline);
      if (onlineTop.length > 0) {
        api.prefetchAssets(
          onlineTop.slice(0, 6).map((a) => a.id),
          "thumb",
        );
      }
    } catch (err) {
      if (sequence !== scanSequence) return;
      set({ scanning: false });
      get().pushToast(`打开影集失败: ${String(err)}`, "error");
    }
  },

  saveActiveAlbumPhotobookPrefs: async (patch) => {
    const alb = get().activeAlbum;
    if (!alb) return null;
    try {
      const updated = await api.saveAlbumPhotobookPrefs(alb.id, patch);
      set((s) => ({
        activeAlbum: s.activeAlbum?.id === alb.id ? updated : s.activeAlbum,
        albums: s.albums.map((a) => (a.id === alb.id ? updated : a)),
      }));
      return updated;
    } catch (err) {
      get().pushToast(`保存相簿设置失败: ${String(err)}`, "error");
      return null;
    }
  },

  reorderActiveAlbumItems: async (fingerprints) => {
    const alb = get().activeAlbum;
    if (!alb) return;
    const byFp = new Map(get().assets.map((a) => [a.fingerprint, a]));
    const reordered: MediaAsset[] = [];
    for (const fp of fingerprints) {
      const found = byFp.get(fp);
      if (found) {
        reordered.push(found);
        byFp.delete(fp);
      }
    }
    for (const leftover of byFp.values()) {
      reordered.push(leftover);
    }
    set({ assets: reordered });
    try {
      await api.reorderAlbumItems(alb.id, fingerprints);
    } catch (err) {
      get().pushToast(`保存排序失败: ${String(err)}`, "error");
    }
  },

  updateActiveAlbumItemMeta: async (fingerprint, patch) => {
    const alb = get().activeAlbum;
    if (!alb) return;
    try {
      const updated = await api.updateAlbumItemMeta(alb.id, fingerprint, patch);
      set((s) => ({
        activeAlbumItemMetas: {
          ...s.activeAlbumItemMetas,
          [fingerprint]: updated,
        },
      }));
    } catch (err) {
      get().pushToast(`保存图片注记失败: ${String(err)}`, "error");
    }
  },

  openAlbumPicker: (assetIds) => {
    const state = get();
    const ids =
      assetIds && assetIds.length > 0
        ? assetIds
        : state.selectedIds.length > 0
          ? state.selectedIds
          : state.activeAssetId
            ? [state.activeAssetId]
            : [];
    void state.refreshAlbums();
    set({ albumPickerOpen: true, albumPickerAssetIds: ids });
  },

  closeAlbumPicker: () => set({ albumPickerOpen: false, albumPickerAssetIds: [] }),

  createAlbumFromAssets: async (title, subtitle, assetIds) => {
    try {
      const created = await api.createAlbum(title, subtitle, assetIds);
      await get().refreshAlbums();
      get().pushToast(
        `已创建影集「${created.title}」（${created.itemCount} 张）`,
        "success",
      );
      return created;
    } catch (err) {
      get().pushToast(`创建影集失败: ${String(err)}`, "error");
      return null;
    }
  },

  addAssetsToAlbum: async (albumId, assetIds) => {
    try {
      const updated = await api.addAssetsToAlbum(albumId, assetIds);
      await get().refreshAlbums();
      get().pushToast(
        `已加入影集「${updated.title}」（现共 ${updated.itemCount} 张）`,
        "success",
      );
    } catch (err) {
      get().pushToast(`加入影集失败: ${String(err)}`, "error");
    }
  },

  removeAssetsFromActiveAlbum: async (idsOverride) => {
    const state = get();
    if (!state.activeAlbum) return;
    const ids =
      idsOverride && idsOverride.length > 0
        ? idsOverride
        : state.selectedIds.length > 0
          ? state.selectedIds
          : state.activeAssetId
            ? [state.activeAssetId]
            : [];
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const fps = state.assets
      .filter((a) => idSet.has(a.id))
      .map((a) => a.fingerprint);
    if (fps.length === 0) return;
    try {
      const updated = await api.removeAssetsFromAlbum(state.activeAlbum.id, fps);
      const remaining = get().assets.filter((a) => !idSet.has(a.id));
      const nextActive =
        get().activeAssetId && !idSet.has(get().activeAssetId!)
          ? get().activeAssetId
          : (remaining[0]?.id ?? null);
      set({
        assets: remaining,
        selectedIds: get().selectedIds.filter((id) => !idSet.has(id)),
        activeAssetId: nextActive,
        activeAlbum: updated,
      });
      await get().refreshAlbums();
      get().pushToast(
        `已从影集移出 ${fps.length} 张（硬盘原片未受影响）`,
        "success",
      );
    } catch (err) {
      get().pushToast(`移出影集失败: ${String(err)}`, "error");
    }
  },

  setActiveAlbumCover: async (assetId) => {
    const state = get();
    if (!state.activeAlbum) return;
    try {
      const updated = await api.updateAlbum(state.activeAlbum.id, {
        coverAssetId: assetId,
      });
      set({ activeAlbum: updated });
      await get().refreshAlbums();
      get().pushToast(`已更新影集「${updated.title}」封面`, "success");
    } catch (err) {
      get().pushToast(`设置影集封面失败: ${String(err)}`, "error");
    }
  },

  updateAlbumMeta: async (albumId, title, subtitle) => {
    try {
      const updated = await api.updateAlbum(albumId, { title, subtitle });
      set((s) => ({
        activeAlbum: s.activeAlbum?.id === albumId ? updated : s.activeAlbum,
      }));
      await get().refreshAlbums();
      get().pushToast(`已更新影集「${updated.title}」`, "success");
    } catch (err) {
      get().pushToast(`更新影集失败: ${String(err)}`, "error");
    }
  },

  deleteAlbum: async (albumId) => {
    const state = get();
    const target = state.albums.find((a) => a.id === albumId);
    const confirmed = await ask(
      `确定删除影集「${target?.title ?? albumId}」吗？仅删除影集记录，硬盘中的照片原片不会被删除。`,
      { title: "删除影集", kind: "warning" },
    );
    if (!confirmed) return;
    try {
      await api.deleteAlbum(albumId);
      if (get().activeAlbum?.id === albumId) {
        get().closeFolder();
      } else {
        await get().refreshAlbums();
      }
      get().pushToast("已删除影集（原片均完整保留）", "success");
    } catch (err) {
      get().pushToast(`删除影集失败: ${String(err)}`, "error");
    }
  },

  browseAndOpenFolder: async () => {
    const dir = await api.pickFolderDialog("选择相机存储卡或照片文件夹");
    if (dir) {
      await get().openFolder(dir);
    }
  },

  setFormatFilter: (formatFilter) => set({ formatFilter }),
  setFlagFilter: (flagFilter) => set({ flagFilter }),
  setColorLabelFilter: (colorLabelFilter) => set({ colorLabelFilter }),
  setMinRating: (minRating) => set({ minRating }),
  setSelectedDate: (selectedDate) => set({ selectedDate }),
  setLensFilter: (lensFilter) => set({ lensFilter }),
  setEditedOnly: (editedOnly) => set({ editedOnly }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSortMode: (sortMode) => set({ sortMode }),
  resetFilters: () =>
    set({
      formatFilter: "all",
      flagFilter: "all",
      colorLabelFilter: "all",
      minRating: 0,
      selectedDate: null,
      lensFilter: null,
      editedOnly: false,
      searchQuery: "",
    }),

  setViewMode: (viewMode) => {
    const state = get();
    if (viewMode === "compare") {
      state.openCompareWithSelection();
      return;
    }
    if (viewMode === "loupe" && state.viewMode !== "loupe") {
      lastNavAt = 0;
      const filtered = selectFilteredAssets(state);
      const targetId =
        state.activeAssetId &&
        filtered.some((a) => a.id === state.activeAssetId)
          ? state.activeAssetId
          : (filtered[0]?.id ?? null);
      set({
        viewMode,
        ...(targetId
          ? {
              activeAssetId: targetId,
              selectedIds:
                state.selectedIds.length > 0 ? state.selectedIds : [targetId],
            }
          : {}),
        navDirection: 0,
        navSeq: state.navSeq + 1,
        navSource: "enter",
        rapidNav: false,
        edgeBounce: null,
      });
      return;
    }
    set({ viewMode });
  },

  setGridCols: (gridCols) =>
    set({ gridCols: Math.max(3, Math.min(10, gridCols)) }),
  setMultiSelectMode: (multiSelectMode) => set({ multiSelectMode }),
  toggleMultiSelectMode: () =>
    set((s) => {
      const next = !s.multiSelectMode;
      return { multiSelectMode: next };
    }),
  toggleBurstStacking: () =>
    set((s) => ({
      burstStacking: !s.burstStacking,
      expandedBurstKeys: [],
    })),
  toggleBurstExpanded: (key) =>
    set((s) => ({
      expandedBurstKeys: s.expandedBurstKeys.includes(key)
        ? s.expandedBurstKeys.filter((k) => k !== key)
        : [...s.expandedBurstKeys, key],
    })),

  selectAsset: (id, mode = "single", source = "keyboard") => {
    const state = get();
    const filtered = selectFilteredAssets(state);
    const oldIdx = state.activeAssetId
      ? filtered.findIndex((a) => a.id === state.activeAssetId)
      : -1;
    const newIdx = filtered.findIndex((a) => a.id === id);
    const dir: -1 | 0 | 1 =
      oldIdx >= 0 && newIdx >= 0 && newIdx !== oldIdx
        ? newIdx > oldIdx
          ? 1
          : -1
        : 0;
    const now = performance.now();
    const rapid = now - lastNavAt < 130;
    if (id !== state.activeAssetId) {
      lastNavAt = now;
    }
    const navPatch =
      id !== state.activeAssetId
        ? {
            navDirection: dir,
            navSeq: state.navSeq + 1,
            navSource: source,
            rapidNav: rapid,
            edgeBounce: null,
          }
        : {};

    if (mode === "single") {
      set({ activeAssetId: id, selectedIds: [id], ...navPatch });
    } else if (mode === "toggle") {
      const exists = state.selectedIds.includes(id);
      const next = exists
        ? state.selectedIds.filter((x) => x !== id)
        : [...state.selectedIds, id];
      const nextActive =
        next.length > 0
          ? exists
            ? next[next.length - 1]
            : id
          : state.viewMode === "grid"
            ? null
            : id;
      set({
        activeAssetId: nextActive,
        selectedIds: next,
        ...(nextActive === null && state.rightPanelTab === "edit"
          ? { rightPanelOpen: false }
          : {}),
        ...navPatch,
      });
    } else if (mode === "range") {
      const anchor = state.activeAssetId ?? id;
      const i1 = filtered.findIndex((a) => a.id === anchor);
      const i2 = filtered.findIndex((a) => a.id === id);
      if (i1 >= 0 && i2 >= 0) {
        const [lo, hi] = i1 <= i2 ? [i1, i2] : [i2, i1];
        const rangeIds = filtered.slice(lo, hi + 1).map((a) => a.id);
        set({ activeAssetId: id, selectedIds: rangeIds, ...navPatch });
      } else {
        set({ activeAssetId: id, selectedIds: [id], ...navPatch });
      }
    }

    // Prefetch neighbor previews when browsing
    if (newIdx >= 0) {
      const neighbors = [newIdx + 1, newIdx + 2, newIdx - 1]
        .filter((n) => n >= 0 && n < filtered.length)
        .map((n) => filtered[n].id);
      api.prefetchAssets(neighbors, "preview");
    }
  },

  setSelectedIds: (ids, activeId) => {
    set((s) => ({
      selectedIds: ids,
      activeAssetId:
        activeId !== undefined
          ? activeId
          : ids.length > 0
            ? ids[ids.length - 1]
            : s.viewMode === "grid"
              ? null
              : s.activeAssetId,
    }));
  },

  clearSelection: () => {
    set((s) => ({
      selectedIds: [],
      ...(s.viewMode === "grid"
        ? {
            activeAssetId: null,
            ...(s.rightPanelTab === "edit" ? { rightPanelOpen: false } : {}),
          }
        : {}),
    }));
  },

  selectAllFiltered: () => {
    const filtered = selectFilteredAssets(get());
    set({
      selectedIds: filtered.map((a) => a.id),
      activeAssetId: get().activeAssetId ?? filtered[0]?.id ?? null,
    });
    get().pushToast(`已全选当前视图 ${filtered.length} 张`);
  },

  navigate: (delta, source = "keyboard") => {
    const state = get();
    const filtered = selectFilteredAssets(state);
    if (filtered.length === 0) return;
    const curIdx = state.activeAssetId
      ? filtered.findIndex((a) => a.id === state.activeAssetId)
      : -1;
    const nextIdx =
      curIdx < 0
        ? 0
        : Math.max(0, Math.min(filtered.length - 1, curIdx + delta));

    // Boundary elastic bounce feedback when pressing ← at first or → at last
    if (source !== "home" && curIdx >= 0 && nextIdx === curIdx && delta !== 0) {
      const side = delta < 0 ? "start" : "end";
      const now = performance.now();
      set({
        edgeBounce: { side, seq: (state.edgeBounce?.seq ?? 0) + 1 },
      });
      if (now - lastEdgeToastAt > 900) {
        lastEdgeToastAt = now;
        get().pushToast(
          side === "start" ? "已是第一张" : "已是最后一张",
          "neutral",
        );
      }
      return;
    }

    const nextId = filtered[nextIdx].id;
    const now = performance.now();
    const rapid = now - lastNavAt < 130;
    lastNavAt = now;
    const navDir: -1 | 0 | 1 = delta > 0 ? 1 : delta < 0 ? -1 : 0;

    if (state.viewMode === "compare") {
      // Advance the active slot or slide pair forward cleanly
      const nextPair = [nextId];
      if (nextIdx + 1 < filtered.length) {
        nextPair.push(filtered[nextIdx + 1].id);
      } else if (nextIdx - 1 >= 0) {
        nextPair.unshift(filtered[nextIdx - 1].id);
      }
      set({
        activeAssetId: nextId,
        selectedIds: [nextId],
        compareIds: nextPair,
        navDirection: navDir,
        navSeq: state.navSeq + 1,
        navSource: source,
        rapidNav: rapid,
        edgeBounce: null,
      });
    } else {
      set({
        activeAssetId: nextId,
        selectedIds: [nextId],
        navDirection: navDir,
        navSeq: state.navSeq + 1,
        navSource: source,
        rapidNav: rapid,
        edgeBounce: null,
      });
    }

    const neighbors = [nextIdx + 1, nextIdx + 2, nextIdx - 1]
      .filter((n) => n >= 0 && n < filtered.length)
      .map((n) => filtered[n].id);
    api.prefetchAssets(neighbors, "preview");
  },

  openCompareWithSelection: () => {
    const state = get();
    const filtered = selectFilteredAssets(state);
    if (filtered.length < 2) {
      get().pushToast("当前列表不足 2 张素材，无法并排对比", "warn");
      return;
    }
    let picks = state.selectedIds.filter((id) =>
      filtered.some((a) => a.id === id),
    );
    if (picks.length < 2) {
      const curIdx = Math.max(
        0,
        filtered.findIndex((a) => a.id === state.activeAssetId),
      );
      const secondIdx = curIdx + 1 < filtered.length ? curIdx + 1 : curIdx - 1;
      picks = [filtered[curIdx].id, filtered[secondIdx].id];
    } else {
      picks = picks.slice(0, 4);
    }
    set({
      compareIds: picks,
      activeAssetId: picks[0],
      viewMode: "compare",
    });
    api.prefetchAssets(picks, "preview");
  },

  openCompareWithIds: (ids) => {
    const picks = ids.slice(0, 4);
    if (picks.length < 2) {
      get().pushToast("至少需要 2 张照片才能进入连拍对比", "warn");
      return;
    }
    set({
      compareIds: picks,
      activeAssetId: picks[0],
      selectedIds: [picks[0]],
      viewMode: "compare",
    });
    api.prefetchAssets(picks, "preview");
  },

  toggleCompareSync: () =>
    set((s) => ({ compareSyncLocked: !s.compareSyncLocked })),

  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  toggleGalleryPanel: (mode) => {
    const state = get();
    const galleryPanel = mode === state.galleryPanel ? "bar" : mode;
    if (state.selectedIds.length > 1 && (galleryPanel === "float" || galleryPanel === "edit")) {
      if (galleryPanel === "edit" && !previewPhoto(selectedAssets(state.assets, state.selectedIds), state.activeAssetId)) {
        state.pushToast("选区内没有可调整的照片", "warn");
        return;
      }
      set({ galleryPanel });
      return;
    }
    if (galleryPanel === "row" || galleryPanel === "edit" || galleryPanel === "float") {
      const visible = selectFilteredAssets(state);
      const asset = (state.selectedIds.length && visible.find(a => a.id === state.activeAssetId)) || visible[0];
      if (!asset) return;
      if (galleryPanel === "edit" && asset.kind === "video") {
        state.pushToast("请选择照片进行调整", "warn");
        return;
      }
      if (!state.selectedIds.length || asset.id !== state.activeAssetId)
        state.selectAsset(asset.id, "single");
    }
    set({ galleryPanel });
  },
  setRightPanelOpen: (rightPanelOpen) => set({ rightPanelOpen }),
  setRightPanelTab: (rightPanelTab) =>
    set({ rightPanelTab, rightPanelOpen: true }),
  toggleFocusMode: () =>
    set((s) => {
      const anyOpen = s.sidebarOpen || s.rightPanelOpen;
      return {
        sidebarOpen: !anyOpen,
        rightPanelOpen: !anyOpen,
      };
    }),
  setFilmstripOpen: (filmstripOpen) => set({ filmstripOpen }),
  triggerZoomToggle: () => set((s) => ({ zoomTrigger: s.zoomTrigger + 1 })),
  setShowBeforeAfter: (showBeforeAfter) => set({ showBeforeAfter }),
  toggleFocusPeaking: () =>
    set((s) => {
      const next = !s.focusPeaking;
      return { focusPeaking: next };
    }),
  toggleShowClipping: () =>
    set((s) => {
      const next = !s.showClipping;
      return { showClipping: next };
    }),

  flagTargetAssets: async (flag, idsOverride) => {
    const state = get();
    const ids =
      idsOverride && idsOverride.length > 0
        ? idsOverride
        : state.selectedIds.length > 0
          ? state.selectedIds
          : state.activeAssetId
            ? [state.activeAssetId]
            : [];
    if (ids.length === 0) return;

    const idSet = new Set(ids);
    const before = captureSnapshots(state.assets, idSet);
    const nextAssets = state.assets.map((a) => (idSet.has(a.id) ? { ...a, flag } : a));
    const after = captureSnapshots(nextAssets, idSet);
    const flagLabel =
      flag === "picked"
        ? "标为入选"
        : flag === "rejected"
          ? "标为淘汰"
          : "清除标记";
    set({
      assets: nextAssets,
      undoState: pushHistoryEntry(state.undoState, {
        kind: "flag",
        label: flagLabel,
        before,
        after,
      }),
    });
    try {
      await api.setAssetsFlag(ids, flag);
      const label =
        flag === "picked"
          ? "已标入选"
          : flag === "rejected"
            ? "已标淘汰"
            : "已清除标记";
      if (state.viewMode === "loupe" && ids.length === 1) {
        const sid = stampSeq++;
        set({
          stageStamp: {
            id: sid,
            text:
              flag === "picked"
                ? "✓ 已入选"
                : flag === "rejected"
                  ? "✕ 已淘汰"
                  : "清除标记",
            tone:
              flag === "picked"
                ? "picked"
                : flag === "rejected"
                  ? "rejected"
                  : "neutral",
          },
        });
        if (stampTimer !== null) window.clearTimeout(stampTimer);
        stampTimer = window.setTimeout(() => {
          set((s) => (s.stageStamp?.id === sid ? { stageStamp: null } : {}));
        }, 520);
      } else {
        get().pushToast(
          ids.length > 1 ? `${label}（${ids.length} 张）` : label,
          flag === "picked" ? "success" : "neutral",
        );
      }

      // Auto-advance when flagging a single photo in loupe/grid if enabled
      if (
        ids.length === 1 &&
        flag !== "none" &&
        state.settings.autoAdvanceOnFlag &&
        state.viewMode !== "compare"
      ) {
        get().navigate(1);
      }
    } catch (err) {
      get().pushToast(`保存标记失败: ${String(err)}`, "error");
    }
  },

  rateTargetAssets: async (rating, idsOverride) => {
    const state = get();
    const ids =
      idsOverride && idsOverride.length > 0
        ? idsOverride
        : state.selectedIds.length > 0
          ? state.selectedIds
          : state.activeAssetId
            ? [state.activeAssetId]
            : [];
    if (ids.length === 0) return;

    const clamped = Math.max(0, Math.min(5, rating));
    const idSet = new Set(ids);
    const before = captureSnapshots(state.assets, idSet);
    const nextAssets = state.assets.map((a) =>
      idSet.has(a.id) ? { ...a, rating: clamped } : a,
    );
    const after = captureSnapshots(nextAssets, idSet);
    set({
      assets: nextAssets,
      undoState: pushHistoryEntry(state.undoState, {
        kind: "rating",
        label: clamped === 0 ? "清除星级" : `评 ${clamped} 星`,
        before,
        after,
      }),
    });
    try {
      await api.setAssetsRating(ids, clamped);
      if (state.viewMode === "loupe" && ids.length === 1) {
        const sid = stampSeq++;
        set({
          stageStamp: {
            id: sid,
            text: clamped === 0 ? "清除星级" : "★".repeat(clamped),
            tone: clamped === 0 ? "neutral" : "rating",
          },
        });
        if (stampTimer !== null) window.clearTimeout(stampTimer);
        stampTimer = window.setTimeout(() => {
          set((s) => (s.stageStamp?.id === sid ? { stageStamp: null } : {}));
        }, 520);
      } else {
        get().pushToast(
          clamped === 0 ? "已清除星级" : `已评 ${"★".repeat(clamped)}`,
          "neutral",
        );
      }
      if (
        ids.length === 1 &&
        clamped > 0 &&
        state.settings.autoAdvanceOnRate &&
        state.viewMode !== "compare"
      ) {
        get().navigate(1);
      }
    } catch (err) {
      get().pushToast(`保存星级失败: ${String(err)}`, "error");
    }
  },

  colorLabelTargetAssets: async (colorLabel, idsOverride) => {
    const state = get();
    const ids =
      idsOverride && idsOverride.length > 0
        ? idsOverride
        : state.selectedIds.length > 0
          ? state.selectedIds
          : state.activeAssetId
            ? [state.activeAssetId]
            : [];
    if (ids.length === 0) return;

    const lang = normalizeUiLanguage(state.settings.uiLanguage);
    const idSet = new Set(ids);
    const before = captureSnapshots(state.assets, idSet);
    const nextAssets = state.assets.map((a) =>
      idSet.has(a.id) ? { ...a, colorLabel } : a,
    );
    const after = captureSnapshots(nextAssets, idSet);
    const colorName =
      colorLabel === "none"
        ? translate(lang, "color.none")
        : lang === "en"
          ? COLOR_LABEL_META[colorLabel].en
          : COLOR_LABEL_META[colorLabel].zh;

    set({
      assets: nextAssets,
      undoState: pushHistoryEntry(state.undoState, {
        kind: "colorLabel",
        label: colorName,
        before,
        after,
      }),
    });
    try {
      await api.setAssetsColorLabel(ids, colorLabel);
      get().pushToast(
        colorLabel === "none"
          ? translate(lang, "toast.colorLabelCleared")
          : translate(lang, "toast.colorLabelSet", { label: colorName }),
      );
    } catch (err) {
      get().pushToast(`保存颜色标签失败: ${String(err)}`, "error");
    }
  },

  undo: async () => {
    const state = get();
    const lang = normalizeUiLanguage(state.settings.uiLanguage);
    const { entry, nextState } = popUndo(state.undoState);
    if (!entry) {
      get().pushToast(translate(lang, "toast.nothingToUndo"), "warn");
      return;
    }
    const snapMap = new Map(entry.before.map((s) => [s.id, s]));
    set({
      undoState: nextState,
      assets: state.assets.map((a) => {
        const snap = snapMap.get(a.id);
        if (snap && entry.kind === "recipe") return { ...a, editRecipe: snap.editRecipe };
        return snap
          ? {
              ...a,
              flag: snap.flag,
              rating: snap.rating,
              colorLabel: snap.colorLabel,
              editRecipe: snap.editRecipe,
            }
          : a;
      }),
    });
    try {
      if (entry.kind === "recipe") await api.saveSelectionRecipes(Object.fromEntries(entry.before.map(s=>[s.id,s.editRecipe])));
      for (const snap of entry.before) {
        if (entry.kind === "flag") await api.setAssetsFlag([snap.id], snap.flag);
        if (entry.kind === "rating") await api.setAssetsRating([snap.id], snap.rating);
        if (entry.kind === "colorLabel") {
          await api.setAssetsColorLabel([snap.id], snap.colorLabel);
        }
      }
      get().pushToast(translate(lang, "toast.undone", { label: entry.label }));
    } catch (err) {
      get().pushToast(`撤销同步失败: ${String(err)}`, "error");
    }
  },

  redo: async () => {
    const state = get();
    const lang = normalizeUiLanguage(state.settings.uiLanguage);
    const { entry, nextState } = popRedo(state.undoState);
    if (!entry) {
      get().pushToast(translate(lang, "toast.nothingToRedo"), "warn");
      return;
    }
    const snapMap = new Map(entry.after.map((s) => [s.id, s]));
    set({
      undoState: nextState,
      assets: state.assets.map((a) => {
        const snap = snapMap.get(a.id);
        if (snap && entry.kind === "recipe") return { ...a, editRecipe: snap.editRecipe };
        return snap
          ? {
              ...a,
              flag: snap.flag,
              rating: snap.rating,
              colorLabel: snap.colorLabel,
              editRecipe: snap.editRecipe,
            }
          : a;
      }),
    });
    try {
      if (entry.kind === "recipe") await api.saveSelectionRecipes(Object.fromEntries(entry.after.map(s=>[s.id,s.editRecipe])));
      for (const snap of entry.after) {
        if (entry.kind === "flag") await api.setAssetsFlag([snap.id], snap.flag);
        if (entry.kind === "rating") await api.setAssetsRating([snap.id], snap.rating);
        if (entry.kind === "colorLabel") {
          await api.setAssetsColorLabel([snap.id], snap.colorLabel);
        }
      }
      get().pushToast(translate(lang, "toast.redone", { label: entry.label }));
    } catch (err) {
      get().pushToast(`重做同步失败: ${String(err)}`, "error");
    }
  },

  trashTargetAssets: async (idsOverride) => {
    const state = get();
    const lang = normalizeUiLanguage(state.settings.uiLanguage);
    const ids =
      idsOverride && idsOverride.length > 0
        ? idsOverride
        : state.selectedIds.length > 0
          ? state.selectedIds
          : state.activeAssetId
            ? [state.activeAssetId]
            : [];
    if (ids.length === 0) return;
    if (state.activeAlbum) {
      await get().removeAssetsFromActiveAlbum(ids);
      return;
    }
    if (state.isSonyCard || state.cameraBrand) {
      get().pushToast(translate(lang, "toast.trashBlockedCard"), "warn");
      return;
    }
    const confirmed = await ask(
      lang === "en"
        ? `Move ${ids.length} selected photo group(s) (including paired RAW/JPG/XMP) to Recycle Bin / Trash?`
        : `确定将选中的 ${ids.length} 组照片（含配对 RAW / JPG / XMP）移入系统回收站吗？`,
      {
        title: translate(lang, "action.trash"),
        kind: "warning",
      },
    );
    if (!confirmed) return;

    try {
      const res = await api.trashAssets(ids);
      if (res.removedIds.length > 0) {
        const removed = new Set(res.removedIds);
        const remaining = get().assets.filter((a) => !removed.has(a.id));
        const nextActive =
          get().activeAssetId && !removed.has(get().activeAssetId!)
            ? get().activeAssetId
            : (remaining[0]?.id ?? null);
        set({
          assets: remaining,
          selectedIds: get().selectedIds.filter((id) => !removed.has(id)),
          activeAssetId: nextActive,
        });
        get().pushToast(
          translate(lang, "toast.trashed", {
            count: res.trashedAssets,
            files: res.trashedFiles,
          }),
          "success",
        );
      }
      if (res.errors.length > 0) {
        get().pushToast(res.errors[0], "warn");
      }
    } catch (err) {
      get().pushToast(`移入回收站失败: ${String(err)}`, "error");
    }
  },

  batchRenameTargetAssets: async (pattern, startIndex = 1, idsOverride) => {
    const state = get();
    const lang = normalizeUiLanguage(state.settings.uiLanguage);
    const ids =
      idsOverride && idsOverride.length > 0
        ? idsOverride
        : state.selectedIds.length > 0
          ? state.selectedIds
          : state.activeAssetId
            ? [state.activeAssetId]
            : [];
    if (ids.length === 0) return;
    if (state.activeAlbum) {
      get().pushToast("影集视图为只读编排，请回原目录执行批量重命名", "warn");
      return;
    }
    if (state.isSonyCard || state.cameraBrand) {
      get().pushToast(translate(lang, "toast.trashBlockedCard"), "warn");
      return;
    }
    try {
      const res = await api.batchRenameAssets(ids, pattern, startIndex);
      if (res.renamedAssets > 0) {
        get().pushToast(
          translate(lang, "toast.renamed", {
            count: res.renamedAssets,
            files: res.renamedFiles,
          }),
          "success",
        );
        if (state.rootPath) {
          await get().openFolder(state.rootPath);
        }
      } else if (res.errors.length > 0) {
        get().pushToast(res.errors[0], "warn");
      }
    } catch (err) {
      get().pushToast(`批量重命名失败: ${String(err)}`, "error");
    }
  },

  rotateActive: async (deltaDeg) => {
    const state = get();
    const id = state.activeAssetId;
    if (!id) return;
    const asset = state.assets.find((a) => a.id === id);
    if (!asset || asset.kind === "video") return;
    const cur = asset.editRecipe ?? { ...DEFAULT_EDIT_RECIPE };
    const nextAngle = (((cur.rotate90 + deltaDeg) % 360) + 360) % 360;
    const nextRecipe: EditRecipe = { ...cur, rotate90: nextAngle };
    state.updateActiveEditRecipe(nextRecipe, true);
    get().pushToast(`已旋转至 ${nextAngle}°`);
  },

  updateActiveEditRecipe: (recipe, persist = false) => {
    const state = get();
    const id = state.activeAssetId;
    if (!id) return;
    const normalized = recipe && !isRecipeIdentity(recipe) ? recipe : null;

    set({
      assets: state.assets.map((a) =>
        a.id === id ? { ...a, editRecipe: normalized } : a,
      ),
    });

    window.clearTimeout(recipeTimers.get(id));
    recipeTimers.delete(id);

    const doSave = () => {
      void api.saveAssetsEditRecipe([id], normalized).catch((err) => {
        get().pushToast(`保存调色参数失败: ${String(err)}`, "error");
      });
    };

    if (persist) {
      doSave();
    } else {
      recipeTimers.set(id, window.setTimeout(() => {
        recipeTimers.delete(id);
        doSave();
      }, 220));
    }
  },

  applyQuickChanges: async (ids, changes) => {
    const state = get();
    const targets = selectedAssets(state.assets, ids).filter(a => a.kind !== "video");
    if (!targets.length || !Object.keys(changes).length || state.selectedIds !== ids) return false;
    const recipes = new Map(targets.map(a => {
      const recipe = { ...(a.editRecipe ?? DEFAULT_EDIT_RECIPE), ...changes };
      return [a.id, isRecipeIdentity(recipe) ? null : recipe] as const;
    }));
    const pending = targets.filter(a => recipeTimers.has(a.id));
    for (const a of pending) {
      window.clearTimeout(recipeTimers.get(a.id));
      recipeTimers.delete(a.id);
    }
    try {
      await api.saveSelectionRecipes(Object.fromEntries(recipes));
    } catch (error) {
      for (const a of pending)
        void api.saveAssetsEditRecipe([a.id], a.editRecipe ?? null).catch(err => get().pushToast(String(err), "error"));
      get().pushToast(`批量调整失败：${String(error)}`, "error");
      return false;
    }
    const current = get();
    if (current.rootPath !== state.rootPath) return false;
    const assets = current.assets.map(a => recipes.has(a.id) ? { ...a, editRecipe: recipes.get(a.id) } : a);
    const changed = new Set(recipes.keys());
    const label = state.settings.uiLanguage === "en" ? "Adjust " + targets.length + " photos" : "调整 " + targets.length + " 张照片";
    set({
      assets,
      undoState: pushHistoryEntry(current.undoState, {
        kind: "recipe", label,
        before: captureSnapshots(state.assets, changed),
        after: captureSnapshots(assets, changed),
      }),
    });
    get().pushToast(state.settings.uiLanguage === "en" ? "Applied to " + targets.length + " photos" : "已应用到 " + targets.length + " 张照片", "success");
    return true;
  },

  copyActiveRecipe: () => {
    const state = get();
    const asset = state.assets.find((a) => a.id === state.activeAssetId);
    if (!asset) return;
    const recipe = asset.editRecipe ?? { ...DEFAULT_EDIT_RECIPE };
    set({ copiedRecipe: { ...recipe } });
    get().pushToast("已复制当前照片的调色/裁剪配方", "success");
  },

  pasteRecipeToSelection: async () => {
    const state = get();
    if (!state.copiedRecipe) {
      get().pushToast("剪贴板暂无已复制的调色配方", "warn");
      return;
    }
    const ids = (
      state.selectedIds.length > 0
        ? state.selectedIds
        : state.activeAssetId
          ? [state.activeAssetId]
          : []
    ).filter((id) => {
      const a = state.assets.find((x) => x.id === id);
      return a && a.kind !== "video";
    });
    if (ids.length === 0) return;

    const normalized = isRecipeIdentity(state.copiedRecipe)
      ? null
      : { ...state.copiedRecipe };
    const idSet = new Set(ids);
    set({
      assets: state.assets.map((a) =>
        idSet.has(a.id) ? { ...a, editRecipe: normalized } : a,
      ),
    });
    try {
      await api.saveAssetsEditRecipe(ids, normalized);
      get().pushToast(`已粘贴调色配方到 ${ids.length} 张照片`, "success");
    } catch (err) {
      get().pushToast(`粘贴配方失败: ${String(err)}`, "error");
    }
  },

  setTransferFormat: (transferFormat) => set({ transferFormat }),

  copySelectionToOsClipboard: async (formatOverride, idsOverride) => {
    const state = get();
    const ids =
      idsOverride && idsOverride.length > 0
        ? idsOverride
        : state.selectedIds.length > 0
          ? state.selectedIds
          : state.activeAssetId
            ? [state.activeAssetId]
            : [];
    if (ids.length === 0) return;

    const fmt = formatOverride ?? state.transferFormat;
    const fmtLabel =
      fmt === "jpgPreferred"
        ? "JPG/视频"
        : fmt === "rawAndJpg"
          ? "ARW+JPG"
          : "ARW 原片";

    try {
      const res = await api.copyAssetsToClipboard(ids, fmt);
      get().pushToast(
        `已复制 ${res.fileCount} 个 ${fmtLabel} 文件，可直接 Ctrl+V 发到微信或粘贴到文件夹`,
        "success",
      );
    } catch (err) {
      get().pushToast(`复制文件失败: ${String(err)}`, "error");
    }
  },

  dragSelectionOut: async (idsOverride, formatOverride) => {
    const state = get();
    const ids =
      idsOverride && idsOverride.length > 0
        ? idsOverride
        : state.selectedIds.length > 0
          ? state.selectedIds
          : state.activeAssetId
            ? [state.activeAssetId]
            : [];
    if (ids.length === 0) return;
    const fmt = formatOverride ?? state.transferFormat;
    set({ internalDragActive: true });
    try {
      await api.startDragAssets(ids, fmt);
    } catch (err) {
      get().pushToast(`系统拖出失败: ${String(err)}`, "error");
    } finally {
      window.setTimeout(() => {
        set({ internalDragActive: false });
      }, 300);
    }
  },

  setExportModalOpen: (exportModalOpen) => set({ exportModalOpen }),
  setSettingsModalOpen: (settingsModalOpen) => {
    set({ settingsModalOpen });
    if (settingsModalOpen) {
      void get().refreshCacheStats();
    }
  },
  setShortcutsModalOpen: (shortcutsModalOpen) => set({ shortcutsModalOpen }),

  openExifFrame: (idsOverride) => {
    const state = get();
    const lookup = new Map(state.assets.map((a) => [a.id, a]));
    const rawIds =
      idsOverride && idsOverride.length > 0
        ? idsOverride
        : state.selectedIds.length > 0
          ? state.selectedIds
          : state.activeAssetId
            ? [state.activeAssetId]
            : [];
    const photoIds = rawIds.filter((id) => {
      const a = lookup.get(id);
      return a && a.kind !== "video";
    });
    if (photoIds.length === 0) {
      get().pushToast("请先选中至少 1 张照片（视频不支持 EXIF 相框）", "warn");
      return;
    }
    set({
      frameModalOpen: true,
      frameAssetIds: photoIds,
    });
    void get().refreshFrameOutputDir();
  },

  closeExifFrame: () => set({ frameModalOpen: false }),

  openCreativeStudio: (assetId) => {
    const state = get();
    const photoAssets = state.assets.filter((a) => a.kind !== "video");
    if (photoAssets.length === 0) {
      state.pushToast("当前目录暂无可用于创意工坊的照片", "warn");
      return;
    }
    const candidateId =
      assetId && photoAssets.some((a) => a.id === assetId)
        ? assetId
        : state.activeAssetId &&
            photoAssets.some((a) => a.id === state.activeAssetId)
          ? state.activeAssetId
          : state.selectedIds.find((id) =>
              photoAssets.some((a) => a.id === id),
            ) ?? photoAssets[0].id;
    set({
      creativeStudioOpen: true,
      creativeStudioAssetId: candidateId,
    });
    void get().refreshFrameOutputDir();
  },

  closeCreativeStudio: () => set({ creativeStudioOpen: false }),

  refreshFrameOutputDir: async () => {
    try {
      const dir = await api.getFrameOutputDir();
      set({ frameOutputDirResolved: dir });
    } catch {
      // ignore
    }
  },

  openSelectionInExternalEditor: async (idsOverride) => {
    const state = get();
    const ids =
      idsOverride && idsOverride.length > 0
        ? idsOverride
        : state.selectedIds.length > 0
          ? state.selectedIds
          : state.activeAssetId
            ? [state.activeAssetId]
            : [];
    if (ids.length === 0) {
      get().pushToast("请先选中至少 1 张照片", "warn");
      return;
    }
    try {
      const count = await api.openInExternalEditor(ids);
      const editorName = externalEditorLabel(state.settings.externalEditorPath);
      get().pushToast(
        count > 1
          ? `已将 ${count} 张照片发送至 ${editorName}`
          : `已在 ${editorName} 中打开`,
        "success",
      );
    } catch (err) {
      get().pushToast(String(err), "error");
    }
  },

  updateSettings: async (partial) => {
    const prev = get().settings;
    const next: AppSettings = { ...prev, ...partial };
    const stateUpdates: Partial<PhotoStoreState> = { settings: next };
    const sysHex = get().systemAccentColor;

    if (
      partial.accentTheme !== undefined ||
      partial.customAccentColor !== undefined
    ) {
      applyAccentTheme(next.accentTheme, next.customAccentColor, sysHex);
      if (next.accentTheme === "system") {
        void get().refreshSystemAccentColor();
      }
    }
    if (partial.surfaceTone !== undefined) {
      applySurfaceTone(partial.surfaceTone, get().systemPrefersDark);
      if (partial.surfaceTone === "system") {
        void get().refreshSystemTheme();
      }
    }
    if (partial.uiFont !== undefined) {
      applyUiFont(partial.uiFont);
    }
    if (partial.uiLanguage !== undefined) {
      applyUiLanguage(partial.uiLanguage);
    }
    if (partial.enableAnimations !== undefined) {
      applyMotionPreference(partial.enableAnimations);
    }
    if (partial.defaultGridCols !== undefined) {
      stateUpdates.gridCols = Math.max(3, Math.min(9, partial.defaultGridCols));
    }
    if (partial.defaultSortMode !== undefined) {
      stateUpdates.sortMode = partial.defaultSortMode;
    }
    if (partial.defaultTransferFormat !== undefined) {
      stateUpdates.transferFormat = partial.defaultTransferFormat;
    }
    if (partial.defaultFilmstripOpen !== undefined) {
      stateUpdates.filmstripOpen = partial.defaultFilmstripOpen;
    }
    if (partial.defaultCompareSync !== undefined) {
      stateUpdates.compareSyncLocked = partial.defaultCompareSync;
    }
    if (partial.defaultInspectorOpen !== undefined) {
      stateUpdates.rightPanelOpen = partial.defaultInspectorOpen;
    }
    if (partial.defaultHideRejected !== undefined) {
      stateUpdates.flagFilter = partial.defaultHideRejected ? "hideRejected" : "all";
    }

    set(stateUpdates);
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }
    try {
      const saved = await api.saveAppSettings(next);
      set({ settings: { ...DEFAULT_APP_SETTINGS, ...saved } });
      if (partial.includePrereleaseUpdates !== undefined) {
        set({ updateCheck: null });
        await get().loadUpdateEnvironment();
      }
      if (
        partial.customCacheDir !== undefined ||
        partial.cacheLimitMb !== undefined
      ) {
        void get().refreshCacheStats();
      }
      if (partial.ffmpegPath !== undefined) {
        const status = await api.checkFfmpegStatus(partial.ffmpegPath);
        set({ ffmpegAvailable: status.available });
      }
    } catch (err) {
      set({ settings: prev });
      if (
        partial.accentTheme !== undefined ||
        partial.customAccentColor !== undefined
      ) {
        applyAccentTheme(prev.accentTheme, prev.customAccentColor, sysHex);
      }
      if (partial.surfaceTone !== undefined) {
        applySurfaceTone(prev.surfaceTone, get().systemPrefersDark);
      }
      if (partial.uiFont !== undefined) {
        applyUiFont(prev.uiFont);
      }
      if (partial.enableAnimations !== undefined) {
        applyMotionPreference(prev.enableAnimations);
      }
      get().pushToast(`保存设置失败: ${String(err)}`, "error");
    }
  },

  refreshSystemAccentColor: async () => {
    try {
      const hex = await api.getSystemAccentColor();
      set({ systemAccentColor: hex });
      const { settings } = get();
      if (settings.accentTheme === "system") {
        applyAccentTheme("system", settings.customAccentColor, hex);
      }
      return hex;
    } catch {
      return null;
    }
  },

  setSystemPrefersDark: (prefersDark) => {
    set({ systemPrefersDark: prefersDark });
    const { settings } = get();
    if (settings.surfaceTone === "system") {
      applySurfaceTone("system", prefersDark);
    }
  },

  refreshSystemTheme: async () => {
    let prefersDark = detectBrowserPrefersDark();
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      try {
        const osDark = await api.getSystemPrefersDark();
        if (typeof osDark === "boolean") {
          prefersDark = osDark;
        }
      } catch {
        // fallback to matchMedia result
      }
    }
    set({ systemPrefersDark: prefersDark });
    const { settings } = get();
    if (settings.surfaceTone === "system") {
      applySurfaceTone("system", prefersDark);
    }
    return prefersDark;
  },

  loadUpdateEnvironment: async () => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      set({
        updateEnv: {
          currentVersion: "0.1.0",
          installMode: "installed",
          kind: "unknown",
          issue: null,
          pending: null,
          lastInstall: null,
          updatesDir: "",
          repoUrl: "https://github.com/echoinzephyr/Koma/releases",
        },
      });
      return;
    }
    try {
      const env = await api.getUpdateEnvironment();
      set({ updateEnv: env, downloadedUpdate: env.pending, updateError: env.issue });
    } catch {
      // ignore
    }
  },

  checkForUpdates: async (silent = false) => {
    if (get().checkingUpdate || get().downloadingUpdate) return get().updateCheck;
    const isEn = normalizeUiLanguage(get().settings.uiLanguage) === "en";
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      const mock: UpdateCheckResult = {
        currentVersion: "0.1.0",
        installMode: "installed",
        hasUpdate: false,
        latestVersion: "0.1.0",
        releaseName: "v0.1.0",
        publishedAt: "",
        prerelease: false,
        releaseNotes: "",
        htmlUrl: "https://github.com/echoinzephyr/Koma/releases",
        recommendedAsset: null,
        issue: null,
      };
      set({
        updateCheck: mock,
        updateError: null,
        lastUpdateCheckedAt: Date.now(),
      });
      return mock;
    }
    set({ checkingUpdate: true, updateError: null });
    try {
      const result = await api.checkForUpdates();
      if (result.prerelease && !get().settings.includePrereleaseUpdates) return null;
      set({ updateCheck: result, lastUpdateCheckedAt: Date.now(), updateError: result.issue });
      if (silent && shouldDownload(get().settings, result, get().downloadedUpdate)) {
        await get().downloadUpdate(result.recommendedAsset!, true);
      }
      if (!silent) {
        if (result.hasUpdate) {
          get().pushToast(
            isEn
              ? `New version available: v${result.latestVersion}`
              : `发现新版本 v${result.latestVersion}`,
            "success",
          );
        } else {
          get().pushToast(
            isEn ? "You are already on the latest version" : "当前已是最新版本",
            "neutral",
          );
        }
      }
      return result;
    } catch (err) {
      const msg = String(err);
      set({ updateError: msg });
      if (!silent) {
        get().pushToast(
          isEn ? `Update check failed: ${msg}` : `检查更新失败: ${msg}`,
          "error",
        );
      }
      return null;
    } finally {
      set({ checkingUpdate: false });
    }
  },

  downloadUpdate: async (asset, automatic = false) => {
    const version = get().updateCheck?.latestVersion;
    if (get().downloadingUpdate || !version) return null;
    const isEn = normalizeUiLanguage(get().settings.uiLanguage) === "en";
    set({
      downloadingUpdate: true,
      updateError: null,
      updateDownloadProgress: {
        fileName: asset.name,
        downloadedBytes: 0,
        totalBytes: asset.sizeBytes,
        speedBps: 0,
        phase: "downloading",
      },
    });
    let unlisten: (() => void) | null = null;
    try {
      unlisten = await api.onUpdateDownloadProgress((progress) => {
        set({ updateDownloadProgress: progress });
      });
      const info = await api.downloadUpdateAsset(version, automatic);
      const env = get().updateEnv;
      set({ downloadedUpdate: info, updateError: null, updateEnv: env && { ...env, lastInstall: null, pending: info } });
      if (!automatic) get().pushToast(
        isEn ? "Update downloaded and verified" : "更新包已下载，签名和完整性校验通过",
        "success",
      );
      return info;
    } catch (err) {
      const msg = String(err);
      if (msg.includes("已取消")) {
        set({ updateDownloadProgress: null });
      } else {
        set({ updateError: msg, updateDownloadProgress: null });
        if (!automatic) get().pushToast(
          isEn ? `Download failed: ${msg}` : `下载更新失败: ${msg}`,
          "error",
        );
      }
      return null;
    } finally {
      unlisten?.();
      set({ downloadingUpdate: false });
    }
  },

  cancelUpdateDownload: async () => {
    try {
      await api.cancelUpdateDownload();
    } catch {
      // ignore
    }
  },

  deferUpdate: async () => {
    try {
      await api.deferUpdate();
      const pending = get().downloadedUpdate;
      if (pending) set({ downloadedUpdate: { ...pending, deferred: true } });
    } catch (err) {
      set({ updateError: String(err) });
    }
  },

  installUpdate: async () => {
    const dl = get().downloadedUpdate;
    if (!dl) return;
    const isEn = normalizeUiLanguage(get().settings.uiLanguage) === "en";
    try {
      if (api.hasActiveWrites() || recipeTimers.size || get().downloadingUpdate) {
        throw new Error(isEn ? "Wait for pending changes to finish saving" : "请等待文件写入或下载完成");
      }
      await api.installDownloadedUpdate();
    } catch (err) {
      get().pushToast(
        isEn ? `Install launch failed: ${String(err)}` : `启动更新失败: ${String(err)}`,
        "error",
      );
    }
  },

  importSettingsFromFile: async (path) => {
    try {
      const imported = await api.importSettingsFromFile(path);
      const merged: AppSettings = { ...DEFAULT_APP_SETTINGS, ...imported };
      const sysHex = get().systemAccentColor;
      applyAccentTheme(merged.accentTheme, merged.customAccentColor, sysHex);
      applySurfaceTone(merged.surfaceTone, get().systemPrefersDark);
      applyUiFont(merged.uiFont);
      applyMotionPreference(merged.enableAnimations);
      set({
        settings: merged,
        gridCols: merged.defaultGridCols,
        sortMode: merged.defaultSortMode,
        transferFormat: merged.defaultTransferFormat,
        filmstripOpen: merged.defaultFilmstripOpen,
        compareSyncLocked: merged.defaultCompareSync,
        rightPanelOpen: merged.defaultInspectorOpen,
        flagFilter: merged.defaultHideRejected ? "hideRejected" : "all",
      });
      if (merged.accentTheme === "system") {
        void get().refreshSystemAccentColor();
      }
      if (merged.surfaceTone === "system") {
        void get().refreshSystemTheme();
      }
      void get().refreshCacheStats();
      void get().refreshFrameOutputDir();
      get().pushToast("已导入并应用设置备份", "success");
    } catch (err) {
      get().pushToast(`导入设置失败: ${String(err)}`, "error");
    }
  },

  refreshCacheStats: async () => {
    try {
      const cacheStats = await api.getCacheStats();
      set({ cacheStats });
    } catch {
      // ignore
    }
  },

  clearCache: async () => {
    try {
      const cacheStats = await api.clearImageCache();
      set({ cacheStats });
      get().pushToast("已清空全部图片缓存", "success");
    } catch (err) {
      get().pushToast(`清理缓存失败: ${String(err)}`, "error");
    }
  },

  clearCacheCategory: async (category) => {
    const labels: Record<CacheCategory, string> = {
      thumbs: "缩略图缓存",
      previews: "大图预览缓存",
      full: "全尺寸 ARW 缓存",
      share: "临时发图 JPG 缓存",
      all: "全部图片缓存",
    };
    try {
      const cacheStats = await api.clearCacheCategory(category);
      set({ cacheStats });
      get().pushToast(`已清空${labels[category]}`, "success");
    } catch (err) {
      get().pushToast(`清理失败: ${String(err)}`, "error");
    }
  },

  enforceCacheLimitNow: async () => {
    try {
      const [removedFiles, freedBytes, cacheStats] =
        await api.enforceCacheLimit();
      set({ cacheStats });
      if (removedFiles === 0) {
        get().pushToast("当前缓存未超过上限，无需裁剪", "neutral");
      } else {
        const mb = (freedBytes / (1024 * 1024)).toFixed(1);
        get().pushToast(
          `已按上限清理 ${removedFiles} 个最旧缓存文件（释放 ${mb} MB）`,
          "success",
        );
      }
    } catch (err) {
      get().pushToast(`裁剪缓存失败: ${String(err)}`, "error");
    }
  },

  clearRecentFolders: async () => {
    try {
      const settings = await api.clearRecentFolders();
      set({ settings: { ...DEFAULT_APP_SETTINGS, ...settings } });
      get().pushToast("已清空最近打开目录历史", "success");
    } catch (err) {
      get().pushToast(`清空历史失败: ${String(err)}`, "error");
    }
  },

  clearExportHistory: async () => {
    try {
      const count = await api.clearExportHistory();
      set((s) => ({
        assets: s.assets.map((a) =>
          a.exportedBefore ? { ...a, exportedBefore: false } : a,
        ),
      }));
      get().pushToast(
        count > 0 ? `已清除 ${count} 条历史导出记录` : "暂无历史导出记录可清除",
        "success",
      );
    } catch (err) {
      get().pushToast(`清除导出记录失败: ${String(err)}`, "error");
    }
  },

  resetAllSettings: async () => {
    try {
      const defaults = await api.resetAppSettings();
      const merged: AppSettings = { ...DEFAULT_APP_SETTINGS, ...defaults };
      applyAccentTheme(
        merged.accentTheme,
        merged.customAccentColor,
        get().systemAccentColor,
      );
      applySurfaceTone(merged.surfaceTone, get().systemPrefersDark);
      applyUiFont(merged.uiFont);
      applyMotionPreference(merged.enableAnimations);
      set({
        settings: merged,
        gridCols: merged.defaultGridCols,
        sortMode: merged.defaultSortMode,
        transferFormat: merged.defaultTransferFormat,
        filmstripOpen: merged.defaultFilmstripOpen,
        compareSyncLocked: merged.defaultCompareSync,
        rightPanelOpen: merged.defaultInspectorOpen,
        flagFilter: merged.defaultHideRejected ? "hideRejected" : "all",
      });
      void get().refreshCacheStats();
      get().pushToast("已恢复全部默认设置", "success");
    } catch (err) {
      get().pushToast(`恢复默认设置失败: ${String(err)}`, "error");
    }
  },

  markAssetsExported: (ids) => {
    const idSet = new Set(ids);
    set((s) => ({
      assets: s.assets.map((a) =>
        idSet.has(a.id) ? { ...a, exportedBefore: true } : a,
      ),
    }));
  },

  pushToast: (message, tone = "neutral") => {
    const id = toastSeq++;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, message, tone }] }));
    window.setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 2400);
  },
}));

const countsCache = new WeakMap<
  MediaAsset[],
  { pickedCount: number; rejectedCount: number; editedCount: number }
>();
export function assetCounts(assets: MediaAsset[]) {
  const cached = countsCache.get(assets);
  if (cached) return cached;
  const counts = { pickedCount: 0, rejectedCount: 0, editedCount: 0 };
  for (const a of assets) {
    if (a.flag === "picked") counts.pickedCount++;
    else if (a.flag === "rejected") counts.rejectedCount++;
    if (a.editRecipe) counts.editedCount++;
  }
  countsCache.set(assets, counts);
  return counts;
}
