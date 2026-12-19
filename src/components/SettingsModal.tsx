import { ArchiveSettings, PaletteActions } from "./Archive";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowUpDown,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  Columns2,
  Copy,
  Cpu,
  Database,
  EyeOff,
  FastForward,
  FileImage,
  FileJson,
  Film,
  Focus,
  FolderOpen,
  FolderTree,
  Gauge,
  Grid3x3,
  History,
  Image,
  Languages,
  Layers,
  LayoutGrid,
  Link2,
  Loader2,
  Maximize2,
  Monitor,
  MousePointerClick,
  PanelBottom,
  PanelRight,
  Pipette,
  Power,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  Scissors,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Type,
  Wrench,
  X,
  Zap,
  ZoomIn,
} from "lucide-react";
import {
  ACCENT_PRESETS,
  FOCUS_PEAKING_OPTIONS,
  applyAccentPaletteToDocument,
  getContrastingForeground,
  normalizeHexColor,
  resolveAccentBaseHex,
} from "../lib/accentTheme";
import * as api from "../lib/api";
import { usePhotoStore } from "../store/usePhotoStore";
import { DarkSelect } from "./DarkSelect";
import { EditableNumber } from "./EditableNumber";
import { AboutSettingsTab } from "./settings/AboutSettingsTab";
import { SettingHelpTip } from "./settings/SettingHelpTip";
import { UpdateSettingsTab } from "./settings/UpdateSettingsTab";
import { useI18n } from "../i18n/useI18n";
import {
  NAV_ITEMS,
  SEARCH_INDEX,
  SegmentGroup,
  SettingRow,
  SettingsSection,
  ToggleSwitch,
  effectiveMediaSummary,
  hardwareKindMeta,
  isOnCDrive,
  type SettingsTab,
  type AppearancePage,
} from "./settings/SettingsPrimitives";
import {
  formatBytes,
  type CacheCategory,
  type DetectedEditor,
  type ExifFrameFormat,
  type ExportMode,
  type ExternalEditorPrefer,
  type FfmpegStatus,
  type FocusPeakingColor,
  type FolderOrganization,
  type LoupeWheelAction,
  type McpStatusInfo,
  type SortMode,
  type StartupBehavior,
  type StorageOverrideMode,
  type StorageVolumeProfile,
  type SurfaceTone,
  type ThumbFit,
  type TransferFormat,
  type UiFont,
  type UiLanguage,
} from "../types/media";

