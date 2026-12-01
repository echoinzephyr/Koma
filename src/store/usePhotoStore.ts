import { create } from "zustand";
import * as api from "../lib/api";
import { DriveDiscovery } from "./driveDiscovery";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_EDIT_RECIPE,
  isRecipeIdentity,
  type AccentTheme,
  type AppSettings,
  type CacheCategory,
  type CacheStats,
  type CreativeTool,
  type DateBucket,
  type DriveInfo,
  type EditRecipe,
  type FlagFilter,
  type FormatFilter,
  type MediaAsset,
  type PickFlag,
  type ScanStats,
  type SortMode,
  type SurfaceTone,
  type TransferFormat,
  type UiFont,
  type ViewMode,
} from "../types/media";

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

function applyAccentTheme(theme: AccentTheme) {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.accent = theme;
  }
}

function applySurfaceTone(tone: SurfaceTone) {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.surface = tone;
  }
}

function applyUiFont(font: UiFont) {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.font = font;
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
  scanning: boolean;
  rootPath: string | null;
  isSonyCard: boolean;
  ffmpegAvailable: boolean;
  assets: MediaAsset[];
  creativeAssets: MediaAsset[];
  dateBuckets: DateBucket[];
  scanStats: ScanStats | null;

  // Filters & sorting
  formatFilter: FormatFilter;
  flagFilter: FlagFilter;
  minRating: number;
  selectedDate: string | null;
  lensFilter: string | null;
  editedOnly: boolean;
  searchQuery: string;
  sortMode: SortMode;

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
  creativeModalOpen: boolean;
  creativeInitialTool: CreativeTool;
  creativeAssetIds: string[];
  creativeOutputDirResolved: string;
  copiedRecipe: EditRecipe | null;
  settings: AppSettings;
  cacheStats: CacheStats | null;
  toasts: ToastItem[];

  // Actions
  init: () => Promise<void>;
  refreshDrives: () => Promise<void>;
  openFolder: (path: string) => Promise<void>;
  closeFolder: () => void;
  browseAndOpenFolder: () => Promise<void>;

  setFormatFilter: (f: FormatFilter) => void;
  setFlagFilter: (f: FlagFilter) => void;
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
  rotateActive: (deltaDeg: number) => Promise<void>;
  updateActiveEditRecipe: (
    recipe: EditRecipe | null,
    persist?: boolean,
  ) => void;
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
  openCreativeStudio: (tool?: CreativeTool, idsOverride?: string[]) => void;
  closeCreativeStudio: () => void;
  registerCreativeAsset: (asset: MediaAsset) => void;
  deleteCreativeAsset: (assetId: string, deleteFile: boolean) => Promise<void>;
  refreshCreativeOutputDir: () => Promise<void>;
  openCreativeLibraryFolder: () => Promise<void>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>;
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
let persistRecipeTimer: number | null = null;

export function selectFilteredAssets(state: PhotoStoreState): MediaAsset[] {
  const q = state.searchQuery.trim().toLowerCase();
  const sourceList =
    state.formatFilter === "creative" ? state.creativeAssets : state.assets;
  const list = sourceList.filter((a) => {
    if (
      state.formatFilter !== "creative" &&
      state.selectedDate &&
      !a.dateGroup.startsWith(state.selectedDate)
    )
      return false;
    if (
      state.formatFilter !== "creative" &&
      state.lensFilter &&
      (a.exif.lensModel ?? "") !== state.lensFilter
    )
      return false;
    if (state.editedOnly && !a.editRecipe) return false;
    if (state.minRating > 0 && a.rating < state.minRating) return false;

    switch (state.formatFilter) {
      case "creative":
        break;
      case "paired":
        if (a.kind !== "pairedRawJpg" && a.kind !== "pairedRawHif")
          return false;
        break;
      case "raw":
        if (!a.rawPath) return false;
        break;
      case "jpg":
        if (!a.jpgPath && !a.hifPath) return false;
        break;
      case "video":
        if (a.kind !== "video") return false;
        break;
    }

    switch (state.flagFilter) {
      case "picked":
        if (a.flag !== "picked") return false;
        break;
      case "unflagged":
        if (a.flag !== "none") return false;
        break;
      case "hideRejected":
        if (a.flag === "rejected") return false;
        break;
      case "rejected":
        if (a.flag !== "rejected") return false;
        break;
    }

    if (q) {
      const hay =
        `${a.stem} ${a.exif.cameraModel ?? ""} ${a.exif.lensModel ?? ""} ${a.dateGroup}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const sorted = [...list];
  sorted.sort((a, b) => {
    switch (state.sortMode) {
      case "timeDesc":
        return (
          b.capturedAt.localeCompare(a.capturedAt) ||
          b.stem.localeCompare(a.stem)
        );
      case "timeAsc":
        return (
          a.capturedAt.localeCompare(b.capturedAt) ||
          a.stem.localeCompare(b.stem)
        );
      case "nameAsc":
        return a.stem.localeCompare(b.stem);
      case "nameDesc":
        return b.stem.localeCompare(a.stem);
      case "ratingDesc":
        return b.rating - a.rating || b.capturedAt.localeCompare(a.capturedAt);
      case "sizeDesc":
        return b.totalSizeBytes - a.totalSizeBytes;
      case "sizeAsc":
        return a.totalSizeBytes - b.totalSizeBytes;
    }
  });
  return sorted;
}

export const usePhotoStore = create<PhotoStoreState>((set, get) => ({
  drives: [],
  loadingDrives: false,
  scanning: false,
  rootPath: null,
  isSonyCard: false,
  ffmpegAvailable: true,
  assets: [],
  creativeAssets: [],
  dateBuckets: [],
  scanStats: null,

  formatFilter: "all",
  flagFilter: "all",
  minRating: 0,
  selectedDate: null,
  lensFilter: null,
  editedOnly: false,
  searchQuery: "",
  sortMode: "timeDesc",

  viewMode: "grid",
  gridCols: 5,
  multiSelectMode: false,
  burstStacking: false,
  expandedBurstKeys: [],
  activeAssetId: null,
  selectedIds: [],
  compareIds: [],
  sidebarOpen: false,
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
  creativeModalOpen: false,
  creativeInitialTool: "doubleExposure",
  creativeAssetIds: [],
  creativeOutputDirResolved: "",
  copiedRecipe: null,
  settings: { ...DEFAULT_APP_SETTINGS },
  cacheStats: null,
  toasts: [],

  init: async () => {
    try {
      void get().refreshDrives();
      const rawSettings = await api.getAppSettings();
      void api.getCacheStats().then((cacheStats) => set({ cacheStats })).catch(() => {});
      void api
        .getCreativeOutputDir()
        .then((creativeOutputDirResolved) => set({ creativeOutputDirResolved }))
        .catch(() => {});
      const settings: AppSettings = { ...DEFAULT_APP_SETTINGS, ...rawSettings };
      applyAccentTheme(settings.accentTheme);
      applySurfaceTone(settings.surfaceTone);
      applyUiFont(settings.uiFont);
      applyMotionPreference(settings.enableAnimations);
      set({
        settings,
        gridCols: Math.max(3, Math.min(9, settings.defaultGridCols || 5)),
        sortMode: settings.defaultSortMode || "timeDesc",
        transferFormat: settings.defaultTransferFormat || "jpgPreferred",
        filmstripOpen: settings.defaultFilmstripOpen,
        compareSyncLocked: settings.defaultCompareSync,
      });

      startupSettingsLoaded = true;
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
          assets,
          creativeAssets: [],
          scanStats: null,
          dateBuckets: [],
          activeAssetId: null,
          selectedIds: [],
          compareIds: [],
          viewMode: "grid",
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
        ffmpegAvailable: res.ffmpegAvailable,
        assets: res.assets,
        dateBuckets: res.dateBuckets,
        scanStats: res.stats,
        selectedDate: null,
        formatFilter: "all" as FormatFilter,
        flagFilter: "all" as FlagFilter,
        minRating: 0,
        searchQuery: "",
      };
      const sortedTop = selectFilteredAssets(nextStateBase);
      if (partial) {
        const latest = new Map(get().assets.map((a) => [a.id, a]));
        set({
          assets: res.assets.map((a) => latest.get(a.id) ?? a),
          creativeAssets: res.creativeAssets ?? [],
          dateBuckets: res.dateBuckets,
          scanStats: res.stats,
          ffmpegAvailable: res.ffmpegAvailable,
          isSonyCard: res.isSonyCard,
          settings,
        });
      } else
        set({
          scanning: false,
          rootPath: res.rootPath,
          isSonyCard: res.isSonyCard,
          ffmpegAvailable: res.ffmpegAvailable,
          assets: res.assets,
          creativeAssets: res.creativeAssets ?? [],
          dateBuckets: res.dateBuckets,
          scanStats: res.stats,
          selectedDate: null,
          lensFilter: null,
          editedOnly: false,
          expandedBurstKeys: [],
          formatFilter: "all",
          flagFilter: "all",
          minRating: 0,
          searchQuery: "",
          activeAssetId: null,
          selectedIds: [],
          compareIds: sortedTop.slice(0, 2).map((a) => a.id),
          viewMode: "grid",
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
        `已加载 ${res.stats.totalGroups} 张（含 ${res.stats.pairedCount} 张 ARW+JPG 合并）· ${res.stats.scanMs}ms`,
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
      assets: [],
      creativeAssets: [],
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
      rightPanelOpen: false,
      showBeforeAfter: false,
    });
    void get().refreshDrives();
  },

  browseAndOpenFolder: async () => {
    const dir = await api.pickFolderDialog("选择索尼存储卡或照片文件夹");
    if (dir) {
      await get().openFolder(dir);
    }
  },

  setFormatFilter: (formatFilter) => set({ formatFilter }),
  setFlagFilter: (flagFilter) => set({ flagFilter }),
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
    set({
      assets: state.assets.map((a) => (idSet.has(a.id) ? { ...a, flag } : a)),
      creativeAssets: state.creativeAssets.map((a) =>
        idSet.has(a.id) ? { ...a, flag } : a,
      ),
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
    set({
      assets: state.assets.map((a) =>
        idSet.has(a.id) ? { ...a, rating: clamped } : a,
      ),
      creativeAssets: state.creativeAssets.map((a) =>
        idSet.has(a.id) ? { ...a, rating: clamped } : a,
      ),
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
      creativeAssets: state.creativeAssets.map((a) =>
        a.id === id ? { ...a, editRecipe: normalized } : a,
      ),
    });

    if (persistRecipeTimer !== null) {
      window.clearTimeout(persistRecipeTimer);
      persistRecipeTimer = null;
    }

    const doSave = () => {
      void api.saveAssetsEditRecipe([id], normalized).catch((err) => {
        get().pushToast(`保存调色参数失败: ${String(err)}`, "error");
      });
    };

    if (persist) {
      doSave();
    } else {
      persistRecipeTimer = window.setTimeout(doSave, 220);
    }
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

  openCreativeStudio: (tool, idsOverride) => {
    const state = get();
    const allLookup = new Map<string, MediaAsset>();
    for (const a of state.assets) allLookup.set(a.id, a);
    for (const a of state.creativeAssets) allLookup.set(a.id, a);

    const rawIds =
      idsOverride && idsOverride.length > 0
        ? idsOverride
        : state.selectedIds.length > 0
          ? state.selectedIds
          : state.activeAssetId
            ? [state.activeAssetId]
            : [];
    const photoIds = rawIds.filter((id) => {
      const a = allLookup.get(id);
      return a && a.kind !== "video";
    });
    if (photoIds.length === 0) {
      get().pushToast("请先选中至少 1 张照片（暂不支持视频合成）", "warn");
      return;
    }

    const chosenTool: CreativeTool =
      tool ??
      (photoIds.length === 1
        ? "exifFrame"
        : photoIds.length === 2
          ? "doubleExposure"
          : "stack");

    set({
      creativeModalOpen: true,
      creativeInitialTool: chosenTool,
      creativeAssetIds: photoIds,
    });
    void get().refreshCreativeOutputDir();
  },

  closeCreativeStudio: () => set({ creativeModalOpen: false }),

  registerCreativeAsset: (asset) => {
    set((s) => ({
      creativeAssets: [
        asset,
        ...s.creativeAssets.filter((a) => a.id !== asset.id),
      ],
    }));
  },

  deleteCreativeAsset: async (assetId, deleteFile) => {
    try {
      await api.deleteCreativeAsset(assetId, deleteFile);
      set((s) => {
        const nextCreative = s.creativeAssets.filter((a) => a.id !== assetId);
        const nextSelected = s.selectedIds.filter((id) => id !== assetId);
        const nextActive =
          s.activeAssetId === assetId
            ? (nextCreative[0]?.id ?? null)
            : s.activeAssetId;
        return {
          creativeAssets: nextCreative,
          selectedIds: nextSelected,
          activeAssetId: nextActive,
          formatFilter:
            s.formatFilter === "creative" && nextCreative.length === 0
              ? "all"
              : s.formatFilter,
        };
      });
      get().pushToast(
        deleteFile ? "已删除合成作品文件" : "已从合成列表中移除",
        "neutral",
      );
    } catch (err) {
      get().pushToast(`删除合成作品失败: ${String(err)}`, "error");
    }
  },

  refreshCreativeOutputDir: async () => {
    try {
      const dir = await api.getCreativeOutputDir();
      set({ creativeOutputDirResolved: dir });
    } catch {
      // ignore
    }
  },

  openCreativeLibraryFolder: async () => {
    try {
      const dir = await api.getCreativeOutputDir();
      set({ creativeOutputDirResolved: dir });
      await get().openFolder(dir);
    } catch (err) {
      get().pushToast(`打开创意作品目录失败: ${String(err)}`, "error");
    }
  },

  updateSettings: async (partial) => {
    const prev = get().settings;
    const next: AppSettings = { ...prev, ...partial };
    const stateUpdates: Partial<PhotoStoreState> = { settings: next };

    if (partial.accentTheme !== undefined) {
      applyAccentTheme(partial.accentTheme);
    }
    if (partial.surfaceTone !== undefined) {
      applySurfaceTone(partial.surfaceTone);
    }
    if (partial.uiFont !== undefined) {
      applyUiFont(partial.uiFont);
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

    set(stateUpdates);
    try {
      const saved = await api.saveAppSettings(next);
      set({ settings: { ...DEFAULT_APP_SETTINGS, ...saved } });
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
      if (partial.accentTheme !== undefined) {
        applyAccentTheme(prev.accentTheme);
      }
      if (partial.surfaceTone !== undefined) {
        applySurfaceTone(prev.surfaceTone);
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
      applyAccentTheme(merged.accentTheme);
      applySurfaceTone(merged.surfaceTone);
      applyUiFont(merged.uiFont);
      applyMotionPreference(merged.enableAnimations);
      set({
        settings: merged,
        gridCols: merged.defaultGridCols,
        sortMode: merged.defaultSortMode,
        transferFormat: merged.defaultTransferFormat,
        filmstripOpen: merged.defaultFilmstripOpen,
        compareSyncLocked: merged.defaultCompareSync,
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
