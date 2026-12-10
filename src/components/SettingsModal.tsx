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
  Palette,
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
import { BrandIcon } from "./BrandIcon";
import { DarkSelect } from "./DarkSelect";
import { EditableNumber } from "./EditableNumber";
import { AboutSettingsTab } from "./settings/AboutSettingsTab";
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
  const [activeTab, setActiveTab] = useState<SettingsTab>("appearance");
  const [searchQuery, setSearchQuery] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);

  // Custom accent HEX input draft & debounced save timer
  const [hexDraft, setHexDraft] = useState(store.settings.customAccentColor || "#38BDF8");
  const [hexInvalid, setHexInvalid] = useState(false);
  const [refreshingSystemAccent, setRefreshingSystemAccent] = useState(false);
  const [previewToggle, setPreviewToggle] = useState(true);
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
        item.desc.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q),
    );
  }, [searchQuery]);

  if (!store.settingsModalOpen) return null;

  const s = store.settings;
  const stats = store.cacheStats;
  const activeNav = NAV_ITEMS.find((i) => i.id === activeTab)!;
  const ActiveNavIcon = searchQuery.trim() ? Search : activeNav.icon;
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
      store.pushToast("已复制 MCP 客户端配置 JSON", "success");
      window.setTimeout(() => setCopiedMcpJson(false), 1800);
    } catch (err) {
      store.pushToast(`复制失败: ${String(err)}`, "error");
    }
  };

  const handleRefreshStorageProfiles = async () => {
    setLoadingStorageProfiles(true);
    try {
      const list = await api.getStorageProfiles(true);
      setStorageProfiles(list);
      store.pushToast(`已刷新 ${list.length} 个磁盘的硬件介质状态`, "success");
    } catch (err) {
      store.pushToast(`刷新磁盘状态失败: ${String(err)}`, "error");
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
        store.pushToast(`已同步 Windows 系统强调色 ${hex}`, "success");
      } else {
        store.pushToast("未能读取系统强调色，已使用默认暖金色", "warn");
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
      store.pushToast("已导出设置备份 JSON", "success");
    } catch (err) {
      store.pushToast(`导出设置失败: ${String(err)}`, "error");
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
    const dir = await api.pickFolderDialog("选择默认批量归档目录（推荐非 C 盘）");
    if (dir) {
      await store.updateSettings({ defaultExportDir: dir });
      store.pushToast("已更新默认归档目录", "success");
    }
  };

  const pickFrameOutputDir = async () => {
    const dir = await api.pickFolderDialog("选择 EXIF 参数相框默认保存目录（推荐非 C 盘）");
    if (dir) {
      await store.updateSettings({ frameOutputDir: dir });
      void store.refreshFrameOutputDir();
      store.pushToast("已更新相框保存目录", "success");
    }
  };

  const pickEditor = async () => {
    const exe = await api.pickExecutableDialog(
      "选择外部修图软件（如 PhotoCraft / LightCraft / Lightroom / Photoshop）",
    );
    if (exe) {
      await store.updateSettings({ externalEditorPath: exe });
      store.pushToast("已保存外部修图软件路径", "success");
    }
  };

  const pickFfmpeg = async () => {
    const exe = await api.pickExecutableDialog("选择 ffmpeg.exe 可执行文件");
    if (exe) {
      await store.updateSettings({ ffmpegPath: exe });
      store.pushToast("已更新 FFmpeg 路径", "success");
    }
  };

  const pickCustomCacheDir = async () => {
    const dir = await api.pickFolderDialog("选择图片缓存存放目录（推荐 D 盘或高速 SSD）");
    if (dir) {
      await store.updateSettings({ customCacheDir: dir });
      if (isOnCDrive(dir)) {
        store.pushToast("已更改缓存目录，但该路径位于 C 盘，请注意空间占用", "warn");
      } else {
        store.pushToast("已切换图片缓存目录", "success");
      }
    }
  };

  const handleScanEditors = async () => {
    setScanningEditors(true);
    try {
      const list = await api.detectExternalEditors();
      setDetectedEditors(list);
      if (list.length === 0) {
        store.pushToast("未在常见安装路径扫描到修图软件，请手动选择 .exe", "warn");
      } else {
        store.pushToast(`扫描到 ${list.length} 款本机修图软件`, "success");
      }
    } catch (err) {
      store.pushToast(`扫描失败: ${String(err)}`, "error");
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
        res.available ? "FFmpeg 检测正常" : "未检测到可用的 FFmpeg",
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
      label: "缩略图",
      desc: "网格视图使用",
      bytes: stats?.thumbsBytes ?? 0,
      files: stats?.thumbsFiles ?? 0,
      dotClass: "bg-amber-400",
      barClass: "bg-amber-400",
    },
    {
      id: "previews",
      label: "预览图",
      desc: "大图翻页使用",
      bytes: stats?.previewsBytes ?? 0,
      files: stats?.previewsFiles ?? 0,
      dotClass: "bg-sky-400",
      barClass: "bg-sky-400",
    },
    {
      id: "full",
      label: "全尺寸 RAW",
      desc: "放大 100% 或调色时生成",
      bytes: stats?.fullBytes ?? 0,
      files: stats?.fullFiles ?? 0,
      dotClass: "bg-violet-400",
      barClass: "bg-violet-400",
    },
    {
      id: "share",
      label: "临时发图文件",
      desc: "复制或拖出 ARW / 调色图时生成",
      bytes: stats?.shareBytes ?? 0,
      files: stats?.shareFiles ?? 0,
      dotClass: "bg-emerald-400",
      barClass: "bg-emerald-400",
    },
  ];

  return (
    <div
      onClick={() => store.setSettingsModalOpen(false)}
      className="pv-backdrop-in fixed inset-0 z-50 bg-black/72 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="偏好设置"
        onClick={(e) => e.stopPropagation()}
        className="pv-modal-in w-full max-w-4xl h-[660px] max-h-[90vh] rounded-2xl bg-[var(--pv-panel)] border border-white/[0.11] shadow-2xl overflow-hidden flex"
      >
        {/* Left Navigation Column */}
        <aside className="w-56 shrink-0 bg-[var(--pv-topbar)] border-r border-white/[0.07] flex flex-col">
          <div className="px-4 py-3.5 border-b border-white/[0.06] space-y-2.5">
            <div className="flex items-center gap-2">
              <Settings className="w-4 h-4 text-amber-400" />
              <span className="text-sm font-semibold text-zinc-100">偏好设置</span>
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
                placeholder="搜索设置、MCP、HDD..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[#0b0d12] border border-white/[0.09] text-[11.5px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500/50"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                  title="清空搜索"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <nav className="flex-1 p-2.5 space-y-1 overflow-y-auto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = !searchQuery.trim() && activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setActiveTab(item.id);
                    setConfirmReset(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium transition text-left ${
                    active
                      ? "bg-amber-500/15 text-amber-300 border border-amber-500/30 shadow-sm"
                      : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05] border border-transparent"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-3 border-t border-white/[0.06]">
            <button
              type="button"
              onClick={() => void handleResetAll()}
              onMouseLeave={() => setConfirmReset(false)}
              className={`w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-medium border transition ${
                confirmReset
                  ? "bg-rose-500/20 text-rose-200 border-rose-500/40"
                  : "bg-white/[0.03] hover:bg-white/[0.07] text-zinc-400 hover:text-zinc-200 border-white/[0.06]"
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {confirmReset ? "再次点击确认重置" : "恢复默认设置"}
            </button>
          </div>
        </aside>

        {/* Right Detail Panel */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Panel Header with Matching Category Icon Badge */}
          <div className="px-6 py-4 border-b border-white/[0.07] flex items-center justify-between shrink-0 bg-[var(--pv-panel)]">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-9 h-9 rounded-xl bg-amber-500/12 border border-amber-500/25 text-amber-400 flex items-center justify-center shrink-0">
                <ActiveNavIcon className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-[15px] font-semibold text-zinc-100 leading-tight truncate">
                  {searchQuery.trim()
                    ? `搜索「${searchQuery.trim()}」`
                    : activeNav.label}
                </h2>
                <p className="text-[11.5px] text-zinc-400 mt-0.5 truncate">
                  {searchQuery.trim()
                    ? `找到 ${searchResults.length} 项匹配设置，点击直达对应分组`
                    : activeNav.subtitle}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => store.setSettingsModalOpen(false)}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] transition shrink-0"
              title="关闭设置 (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Scrollable Body */}
          <div
            key={searchQuery.trim() ? "search" : activeTab}
            className="pv-tab-in flex-1 overflow-y-auto px-6 py-5 space-y-4 text-xs"
          >
            {searchQuery.trim() ? (
              searchResults.length === 0 ? (
                <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-10 text-center text-zinc-400">
                  没有找到与「{searchQuery.trim()}」相关的设置项
                </div>
              ) : (
                <div className="rounded-2xl bg-white/[0.032] border border-white/[0.085] divide-y divide-white/[0.06] overflow-hidden">
                  {searchResults.map((item) => {
                    const tabLabel = NAV_ITEMS.find((n) => n.id === item.tab)?.label;
                    const RowIcon = item.icon;
                    return (
                      <button
                        key={`${item.tab}-${item.title}`}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.tab);
                          setSearchQuery("");
                        }}
                        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.045] transition"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-7 h-7 rounded-lg bg-white/[0.04] border border-white/[0.07] text-amber-300 flex items-center justify-center shrink-0">
                            <RowIcon className="w-3.5 h-3.5" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-medium text-zinc-100">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
                              {item.desc}
                            </div>
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10.5px] shrink-0">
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
                {activeTab === "appearance" && (
                  <>
                    <SettingsSection
                      icon={Monitor}
                      title="显示与暗房底色"
                      subtitle="调整工作区底色深度、文字字体与全局缩放比例"
                      bodyClassName="p-4 space-y-3"
                    >
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                        {(
                          [
                            { id: "graphite" as SurfaceTone, name: "石墨灰", sub: "默认深灰", swatch: "#14161C" },
                            { id: "studio" as SurfaceTone, name: "中灰影棚", sub: "偏亮灰底", swatch: "#1E2128" },
                            { id: "midnight" as SurfaceTone, name: "午夜深蓝", sub: "冷调暗房", swatch: "#10141F" },
                            { id: "oled" as SurfaceTone, name: "纯黑", sub: "极暗背景", swatch: "#0B0C0F" },
                            { id: "light" as SurfaceTone, name: "浅色画廊", sub: "日间高亮", swatch: "#F4F5F7" },
                          ] as const
                        ).map((tone) => {
                          const active = s.surfaceTone === tone.id;
                          return (
                            <button
                              key={tone.id}
                              type="button"
                              onClick={() => void store.updateSettings({ surfaceTone: tone.id })}
                              className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-left transition ${
                                active
                                  ? "bg-amber-500/12 border-amber-400/60"
                                  : "bg-black/20 border-white/[0.08] hover:border-white/[0.2]"
                              }`}
                            >
                              <span
                                className="w-6 h-6 rounded-lg shrink-0 border border-white/20 flex items-center justify-center shadow-inner"
                                style={{ backgroundColor: tone.swatch }}
                              >
                                {active && <Check className="w-3.5 h-3.5 text-amber-400 stroke-[3]" />}
                              </span>
                              <div className="min-w-0">
                                <div className="font-semibold text-zinc-100 text-[11.5px] truncate">
                                  {tone.name}
                                </div>
                                <div className="text-[10.5px] text-zinc-400 truncate">
                                  {tone.sub}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      <div className="pt-1 border-t border-white/[0.06]">
                        <SettingRow
                          icon={Languages}
                          title="界面语言"
                          desc="切换简体中文或英文界面（即时生效）"
                        >
                          <SegmentGroup<UiLanguage>
                            value={(s.uiLanguage ?? "zh-CN") as UiLanguage}
                            onChange={(uiLanguage) => void store.updateSettings({ uiLanguage })}
                            options={[
                              { value: "zh-CN", label: "简体中文" },
                              { value: "en", label: "English" },
                            ]}
                          />
                        </SettingRow>

                        <SettingRow
                          icon={Type}
                          title="界面字体"
                          desc="优先使用本机已安装的现代无衬线字体"
                        >
                          <DarkSelect<UiFont>
                            value={s.uiFont}
                            onChange={(uiFont) => void store.updateSettings({ uiFont })}
                            className="min-w-[180px]"
                            options={[
                              { value: "noto", label: "思源黑体" },
                              { value: "harmony", label: "鸿蒙 / MiSans" },
                              { value: "wenkai", label: "霞鹜文楷" },
                              { value: "system", label: "系统默认（微软雅黑）" },
                            ]}
                          />
                        </SettingRow>

                        <SettingRow
                          icon={ZoomIn}
                          title="界面缩放"
                          desc="等比缩放文字和图标，支持小屏笔记本 90% 紧凑显示"
                        >
                          <SegmentGroup<number>
                            value={s.uiZoom}
                            onChange={(uiZoom) => void store.updateSettings({ uiZoom })}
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
                    </SettingsSection>

                    <SettingsSection
                      icon={Palette}
                      title="动态强调色"
                      subtitle="暗房预设、自由取色与 Windows 系统主题色实时同步"
                      headerRight={
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-black/35 border border-white/[0.08] text-[10.5px] font-mono text-zinc-300">
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-white/20"
                              style={{ backgroundColor: activeAccentHex }}
                            />
                            {activeAccentHex}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleSelectSystemAccent()}
                            disabled={refreshingSystemAccent}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition ${
                              s.accentTheme === "system"
                                ? "bg-amber-500/18 border-amber-400/60 text-amber-300"
                                : "bg-[#0d0f14] border-white/[0.08] text-zinc-300 hover:border-white/[0.2]"
                            }`}
                            title="同步 Windows 个性化主题强调色（切回窗口自动刷新）"
                          >
                            <Monitor className="w-3.5 h-3.5" />
                            <span>跟随 Windows</span>
                            {store.systemAccentColor && (
                              <span
                                className="w-3 h-3 rounded-full border border-white/25"
                                style={{ backgroundColor: store.systemAccentColor }}
                              />
                            )}
                            {refreshingSystemAccent && <RefreshCw className="w-3 h-3 animate-spin" />}
                          </button>
                        </div>
                      }
                      bodyClassName="p-4 space-y-3.5"
                    >
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {ACCENT_PRESETS.map((preset) => {
                          const active = s.accentTheme === preset.id;
                          const contrast = getContrastingForeground(preset.hex);
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => void store.updateSettings({ accentTheme: preset.id })}
                              className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-left transition ${
                                active
                                  ? "bg-amber-500/12 border-amber-400/60"
                                  : "bg-[#0d0f14] border-white/[0.07] hover:border-white/[0.18]"
                              }`}
                            >
                              <span
                                className="w-6 h-6 rounded-full shrink-0 border border-black/30 shadow-inner flex items-center justify-center"
                                style={{ backgroundColor: preset.hex }}
                              >
                                {active && (
                                  <Check
                                    className="w-3.5 h-3.5 stroke-[3]"
                                    style={{ color: contrast.fg }}
                                  />
                                )}
                              </span>
                              <div className="min-w-0">
                                <div className="font-semibold text-zinc-100 text-[11.5px] truncate">
                                  {preset.name}
                                </div>
                                <div className="text-[10px] text-zinc-400 truncate">
                                  {preset.sub}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      <div
                        className={`flex items-center justify-between gap-3 p-2.5 rounded-xl border transition ${
                          s.accentTheme === "custom"
                            ? "bg-amber-500/10 border-amber-400/50"
                            : "bg-[#0d0f14] border-white/[0.07]"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <label
                            className="relative w-7 h-7 rounded-lg shrink-0 border border-white/20 overflow-hidden cursor-pointer shadow-inner flex items-center justify-center"
                            style={{
                              backgroundColor: normalizeHexColor(hexDraft) ?? s.customAccentColor,
                            }}
                            title="打开调色盘自由选色"
                          >
                            <input
                              type="color"
                              value={normalizeHexColor(hexDraft) ?? s.customAccentColor}
                              onChange={(e) => handleColorPickerInput(e.target.value)}
                              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                              aria-label="自定义强调色取色器"
                            />
                            <Pipette
                              className="w-3.5 h-3.5 pointer-events-none drop-shadow"
                              style={{
                                color: getContrastingForeground(
                                  normalizeHexColor(hexDraft) ?? s.customAccentColor,
                                ).fg,
                              }}
                            />
                          </label>
                          <div className="min-w-0">
                            <div className="text-[11.5px] font-medium text-zinc-100">
                              自定义颜色
                            </div>
                            <div className="text-[10.5px] text-zinc-400 truncate">
                              点击色块取色或直接输入 HEX，自动生成暗房明暗色阶与高对比前景色
                            </div>
                          </div>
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
                          className={`w-24 px-2 py-1 rounded-lg bg-[#090b10] border font-mono text-[11px] uppercase text-center text-zinc-100 focus:outline-none shrink-0 ${
                            hexInvalid
                              ? "border-rose-500/70 text-rose-300"
                              : "border-white/[0.12] focus:border-amber-400/70"
                          }`}
                          aria-label="自定义强调色 HEX 值"
                        />
                      </div>

                      <div className="rounded-xl bg-[#0b0d13] border border-white/[0.07] px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex items-center gap-2.5">
                          <BrandIcon variant="small" className="w-6 h-6" />
                          <span className="px-2.5 py-1 rounded-lg bg-amber-500 text-[var(--pv-accent-fg)] text-[11px] font-semibold shadow-sm">
                            保存并复制
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-amber-500/18 border border-amber-400/40 text-amber-300 text-[10.5px] font-medium">
                            ✦ 合成预览
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="w-16 flex items-center">
                            <div className="w-full h-1 rounded-full bg-white/15 relative">
                              <div className="w-3/5 h-full rounded-full bg-amber-500" />
                              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 border border-[#0b0d13] absolute top-1/2 left-[60%] -translate-x-1/2 -translate-y-1/2 shadow" />
                            </div>
                          </div>
                          <ToggleSwitch checked={previewToggle} onChange={setPreviewToggle} />
                        </div>
                      </div>
                    </SettingsSection>

                    <SettingsSection
                      icon={LayoutGrid}
                      title="画廊网格与排序"
                      subtitle="自定义缩略图裁切方式、日期分隔、卡片角标与默认列数"
                    >
                      <SettingRow
                        icon={Image}
                        title="网格缩略图显示方式"
                        desc="竖图较多时建议切换为“完整比例”，避免头脚被 3:2 裁切"
                      >
                        <SegmentGroup<ThumbFit>
                          value={s.thumbFit}
                          onChange={(thumbFit) => void store.updateSettings({ thumbFit })}
                          options={[
                            { value: "cover", label: "铺满 3:2" },
                            { value: "contain", label: "完整比例" },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={CalendarDays}
                        title="画廊按拍摄日期分组分隔"
                        desc="按时间排序时自动显示每日标题、张数、一键全选当天与右侧月份时间轴"
                      >
                        <ToggleSwitch
                          checked={s.groupByDate}
                          onChange={(groupByDate) => void store.updateSettings({ groupByDate })}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Camera}
                        title="卡片底部显示拍摄参数"
                        desc="在文件名下方显示焦段、光圈、快门（无 EXIF 时显示文件大小）"
                      >
                        <ToggleSwitch
                          checked={s.showCardExif}
                          onChange={(showCardExif) => void store.updateSettings({ showCardExif })}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Tag}
                        title="卡片左上角显示格式角标"
                        desc="显示 ARW+JPG / ARW / JPG / VIDEO 合并格式标识"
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
                        title="默认网格列数"
                        desc="每次打开软件时的初始网格列数，修改后立即同步到当前图库"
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
                            suffix=" 列"
                            onCommit={(defaultGridCols) =>
                              void store.updateSettings({ defaultGridCols })
                            }
                            className="min-w-[2.6rem] font-semibold text-amber-300"
                            inputClassName="w-11 text-xs"
                            title="点击直接输入默认网格列数（3–9）"
                            ariaLabel="默认网格列数"
                          />
                        </div>
                      </SettingRow>

                      <SettingRow
                        icon={ArrowUpDown}
                        title="默认排序方式"
                        desc="打开存储卡或目录后的默认排列顺序"
                      >
                        <DarkSelect<SortMode>
                          value={s.defaultSortMode}
                          onChange={(defaultSortMode) =>
                            void store.updateSettings({ defaultSortMode })
                          }
                          className="min-w-[164px]"
                          options={[
                            { value: "timeDesc", label: "拍摄时间 · 最新在前" },
                            { value: "timeAsc", label: "拍摄时间 · 最早在前" },
                            { value: "nameAsc", label: "文件名 · A → Z" },
                            { value: "nameDesc", label: "文件名 · Z → A" },
                            { value: "ratingDesc", label: "星级评价 · 高分优先" },
                            { value: "sizeDesc", label: "文件体积 · 大 → 小" },
                            { value: "sizeAsc", label: "文件体积 · 小 → 大" },
                          ]}
                        />
                      </SettingRow>
                    </SettingsSection>

                    <SettingsSection
                      icon={Zap}
                      title="动效与启动行为"
                      subtitle="配置界面过渡动效与打开软件时的自动进入策略"
                    >
                      <SettingRow
                        icon={Sparkles}
                        title="界面过渡动效"
                        desc="开启大图方向滑入、胶片带平滑追焦与浮层柔和过渡（极速连按时自动零延迟瞬切）"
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
                        title="启动软件时的默认行为"
                        desc="插卡即拍用户推荐开启“自动进索尼卡”"
                      >
                        <SegmentGroup<StartupBehavior>
                          value={s.startupBehavior}
                          onChange={(startupBehavior) =>
                            void store.updateSettings({ startupBehavior })
                          }
                          options={[
                            { value: "welcome", label: "欢迎页" },
                            { value: "lastFolder", label: "上次目录" },
                            { value: "autoSonyCard", label: "自动进索尼卡" },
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
                      title="选片节奏与过滤"
                      subtitle="控制打旗、评星自动切图与淘汰照片的默认显示策略"
                    >
                      <SettingRow
                        icon={FastForward}
                        title="标记入选 / 淘汰后自动切下一张"
                        desc="单张浏览按 P（入选）或 X（淘汰）后自动前进，高速刷卡选片更流畅"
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
                        title="数字键 1–5 评星后自动切下一张"
                        desc="按 1–5 给单张照片打星后自动跳到下一张（按 0 清除星级时不跳）"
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
                        title="打开目录时默认隐藏淘汰片"
                        desc="进入相册后自动过滤掉已标 X 的淘汰照片，减少选片视觉干扰"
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
                      title="大图浏览与峰值对焦"
                      subtitle="自定义鼠标滚轮动作、双击查对焦倍率与峰值轮廓高亮色"
                    >
                      <SettingRow
                        icon={MousePointerClick}
                        title="大图视图鼠标滚轮行为"
                        desc="设为“滚轮翻页”时，未放大状态下滚动滚轮切图，按住 Ctrl+滚轮缩放"
                      >
                        <SegmentGroup<LoupeWheelAction>
                          value={s.loupeWheelAction}
                          onChange={(loupeWheelAction) =>
                            void store.updateSettings({ loupeWheelAction })
                          }
                          options={[
                            { value: "zoom", label: "滚轮缩放" },
                            { value: "navigate", label: "滚轮翻页" },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Maximize2}
                        title="查对焦快捷放大倍率（Z 键 / 双击）"
                        desc="大图视图按 Z 或双击画面时一键放大的目标倍率"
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
                        title="峰值对焦轮廓颜色（A 键）"
                        desc="拍摄草地/树林时可切换为徕卡红或监视青，提高查对焦辨识度"
                      >
                        <div className="inline-flex items-center gap-1.5 p-1 rounded-lg bg-[#0b0d12] border border-white/[0.08]">
                          {FOCUS_PEAKING_OPTIONS.map((opt) => {
                            const active = s.focusPeakingColor === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() =>
                                  void store.updateSettings({
                                    focusPeakingColor: opt.id as FocusPeakingColor,
                                  })
                                }
                                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium transition ${
                                  active
                                    ? "bg-white/[0.14] text-zinc-100"
                                    : "text-zinc-400 hover:text-zinc-200"
                                }`}
                                title={`峰值颜色：${opt.name}`}
                              >
                                <span
                                  className="w-2.5 h-2.5 rounded-full border border-black/40"
                                  style={{ backgroundColor: opt.hex }}
                                />
                                <span>{opt.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      </SettingRow>
                    </SettingsSection>

                    <SettingsSection
                      icon={PanelRight}
                      title="工作区面板与并排对比"
                      subtitle="设置侧边参数栏、底栏 EXIF 简栏、胶片带与对比同步默认状态"
                    >
                      <SettingRow
                        icon={PanelRight}
                        title="默认展开右侧 EXIF 参数与调色栏"
                        desc="看图时常驻显示直方图、镜头参数与暗房调色滑块（随时可用 I 键切换）"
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
                        title="大图底部控制栏显示 EXIF 拍摄参数"
                        desc="在大图底栏文件名旁显示焦段、光圈、快门与 ISO 简栏"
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
                        title="大图视图默认展开底部胶片带"
                        desc="关闭可获得更大的纯画面显示空间，随时可在右下角胶片按钮切换"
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
                        title="并排对比默认开启同步缩放与平移"
                        desc="连拍挑最清晰的一张时，放大一张图其他对比图同步联动查眼部对焦"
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
                      title="快速复制与发图"
                      subtitle="控制 Ctrl+C 复制与拖出文件到微信 / QQ / 聊天窗口的格式与体积"
                    >
                      <SettingRow
                        icon={Copy}
                        title="Ctrl+C 复制 / 拖出默认格式"
                        desc="修改后立即同步顶部工具栏，日常发微信/QQ 推荐“JPG 发图”"
                      >
                        <SegmentGroup<TransferFormat>
                          value={s.defaultTransferFormat}
                          onChange={(defaultTransferFormat) =>
                            void store.updateSettings({ defaultTransferFormat })
                          }
                          options={[
                            { value: "jpgPreferred", label: "JPG 发图" },
                            { value: "rawAndJpg", label: "ARW+JPG" },
                            { value: "rawOnly", label: "仅 ARW" },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={FileImage}
                        title="发图 / 调色直出 JPEG 画质"
                        desc="对纯 ARW 转 JPG、或应用了裁剪/曝光调整的照片发图时生效"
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
                            title="点击直接输入发图 JPEG 画质（80–100%）"
                            ariaLabel="发图 JPEG 画质百分比"
                          />
                        </div>
                      </SettingRow>

                      <SettingRow
                        icon={Maximize2}
                        title="发图最大长边尺寸"
                        desc="限制长边可大幅减小发图体积，微信发原图更顺畅（原片文件本身不受影响）"
                      >
                        <SegmentGroup<number>
                          value={s.shareMaxLongEdge ?? 0}
                          onChange={(val) =>
                            void store.updateSettings({
                              shareMaxLongEdge: val === 0 ? null : val,
                            })
                          }
                          options={[
                            { value: 0, label: "原分辨率" },
                            { value: 4000, label: "4000px" },
                            { value: 2560, label: "2560px" },
                            { value: 1920, label: "1920px" },
                          ]}
                        />
                      </SettingRow>
                    </SettingsSection>

                    <SettingsSection
                      icon={Sparkles}
                      title="EXIF 参数相框默认输出"
                      subtitle="设定单张照片加 EXIF 参数相框发图时的默认保存格式、画质与目录"
                      bodyClassName="px-4 py-1"
                    >
                      <SettingRow
                        icon={Layers}
                        title="默认输出格式"
                        desc="支持高画质 JPG（自动回写相机 EXIF）、无损 PNG 与 WebP"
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
                        title="默认 JPG 输出画质"
                        desc="相框选择 JPG 格式时的初始画质（支持点击右侧数字直接输入）"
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
                            title="点击直接输入相框默认 JPG 画质（60–100%）"
                            ariaLabel="相框默认 JPG 画质"
                          />
                        </div>
                      </SettingRow>

                      <SettingRow
                        icon={Maximize2}
                        title="默认最大输出长边"
                        desc="高清存档可选“原尺寸”，快速发微信或朋友圈推荐 4000px 或 2560px"
                      >
                        <SegmentGroup<number>
                          value={s.frameDefaultMaxLongEdge ?? 0}
                          onChange={(val) =>
                            void store.updateSettings({
                              frameDefaultMaxLongEdge: val === 0 ? null : val,
                            })
                          }
                          options={[
                            { value: 0, label: "原尺寸" },
                            { value: 4000, label: "4000px" },
                            { value: 2560, label: "2560px" },
                          ]}
                        />
                      </SettingRow>

                      <div className="py-3 space-y-2">
                        <div className="flex items-start gap-3">
                          <span className="mt-0.5 w-7 h-7 rounded-lg bg-white/[0.04] border border-white/[0.07] text-zinc-400 flex items-center justify-center shrink-0">
                            <FolderOpen className="w-3.5 h-3.5" />
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="text-[12.5px] font-medium text-zinc-100">
                              EXIF 相框默认保存目录
                            </div>
                            <div className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                              绝不写入存储卡；留空时自动保存在默认归档目录下的「Koma相框」或软件便携目录
                            </div>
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
                                    ? `默认：${store.frameOutputDirResolved}`
                                    : "未设置（自动使用本地相框目录）"
                                }
                                className="flex-1 px-3 py-1.5 rounded-lg bg-[#0b0d12] border border-white/[0.1] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/50"
                              />
                              <button
                                type="button"
                                onClick={() => void pickFrameOutputDir()}
                                className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 shrink-0 transition"
                              >
                                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                                浏览
                              </button>
                              {s.frameOutputDir && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void store.updateSettings({ frameOutputDir: "" });
                                    void store.refreshFrameOutputDir();
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-200 transition"
                                  title="恢复默认目录"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                            {isOnCDrive(s.frameOutputDir) && (
                              <div className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-300">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                当前指向 C 盘，建议改用非系统盘保存相框导出图片
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </SettingsSection>

                    <SettingsSection
                      icon={Archive}
                      title="批量归档规则"
                      subtitle="打开批量导出窗口时预填的根目录、文件组合、XMP 边车与分日目录结构"
                      bodyClassName="px-4 py-1"
                    >
                      <div className="py-3 border-b border-white/[0.055]">
                        <div className="flex items-start gap-3">
                          <span className="mt-0.5 w-7 h-7 rounded-lg bg-white/[0.04] border border-white/[0.07] text-zinc-400 flex items-center justify-center shrink-0">
                            <FolderOpen className="w-3.5 h-3.5" />
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="text-[12.5px] font-medium text-zinc-100">
                              默认批量归档根目录
                            </div>
                            <div className="text-[11px] text-zinc-400 mt-0.5">
                              建议选择 D 盘或高速外接素材盘，打开导出弹窗自动填入
                            </div>
                            <div className="flex gap-2 mt-2">
                              <input
                                type="text"
                                value={s.defaultExportDir}
                                onChange={(e) =>
                                  void store.updateSettings({ defaultExportDir: e.target.value })
                                }
                                placeholder="未设置（批量归档时手动选择）"
                                className="flex-1 px-3 py-1.5 rounded-lg bg-[#0b0d12] border border-white/[0.1] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/50"
                              />
                              <button
                                type="button"
                                onClick={() => void pickExportDir()}
                                className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 shrink-0 transition"
                              >
                                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                                浏览
                              </button>
                              {s.defaultExportDir && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void store.updateSettings({ defaultExportDir: "" })
                                  }
                                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-200 transition"
                                  title="清空默认目录"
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
                        title="批量归档默认导出模式"
                        desc="打开批量导出弹窗时自动选中的文件组合方式"
                      >
                        <DarkSelect<ExportMode>
                          value={s.defaultExportMode}
                          onChange={(defaultExportMode) =>
                            void store.updateSettings({ defaultExportMode })
                          }
                          className="min-w-[180px]"
                          options={[
                            { value: "rawAndJpg", label: "ARW + JPG 原片备份" },
                            { value: "rawOnly", label: "仅导出 ARW 原片" },
                            { value: "jpgOnly", label: "仅导出机内 JPG" },
                            { value: "adjustedJpg", label: "调色直出 JPG" },
                            { value: "rawAndAdjustedJpg", label: "ARW + 调色直出 JPG" },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={FileJson}
                        title="批量归档默认生成 Lightroom XMP 边车"
                        desc="同步写入星级、标旗与曝光调色到 .xmp 文件，供 LR / ACR 直接识别"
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
                        title="默认归档目录结构"
                        desc="按拍摄日期自动建文件夹，方便后期按天管理底片"
                      >
                        <DarkSelect<FolderOrganization>
                          value={s.defaultExportOrg}
                          onChange={(defaultExportOrg) =>
                            void store.updateSettings({ defaultExportOrg })
                          }
                          className="min-w-[180px]"
                          options={[
                            { value: "byDateYmd", label: "按日期 (2026-11-30)" },
                            { value: "byYearAndDate", label: "按年/日期 (2026/2026-11-30)" },
                            { value: "flat", label: "平铺不建子目录" },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={CheckCircle2}
                        title="批量归档默认跳过历史已导出照片"
                        desc="增量导卡时自动避免重复拷贝已经导过的旧素材"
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
                      title="外部专业修图软件"
                      subtitle="支持 PhotoCraft / LightCraft / Lightroom / Photoshop / Capture One / DxO / Affinity，画廊支持多选一键送入"
                      headerRight={
                        <button
                          type="button"
                          disabled={scanningEditors}
                          onClick={() => void handleScanEditors()}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 flex items-center gap-1.5 transition text-[11px] font-medium"
                        >
                          {scanningEditors ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ScanSearch className="w-3.5 h-3.5" />
                          )}
                          一键扫描本机软件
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
                          placeholder="例如 C:\Program Files\PhotoCraft\PhotoCraft.exe 或 Lightroom.exe"
                          className="flex-1 px-3 py-1.5 rounded-lg bg-[#0b0d12] border border-white/[0.1] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/50"
                        />
                        <button
                          type="button"
                          onClick={() => void pickEditor()}
                          className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 transition"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                          选择
                        </button>
                        {s.externalEditorPath && (
                          <button
                            type="button"
                            onClick={() => void store.updateSettings({ externalEditorPath: "" })}
                            className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-200 transition"
                            title="清除路径"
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
                                  store.pushToast(`已选择 ${ed.name}`, "success");
                                }}
                                title={ed.path}
                                className={`px-2.5 py-1 rounded-full text-[11px] border flex items-center gap-1 transition ${
                                  selected
                                    ? "bg-amber-500 text-[var(--pv-accent-fg)] border-amber-400 font-semibold"
                                    : "bg-[#0d0f14] text-zinc-300 border-white/[0.1] hover:border-amber-400/50"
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
                          title="发送到外部修图软件的优先格式"
                          desc="对 ARW+JPG 配对照片，决定点击“外部打开”时送入哪种文件"
                        >
                          <SegmentGroup<ExternalEditorPrefer>
                            value={s.externalEditorPrefer}
                            onChange={(externalEditorPrefer) =>
                              void store.updateSettings({ externalEditorPrefer })
                            }
                            options={[
                              { value: "raw", label: "优先 ARW 原片" },
                              { value: "jpg", label: "优先机内 JPG" },
                            ]}
                          />
                        </SettingRow>
                      </div>
                    </SettingsSection>

                    <SettingsSection
                      icon={Film}
                      title="FFmpeg 视频与 HIF 解码引擎"
                      subtitle="提取索尼 MP4/MOV 视频首帧与 10-bit HEIF (.HIF) 预览，留空自动检测 PATH"
                      headerRight={
                        <button
                          type="button"
                          disabled={probingFfmpeg}
                          onClick={() => void handleReprobeFfmpeg()}
                          className="px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 transition text-[11px]"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${probingFfmpeg ? "animate-spin" : ""}`} />
                          重新检测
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
                          placeholder="留空自动使用系统 PATH 中的 ffmpeg.exe"
                          className="flex-1 px-3 py-1.5 rounded-lg bg-[#0b0d12] border border-white/[0.1] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/50"
                        />
                        <button
                          type="button"
                          onClick={() => void pickFfmpeg()}
                          className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 transition"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                          选择
                        </button>
                        {s.ffmpegPath && (
                          <button
                            type="button"
                            onClick={() => void store.updateSettings({ ffmpegPath: "" })}
                            className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-200 transition"
                            title="恢复自动检测"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {ffmpegStatus && (
                        <div
                          className={`p-3 rounded-xl border flex items-start gap-2.5 ${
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
                                ? "FFmpeg 已就绪"
                                : "未检测到 FFmpeg（纯照片功能不受影响，视频封面与 HIF 需要它）"}
                            </div>
                            {ffmpegStatus.available && (
                              <>
                                <div className="text-[10.5px] text-zinc-400 font-mono truncate">
                                  路径：{ffmpegStatus.resolvedPath}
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
                      title="MCP 只读摄影库联动"
                      subtitle="让 Claude Desktop / Cursor / Antigravity / Codex 查阅图库、EXIF 与当前选区，并与 PhotoCraft MCP 无缝衔接精修"
                      headerRight={
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10.5px] font-medium ${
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
                            ? "未找到 koma-mcp.exe"
                            : s.mcpGalleryEnabled
                              ? "画廊联动运行中"
                              : "待开启画廊联动"}
                        </span>
                      }
                      bodyClassName="p-4 space-y-3.5"
                    >
                      <SettingRow
                        icon={Link2}
                        title="启用本机 MCP 画廊联动"
                        desc="允许本机 AI 客户端通过受当前用户保护的命名管道以纯只读方式查阅当前目录、EXIF、预览图与画廊选区路径"
                      >
                        <ToggleSwitch
                          checked={s.mcpGalleryEnabled}
                          onChange={(mcpGalleryEnabled) =>
                            void store.updateSettings({ mcpGalleryEnabled })
                          }
                        />
                      </SettingRow>

                      {/* Companion binary & security status strip */}
                      <div className="rounded-xl bg-[#0b0d13] border border-white/[0.07] p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-zinc-400">伴生 MCP 服务程序</span>
                          <span
                            className={
                              mcpStatus?.binaryAvailable
                                ? "text-emerald-300 font-medium"
                                : "text-amber-300 font-medium"
                            }
                          >
                            {mcpStatus?.binaryAvailable
                              ? `已就绪 · 内置 ${mcpStatus.toolsCount} 项工具`
                              : "请将 koma-mcp.exe 放在 koma.exe 同级目录"}
                          </span>
                        </div>
                        <div className="text-[10.5px] font-mono text-zinc-300 truncate bg-black/30 rounded-md px-2 py-1 border border-white/[0.05]">
                          {mcpStatus?.binaryPath || "检测中..."}
                        </div>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {[
                            "搜图与筛选",
                            "读 EXIF 与调色",
                            "640px 预览图",
                            "读当前画廊选区",
                            "返回原片路径（衔接 PhotoCraft）",
                          ].map((cap) => (
                            <span
                              key={cap}
                              className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.07] text-[10px] text-zinc-300"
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
                              客户端接入配置（JSON）
                            </span>
                            <SegmentGroup<"gallery" | "directory">
                              compact
                              value={mcpConfigMode}
                              onChange={setMcpConfigMode}
                              options={[
                                { value: "gallery", label: "画廊联动（推荐）" },
                                { value: "directory", label: "指定目录模式" },
                              ]}
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCopyMcpConfig()}
                            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-[var(--pv-accent-fg)] font-semibold text-[11px] flex items-center gap-1.5 transition"
                          >
                            {copiedMcpJson ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedMcpJson ? "已复制 JSON" : "一键复制配置"}
                          </button>
                        </div>

                        <pre className="p-3 rounded-xl bg-[#090b10] border border-white/[0.08] text-[10.5px] font-mono text-zinc-300 overflow-x-auto leading-relaxed select-all">
                          {mcpSnippetJson}
                        </pre>
                        <p className="text-[10.5px] text-zinc-500 leading-relaxed">
                          粘贴至 Claude Desktop / Cursor / Antigravity / Codex 的 MCP 配置文件即可接入。koma-mcp 为纯只读服务，绝不改写原片；搭配 PhotoCraft MCP 时，可直接把 Koma 画廊中选中的照片送入 PhotoCraft 做图层与蒙版精修。
                        </p>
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
                      title="磁盘介质与 I/O 优化"
                      subtitle="自动识别 NVMe/SATA SSD、CFexpress 高速卡、SD 卡与机械盘并匹配并发策略，支持按盘覆写"
                      headerRight={
                        <button
                          type="button"
                          disabled={loadingStorageProfiles}
                          onClick={() => void handleRefreshStorageProfiles()}
                          className="px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 transition text-[11px]"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${loadingStorageProfiles ? "animate-spin" : ""}`}
                          />
                          重新检测
                        </button>
                      }
                      bodyClassName="p-4 space-y-2.5"
                    >
                      {loadingStorageProfiles && storageProfiles.length === 0 ? (
                        <div className="py-6 flex items-center justify-center gap-2 text-zinc-400 text-xs">
                          <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                          <span>正在探测磁盘总线与寻道属性…</span>
                        </div>
                      ) : storageProfiles.length === 0 ? (
                        <div className="py-5 text-center text-zinc-500 text-xs">
                          未检测到可配置的本地或可移动磁盘
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {storageProfiles.map((vol) => {
                            const kind = hardwareKindMeta(vol.detectedKind);
                            const KindIcon = kind.icon;
                            return (
                              <div
                                key={vol.mountPath}
                                className="rounded-xl bg-[#0c0e14] border border-white/[0.075] px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span className="w-9 h-9 rounded-xl bg-white/[0.045] border border-white/[0.09] flex flex-col items-center justify-center shrink-0">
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
                                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-medium ${kind.badgeClass}`}
                                      >
                                        <KindIcon className="w-2.5 h-2.5" />
                                        {kind.label}
                                      </span>
                                      {vol.isSonyCard && (
                                        <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-300 text-[10px] font-medium">
                                          索尼卡保护
                                        </span>
                                      )}
                                      {vol.overrideMode !== "auto" && (
                                        <span className="px-1.5 py-0.5 rounded-md bg-white/[0.08] text-zinc-200 text-[10px]">
                                          已手动覆写
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10.5px] text-zinc-400 tabular-nums">
                                      {effectiveMediaSummary(
                                        vol.effectiveMedia,
                                        vol.readConcurrency,
                                        vol.exportStreams,
                                      )}
                                      {vol.totalBytes > 0 && (
                                        <span className="text-zinc-500">
                                          {" "}
                                          · 可用 {formatBytes(vol.freeBytes)} /{" "}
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
                                    { value: "auto", label: "自动" },
                                    { value: "fast", label: "高速固态" },
                                    { value: "constrained", label: "存储卡" },
                                    { value: "mechanical", label: "机械盘" },
                                  ]}
                                />
                              </div>
                            );
                          })}
                        </div>
                      )}
                      <p className="text-[10.5px] text-zinc-500 leading-relaxed pt-0.5">
                        内置 SSD 与 CFexpress 高速卡不会因拷贝了索尼 DCIM 目录而被误限流；若某些 USB 移动固态盒隐藏了硬件属性导致被保守识别为机械盘，可直接在上方切换为「高速固态」。
                      </p>
                    </SettingsSection>

                    {/* Clean Data & Cache Directories Card */}
                    <SettingsSection
                      icon={FolderOpen}
                      title="数据与缓存路径"
                      subtitle="便携版零 C 盘写入，数据库与缩略图缓存可独立指定高速非系统盘"
                      accent={cacheRootIsC ? "warn" : "default"}
                      headerRight={
                        cacheRootIsC ? (
                          <span className="text-[11px] text-amber-300 flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            当前缓存在 C 盘，可改到其他盘
                          </span>
                        ) : undefined
                      }
                      bodyClassName="p-4 space-y-3"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11.5px] text-zinc-300 font-medium">
                            数据目录（数据库与运行文件）
                          </span>
                          {stats && (
                            <button
                              type="button"
                              onClick={() => void api.revealInExplorer(stats.dataRoot)}
                              className="text-[11px] text-amber-300 hover:text-amber-200 transition"
                            >
                              在资源管理器中打开
                            </button>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-300 break-all bg-black/25 border border-white/[0.06] rounded-lg px-2.5 py-1.5 font-mono">
                          {stats?.dataRoot || "加载中..."}
                        </div>
                      </div>

                      <div className="space-y-1.5 pt-2.5 border-t border-white/[0.06]">
                        <div className="flex items-center justify-between">
                          <span className="text-[11.5px] text-zinc-300 font-medium">
                            图片缓存目录（缩略图、预览与 RAW 解码缓存）
                          </span>
                          {stats && (
                            <button
                              type="button"
                              onClick={() => void api.revealInExplorer(stats.cacheRoot)}
                              className="text-[11px] text-amber-300 hover:text-amber-200 transition"
                            >
                              在资源管理器中打开
                            </button>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <div className="flex-1 text-[11px] text-zinc-200 break-all bg-black/25 border border-white/[0.06] rounded-lg px-2.5 py-1.5 font-mono">
                            {stats?.cacheRoot || s.customCacheDir || "默认目录"}
                          </div>
                          <button
                            type="button"
                            onClick={() => void pickCustomCacheDir()}
                            className="px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1 shrink-0 transition"
                          >
                            <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                            更改
                          </button>
                          {s.customCacheDir && (
                            <button
                              type="button"
                              onClick={() => {
                                void store.updateSettings({ customCacheDir: "" });
                                store.pushToast("已恢复默认缓存目录", "success");
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-200 shrink-0 transition"
                              title="恢复默认目录"
                            >
                              恢复默认
                            </button>
                          )}
                        </div>
                      </div>
                    </SettingsSection>

                    {/* Stacked Bar + Per-Category Cleanup */}
                    <SettingsSection
                      icon={Database}
                      title="缓存占用与分类清理"
                      subtitle={`${stats?.totalFiles ?? 0} 个缓存文件，共 ${formatBytes(totalImgBytes)}${
                        s.cacheLimitMb > 0
                          ? ` / 上限 ${
                              s.cacheLimitMb >= 1024
                                ? `${(s.cacheLimitMb / 1024).toFixed(s.cacheLimitMb % 1024 === 0 ? 0 : 1)} GB`
                                : `${s.cacheLimitMb} MB`
                            }`
                          : "（不限）"
                      }`}
                      headerRight={
                        <button
                          type="button"
                          disabled={busyCategory !== null || totalImgBytes === 0}
                          onClick={() => void handleClearCategory("all")}
                          className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-rose-500/20 disabled:opacity-40 text-zinc-200 hover:text-rose-200 border border-white/[0.08] hover:border-rose-500/30 flex items-center gap-1.5 transition text-[11px]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          全部清空
                        </button>
                      }
                      bodyClassName="p-4 space-y-3"
                    >
                      <div className="h-2.5 rounded-full bg-white/[0.06] overflow-hidden flex">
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
                              <div className="min-w-0">
                                <div className="text-zinc-200 font-medium">{row.label}</div>
                                <div className="text-[10.5px] text-zinc-500 truncate">
                                  {row.desc}
                                </div>
                              </div>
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
                                className="px-2 py-1 rounded-md bg-white/[0.05] hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-35 text-zinc-300 text-[11px] transition"
                              >
                                {busyCategory === row.id ? "清理中..." : "清空"}
                              </button>
                            </div>
                          </div>
                        ))}

                        <div className="py-2 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-2.5 h-2.5 rounded-full shrink-0 bg-zinc-500" />
                            <div className="min-w-0">
                              <div className="text-zinc-300 font-medium">WebView2 数据</div>
                              <div className="text-[10.5px] text-zinc-500">
                                随程序存放在数据目录内（运行中不可删除）
                              </div>
                            </div>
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
                      title="缓存上限与历史维护"
                      subtitle="自动 LRU 淘汰策略与本地历史记录清理（不影响原始照片）"
                    >
                      <SettingRow
                        icon={Database}
                        title="缓存容量上限"
                        desc="超出后自动清理最久未用的缓存文件"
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
                            { value: 0, label: "不限" },
                          ]}
                        />
                      </SettingRow>

                      <SettingRow
                        icon={Scissors}
                        title="手动按上限裁剪缓存"
                        desc="立即扫描并清理超出当前容量上限的最旧缓存文件"
                      >
                        <button
                          type="button"
                          disabled={busyCategory !== null || s.cacheLimitMb === 0}
                          onClick={() => void handleEnforceLimit()}
                          className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] disabled:opacity-40 text-zinc-200 flex items-center gap-1.5 transition"
                        >
                          <Scissors className="w-3.5 h-3.5 text-amber-400" />
                          立即裁剪
                        </button>
                      </SettingRow>

                      <SettingRow
                        icon={History}
                        title="清空最近打开目录列表"
                        desc={`当前记录了 ${s.recentFolders.length} 个最近访问目录，不会影响任何照片文件`}
                      >
                        <button
                          type="button"
                          disabled={s.recentFolders.length === 0}
                          onClick={() => void store.clearRecentFolders()}
                          className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 text-zinc-200 flex items-center gap-1.5 transition"
                        >
                          <History className="w-3.5 h-3.5 text-zinc-400" />
                          清空历史
                        </button>
                      </SettingRow>

                      <SettingRow
                        icon={RotateCcw}
                        title="重置历史已导出标记"
                        desc="清空导出记录表，使所有照片取消“曾导出过”徽标，下次可全量重新归档"
                      >
                        <button
                          type="button"
                          onClick={() => void store.clearExportHistory()}
                          className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 transition"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-zinc-400" />
                          重置导出记录
                        </button>
                      </SettingRow>
                    </SettingsSection>
                  </>
                )}

                {/* TAB 6: 配置与关于 */}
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