export const SettingsModal: React.FC = () => {
  const store = usePhotoStore();
  const { l, isEn } = useI18n();
  const [activeTab, setActiveTab] = useState<SettingsTab>("appearance");
  const [searchQuery, setSearchQuery] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);

  // Custom accent HEX input draft & debounced save timer
  const [hexDraft, setHexDraft] = useState(store.settings.customAccentColor || "#38BDF8");
  const [hexInvalid, setHexInvalid] = useState(false);
  const [refreshingSystemAccent, setRefreshingSystemAccent] = useState(false);
  const [appearancePage, setAppearancePage] = useState<AppearancePage>("interface");
  const colorPersistTimerRef = useRef<number | null>(null);

  // External tools & MCP live probes
  const [detectedEditors, setDetectedEditors] = useState<DetectedEditor[] | null>(null);
  const [scanningEditors, setScanningEditors] = useState(false);
  const [ffmpegStatus, setFfmpegStatus] = useState<FfmpegStatus | null>(null);
  const [probingFfmpeg, setProbingFfmpeg] = useState(false);
  const [mcpStatus, setMcpStatus] = useState<McpStatusInfo | null>(null);
  const [mcpConfigMode, setMcpConfigMode] = useState<"gallery" | "directory">("gallery");
  const [copiedMcpJson, setCopiedMcpJson] = useState(false);

  // Storage profiles live probe
  const [storageProfiles, setStorageProfiles] = useState<StorageVolumeProfile[]>([]);
  const [loadingStorageProfiles, setLoadingStorageProfiles] = useState(false);

  const [busyCategory, setBusyCategory] = useState<string | null>(null);
  const [busyBackup, setBusyBackup] = useState<"export" | "import" | null>(null);

  useEffect(() => {
    setHexDraft(store.settings.customAccentColor || "#38BDF8");
    setHexInvalid(false);
  }, [store.settings.customAccentColor]);

  useEffect(() => {
    if (!store.settingsModalOpen) {
      setConfirmReset(false);
      setSearchQuery("");
      setCopiedMcpJson(false);
      return;
    }
    void store.refreshCacheStats();
    void store.refreshSystemAccentColor();
  }, [store.settingsModalOpen]);

  useEffect(() => {
    return () => {
      if (colorPersistTimerRef.current !== null) {
        window.clearTimeout(colorPersistTimerRef.current);
      }
    };
  }, []);

  // Auto-probe FFmpeg & MCP status when switching to Tools & MCP tab
  useEffect(() => {
    if (!store.settingsModalOpen || activeTab !== "tools") return;
    let cancelled = false;
    setProbingFfmpeg(true);
    void api
      .checkFfmpegStatus(store.settings.ffmpegPath)
      .then((res) => {
        if (!cancelled) setFfmpegStatus(res);
      })
      .finally(() => {
        if (!cancelled) setProbingFfmpeg(false);
      });
    void api
      .getMcpStatus()
      .then((res) => {
        if (!cancelled) setMcpStatus(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    store.settingsModalOpen,
    activeTab,
    store.settings.ffmpegPath,
    store.settings.mcpGalleryEnabled,
  ]);

  // Auto-probe Storage Profiles when switching to Storage tab
  useEffect(() => {
    if (!store.settingsModalOpen || activeTab !== "storage") return;
    let cancelled = false;
    setLoadingStorageProfiles(true);
    void api
      .getStorageProfiles(false)
      .then((list) => {
        if (!cancelled) setStorageProfiles(list);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingStorageProfiles(false);
      });
    return () => {
      cancelled = true;
    };
  }, [store.settingsModalOpen, activeTab]);

  // Close on Escape (skip while editing inline inputs)
  useEffect(() => {
    if (!store.settingsModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        const target = e.target as HTMLElement | null;
        if (
          target?.dataset?.editableNumberInput === "true" ||
          target?.dataset?.settingsInlineInput === "true"
        ) {
          return;
        }
        e.stopPropagation();
        store.setSettingsModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [store.settingsModalOpen]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return SEARCH_INDEX.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.titleEn.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q) ||
        item.descEn.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q),
    );
  }, [searchQuery]);

  if (!store.settingsModalOpen) return null;

  const s = store.settings;
  const stats = store.cacheStats;
  const activeNav = NAV_ITEMS.find((i) => i.id === activeTab)!;
  const activeAccentHex = resolveAccentBaseHex(
    s.accentTheme,
    s.customAccentColor,
    store.systemAccentColor,
  );

  const mcpSnippetJson = (() => {
    const command = mcpStatus?.binaryPath || "D:\\Path\\To\\koma-mcp.exe";
    const sampleRoot = store.rootPath || "D:\\Photos\\Shoot";
    const args =
      mcpConfigMode === "gallery"
        ? ["--mode", "gallery"]
        : ["--mode", "directory", "--root", sampleRoot];
    return JSON.stringify(
      {
        mcpServers: {
          koma: {
            command,
            args,
          },
        },
      },
      null,
      2,
    );
  })();

  const handleCopyMcpConfig = async () => {
    try {
      await navigator.clipboard.writeText(mcpSnippetJson);
      setCopiedMcpJson(true);
      store.pushToast(l("已复制 MCP 客户端配置 JSON", "Copied MCP client config JSON"), "success");
      window.setTimeout(() => setCopiedMcpJson(false), 1800);
    } catch (err) {
      store.pushToast(l(`复制失败: ${String(err)}`, `Copy failed: ${String(err)}`), "error");
    }
  };

  const handleRefreshStorageProfiles = async () => {
    setLoadingStorageProfiles(true);
    try {
      const list = await api.getStorageProfiles(true);
      setStorageProfiles(list);
      store.pushToast(
        l(
          `已刷新 ${list.length} 个磁盘的硬件介质状态`,
          `Refreshed hardware profiles for ${list.length} drive(s)`,
        ),
        "success",
      );
    } catch (err) {
      store.pushToast(
        l(`刷新磁盘状态失败: ${String(err)}`, `Failed to refresh drives: ${String(err)}`),
        "error",
      );
    } finally {
      setLoadingStorageProfiles(false);
    }
  };

  const handleVolumeOverrideChange = async (
    mountPath: string,
    mode: StorageOverrideMode,
  ) => {
    const nextOverrides: Record<string, StorageOverrideMode> = {
      ...(s.volumeProfileOverrides || {}),
    };
    if (mode === "auto") {
      delete nextOverrides[mountPath];
    } else {
      nextOverrides[mountPath] = mode;
    }
    // Keep legacy mechanicalVolumes synchronized for full compatibility
    const nextMechanical = Object.entries(nextOverrides)
      .filter(([, m]) => m === "mechanical")
      .map(([k]) => k);
    await store.updateSettings({
      volumeProfileOverrides: nextOverrides,
      mechanicalVolumes: nextMechanical,
    });
    try {
      const list = await api.getStorageProfiles(false);
      setStorageProfiles(list);
    } catch {
      // ignore refresh error
    }
  };

  const handleColorPickerInput = (rawHex: string) => {
    const norm = normalizeHexColor(rawHex);
    if (!norm) return;
    setHexDraft(norm);
    setHexInvalid(false);
    applyAccentPaletteToDocument("custom", norm, store.systemAccentColor);
    if (colorPersistTimerRef.current !== null) {
      window.clearTimeout(colorPersistTimerRef.current);
    }
    colorPersistTimerRef.current = window.setTimeout(() => {
      colorPersistTimerRef.current = null;
      void store.updateSettings({
        accentTheme: "custom",
        customAccentColor: norm,
      });
    }, 180);
  };

  const commitHexDraft = () => {
    const norm = normalizeHexColor(hexDraft);
    if (!norm) {
      setHexInvalid(true);
      return;
    }
    setHexDraft(norm);
    setHexInvalid(false);
    void store.updateSettings({
      accentTheme: "custom",
      customAccentColor: norm,
    });
  };

  const handleSelectSystemAccent = async () => {
    setRefreshingSystemAccent(true);
    try {
      const hex = await store.refreshSystemAccentColor();
      await store.updateSettings({ accentTheme: "system" });
      if (hex) {
        store.pushToast(l(`已同步 Windows 系统强调色 ${hex}`, `Synced Windows accent color ${hex}`), "success");
      } else {
        store.pushToast(l("未能读取系统强调色，已使用默认暖金色", "Could not read Windows accent color, using default"), "warn");
      }
    } finally {
      setRefreshingSystemAccent(false);
    }
  };

  const handleExportSettings = async () => {
    setBusyBackup("export");
    try {
      const dst = await api.pickSaveSettingsDialog();
      if (!dst) return;
      await api.exportSettingsToFile(dst);
      store.pushToast(l("已导出设置备份 JSON", "Exported settings backup JSON"), "success");
    } catch (err) {
      store.pushToast(l(`导出设置失败: ${String(err)}`, `Export failed: ${String(err)}`), "error");
    } finally {
      setBusyBackup(null);
    }
  };

  const handleImportSettings = async () => {
    setBusyBackup("import");
    try {
      const src = await api.pickOpenSettingsDialog();
      if (!src) return;
      await store.importSettingsFromFile(src);
    } finally {
      setBusyBackup(null);
    }
  };

  const pickExportDir = async () => {
    const dir = await api.pickFolderDialog(
      l("选择默认批量归档目录（推荐非 C 盘）", "Choose default archive folder (non-system drive recommended)"),
    );
    if (dir) {
      await store.updateSettings({ defaultExportDir: dir });
      store.pushToast(l("已更新默认归档目录", "Updated default archive folder"), "success");
    }
  };

  const pickFrameOutputDir = async () => {
    const dir = await api.pickFolderDialog(
      l("选择 EXIF 参数相框默认保存目录（推荐非 C 盘）", "Choose default EXIF frame folder (non-system drive recommended)"),
    );
    if (dir) {
      await store.updateSettings({ frameOutputDir: dir });
      void store.refreshFrameOutputDir();
      store.pushToast(l("已更新相框保存目录", "Updated EXIF frame output folder"), "success");
    }
  };

  const pickEditor = async () => {
    const exe = await api.pickExecutableDialog(
      l(
        "选择外部修图软件（如 PhotoCraft / LightCraft / Lightroom / Photoshop）",
        "Choose external photo editor (PhotoCraft / Lightroom / Photoshop)",
      ),
    );
    if (exe) {
      await store.updateSettings({ externalEditorPath: exe });
      store.pushToast(l("已保存外部修图软件路径", "Saved external editor path"), "success");
    }
  };

  const pickFfmpeg = async () => {
    const exe = await api.pickExecutableDialog(l("选择 ffmpeg.exe 可执行文件", "Choose ffmpeg.exe executable"));
    if (exe) {
      await store.updateSettings({ ffmpegPath: exe });
      store.pushToast(l("已更新 FFmpeg 路径", "Updated FFmpeg path"), "success");
    }
  };

  const pickCustomCacheDir = async () => {
    const dir = await api.pickFolderDialog(
      l("选择图片缓存存放目录（推荐 D 盘或高速 SSD）", "Choose image cache folder (fast non-system SSD recommended)"),
    );
    if (dir) {
      await store.updateSettings({ customCacheDir: dir });
      if (isOnCDrive(dir)) {
        store.pushToast(
          l("已更改缓存目录，但该路径位于 C 盘，请注意空间占用", "Cache folder updated (located on C: drive)"),
          "warn",
        );
      } else {
        store.pushToast(l("已切换图片缓存目录", "Updated image cache folder"), "success");
      }
    }
  };

  const handleScanEditors = async () => {
    setScanningEditors(true);
    try {
      const list = await api.detectExternalEditors();
      setDetectedEditors(list);
      if (list.length === 0) {
        store.pushToast(
          l("未在常见安装路径扫描到修图软件，请手动选择 .exe", "No editors detected in common locations; choose .exe manually"),
          "warn",
        );
      } else {
        store.pushToast(
          l(`扫描到 ${list.length} 款本机修图软件`, `Detected ${list.length} local photo editor(s)`),
          "success",
        );
      }
    } catch (err) {
      store.pushToast(l(`扫描失败: ${String(err)}`, `Scan failed: ${String(err)}`), "error");
    } finally {
      setScanningEditors(false);
    }
  };

  const handleReprobeFfmpeg = async () => {
    setProbingFfmpeg(true);
    try {
      const res = await api.checkFfmpegStatus(s.ffmpegPath, true);
      setFfmpegStatus(res);
      store.pushToast(
        res.available
          ? l("FFmpeg 检测正常", "FFmpeg is ready")
          : l("未检测到可用的 FFmpeg", "FFmpeg not found"),
        res.available ? "success" : "warn",
      );
    } finally {
      setProbingFfmpeg(false);
    }
  };

  const handleClearCategory = async (category: CacheCategory) => {
    setBusyCategory(category);
    try {
      await store.clearCacheCategory(category);
    } finally {
      setBusyCategory(null);
    }
  };

  const handleEnforceLimit = async () => {
    setBusyCategory("enforce");
    try {
      await store.enforceCacheLimitNow();
    } finally {
      setBusyCategory(null);
    }
  };

  const handleResetAll = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setConfirmReset(false);
    await store.resetAllSettings();
  };

  const cacheRootIsC = isOnCDrive(s.customCacheDir || stats?.cacheRoot);
  const totalImgBytes = stats?.totalBytes ?? 0;

  const cacheRows: {
    id: CacheCategory;
    label: string;
    desc: string;
    bytes: number;
    files: number;
    dotClass: string;
    barClass: string;
  }[] = [
    {
      id: "thumbs",
      label: l("缩略图", "Thumbnails"),
      desc: l("网格视图使用", "Used by gallery grid view"),
      bytes: stats?.thumbsBytes ?? 0,
      files: stats?.thumbsFiles ?? 0,
      dotClass: "bg-amber-400",
      barClass: "bg-amber-400",
    },
    {
      id: "previews",
      label: l("预览图", "Previews"),
      desc: l("大图翻页使用", "Used for fast loupe browsing"),
      bytes: stats?.previewsBytes ?? 0,
      files: stats?.previewsFiles ?? 0,
      dotClass: "bg-sky-400",
      barClass: "bg-sky-400",
    },
    {
      id: "full",
      label: l("全尺寸 RAW", "Full-Res RAW"),
      desc: l("放大 100% 或调色时生成", "Generated when zooming 100% or adjusting"),
      bytes: stats?.fullBytes ?? 0,
      files: stats?.fullFiles ?? 0,
      dotClass: "bg-violet-400",
      barClass: "bg-violet-400",
    },
    {
      id: "share",
      label: l("临时发图文件", "Share Temp Files"),
      desc: l("复制或拖出 RAW / 调色图时生成", "Generated when copying or dragging RAW / edited photos"),
      bytes: stats?.shareBytes ?? 0,
      files: stats?.shareFiles ?? 0,
      dotClass: "bg-emerald-400",
      barClass: "bg-emerald-400",
    },
  ];

  return (
    <div
      onClick={() => store.setSettingsModalOpen(false)}
      className="pv-backdrop-in fixed inset-0 z-50 bg-black/72 flex items-center justify-center p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={l("偏好设置", "Preferences")}
        onClick={(e) => e.stopPropagation()}
        className="oa-preferences pv-modal-in w-full max-w-4xl h-[660px] max-h-[90vh] bg-[var(--pv-panel)] border border-white/[0.11] overflow-hidden flex"
      >
        {/* Left Navigation Column */}
        <aside className="w-56 shrink-0 bg-[var(--pv-topbar)] border-r border-white/[0.07] flex flex-col">
          <div className="px-4 py-3.5 border-b border-white/[0.06] space-y-2.5">
            <div className="flex items-center gap-2">
              <Settings className="w-4 h-4 text-amber-400" />
              <span className="text-sm font-semibold text-zinc-100">
                {l("偏好设置", "Preferences")}
              </span>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                data-settings-inline-input="true"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && searchQuery) {
                    e.preventDefault();
                    e.stopPropagation();
                    setSearchQuery("");
                  }
                }}
                placeholder={l("搜索设置", "Search settings")}
                className="w-full pl-8 pr-7 py-1.5 bg-[var(--pv-input)] border border-white/[0.09] text-[11.5px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500/50"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                  title={l("清空搜索", "Clear search")}
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <nav className="flex-1 p-2.5 space-y-1 overflow-y-auto">
            {NAV_ITEMS.map((item, i) => {
              const active = !searchQuery.trim() && activeTab === item.id;
              const showUpdateDot =
                item.id === "update" && Boolean(store.updateCheck?.hasUpdate || store.downloadedUpdate || store.updateEnv?.lastInstall?.error);
              return (
                <button
                  key={item.id}
                  aria-current={active}
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setActiveTab(item.id);
                    setConfirmReset(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium transition text-left ${
                    active
                      ? "bg-amber-500/15 text-amber-300 border border-amber-500/30 "
                      : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05] border border-transparent"
                  }`}
                >
                  <span className="font-mono">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="truncate flex-1">
                    {isEn ? item.labelEn : item.label}
                  </span>
                  {showUpdateDot && (
                    <span
                      aria-hidden="true"
                      className={`w-2 h-2 rounded-full shrink-0 ${store.updateEnv?.lastInstall?.error ? "bg-rose-400" : store.downloadedUpdate ? "bg-emerald-400" : "bg-[var(--pv-accent)]"}`}
                    />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="p-3 border-t border-white/[0.06]">
            <button
              type="button"
              onClick={() => void handleResetAll()}
              onMouseLeave={() => setConfirmReset(false)}
              className={`w-full flex items-center justify-center gap-1.5 px-3 py-2 text-[11px] font-medium border transition ${
                confirmReset
                  ? "bg-rose-500/20 text-rose-200 border-rose-500/40"
                  : "bg-white/[0.03] hover:bg-white/[0.07] text-zinc-400 hover:text-zinc-200 border-white/[0.06]"
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {confirmReset
                ? l("再次点击确认重置", "Click again to confirm")
                : l("恢复默认设置", "Reset Defaults")}
            </button>
          </div>
        </aside>

        {/* Right Detail Panel */}
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="oa-pref-head">
            <h2>
              {searchQuery.trim()
                ? l(`搜索结果 / ${searchResults.length}`, `Results / ${searchResults.length}`)
                : isEn
                  ? activeNav.labelEn
                  : activeNav.label}
            </h2>
            {!searchQuery.trim() && activeTab === "appearance" && (
              <div role="group" aria-label={l("浏览与外观分组", "Appearance sections")}>
                {(
                  [
                    ["interface", l("界面与配色", "Interface & Colors")],
                    ["cover", l("欢迎页", "Welcome")],
                    ["gallery", l("画廊与启动", "Gallery & Startup")],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    aria-pressed={id === appearancePage}
                    onClick={() => setAppearancePage(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => store.setSettingsModalOpen(false)}
              className="p-1.5 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] transition shrink-0"
              title={l("关闭设置 (Esc)", "Close settings (Esc)")}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Scrollable Body */}
          <div
            key={
              searchQuery.trim()
                ? "search"
                : activeTab === "appearance"
                  ? appearancePage
                  : activeTab
            }
            className="pv-tab-in flex-1 overflow-y-auto px-6 py-5 space-y-4 text-xs"
          >
            {searchQuery.trim() ? (
              searchResults.length === 0 ? (
                <div className="bg-white/[0.03] border border-white/[0.08] p-10 text-center text-zinc-400">
                  {l(
                    `没有找到与「${searchQuery.trim()}」相关的设置项`,
                    `No settings matched "${searchQuery.trim()}"`,
                  )}
                </div>
              ) : (
                <div className="bg-white/[0.032] border border-white/[0.085] divide-y divide-white/[0.06] overflow-hidden">
                  {searchResults.map((item) => {
                    const navItem = NAV_ITEMS.find((n) => n.id === item.tab);
                    const tabLabel = navItem
                      ? isEn
                        ? navItem.labelEn
                        : navItem.label
                      : "";
                    const RowIcon = item.icon;
                    return (
                      <button
                        key={`${item.tab}-${item.title}`}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.tab);
                          if (item.tab === "appearance")
                            setAppearancePage(item.page ?? "interface");
                          setSearchQuery("");
                        }}
                        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.045] transition"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-7 h-7 bg-white/[0.04] border border-white/[0.07] text-amber-300 flex items-center justify-center shrink-0">
                            <RowIcon className="w-3.5 h-3.5" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-medium text-zinc-100">
                              {isEn ? item.titleEn : item.title}
                            </div>
                            <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
                              {isEn ? item.descEn : item.desc}
                            </div>
                          </div>
                        </div>
                        <span className="px-2 py-0.5 bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10.5px] shrink-0">
                          {tabLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )
            ) : (
              <>
                {/* TAB 1: 浏览与外观 */}
                {activeTab === "appearance" && appearancePage === "cover" && (
                  <ArchiveSettings />
                )}
                {activeTab === "appearance" &&
                  appearancePage === "interface" && (
                    <div className="oa-interface">
                      <header>
                        <h3>
                          {s.uiLanguage === "en" ? "Surface" : "工作区底色"}
                        </h3>
                        <PaletteActions />
                      </header>
                      <div className="oa-tones">
                        {(
                          [
                            {
                              id: "system" as SurfaceTone,
                              name: s.uiLanguage === "en" ? "System" : "跟随系统",
                              sub:
                                s.uiLanguage === "en"
                                  ? "Follow Windows theme (Paper in light, Graphite in dark)"
                                  : "跟随 Windows 系统浅色（相纸白）与深色（石墨灰）自动切换",
                              swatch:
                                "linear-gradient(135deg, #EAE9E2 0%, #EAE9E2 50%, #14161C 50%, #14161C 100%)",
                              checkFg: "#181B1B",
                              isSystem: true,
                            },
                            {
                              id: "paper" as SurfaceTone,
                              name: l("相纸白", "Paper"),
                              sub: "Optical Archive",
                              swatch: "#EAE9E2",
                            },
                            {
                              id: "graphite" as SurfaceTone,
                              name: l("石墨灰", "Graphite"),
                              sub: l("暗房深灰", "Darkroom Gray"),
                              swatch: "#14161C",
                            },
                            {
                              id: "studio" as SurfaceTone,
                              name: l("中灰影棚", "Studio"),
                              sub: l("偏亮灰底", "Neutral Gray"),
                              swatch: "#1E2128",
                            },
                            {
                              id: "midnight" as SurfaceTone,
                              name: l("午夜深蓝", "Midnight"),
                              sub: l("冷调暗房", "Cool Navy"),
                              swatch: "#10141F",
                            },
                            {
                              id: "oled" as SurfaceTone,
                              name: l("纯黑", "OLED"),
                              sub: l("极暗背景", "Pure Black"),
                              swatch: "#0B0C0F",
                            },
                            {
                              id: "light" as SurfaceTone,
                              name: l("浅色画廊", "Light"),
                              sub: l("日间高亮", "Daylight"),
                              swatch: "#F4F5F7",
                            },
                          ] as readonly {
                            id: SurfaceTone;
                            name: string;
                            sub: string;
                            swatch: string;
                            checkFg?: string;
                            isSystem?: boolean;
                          }[]
                        ).map((tone) => {
                          const active = s.surfaceTone === tone.id;
                          return (
                            <button
                              key={tone.id}
                              type="button"
                              title={tone.sub}
                              aria-pressed={active}
                              onClick={() =>
                                void store.updateSettings({
                                  surfaceTone: tone.id,
                                })
                              }
                            >
                              <span
                                style={{
                                  background: tone.swatch,
                                  color:
                                    tone.checkFg ??
                                    getContrastingForeground(tone.swatch).fg,
                                }}
                              >
                                {active ? (
                                  tone.isSystem ? (
                                    <b className="w-6 h-6 rounded-full bg-white/90 text-[#181B1B] inline-flex items-center justify-center shadow-sm">
                                      <Check size={14} strokeWidth={3} />
                                    </b>
                                  ) : (
                                    <Check size={17} strokeWidth={3} />
                                  )
                                ) : tone.isSystem ? (
                                  <b className="w-6 h-6 rounded-full bg-white/80 text-[#181B1B] inline-flex items-center justify-center">
                                    <Monitor size={13} strokeWidth={2.2} />
                                  </b>
                                ) : null}
                              </span>
                              {tone.name}
                            </button>
                          );
                        })}
                      </div>

                      <header>
                        <h3>
                          {s.uiLanguage === "en" ? "Accent" : "强调色"}{" "}
                          <small>{activeAccentHex}</small>
                        </h3>
                        <button
                          type="button"
                          onClick={() => void handleSelectSystemAccent()}
                          disabled={refreshingSystemAccent}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 border text-[11px] font-medium transition ${
                            s.accentTheme === "system"
                              ? "bg-amber-500/18 border-amber-400/60 text-amber-300"
                              : "bg-[var(--pv-input)] border-white/[0.08] text-zinc-300 hover:border-white/[0.2]"
                          }`}
                          aria-pressed={s.accentTheme === "system"}
                          title={l(
                            "同步 Windows 个性化主题强调色（切回窗口自动刷新）",
                            "Sync Windows accent color (auto-refreshes when window regains focus)",
                          )}
                        >
                          <Monitor className="w-3.5 h-3.5" />
                          <span>{l("跟随 Windows", "Follow Windows")}</span>
                          {store.systemAccentColor && (
                            <span
                              className="w-3 h-3 rounded-full border border-white/25"
                              style={{
                                backgroundColor: store.systemAccentColor,
                              }}
                            />
                          )}
                          {refreshingSystemAccent && (
                            <RefreshCw className="w-3 h-3 animate-spin" />
                          )}
                        </button>
                      </header>
                      <div className="oa-accents">
                        {ACCENT_PRESETS.map((preset) => {
                          const active = s.accentTheme === preset.id;
                          const contrast = getContrastingForeground(preset.hex);
                          const accentEn: Record<string, string> = {
                            signal: "Signal Green",
                            amber: "Amber Gold",
                            lime: "Electric Lime",
                            sony: "Sony Orange",
                            nikon: "Nikon Yellow",
                            cyan: "Glacier Cyan",
                            cobalt: "Film Cobalt",
                            rose: "Leica Red",
                            violet: "Twilight Violet",
                            silver: "Silver Gray",
                          };
                          const presetName = isEn ? accentEn[preset.id] ?? preset.name : preset.name;
                          return (
                            <button
                              key={preset.id}
                              title={`${presetName} / ${preset.hex}`}
                              aria-label={presetName}
                              aria-pressed={active}
                              onClick={() =>
                                void store.updateSettings({
                                  accentTheme: preset.id,
                                })
                              }
                              style={{
                                backgroundColor: preset.hex,
                                color: contrast.fg,
                              }}
                            >
                              {active && <Check size={16} strokeWidth={3} />}
                            </button>
                          );
                        })}
                      </div>

                      <div
                        className="oa-custom-accent"
                        data-active={s.accentTheme === "custom"}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <label
                            className="relative w-7 h-7 shrink-0 border border-white/20 overflow-hidden cursor-pointer shadow-inner flex items-center justify-center"
                            style={{
                              backgroundColor:
                                normalizeHexColor(hexDraft) ??
                                s.customAccentColor,
                            }}
                            title={l("打开调色盘自由选色", "Pick custom color")}
                          >
                            <input
                              type="color"
                              value={
                                normalizeHexColor(hexDraft) ??
                                s.customAccentColor
                              }
                              onChange={(e) =>
                                handleColorPickerInput(e.target.value)
                              }
                              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                              aria-label={l("自定义强调色取色器", "Custom accent color picker")}
                            />
                            <Pipette
                              className="w-3.5 h-3.5 pointer-events-none drop-shadow"
                              style={{
                                color: getContrastingForeground(
                                  normalizeHexColor(hexDraft) ??
                                    s.customAccentColor,
                                ).fg,
                              }}
                            />
                          </label>
                          <SettingHelpTip
                            text={l(
                              "点击色块自由取色，或在右侧直接输入 HEX 色值",
                              "Click the swatch to pick a color or enter a HEX value on the right",
                            )}
                            className="inline-flex items-center gap-1.5 min-w-0"
                          >
                            <div className="text-[11.5px] font-medium text-zinc-100">
                              {l("自定义颜色", "Custom Color")}
                            </div>
                          </SettingHelpTip>
                        </div>

                        <input
                          type="text"
                          data-settings-inline-input="true"
                          value={hexDraft}
                          onChange={(e) => {
                            setHexDraft(e.target.value);
                            setHexInvalid(false);
                          }}
                          onBlur={commitHexDraft}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commitHexDraft();
                              e.currentTarget.blur();
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              e.stopPropagation();
                              setHexDraft(s.customAccentColor);
                              setHexInvalid(false);
                              e.currentTarget.blur();
                            }
                          }}
                          placeholder="#38BDF8"
                          maxLength={7}
                          className={`w-24 px-2 py-1 bg-[var(--pv-input)] border font-mono text-[11px] uppercase text-center text-zinc-100 focus:outline-none shrink-0 ${
                            hexInvalid
                              ? "border-rose-500/70 text-rose-300"
                              : "border-white/[0.12] focus:border-amber-400/70"
                          }`}
                          aria-label={l("自定义强调色 HEX 值", "Custom accent HEX color")}
                        />
                      </div>

                      <div className="oa-text-prefs">
                        <SettingRow icon={Languages} title={l("界面语言", "Interface Language")}>
                          <SegmentGroup<UiLanguage>
                            value={(s.uiLanguage ?? "zh-CN") as UiLanguage}
                            onChange={(uiLanguage) =>
                              void store.updateSettings({ uiLanguage })
                            }
                            options={[
                              { value: "zh-CN", label: "简体中文" },
                              { value: "en", label: "English" },
                            ]}
                          />
                        </SettingRow>

                        <SettingRow icon={Type} title={l("界面字体", "Interface Font")}>
                          <DarkSelect<UiFont>
                            value={s.uiFont}
                            onChange={(uiFont) =>
                              void store.updateSettings({ uiFont })
                            }
                            className="min-w-[180px]"
                            options={[
                              { value: "noto", label: l("思源黑体", "Noto Sans") },
                              { value: "harmony", label: l("鸿蒙 / MiSans", "HarmonyOS / MiSans") },
                              { value: "wenkai", label: l("霞鹜文楷", "LXGW WenKai") },
                              {
                                value: "system",
                                label: l("系统默认（微软雅黑）", "System Default"),
                              },
                            ]}
                          />
                        </SettingRow>

                        <SettingRow icon={ZoomIn} title={l("界面缩放", "UI Scale")}>
                          <SegmentGroup<number>
                            value={s.uiZoom}
                            onChange={(uiZoom) =>
                              void store.updateSettings({ uiZoom })
                            }
                            options={[
                              { value: 0.9, label: "90%" },
                              { value: 1.0, label: "100%" },
                              { value: 1.1, label: "110%" },
                              { value: 1.15, label: "115%" },
                              { value: 1.25, label: "125%" },
                            ]}
                          />
                        </SettingRow>
                      </div>
                    </div>
                  )}

                {activeTab === "appearance" && appearancePage === "gallery" && (
                  <>
                    <SettingsSection
                      icon={LayoutGrid}
                      title={l("画廊网格与排序", "Gallery Grid & Sort")}
                      subtitle={l(
                        "自定义缩略图裁切方式、日期分隔、卡片角标与默认列数",
                        "Configure thumbnail crop, date headers, card metadata, columns, and default sort",
                      )}
                    >
                      <SettingRow
                        icon={Image}
                        title={l("网格缩略图显示方式", "Thumbnail Fit")}
                        desc={l(
                          "竖图较多时建议切换为“完整比例”，避免头脚被 3:2 裁切",
                          "Use Fit Whole for vertical shots to avoid 3:2 edge cropping",
                        )}
                      >
                        <SegmentGroup<ThumbFit>
                          value={s.thumbFit}
                          onChange={(thumbFit) => void store.updateSettings({ thumbFit })}
                          options={[
                            { value: "cover", label: l("铺满 3:2", "Fill 3:2") },
                            { value: "contain", label: l("完整比例", "Fit Whole") },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={CalendarDays}
                        title={l("画廊按拍摄日期分组分隔", "Group Gallery by Shoot Date")}
                        desc={l(
                          "按时间排序时自动显示每日标题、张数、一键全选当天与右侧月份时间轴",
                          "Shows daily headers, frame counts, select-day button, and month scrubber when sorted by time",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.groupByDate}
                          onChange={(groupByDate) => void store.updateSettings({ groupByDate })}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Camera}
                        title={l("卡片底部显示拍摄参数", "Show EXIF on Cards")}
                        desc={l(
                          "在文件名下方显示焦段、光圈、快门（无 EXIF 时显示文件大小）",
                          "Displays focal length, aperture, and shutter below filename (falls back to file size)",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.showCardExif}
                          onChange={(showCardExif) => void store.updateSettings({ showCardExif })}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Tag}
                        title={l("卡片左上角显示格式角标", "Show Format Badge")}
                        desc={l(
                          "显示 RAW+JPG / RAW / JPG / VIDEO 合并格式标识",
                          "Displays RAW+JPG / RAW / JPG / VIDEO badge on top-left corner",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.showFormatBadge}
                          onChange={(showFormatBadge) =>
                            void store.updateSettings({ showFormatBadge })
                          }
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Grid3x3}
                        title={l("默认网格列数", "Default Grid Columns")}
                        desc={l(
                          "每次打开软件时的初始网格列数，修改后立即同步到当前图库",
                          "Initial column count on startup; syncs immediately to the active gallery",
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <input
                            type="range"
                            min={3}
                            max={9}
                            step={1}
                            value={s.defaultGridCols}
                            onChange={(e) =>
                              void store.updateSettings({
                                defaultGridCols: Number(e.target.value),
                              })
                            }
                            className="pro-slider w-24"
                          />
                          <EditableNumber
                            value={s.defaultGridCols}
                            min={3}
                            max={9}
                            step={1}
                            decimals={0}
                            suffix={l(" 列", " cols")}
                            onCommit={(defaultGridCols) =>
                              void store.updateSettings({ defaultGridCols })
                            }
                            className="min-w-[2.6rem] font-semibold text-amber-300"
                            inputClassName="w-11 text-xs"
                            title={l("点击直接输入默认网格列数（3–9）", "Click to enter column count (3–9)")}
                            ariaLabel={l("默认网格列数", "Default grid columns")}
                          />
                        </div>
                      </SettingRow>

                      <SettingRow
                        icon={ArrowUpDown}
                        title={l("默认排序方式", "Default Sort Order")}
                        desc={l(
                          "打开存储卡或目录后的默认排列顺序",
                          "Default sort order when opening a card or folder",
                        )}
                      >
                        <DarkSelect<SortMode>
                          value={s.defaultSortMode}
                          onChange={(defaultSortMode) =>
                            void store.updateSettings({ defaultSortMode })
                          }
                          className="min-w-[164px]"
                          options={[
                            { value: "timeDesc", label: l("拍摄时间 / 最新在前", "Date / Newest First") },
                            { value: "timeAsc", label: l("拍摄时间 / 最早在前", "Date / Oldest First") },
                            { value: "nameAsc", label: l("文件名 / A → Z", "Filename / A → Z") },
                            { value: "nameDesc", label: l("文件名 / Z → A", "Filename / Z → A") },
                            { value: "ratingDesc", label: l("星级评价 / 高分优先", "Rating / Highest First") },
                            { value: "sizeDesc", label: l("文件体积 / 大 → 小", "File Size / Largest First") },
                            { value: "sizeAsc", label: l("文件体积 / 小 → 大", "File Size / Smallest First") },
                          ]}
                        />
                      </SettingRow>
                    </SettingsSection>

                    <SettingsSection
                      icon={Zap}
                      title={l("动效与启动行为", "Motion & Startup")}
                      subtitle={l(
                        "配置界面过渡动效与打开软件时的自动进入策略",
                        "Configure UI transition animations and initial launch behavior",
                      )}
                    >
                      <SettingRow
                        icon={Sparkles}
                        title={l("界面过渡动效", "Interface Animations")}
                        desc={l(
                          "开启大图方向滑入、胶片带平滑追焦与浮层柔和过渡（极速连按时自动零延迟瞬切）",
                          "Smooth loupe slide, filmstrip tracking, and modal transitions (instant cut on rapid navigation)",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.enableAnimations}
                          onChange={(enableAnimations) =>
                            void store.updateSettings({ enableAnimations })
                          }
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Power}
                        title={l("启动软件时的默认行为", "On Startup")}
                        desc={l(
                          "插卡即拍用户推荐开启“自动进相机卡”（支持索尼、尼康及自定义品牌配置）",
                          "Auto-open Camera Card supports Sony, Nikon, and custom TOML camera profiles",
                        )}
                      >
                        <SegmentGroup<StartupBehavior>
                          value={s.startupBehavior}
                          onChange={(startupBehavior) =>
                            void store.updateSettings({ startupBehavior })
                          }
                          options={[
                            { value: "welcome", label: l("欢迎页", "Welcome") },
                            { value: "lastFolder", label: l("上次目录", "Last Folder") },
                            { value: "autoSonyCard", label: l("自动进相机卡", "Auto Camera Card") },
                          ]}
                        />
                      </SettingRow>
                    </SettingsSection>
                  </>
                )}

                {/* TAB 2: 选片与交互 (Split into 3 clear cards) */}
                {activeTab === "culling" && (
                  <>
                    <SettingsSection
                      icon={FastForward}
                      title={l("选片节奏与过滤", "Culling Flow & Filtering")}
                      subtitle={l(
                        "控制打旗、评星自动切图与淘汰照片的默认显示策略",
                        "Control auto-advance after flags/ratings and default visibility of rejected frames",
                      )}
                    >
                      <SettingRow
                        icon={FastForward}
                        title={l("标记入选 / 淘汰后自动切下一张", "Auto-advance after Pick / Reject")}
                        desc={l(
                          "单张浏览按 P（入选）或 X（淘汰）后自动前进，高速刷卡选片更流畅",
                          "Automatically advances to the next photo after pressing P (Pick) or X (Reject)",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.autoAdvanceOnFlag}
                          onChange={(autoAdvanceOnFlag) =>
                            void store.updateSettings({ autoAdvanceOnFlag })
                          }
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Star}
                        title={l("数字键 1–5 评星后自动切下一张", "Auto-advance after 1–5 Star Rating")}
                        desc={l(
                          "按 1–5 给单张照片打星后自动跳到下一张（按 0 清除星级时不跳）",
                          "Advances after rating 1–5 stars (clearing rating with 0 stays on frame)",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.autoAdvanceOnRate}
                          onChange={(autoAdvanceOnRate) =>
                            void store.updateSettings({ autoAdvanceOnRate })
                          }
                        />
                      </SettingRow>

                      <SettingRow
                        icon={EyeOff}
                        title={l("打开目录时默认隐藏淘汰片", "Hide Rejected Photos by Default")}
                        desc={l(
                          "进入相册后自动过滤掉已标 X 的淘汰照片，减少选片视觉干扰",
                          "Automatically filters out X-rejected frames when opening a folder",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.defaultHideRejected}
                          onChange={(defaultHideRejected) =>
                            void store.updateSettings({ defaultHideRejected })
                          }
                        />
                      </SettingRow>
                    </SettingsSection>

                    <SettingsSection
                      icon={Focus}
                      title={l("大图浏览与峰值对焦", "Loupe & Focus Peaking")}
                      subtitle={l(
                        "自定义鼠标滚轮动作、双击查对焦倍率与峰值轮廓高亮色",
                        "Customize wheel behavior, quick zoom scale, and focus peaking highlight color",
                      )}
                    >
                      <SettingRow
                        icon={MousePointerClick}
                        title={l("大图视图鼠标滚轮行为", "Loupe Mouse Wheel Action")}
                        desc={l(
                          "设为“滚轮翻页”时，未放大状态下滚动滚轮切图，按住 Ctrl+滚轮缩放",
                          "In Navigate mode, scroll switches frames when fit-to-screen and Ctrl+Scroll zooms",
                        )}
                      >
                        <SegmentGroup<LoupeWheelAction>
                          value={s.loupeWheelAction}
                          onChange={(loupeWheelAction) =>
                            void store.updateSettings({ loupeWheelAction })
                          }
                          options={[
                            { value: "zoom", label: l("滚轮缩放", "Zoom") },
                            { value: "navigate", label: l("滚轮翻页", "Navigate") },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Maximize2}
                        title={l("查对焦快捷放大倍率（Z 键 / 双击）", "Quick Focus Zoom Scale (Z / Double-click)")}
                        desc={l(
                          "大图视图按 Z 或双击画面时一键放大的目标倍率",
                          "Target magnification when pressing Z or double-clicking in Loupe view",
                        )}
                      >
                        <SegmentGroup<number>
                          value={s.loupeZoomScale}
                          onChange={(loupeZoomScale) =>
                            void store.updateSettings({ loupeZoomScale })
                          }
                          options={[
                            { value: 1.5, label: "150%" },
                            { value: 2.0, label: "200%" },
                            { value: 2.2, label: "220%" },
                            { value: 3.0, label: "300%" },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Focus}
                        title={l("峰值对焦轮廓颜色（A 键）", "Focus Peaking Color (A)")}
                        desc={l(
                          "拍摄草地/树林时可切换为徕卡红或监视青，提高查对焦辨识度",
                          "Switch to Red or Cyan on green foliage for higher edge contrast",
                        )}
                      >
                        <div className="inline-flex items-center gap-1.5 p-1 bg-[var(--pv-input)] border border-white/[0.08]">
                          {FOCUS_PEAKING_OPTIONS.map((opt) => {
                            const active = s.focusPeakingColor === opt.id;
                            const peakingEn: Record<string, string> = {
                              lime: "Lime",
                              red: "Red",
                              cyan: "Cyan",
                              yellow: "Yellow",
                            };
                            const optLabel = isEn ? peakingEn[opt.id] ?? opt.name : opt.name;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() =>
                                  void store.updateSettings({
                                    focusPeakingColor: opt.id as FocusPeakingColor,
                                  })
                                }
                                className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium transition ${
                                  active
                                    ? "bg-white/[0.14] text-zinc-100"
                                    : "text-zinc-400 hover:text-zinc-200"
                                }`}
                                title={l(`峰值颜色：${opt.name}`, `Peaking color: ${optLabel}`)}
                              >
                                <span
                                  className="w-2.5 h-2.5 rounded-full border border-black/40"
                                  style={{ backgroundColor: opt.hex }}
                                />
                                <span>{optLabel}</span>
                              </button>
                            );
                          })}
                        </div>
                      </SettingRow>
                    </SettingsSection>

                    <SettingsSection
                      icon={PanelRight}
                      title={l("工作区面板与并排对比", "Panels & Side-by-Side Compare")}
                      subtitle={l(
                        "设置侧边参数栏、底栏 EXIF 简栏、胶片带与对比同步默认状态",
                        "Default state for inspector sidebar, EXIF strip, filmstrip, and compare sync",
                      )}
                    >
                      <SettingRow
                        icon={PanelRight}
                        title={l("大图和对比默认展开右侧参数栏", "Show Inspector Panel by Default")}
                        desc={l(
                          "看图时常驻显示直方图、镜头参数与暗房调色滑块（随时可用 I 键切换）",
                          "Shows histogram, EXIF, and darkroom sliders in Loupe and Compare (toggle with I)",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.defaultInspectorOpen}
                          onChange={(defaultInspectorOpen) =>
                            void store.updateSettings({ defaultInspectorOpen })
                          }
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Camera}
                        title={l("大图底部控制栏显示 EXIF 拍摄参数", "Show EXIF Strip in Loupe Bar")}
                        desc={l(
                          "在大图底栏文件名旁显示焦段、光圈、快门与 ISO 简栏",
                          "Shows focal length, aperture, shutter, and ISO next to the filename in Loupe",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.showLoupeExifBar}
                          onChange={(showLoupeExifBar) =>
                            void store.updateSettings({ showLoupeExifBar })
                          }
                        />
                      </SettingRow>

                      <SettingRow
                        icon={PanelBottom}
                        title={l("大图视图默认展开底部胶片带", "Show Bottom Filmstrip by Default")}
                        desc={l(
                          "关闭可获得更大的纯画面显示空间，随时可在右下角胶片按钮切换",
                          "Hide for maximum canvas height; toggle anytime from the bottom-right button",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.defaultFilmstripOpen}
                          onChange={(defaultFilmstripOpen) =>
                            void store.updateSettings({ defaultFilmstripOpen })
                          }
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Columns2}
                        title={l("并排对比默认开启同步缩放与平移", "Sync Zoom & Pan in Compare")}
                        desc={l(
                          "连拍挑最清晰的一张时，放大一张图其他对比图同步联动查眼部对焦",
                          "Locks zoom and pan across compared frames to check sharpness side by side",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.defaultCompareSync}
                          onChange={(defaultCompareSync) =>
                            void store.updateSettings({ defaultCompareSync })
                          }
                        />
                      </SettingRow>
                    </SettingsSection>
                  </>
                )}

                {/* TAB 3: 复制与工坊 */}
                {activeTab === "transfer" && (
                  <>
                    <SettingsSection
                      icon={Send}
                      title={l("快速复制与发图", "Quick Copy & Share")}
                      subtitle={l(
                        "控制 Ctrl+C 复制与拖出文件到微信 / QQ / 聊天窗口的格式与体积",
                        "Controls output format and size when copying (Ctrl+C) or dragging photos out to chat apps",
                      )}
                    >
                      <SettingRow
                        icon={Copy}
                        title={l("Ctrl+C 复制 / 拖出默认格式", "Default Copy / Drag Format")}
                        desc={l(
                          "修改后立即同步顶部工具栏，日常发微信/QQ 推荐“JPG 发图”",
                          "Syncs to toolbar immediately; JPG Share is recommended for messaging apps",
                        )}
                      >
                        <SegmentGroup<TransferFormat>
                          value={s.defaultTransferFormat}
                          onChange={(defaultTransferFormat) =>
                            void store.updateSettings({ defaultTransferFormat })
                          }
                          options={[
                            { value: "jpgPreferred", label: l("JPG 发图", "JPG Share") },
                            { value: "rawAndJpg", label: "RAW+JPG" },
                            { value: "rawOnly", label: l("仅 RAW", "RAW Only") },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={FileImage}
                        title={l("发图 / 调色直出 JPEG 画质", "Quick Share JPEG Quality")}
                        desc={l(
                          "对纯 RAW 转 JPG、或应用了裁剪/曝光调整的照片发图时生效",
                          "Applied when sharing RAW-only frames or photos with crop / exposure edits",
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <input
                            type="range"
                            min={80}
                            max={100}
                            step={1}
                            value={s.shareJpegQuality}
                            onChange={(e) =>
                              void store.updateSettings({
                                shareJpegQuality: Number(e.target.value),
                              })
                            }
                            className="pro-slider w-28"
                          />
                          <EditableNumber
                            value={s.shareJpegQuality}
                            min={80}
                            max={100}
                            step={1}
                            decimals={0}
                            suffix="%"
                            onCommit={(shareJpegQuality) =>
                              void store.updateSettings({ shareJpegQuality })
                            }
                            className="min-w-[2.75rem] font-semibold text-amber-300"
                            inputClassName="w-12 text-xs"
                            title={l("点击直接输入发图 JPEG 画质（80–100%）", "Click to enter JPEG quality (80–100%)")}
                            ariaLabel={l("发图 JPEG 画质百分比", "Share JPEG quality")}
                          />
                        </div>
                      </SettingRow>

                      <SettingRow
                        icon={Maximize2}
                        title={l("发图最大长边尺寸", "Quick Share Max Long Edge")}
                        desc={l(
                          "限制长边可大幅减小发图体积，微信发原图更顺畅（原片文件本身不受影响）",
                          "Reduces share file size without modifying original files",
                        )}
                      >
                        <SegmentGroup<number>
                          value={s.shareMaxLongEdge ?? 0}
                          onChange={(val) =>
                            void store.updateSettings({
                              shareMaxLongEdge: val === 0 ? null : val,
                            })
                          }
                          options={[
                            { value: 0, label: l("原分辨率", "Original") },
                            { value: 4000, label: "4000px" },
                            { value: 2560, label: "2560px" },
                            { value: 1920, label: "1920px" },
                          ]}
                        />
                      </SettingRow>
                    </SettingsSection>

                    <SettingsSection
                      icon={Sparkles}
                      title={l("EXIF 参数相框默认输出", "EXIF Frame Output Defaults")}
                      subtitle={l(
                        "设定单张照片加 EXIF 参数相框发图时的默认保存格式、画质与目录",
                        "Default format, quality, size, and destination for EXIF frame exports",
                      )}
                      bodyClassName="px-4 py-1"
                    >
                      <SettingRow
                        icon={Layers}
                        title={l("默认输出格式", "Default Format")}
                        desc={l(
                          "支持高画质 JPG（自动回写相机 EXIF）、无损 PNG 与 WebP",
                          "Supports high-quality JPG (preserves EXIF), lossless PNG, and WebP",
                        )}
                      >
                        <SegmentGroup<ExifFrameFormat>
                          value={s.frameDefaultFormat}
                          onChange={(frameDefaultFormat) =>
                            void store.updateSettings({ frameDefaultFormat })
                          }
                          options={[
                            { value: "jpg", label: "JPG" },
                            { value: "png", label: "PNG" },
                            { value: "webp", label: "WebP" },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={FileImage}
                        title={l("默认 JPG 输出画质", "Default JPG Quality")}
                        desc={l(
                          "相框选择 JPG 格式时的初始画质（支持点击右侧数字直接输入）",
                          "Initial JPG quality for EXIF frames (click percentage to type directly)",
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <input
                            type="range"
                            min={60}
                            max={100}
                            step={1}
                            value={s.frameDefaultQuality}
                            onChange={(e) =>
                              void store.updateSettings({
                                frameDefaultQuality: Number(e.target.value),
                              })
                            }
                            className="pro-slider w-28"
                          />
                          <EditableNumber
                            value={s.frameDefaultQuality}
                            min={60}
                            max={100}
                            step={1}
                            decimals={0}
                            suffix="%"
                            onCommit={(frameDefaultQuality) =>
                              void store.updateSettings({ frameDefaultQuality })
                            }
                            className="min-w-[2.75rem] font-semibold text-amber-300"
                            inputClassName="w-12 text-xs"
                            title={l("点击直接输入相框默认 JPG 画质（60–100%）", "Click to enter JPG quality (60–100%)")}
                            ariaLabel={l("相框默认 JPG 画质", "Frame default JPG quality")}
                          />
                        </div>
                      </SettingRow>

                      <SettingRow
                        icon={Maximize2}
                        title={l("默认最大输出长边", "Default Max Long Edge")}
                        desc={l(
                          "高清存档可选“原尺寸”，快速发微信或朋友圈推荐 4000px 或 2560px",
                          "Use Original for archival output, or 4000px / 2560px for quick social sharing",
                        )}
                      >
                        <SegmentGroup<number>
                          value={s.frameDefaultMaxLongEdge ?? 0}
                          onChange={(val) =>
                            void store.updateSettings({
                              frameDefaultMaxLongEdge: val === 0 ? null : val,
                            })
                          }
                          options={[
                            { value: 0, label: l("原尺寸", "Original") },
                            { value: 4000, label: "4000px" },
                            { value: 2560, label: "2560px" },
                          ]}
                        />
                      </SettingRow>

                      <div className="py-3 space-y-2">
                        <div className="flex items-start gap-3">
                          <span className="mt-0.5 w-7 h-7 bg-white/[0.04] border border-white/[0.07] text-zinc-400 flex items-center justify-center shrink-0">
                            <FolderOpen className="w-3.5 h-3.5" />
                          </span>
                          <div className="flex-1 min-w-0">
                            <SettingHelpTip
                              text={l(
                                "绝不写入存储卡；留空时自动保存在默认归档目录或软件数据目录下",
                                "Never writes to memory cards; when empty, saves under default archive or app data folder",
                              )}
                              className="inline-flex items-center gap-1.5"
                            >
                              <div className="text-[12.5px] font-medium text-zinc-100">
                                {l("EXIF 相框默认保存目录", "Default EXIF Frame Folder")}
                              </div>
                            </SettingHelpTip>
                            <div className="flex gap-2 mt-2">
                              <input
                                type="text"
                                value={s.frameOutputDir}
                                onChange={(e) => {
                                  void store.updateSettings({ frameOutputDir: e.target.value });
                                  void store.refreshFrameOutputDir();
                                }}
                                placeholder={
                                  store.frameOutputDirResolved
                                    ? l(`默认：${store.frameOutputDirResolved}`, `Default: ${store.frameOutputDirResolved}`)
                                    : l("未设置（自动使用本地相框目录）", "Not set (uses local frames folder)")
                                }
                                className="flex-1 px-3 py-1.5 bg-[var(--pv-input)] border border-white/[0.1] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/50"
                              />
                              <button
                                type="button"
                                onClick={() => void pickFrameOutputDir()}
                                className="px-3 py-1.5 bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 shrink-0 transition"
                              >
                                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                                {l("浏览", "Browse")}
                              </button>
                              {s.frameOutputDir && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void store.updateSettings({ frameOutputDir: "" });
                                    void store.refreshFrameOutputDir();
                                  }}
                                  className="px-2.5 py-1.5 bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-200 transition"
                                  title={l("恢复默认目录", "Reset to default")}
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                            {isOnCDrive(s.frameOutputDir) && (
                              <div className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-300">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                {l(
                                  "当前指向 C 盘，建议改用非系统盘保存相框导出图片",
                                  "Currently points to C: drive; consider using a secondary drive",
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </SettingsSection>

                    <SettingsSection
                      icon={Archive}
                      title={l("批量归档规则", "Batch Archive Defaults")}
                      subtitle={l(
                        "打开批量导出窗口时预填的根目录、文件组合、XMP 边车与分日目录结构",
                        "Pre-filled root directory, file pairing, XMP sidecar, and folder layout for Batch Export",
                      )}
                      bodyClassName="px-4 py-1"
                    >
                      <div className="py-3 border-b border-white/[0.055]">
                        <div className="flex items-start gap-3">
                          <span className="mt-0.5 w-7 h-7 bg-white/[0.04] border border-white/[0.07] text-zinc-400 flex items-center justify-center shrink-0">
                            <FolderOpen className="w-3.5 h-3.5" />
                          </span>
                          <div className="flex-1 min-w-0">
                            <SettingHelpTip
                              text={l(
                                "建议选择 D 盘或高速外接素材盘，打开导出弹窗时自动填入",
                                "Pre-filled in the Batch Export modal; a fast secondary drive is recommended",
                              )}
                              className="inline-flex items-center gap-1.5"
                            >
                              <div className="text-[12.5px] font-medium text-zinc-100">
                                {l("默认批量归档根目录", "Default Archive Root Folder")}
                              </div>
                            </SettingHelpTip>
                            <div className="flex gap-2 mt-2">
                              <input
                                type="text"
                                value={s.defaultExportDir}
                                onChange={(e) =>
                                  void store.updateSettings({ defaultExportDir: e.target.value })
                                }
                                placeholder={l("未设置（批量归档时手动选择）", "Not set (choose during export)")}
                                className="flex-1 px-3 py-1.5 bg-[var(--pv-input)] border border-white/[0.1] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/50"
                              />
                              <button
                                type="button"
                                onClick={() => void pickExportDir()}
                                className="px-3 py-1.5 bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 shrink-0 transition"
                              >
                                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                                {l("浏览", "Browse")}
                              </button>
                              {s.defaultExportDir && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void store.updateSettings({ defaultExportDir: "" })
                                  }
                                  className="px-2.5 py-1.5 bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-200 transition"
                                  title={l("清空默认目录", "Clear folder")}
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>

                      <SettingRow
                        icon={Archive}
                        title={l("批量归档默认导出模式", "Default Export Pairing")}
                        desc={l(
                          "打开批量导出弹窗时自动选中的文件组合方式",
                          "File combination pre-selected when opening Batch Export",
                        )}
                      >
                        <DarkSelect<ExportMode>
                          value={s.defaultExportMode}
                          onChange={(defaultExportMode) =>
                            void store.updateSettings({ defaultExportMode })
                          }
                          className="min-w-[180px]"
                          options={[
                            { value: "rawAndJpg", label: l("RAW + JPG 原片备份", "RAW + JPG Originals") },
                            { value: "rawOnly", label: l("仅导出 RAW 原片", "RAW Only") },
                            { value: "jpgOnly", label: l("仅导出机内 JPG", "Camera JPG Only") },
                            { value: "adjustedJpg", label: l("调色直出 JPG", "Adjusted JPG") },
                            { value: "rawAndAdjustedJpg", label: l("RAW + 调色直出 JPG", "RAW + Adjusted JPG") },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={FileJson}
                        title={l("批量归档默认生成 Lightroom XMP 边车", "Write Lightroom XMP Sidecars")}
                        desc={l(
                          "同步写入星级、标旗与曝光调色到 .xmp 文件，供 LR / ACR 直接识别",
                          "Writes ratings, flags, and exposure edits into .xmp files for Lightroom / ACR",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.defaultIncludeXmp}
                          onChange={(defaultIncludeXmp) =>
                            void store.updateSettings({ defaultIncludeXmp })
                          }
                        />
                      </SettingRow>

                      <SettingRow
                        icon={FolderTree}
                        title={l("默认归档目录结构", "Default Folder Structure")}
                        desc={l(
                          "按拍摄日期自动建文件夹，方便后期按天管理底片",
                          "Automatically organizes exported files into dated folders",
                        )}
                      >
                        <DarkSelect<FolderOrganization>
                          value={s.defaultExportOrg}
                          onChange={(defaultExportOrg) =>
                            void store.updateSettings({ defaultExportOrg })
                          }
                          className="min-w-[180px]"
                          options={[
                            { value: "byDateYmd", label: l("按日期 (2026-11-30)", "By Date (2026-11-30)") },
                            { value: "byYearAndDate", label: l("按年/日期 (2026/2026-11-30)", "Year / Date (2026/2026-11-30)") },
                            { value: "flat", label: l("平铺不建子目录", "Flat (No Subfolders)") },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={CheckCircle2}
                        title={l("批量归档默认跳过历史已导出照片", "Skip Previously Exported Files")}
                        desc={l(
                          "增量导卡时自动避免重复拷贝已经导过的旧素材",
                          "Skips files already recorded in export history during incremental imports",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.defaultSkipExported}
                          onChange={(defaultSkipExported) =>
                            void store.updateSettings({ defaultSkipExported })
                          }
                        />
                      </SettingRow>
                    </SettingsSection>
                  </>
                )}

                {/* TAB 4: 工具与 MCP */}
                {activeTab === "tools" && (
                  <>
                    <SettingsSection
                      icon={Wrench}
                      title={l("外部专业修图软件", "External Photo Editor")}
                      subtitle={l(
                        "支持 PhotoCraft / LightCraft / Lightroom / Photoshop / Capture One / DxO / Affinity，画廊支持多选一键送入",
                        "Supports PhotoCraft, Lightroom, Photoshop, Capture One, darktable, and Affinity; send multiple selected frames at once",
                      )}
                      headerRight={
                        <button
                          type="button"
                          disabled={scanningEditors}
                          onClick={() => void handleScanEditors()}
                          className="px-2.5 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 flex items-center gap-1.5 transition text-[11px] font-medium"
                        >
                          {scanningEditors ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ScanSearch className="w-3.5 h-3.5" />
                          )}
                          {l("一键扫描本机软件", "Scan Installed Apps")}
                        </button>
                      }
                      bodyClassName="p-4 space-y-3"
                    >
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={s.externalEditorPath}
                          onChange={(e) =>
                            void store.updateSettings({ externalEditorPath: e.target.value })
                          }
                          placeholder={l(
                            "例如 C:\\Program Files\\PhotoCraft\\PhotoCraft.exe 或 Lightroom.exe",
                            "e.g. C:\\Program Files\\PhotoCraft\\PhotoCraft.exe or Lightroom.exe",
                          )}
                          className="flex-1 px-3 py-1.5 bg-[var(--pv-input)] border border-white/[0.1] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/50"
                        />
                        <button
                          type="button"
                          onClick={() => void pickEditor()}
                          className="px-3 py-1.5 bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 transition"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                          {l("选择", "Browse")}
                        </button>
                        {s.externalEditorPath && (
                          <button
                            type="button"
                            onClick={() => void store.updateSettings({ externalEditorPath: "" })}
                            className="px-2.5 py-1.5 bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-200 transition"
                            title={l("清除路径", "Clear path")}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {detectedEditors && detectedEditors.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {detectedEditors.map((ed) => {
                            const selected =
                              s.externalEditorPath.toLowerCase() === ed.path.toLowerCase();
                            return (
                              <button
                                key={ed.path}
                                type="button"
                                onClick={() => {
                                  void store.updateSettings({ externalEditorPath: ed.path });
                                  store.pushToast(l(`已选择 ${ed.name}`, `Selected ${ed.name}`), "success");
                                }}
                                title={ed.path}
                                className={`px-2.5 py-1 text-[11px] border flex items-center gap-1 transition ${
                                  selected
                                    ? "bg-amber-500 text-[var(--pv-accent-fg)] border-amber-400 font-semibold"
                                    : "bg-[var(--pv-input)] text-zinc-300 border-white/[0.1] hover:border-amber-400/50"
                                }`}
                              >
                                {selected && <Check className="w-3 h-3" />}
                                {ed.name}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <div className="pt-1 border-t border-white/[0.06]">
                        <SettingRow
                          icon={FileImage}
                          title={l("发送到外部修图软件的优先格式", "Preferred File Sent to Editor")}
                          desc={l(
                            "对 RAW+JPG 配对照片，决定点击“外部打开”时送入哪种文件",
                            "Chooses whether RAW or JPG is opened first for paired shots",
                          )}
                        >
                          <SegmentGroup<ExternalEditorPrefer>
                            value={s.externalEditorPrefer}
                            onChange={(externalEditorPrefer) =>
                              void store.updateSettings({ externalEditorPrefer })
                            }
                            options={[
                              { value: "raw", label: l("优先 RAW 原片", "Prefer RAW") },
                              { value: "jpg", label: l("优先机内 JPG", "Prefer JPG") },
                            ]}
                          />
                        </SettingRow>
                      </div>
                    </SettingsSection>

                    <SettingsSection
                      icon={Film}
                      title={l("FFmpeg 视频与 HIF 解码引擎", "FFmpeg Video & HIF Decoder")}
                      subtitle={l(
                        "提取相机 MP4/MOV 视频首帧与 10-bit HEIF (.HIF) 预览，留空自动检测 PATH",
                        "Extracts video thumbnails and 10-bit HEIF (.HIF) previews; leave empty to use system PATH",
                      )}
                      headerRight={
                        <button
                          type="button"
                          disabled={probingFfmpeg}
                          onClick={() => void handleReprobeFfmpeg()}
                          className="px-2.5 py-1.5 bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 transition text-[11px]"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${probingFfmpeg ? "animate-spin" : ""}`} />
                          {l("重新检测", "Re-check")}
                        </button>
                      }
                      bodyClassName="p-4 space-y-3"
                    >
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={s.ffmpegPath}
                          onChange={(e) =>
                            void store.updateSettings({ ffmpegPath: e.target.value })
                          }
                          placeholder={l(
                            "留空自动使用系统 PATH 中的 ffmpeg.exe",
                            "Leave empty to auto-detect ffmpeg.exe in PATH",
                          )}
                          className="flex-1 px-3 py-1.5 bg-[var(--pv-input)] border border-white/[0.1] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/50"
                        />
                        <button
                          type="button"
                          onClick={() => void pickFfmpeg()}
                          className="px-3 py-1.5 bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 transition"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                          {l("选择", "Browse")}
                        </button>
                        {s.ffmpegPath && (
                          <button
                            type="button"
                            onClick={() => void store.updateSettings({ ffmpegPath: "" })}
                            className="px-2.5 py-1.5 bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-200 transition"
                            title={l("恢复自动检测", "Use auto-detect")}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {ffmpegStatus && (
                        <div
                          className={`p-3 border flex items-start gap-2.5 ${
                            ffmpegStatus.available
                              ? "bg-emerald-500/[0.08] border-emerald-500/25"
                              : "bg-amber-500/[0.08] border-amber-500/30"
                          }`}
                        >
                          {ffmpegStatus.available ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0 space-y-0.5">
                            <div
                              className={`font-medium ${
                                ffmpegStatus.available ? "text-emerald-200" : "text-amber-200"
                              }`}
                            >
                              {ffmpegStatus.available
                                ? l("FFmpeg 已就绪", "FFmpeg is ready")
                                : l(
                                    "未检测到 FFmpeg（纯照片功能不受影响，视频封面与 HIF 需要它）",
                                    "FFmpeg not found (photos work normally; required for video & HIF thumbnails)",
                                  )}
                            </div>
                            {ffmpegStatus.available && (
                              <>
                                <div className="text-[10.5px] text-zinc-400 font-mono truncate">
                                  {l("路径：", "Path: ")}
                                  {ffmpegStatus.resolvedPath}
                                </div>
                                <div className="text-[10px] text-zinc-500 truncate">
                                  {ffmpegStatus.versionLine}
                                </div>
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </SettingsSection>

                    {/* Dedicated MCP & AI Assistant Integration Card */}
                    <SettingsSection
                      icon={Cpu}
                      title={l("MCP 只读摄影库联动", "Read-Only MCP Gallery Bridge")}
                      subtitle={l(
                        "让 Claude Desktop / Cursor / Antigravity / Codex 以纯只读方式查阅图库、EXIF 与当前选区，绝不改写原片；复制下方配置粘贴至客户端即可接入，也可配合 PhotoCraft MCP 送入精修。",
                        "Allows local AI clients (Claude, Cursor, Antigravity, Codex) read-only access to the gallery, EXIF, and active selection without modifying originals.",
                      )}
                      headerRight={
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 border text-[10.5px] font-medium ${
                            mcpStatus && !mcpStatus.binaryAvailable
                              ? "bg-amber-500/12 border-amber-500/35 text-amber-300"
                              : s.mcpGalleryEnabled
                                ? "bg-emerald-500/12 border-emerald-500/35 text-emerald-300"
                                : "bg-white/[0.05] border-white/[0.1] text-zinc-300"
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              mcpStatus && !mcpStatus.binaryAvailable
                                ? "bg-amber-400"
                                : s.mcpGalleryEnabled
                                  ? "bg-emerald-400"
                                  : "bg-zinc-400"
                            }`}
                          />
                          {mcpStatus && !mcpStatus.binaryAvailable
                            ? l("未找到 koma-mcp.exe", "koma-mcp.exe not found")
                            : s.mcpGalleryEnabled
                              ? l("画廊联动运行中", "Bridge Active")
                              : l("待开启画廊联动", "Bridge Off")}
                        </span>
                      }
                      bodyClassName="p-4 space-y-3.5"
                    >
                      <SettingRow
                        icon={Link2}
                        title={l("启用本机 MCP 画廊联动", "Enable Local MCP Bridge")}
                        desc={l(
                          "允许本机 AI 客户端通过受当前用户保护的命名管道以纯只读方式查阅当前目录、EXIF、预览图与画廊选区路径",
                          "Exposes active folder, EXIF, previews, and selection read-only over a user-scoped named pipe",
                        )}
                      >
                        <ToggleSwitch
                          checked={s.mcpGalleryEnabled}
                          onChange={(mcpGalleryEnabled) =>
                            void store.updateSettings({ mcpGalleryEnabled })
                          }
                        />
                      </SettingRow>

                      {/* Companion binary & security status strip */}
                      <div className="bg-[var(--pv-input)] border border-white/[0.07] p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-zinc-400">{l("伴生 MCP 服务程序", "Companion MCP Binary")}</span>
                          <span
                            className={
                              mcpStatus?.binaryAvailable
                                ? "text-emerald-300 font-medium"
                                : "text-amber-300 font-medium"
                            }
                          >
                            {mcpStatus?.binaryAvailable
                              ? l(`已就绪 / 内置 ${mcpStatus.toolsCount} 项工具`, `Ready / ${mcpStatus.toolsCount} tools`)
                              : l("请将 koma-mcp.exe 放在 koma.exe 同级目录", "Place koma-mcp.exe beside koma.exe")}
                          </span>
                        </div>
                        <div className="text-[10.5px] font-mono text-zinc-300 truncate bg-black/30 px-2 py-1 border border-white/[0.05]">
                          {mcpStatus?.binaryPath || l("检测中...", "Checking...")}
                        </div>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {(isEn
                            ? [
                                "Search & Filter",
                                "Read EXIF & Edits",
                                "640px Previews",
                                "Active Selection",
                                "Original Paths (PhotoCraft)",
                              ]
                            : [
                                "搜图与筛选",
                                "读 EXIF 与调色",
                                "640px 预览图",
                                "读当前画廊选区",
                                "返回原片路径（衔接 PhotoCraft）",
                              ]
                          ).map((cap) => (
                            <span
                              key={cap}
                              className="px-2 py-0.5 bg-white/[0.04] border border-white/[0.07] text-[10px] text-zinc-300"
                            >
                              {cap}
                            </span>
                          ))}
                        </div>
                      </div>

                      {/* Client JSON Config Generator */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <span className="text-[11.5px] font-medium text-zinc-200">
                              {l("客户端接入配置（JSON）", "Client Config (JSON)")}
                            </span>
                            <SegmentGroup<"gallery" | "directory">
                              compact
                              value={mcpConfigMode}
                              onChange={setMcpConfigMode}
                              options={[
                                { value: "gallery", label: l("画廊联动（推荐）", "Gallery Bridge") },
                                { value: "directory", label: l("指定目录模式", "Fixed Directory") },
                              ]}
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCopyMcpConfig()}
                            className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-[var(--pv-accent-fg)] font-semibold text-[11px] flex items-center gap-1.5 transition"
                          >
                            {copiedMcpJson ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedMcpJson
                              ? l("已复制 JSON", "Copied JSON")
                              : l("一键复制配置", "Copy Config")}
                          </button>
                        </div>

                        <pre className="p-3 bg-[var(--pv-input)] border border-white/[0.08] text-[10.5px] font-mono text-zinc-300 overflow-x-auto leading-relaxed select-all">
                          {mcpSnippetJson}
                        </pre>
                      </div>
                    </SettingsSection>
                  </>
                )}

                {/* TAB 5: 缓存与存储 */}
                {activeTab === "storage" && (
                  <>
                    {/* Live Storage Media & I/O Optimization Card */}
                    <SettingsSection
                      icon={Gauge}
                      title={l("磁盘介质与 I/O 优化", "Disk Media & I/O Profiles")}
                      subtitle={l(
                        "自动识别 NVMe/SATA SSD、CFexpress 高速卡、SD 卡与机械盘并匹配并发策略。内置 SSD 与 CFexpress 不会因拷贝了相机 DCIM 目录而被误限流；若 USB 移动固态盒被识别为机械盘，可在列表右侧切换为「高速固态」。",
                        "Detects NVMe/SATA SSD, CFexpress, SD cards, and HDDs to tune concurrency. Override any drive on the right if a USB enclosure hides its SSD flag.",
                      )}
                      headerRight={
                        <button
                          type="button"
                          disabled={loadingStorageProfiles}
                          onClick={() => void handleRefreshStorageProfiles()}
                          className="px-2.5 py-1.5 bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 transition text-[11px]"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${loadingStorageProfiles ? "animate-spin" : ""}`}
                          />
                          {l("重新检测", "Rescan")}
                        </button>
                      }
                      bodyClassName="p-4 space-y-2.5"
                    >
                      {loadingStorageProfiles && storageProfiles.length === 0 ? (
                        <div className="py-6 flex items-center justify-center gap-2 text-zinc-400 text-xs">
                          <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                          <span>{l("正在探测磁盘总线与寻道属性…", "Probing drive bus & media types…")}</span>
                        </div>
                      ) : storageProfiles.length === 0 ? (
                        <div className="py-5 text-center text-zinc-500 text-xs">
                          {l("未检测到可配置的本地或可移动磁盘", "No configurable local or removable drives detected")}
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {storageProfiles.map((vol) => {
                            const kind = hardwareKindMeta(vol.detectedKind, isEn);
                            const KindIcon = kind.icon;
                            return (
                              <div
                                key={vol.mountPath}
                                className="bg-[var(--pv-input)] border border-white/[0.075] px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span className="w-9 h-9 bg-white/[0.045] border border-white/[0.09] flex flex-col items-center justify-center shrink-0">
                                    <span className="text-[11.5px] font-bold font-mono text-zinc-100 leading-none">
                                      {vol.letter}
                                    </span>
                                    <span className="text-[8.5px] text-zinc-500 mt-0.5 uppercase">
                                      {vol.busType === "Unknown" ? vol.driveType : vol.busType}
                                    </span>
                                  </span>

                                  <div className="min-w-0 space-y-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-[12px] font-semibold text-zinc-100 truncate max-w-[160px]">
                                        {vol.label}
                                      </span>
                                      <span
                                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 border text-[10px] font-medium ${kind.badgeClass}`}
                                      >
                                        <KindIcon className="w-2.5 h-2.5" />
                                        {kind.label}
                                      </span>
                                      {(vol.cameraBrand || vol.isSonyCard) && (
                                        <span className="px-1.5 py-0.5 bg-amber-500/15 border border-amber-400/35 text-amber-300 text-[10px] font-medium">
                                          {vol.cameraBrand
                                            ? l(`${vol.cameraBrand.toUpperCase()} 卡保护`, `${vol.cameraBrand.toUpperCase()} Card Guard`)
                                            : l("相机卡保护", "Card Guard")}
                                        </span>
                                      )}
                                      {vol.overrideMode !== "auto" && (
                                        <span className="px-1.5 py-0.5 bg-white/[0.08] text-zinc-200 text-[10px]">
                                          {l("已手动覆写", "Override")}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10.5px] text-zinc-400 tabular-nums">
                                      {effectiveMediaSummary(
                                        vol.effectiveMedia,
                                        vol.readConcurrency,
                                        vol.exportStreams,
                                        isEn,
                                      )}
                                      {vol.totalBytes > 0 && (
                                        <span className="text-zinc-500">
                                          {" / "}
                                          {l("可用 ", "Free ")}
                                          {formatBytes(vol.freeBytes)} /{" "}
                                          {formatBytes(vol.totalBytes)}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                <SegmentGroup<StorageOverrideMode>
                                  compact
                                  value={vol.overrideMode}
                                  onChange={(mode) =>
                                    void handleVolumeOverrideChange(vol.mountPath, mode)
                                  }
                                  options={[
                                    { value: "auto", label: l("自动", "Auto") },
                                    { value: "fast", label: l("高速固态", "SSD") },
                                    { value: "constrained", label: l("存储卡", "Card") },
                                    { value: "mechanical", label: l("机械盘", "HDD") },
                                  ]}
                                />
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </SettingsSection>

                    {/* Clean Data & Cache Directories Card */}
                    <SettingsSection
                      icon={FolderOpen}
                      title={l("数据与缓存路径", "Data & Cache Directories")}
                      subtitle={l(
                        "便携版零 C 盘写入，数据库与缩略图缓存可独立指定高速非系统盘",
                        "Portable mode keeps all data beside the executable; cache can be relocated to any fast drive",
                      )}
                      accent={cacheRootIsC ? "warn" : "default"}
                      headerRight={
                        cacheRootIsC ? (
                          <span className="text-[11px] text-amber-300 flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            {l("当前缓存在 C 盘，可改到其他盘", "Cache is on C: drive")}
                          </span>
                        ) : undefined
                      }
                      bodyClassName="p-4 space-y-3"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <SettingHelpTip
                            text={l(
                              "存放本地 SQLite 数据库、影集记录与运行配置",
                              "Stores SQLite database, album index, and runtime preferences",
                            )}
                            className="inline-flex items-center gap-1.5"
                          >
                            <span className="text-[11.5px] text-zinc-300 font-medium">
                              {l("数据目录", "Data Directory")}
                            </span>
                          </SettingHelpTip>
                          {stats && (
                            <button
                              type="button"
                              onClick={() => void api.revealInExplorer(stats.dataRoot)}
                              className="text-[11px] text-amber-300 hover:text-amber-200 transition"
                            >
                              {l("在资源管理器中打开", "Open in Explorer")}
                            </button>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-300 break-all bg-black/25 border border-white/[0.06] px-2.5 py-1.5 font-mono">
                          {stats?.dataRoot || l("加载中...", "Loading...")}
                        </div>
                      </div>

                      <div className="space-y-1.5 pt-2.5 border-t border-white/[0.06]">
                        <div className="flex items-center justify-between">
                          <SettingHelpTip
                            text={l(
                              "存放缩略图、预览图与 RAW 解码缓存，可迁移到高速非系统盘",
                              "Stores thumbnail, preview, and RAW decode caches; safe to move to any fast SSD",
                            )}
                            className="inline-flex items-center gap-1.5"
                          >
                            <span className="text-[11.5px] text-zinc-300 font-medium">
                              {l("图片缓存目录", "Image Cache Directory")}
                            </span>
                          </SettingHelpTip>
                          {stats && (
                            <button
                              type="button"
                              onClick={() => void api.revealInExplorer(stats.cacheRoot)}
                              className="text-[11px] text-amber-300 hover:text-amber-200 transition"
                            >
                              {l("在资源管理器中打开", "Open in Explorer")}
                            </button>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <div className="flex-1 text-[11px] text-zinc-200 break-all bg-black/25 border border-white/[0.06] px-2.5 py-1.5 font-mono">
                            {stats?.cacheRoot || s.customCacheDir || l("默认目录", "Default Folder")}
                          </div>
                          <button
                            type="button"
                            onClick={() => void pickCustomCacheDir()}
                            className="px-2.5 py-1.5 bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1 shrink-0 transition"
                          >
                            <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                            {l("更改", "Change")}
                          </button>
                          {s.customCacheDir && (
                            <button
                              type="button"
                              onClick={() => {
                                void store.updateSettings({ customCacheDir: "" });
                                store.pushToast(l("已恢复默认缓存目录", "Restored default cache directory"), "success");
                              }}
                              className="px-2.5 py-1.5 bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-200 shrink-0 transition"
                              title={l("恢复默认目录", "Reset to default")}
                            >
                              {l("恢复默认", "Reset")}
                            </button>
                          )}
                        </div>
                      </div>
                    </SettingsSection>

                    {/* Stacked Bar + Per-Category Cleanup */}
                    <SettingsSection
                      icon={Database}
                      title={l("缓存占用与分类清理", "Cache Usage & Cleanup")}
                      subtitle={l(
                        "按类别查看与清理缩略图、预览图及分享导出缓存，不影响原始照片文件",
                        "Inspect and clear thumbnail, preview, and temporary share caches without touching originals",
                      )}
                      meta={`${stats?.totalFiles ?? 0} ${l("个文件", "files")} / ${formatBytes(totalImgBytes)}${
                        s.cacheLimitMb > 0
                          ? ` / ${l("上限", "Limit")} ${
                              s.cacheLimitMb >= 1024
                                ? `${(s.cacheLimitMb / 1024).toFixed(s.cacheLimitMb % 1024 === 0 ? 0 : 1)} GB`
                                : `${s.cacheLimitMb} MB`
                            }`
                          : l(" / 不限", " / Unlimited")
                      }`}
                      headerRight={
                        <button
                          type="button"
                          disabled={busyCategory !== null || totalImgBytes === 0}
                          onClick={() => void handleClearCategory("all")}
                          className="px-2.5 py-1.5 bg-white/[0.06] hover:bg-rose-500/20 disabled:opacity-40 text-zinc-200 hover:text-rose-200 border border-white/[0.08] hover:border-rose-500/30 flex items-center gap-1.5 transition text-[11px]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {l("全部清空", "Clear All")}
                        </button>
                      }
                      bodyClassName="p-4 space-y-3"
                    >
                      <div className="h-2.5 bg-white/[0.06] overflow-hidden flex">
                        {totalImgBytes > 0 ? (
                          cacheRows.map((row) => {
                            const pct = (row.bytes / totalImgBytes) * 100;
                            if (pct < 0.5) return null;
                            return (
                              <div
                                key={row.id}
                                className={`${row.barClass} h-full transition-all duration-300`}
                                style={{ width: `${pct}%` }}
                                title={`${row.label}: ${formatBytes(row.bytes)}`}
                              />
                            );
                          })
                        ) : (
                          <div className="w-full h-full bg-white/[0.04]" />
                        )}
                      </div>

                      <div className="divide-y divide-white/[0.055]">
                        {cacheRows.map((row) => (
                          <div
                            key={row.id}
                            className="py-2 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${row.dotClass}`} />
                              <SettingHelpTip
                                text={row.desc}
                                className="inline-flex items-center gap-1.5 min-w-0"
                              >
                                <span className="text-zinc-200 font-medium">{row.label}</span>
                              </SettingHelpTip>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              <span className="text-[11px] text-zinc-300 tabular-nums text-right">
                                {formatBytes(row.bytes)}
                                <span className="text-zinc-500 ml-1">({row.files})</span>
                              </span>
                              <button
                                type="button"
                                disabled={busyCategory !== null || row.files === 0}
                                onClick={() => void handleClearCategory(row.id)}
                                className="px-2 py-1 bg-white/[0.05] hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-35 text-zinc-300 text-[11px] transition"
                              >
                                {busyCategory === row.id ? l("清理中...", "Clearing...") : l("清空", "Clear")}
                              </button>
                            </div>
                          </div>
                        ))}

                        <div className="py-2 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-2.5 h-2.5 rounded-full shrink-0 bg-zinc-500" />
                            <SettingHelpTip
                              text={l(
                                "随程序存放在数据目录内（运行中不可删除）",
                                "WebView2 runtime profile stored inside the data directory (cannot be deleted while running)",
                              )}
                              className="inline-flex items-center gap-1.5 min-w-0"
                            >
                              <span className="text-zinc-300 font-medium">
                                {l("WebView2 数据", "WebView2 Runtime Data")}
                              </span>
                            </SettingHelpTip>
                          </div>
                          <span className="text-[11px] text-zinc-400 tabular-nums shrink-0">
                            {formatBytes(stats?.webview2Bytes ?? 0)}
                          </span>
                        </div>
                      </div>
                    </SettingsSection>

                    {/* Cache Limit & Database Maintenance */}
                    <SettingsSection
                      icon={SlidersHorizontal}
                      title={l("缓存上限与历史维护", "Quota & History Maintenance")}
                      subtitle={l(
                        "自动 LRU 淘汰策略与本地历史记录清理（不影响原始照片）",
                        "Automatic LRU cache pruning and local history cleanup (never touches original photos)",
                      )}
                    >
                      <SettingRow
                        icon={Database}
                        title={l("缓存容量上限", "Cache Size Limit")}
                        desc={l(
                          "超出后自动清理最久未用的缓存文件",
                          "Automatically evicts least-recently-used cache files when exceeded",
                        )}
                      >
                        <SegmentGroup<number>
                          value={s.cacheLimitMb}
                          onChange={(cacheLimitMb) =>
                            void store.updateSettings({ cacheLimitMb })
                          }
                          options={[
                            { value: 512, label: "512M" },
                            { value: 1024, label: "1G" },
                            { value: 2048, label: "2G" },
                            { value: 4096, label: "4G" },
                            { value: 8192, label: "8G" },
                            { value: 0, label: l("不限", "None") },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Scissors}
                        title={l("手动按上限裁剪缓存", "Trim Cache to Quota Now")}
                        desc={l(
                          "立即扫描并清理超出当前容量上限的最旧缓存文件",
                          "Immediately prunes oldest cache files above the current size limit",
                        )}
                      >
                        <button
                          type="button"
                          disabled={busyCategory !== null || s.cacheLimitMb === 0}
                          onClick={() => void handleEnforceLimit()}
                          className="px-3 py-1.5 bg-white/[0.07] hover:bg-white/[0.12] disabled:opacity-40 text-zinc-200 flex items-center gap-1.5 transition"
                        >
                          <Scissors className="w-3.5 h-3.5 text-amber-400" />
                          {l("立即裁剪", "Trim Now")}
                        </button>
                      </SettingRow>

                      <SettingRow
                        icon={History}
                        title={l("清空最近打开目录列表", "Clear Recent Folders")}
                        badge={l(`${s.recentFolders.length} 条`, `${s.recentFolders.length}`)}
                        desc={l(
                          "仅清除首页最近访问记录，不会影响任何照片文件",
                          "Clears recent folder history on the Welcome screen without touching files",
                        )}
                      >
                        <button
                          type="button"
                          disabled={s.recentFolders.length === 0}
                          onClick={() => void store.clearRecentFolders()}
                          className="px-3 py-1.5 bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 text-zinc-200 flex items-center gap-1.5 transition"
                        >
                          <History className="w-3.5 h-3.5 text-zinc-400" />
                          {l("清空历史", "Clear History")}
                        </button>
                      </SettingRow>

                      <SettingRow
                        icon={RotateCcw}
                        title={l("重置历史已导出标记", "Reset Exported History")}
                        desc={l(
                          "清空导出记录表，使所有照片取消“曾导出过”徽标，下次可全量重新归档",
                          "Clears exported badges so all photos can be re-archived in future batch exports",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => void store.clearExportHistory()}
                          className="px-3 py-1.5 bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 transition"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-zinc-400" />
                          {l("重置导出记录", "Reset History")}
                        </button>
                      </SettingRow>
                    </SettingsSection>
                  </>
                )}

                {/* TAB 6: 软件更新 */}
                {activeTab === "update" && <UpdateSettingsTab />}

                {/* TAB 7: 配置与关于 */}
                {activeTab === "about" && (
                  <AboutSettingsTab
                    busyBackup={busyBackup}
                    onOpenShortcuts={() => {
                      store.setSettingsModalOpen(false);
                      store.setShortcutsModalOpen(true);
                    }}
                    onExportSettings={() => void handleExportSettings()}
                    onImportSettings={() => void handleImportSettings()}
                  />
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
