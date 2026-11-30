import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FolderOpen,
  HardDrive,
  History,
  Loader2,
  Palette,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  Scissors,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import * as api from "../lib/api";
import { usePhotoStore } from "../store/usePhotoStore";
import { DarkSelect } from "./DarkSelect";
import {
  formatBytes,
  type AccentTheme,
  type CacheCategory,
  type DetectedEditor,
  type ExternalEditorPrefer,
  type FfmpegStatus,
  type FolderOrganization,
  type LoupeWheelAction,
  type SortMode,
  type StartupBehavior,
  type SurfaceTone,
  type ThumbFit,
  type TransferFormat,
  type UiFont,
} from "../types/media";

type SettingsTab = "appearance" | "culling" | "transfer" | "tools" | "storage";

const NAV_ITEMS: { id: SettingsTab; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: "appearance", label: "浏览与外观", icon: Palette },
  { id: "culling", label: "选片与交互", icon: SlidersHorizontal },
  { id: "transfer", label: "复制与归档", icon: Send },
  { id: "tools", label: "外部工具", icon: Wrench },
  { id: "storage", label: "缓存与存储", icon: HardDrive },
];

const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ checked, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
      checked
        ? "bg-amber-500 border-amber-400"
        : "bg-white/[0.08] border-white/[0.12] hover:bg-white/[0.12]"
    }`}
  >
    <span
      className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform shadow ${
        checked ? "translate-x-4 bg-zinc-950" : "translate-x-0.5 bg-zinc-300"
      }`}
    />
  </button>
);

const SettingRow: React.FC<{
  title: string;
  desc?: string;
  children: React.ReactNode;
}> = ({ title, desc, children }) => (
  <div className="flex items-center justify-between gap-4 py-3 border-b border-white/[0.06] last:border-b-0">
    <div className="min-w-0">
      <div className="text-[12.5px] font-medium text-zinc-100">{title}</div>
      {desc && <div className="text-[11.5px] text-zinc-400 mt-0.5 leading-relaxed">{desc}</div>}
    </div>
    <div className="shrink-0">{children}</div>
  </div>
);

function SegmentGroup<T extends string | number>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (val: T) => void;
}) {
  return (
    <div className="inline-flex items-center p-0.5 rounded-lg bg-[#0b0d12] border border-white/[0.08]">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition whitespace-nowrap ${
              active
                ? "bg-amber-500 text-zinc-950 shadow-sm"
                : "text-zinc-400 hover:text-zinc-100"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function isOnCDrive(path?: string | null): boolean {
  if (!path) return false;
  const trimmed = path.trim();
  return /^c:[\\/]/i.test(trimmed);
}

export const SettingsModal: React.FC = () => {
  const store = usePhotoStore();
  const [activeTab, setActiveTab] = useState<SettingsTab>("appearance");
  const [confirmReset, setConfirmReset] = useState(false);

  // External tools live probes
  const [detectedEditors, setDetectedEditors] = useState<DetectedEditor[] | null>(null);
  const [scanningEditors, setScanningEditors] = useState(false);
  const [ffmpegStatus, setFfmpegStatus] = useState<FfmpegStatus | null>(null);
  const [probingFfmpeg, setProbingFfmpeg] = useState(false);
  const [busyCategory, setBusyCategory] = useState<string | null>(null);

  useEffect(() => {
    if (!store.settingsModalOpen) {
      setConfirmReset(false);
      return;
    }
    void store.refreshCacheStats();
  }, [store.settingsModalOpen]);

  // Auto-probe FFmpeg when switching to External Tools tab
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
    return () => {
      cancelled = true;
    };
  }, [store.settingsModalOpen, activeTab, store.settings.ffmpegPath]);

  // Close on Escape
  useEffect(() => {
    if (!store.settingsModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        store.setSettingsModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [store.settingsModalOpen]);

  if (!store.settingsModalOpen) return null;

  const s = store.settings;
  const stats = store.cacheStats;

  const pickExportDir = async () => {
    const dir = await api.pickFolderDialog("选择默认批量归档目录（推荐非 C 盘）");
    if (dir) {
      await store.updateSettings({ defaultExportDir: dir });
      store.pushToast("已更新默认归档目录", "success");
    }
  };

  const pickEditor = async () => {
    const exe = await api.pickExecutableDialog(
      "选择外部修图软件（如 Lightroom / Photoshop / Capture One）"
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
      const res = await api.checkFfmpegStatus(s.ffmpegPath);
      setFfmpegStatus(res);
      store.pushToast(
        res.available ? "FFmpeg 检测正常" : "未检测到可用的 FFmpeg",
        res.available ? "success" : "warn"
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
      label: "网格缩略图缓存",
      desc: "加快千张图库秒开与滚轮浏览",
      bytes: stats?.thumbsBytes ?? 0,
      files: stats?.thumbsFiles ?? 0,
      dotClass: "bg-amber-400",
      barClass: "bg-amber-400",
    },
    {
      id: "previews",
      label: "大图预览缓存",
      desc: "大图视图方向键零延迟翻页",
      bytes: stats?.previewsBytes ?? 0,
      files: stats?.previewsFiles ?? 0,
      dotClass: "bg-sky-400",
      barClass: "bg-sky-400",
    },
    {
      id: "full",
      label: "全尺寸 ARW 真解码缓存",
      desc: "100% 放大查对焦与调色时按需生成",
      bytes: stats?.fullBytes ?? 0,
      files: stats?.fullFiles ?? 0,
      dotClass: "bg-violet-400",
      barClass: "bg-violet-400",
    },
    {
      id: "share",
      label: "临时发图 JPG 缓存",
      desc: "复制/拖出纯 ARW 或带调色照片时生成的临时成品",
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
        onClick={(e) => e.stopPropagation()}
        className="pv-modal-in w-full max-w-3xl h-[610px] max-h-[88vh] rounded-2xl bg-[var(--pv-panel)] border border-white/[0.11] shadow-2xl overflow-hidden flex"
      >
        {/* Left Navigation Column */}
        <aside className="w-48 shrink-0 bg-[var(--pv-topbar)] border-r border-white/[0.07] flex flex-col">
          <div className="px-4 py-4 border-b border-white/[0.06] flex items-center gap-2">
            <Settings className="w-4 h-4 text-amber-400" />
            <span className="text-sm font-semibold text-zinc-100">偏好设置</span>
          </div>

          <nav className="flex-1 p-2.5 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setConfirmReset(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition text-left ${
                    active
                      ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                      : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05] border border-transparent"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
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
          {/* Panel Header */}
          <div className="px-6 py-3.5 border-b border-white/[0.07] flex items-center justify-between shrink-0 bg-[var(--pv-panel)]">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                {NAV_ITEMS.find((i) => i.id === activeTab)?.label}
              </h2>
              <p className="text-[11px] text-zinc-500 mt-0.5">
                {activeTab === "appearance" && "自定义网格排布、卡片信息密度、品牌强调色与启动习惯"}
                {activeTab === "culling" && "优化键盘刷卡选片、滚轮翻页、查对焦倍率与对比体验"}
                {activeTab === "transfer" && "控制微信/QQ 发图画质、默认复制格式与批量归档规则"}
                {activeTab === "tools" && "配置 Lightroom / Photoshop 等修图工具与 FFmpeg 视频引擎"}
                {activeTab === "storage" && "零 C 盘占用守护、分类清理图片缓存、自动容量上限与历史维护"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => store.setSettingsModalOpen(false)}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] transition"
              title="关闭设置 (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Scrollable Body */}
          <div
            key={activeTab}
            className="pv-tab-in flex-1 overflow-y-auto px-6 py-4 space-y-4 text-xs"
          >
            {/* TAB 1: 浏览与外观 */}
            {activeTab === "appearance" && (
              <>
                {/* Display Clarity, Font, Surface Tone & Engine Zoom */}
                <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-4 space-y-3">
                  <div>
                    <div className="text-[12.5px] font-semibold text-zinc-100">
                      护眼显示与文字清晰度
                    </div>
                    <div className="text-[11.5px] text-zinc-400 mt-0.5">
                      针对 Windows 高分/缩放屏优化字体渲染与暗房底色，缓解黑底白字光晕与视觉疲劳
                    </div>
                  </div>

                  {/* Surface Tone 3-card selector */}
                  <div className="grid grid-cols-3 gap-2.5">
                    {(
                      [
                        {
                          id: "graphite" as SurfaceTone,
                          name: "柔和石墨灰",
                          sub: "默认护眼 · 减少眩光",
                          swatch: "#14161C",
                        },
                        {
                          id: "studio" as SurfaceTone,
                          name: "专业中灰影棚",
                          sub: "Lightroom 风格零光晕",
                          swatch: "#1E2128",
                        },
                        {
                          id: "oled" as SurfaceTone,
                          name: "经典纯黑暗房",
                          sub: "极致深黑沉浸看图",
                          swatch: "#0B0C0F",
                        },
                      ] as const
                    ).map((tone) => {
                      const active = s.surfaceTone === tone.id;
                      return (
                        <button
                          key={tone.id}
                          type="button"
                          onClick={() =>
                            void store.updateSettings({ surfaceTone: tone.id })
                          }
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
                            {active && (
                              <Check className="w-3.5 h-3.5 text-amber-400 stroke-[3]" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold text-zinc-100 text-[11.5px] truncate">
                              {tone.name}
                            </div>
                            <div className="text-[10px] text-zinc-400 truncate">
                              {tone.sub}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="pt-1 border-t border-white/[0.06]">
                    <SettingRow
                      title="界面字体"
                      desc="优先使用现代可变字重黑体替代老旧微软雅黑，深底浅字笔画更饱满锐利"
                    >
                      <DarkSelect<UiFont>
                        value={s.uiFont}
                        onChange={(uiFont) => void store.updateSettings({ uiFont })}
                        className="min-w-[186px]"
                        options={[
                          {
                            value: "noto",
                            label: "思源黑体 · 高清防虚（推荐）",
                            desc: "可变字重 450，暗色最通透锐利",
                          },
                          {
                            value: "harmony",
                            label: "鸿蒙 / MiSans 现代黑体",
                            desc: "已安装时优先启用，未安装平滑回退思源",
                          },
                          {
                            value: "wenkai",
                            label: "霞鹜文楷 · 护眼柔和",
                            desc: "温和圆润字形，长时间阅读不刺眼",
                          },
                          {
                            value: "system",
                            label: "系统默认（微软雅黑）",
                            desc: "Windows 原生字体，方便对比切换效果",
                          },
                        ]}
                      />
                    </SettingRow>

                    <SettingRow
                      title="界面全局缩放（引擎级高清缩放）"
                      desc="调用 WebView2 原生缩放等比放大文字与图标，125% 缩放屏建议尝试 110%"
                    >
                      <SegmentGroup<number>
                        value={s.uiZoom}
                        onChange={(uiZoom) => void store.updateSettings({ uiZoom })}
                        options={[
                          { value: 1.0, label: "100%" },
                          { value: 1.1, label: "110%" },
                          { value: 1.15, label: "115%" },
                          { value: 1.25, label: "125%" },
                        ]}
                      />
                    </SettingRow>
                  </div>
                </div>

                <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] px-4">
                  <SettingRow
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
                    title="画廊按拍摄日期分组分隔"
                    desc="按时间排序时自动显示每日标题、张数、一键全选当天与右侧月份时间轴"
                  >
                    <ToggleSwitch
                      checked={s.groupByDate}
                      onChange={(groupByDate) =>
                        void store.updateSettings({ groupByDate })
                      }
                    />
                  </SettingRow>

                  <SettingRow
                    title="卡片底部显示拍摄参数"
                    desc="在文件名下方显示焦段、光圈、快门（无 EXIF 时显示文件大小）"
                  >
                    <ToggleSwitch
                      checked={s.showCardExif}
                      onChange={(showCardExif) => void store.updateSettings({ showCardExif })}
                    />
                  </SettingRow>

                  <SettingRow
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
                      <span className="w-9 text-right font-semibold text-amber-300 tabular-nums">
                        {s.defaultGridCols} 列
                      </span>
                    </div>
                  </SettingRow>

                  <SettingRow
                    title="默认排序方式"
                    desc="打开存储卡或目录后的默认排列顺序"
                  >
                    <DarkSelect<SortMode>
                      value={s.defaultSortMode}
                      onChange={(defaultSortMode) =>
                        void store.updateSettings({ defaultSortMode })
                      }
                      className="min-w-[152px]"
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
                </div>

                {/* Accent Theme */}
                <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-4 space-y-3">
                  <div>
                    <div className="text-xs font-medium text-zinc-100">界面强调色</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">
                      即时切换暗房主色调，荧光青柠与 Koma 拾帧品牌图标完美呼应
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    {(
                      [
                        {
                          id: "amber" as AccentTheme,
                          name: "索尼暖橙",
                          sub: "经典相机暗房风格",
                          swatch: "#F59E0B",
                        },
                        {
                          id: "lime" as AccentTheme,
                          name: "荧光青柠",
                          sub: "与品牌图标 #D5ED65 统一",
                          swatch: "#D5ED65",
                        },
                      ] as const
                    ).map((theme) => {
                      const active = s.accentTheme === theme.id;
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          onClick={() => void store.updateSettings({ accentTheme: theme.id })}
                          className={`flex items-center gap-3 p-3 rounded-xl border text-left transition ${
                            active
                              ? "bg-amber-500/12 border-amber-400/60"
                              : "bg-[#0d0f14] border-white/[0.07] hover:border-white/[0.18]"
                          }`}
                        >
                          <span
                            className="w-7 h-7 rounded-full shrink-0 border border-black/30 shadow-inner flex items-center justify-center"
                            style={{ backgroundColor: theme.swatch }}
                          >
                            {active && <Check className="w-4 h-4 text-zinc-950 stroke-[3]" />}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold text-zinc-100">{theme.name}</div>
                            <div className="text-[10px] text-zinc-500 truncate">{theme.sub}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Startup behavior & Motion toggle */}
                <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] px-4">
                  <SettingRow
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
                    title="启动软件时的默认行为"
                    desc="插卡即拍用户推荐开启“检测到索尼卡自动进入”"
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
                </div>
              </>
            )}

            {/* TAB 2: 选片与交互 */}
            {activeTab === "culling" && (
              <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] px-4">
                <SettingRow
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
                  title="大图视图鼠标滚轮行为"
                  desc="设为“翻页”时，未放大状态下滚动滚轮直接切上一张/下一张，按住 Ctrl+滚轮缩放"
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
              </div>
            )}

            {/* TAB 3: 复制与归档 */}
            {activeTab === "transfer" && (
              <>
                <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] px-4">
                  <SettingRow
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
                      <span className="w-10 text-right font-semibold text-amber-300 tabular-nums">
                        {s.shareJpegQuality}%
                      </span>
                    </div>
                  </SettingRow>

                  <SettingRow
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
                </div>

                <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-4 space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-100 mb-1">
                      默认批量归档根目录
                    </label>
                    <div className="text-[11px] text-zinc-500 mb-2">
                      打开批量导出弹窗时自动填入此路径，建议选择 D 盘或外接素材硬盘
                    </div>
                    <div className="flex gap-2">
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
                        className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 transition"
                      >
                        <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                        浏览
                      </button>
                      {s.defaultExportDir && (
                        <button
                          type="button"
                          onClick={() => void store.updateSettings({ defaultExportDir: "" })}
                          className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-200 transition"
                          title="清空默认目录"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="pt-1 border-t border-white/[0.06]">
                    <SettingRow
                      title="默认归档目录结构"
                      desc="按拍摄日期自动建文件夹，方便后期按天管理底片"
                    >
                      <DarkSelect<FolderOrganization>
                        value={s.defaultExportOrg}
                        onChange={(defaultExportOrg) =>
                          void store.updateSettings({ defaultExportOrg })
                        }
                        className="min-w-[168px]"
                        options={[
                          { value: "byDateYmd", label: "按日期 (2026-11-30)" },
                          { value: "byYearAndDate", label: "按年/日期 (2026/2026-11-30)" },
                          { value: "flat", label: "平铺不建子目录" },
                        ]}
                      />
                    </SettingRow>

                    <SettingRow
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
                  </div>
                </div>
              </>
            )}

            {/* TAB 4: 外部工具 */}
            {activeTab === "tools" && (
              <>
                {/* External Photo Editor */}
                <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-medium text-zinc-100">
                        外部专业修图软件
                      </div>
                      <div className="text-[11px] text-zinc-500 mt-0.5">
                        支持 Lightroom / Photoshop / Capture One / DxO / Affinity / darktable，留空则使用系统默认关联程序
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={scanningEditors}
                      onClick={() => void handleScanEditors()}
                      className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 flex items-center gap-1.5 shrink-0 transition"
                    >
                      {scanningEditors ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ScanSearch className="w-3.5 h-3.5" />
                      )}
                      一键扫描本机软件
                    </button>
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={s.externalEditorPath}
                      onChange={(e) =>
                        void store.updateSettings({ externalEditorPath: e.target.value })
                      }
                      placeholder="例如 D:\Adobe\Adobe Lightroom Classic\Lightroom.exe"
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
                    <div className="pt-1 flex flex-wrap gap-1.5">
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
                                ? "bg-amber-500 text-zinc-950 border-amber-400 font-semibold"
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
                </div>

                {/* FFmpeg configuration & live status */}
                <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-medium text-zinc-100">
                        FFmpeg 视频与 HIF 解码引擎
                      </div>
                      <div className="text-[11px] text-zinc-500 mt-0.5">
                        用于提取索尼 MP4/MOV 视频首帧缩略图与 10-bit HEIF (.HIF) 预览，留空自动从系统 PATH 检测
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={probingFfmpeg}
                      onClick={() => void handleReprobeFfmpeg()}
                      className="px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 shrink-0 transition"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${probingFfmpeg ? "animate-spin" : ""}`} />
                      重新检测
                    </button>
                  </div>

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
                            <div className="text-[10px] text-zinc-400 font-mono truncate">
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
                </div>
              </>
            )}

            {/* TAB 5: 缓存与存储 */}
            {activeTab === "storage" && (
              <>
                {/* Zero-C-Drive status & directory config */}
                <div
                  className={`p-4 rounded-xl border space-y-3 ${
                    cacheRootIsC
                      ? "bg-rose-500/[0.07] border-rose-500/30"
                      : "bg-emerald-500/[0.07] border-emerald-500/25"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className={`font-semibold flex items-center gap-1.5 ${
                        cacheRootIsC ? "text-rose-300" : "text-emerald-300"
                      }`}
                    >
                      {cacheRootIsC ? (
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                      ) : (
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                      )}
                      {cacheRootIsC
                        ? "提醒：当前图片缓存位于 C 盘，建议改到 D 盘或其他非系统盘"
                        : "零 C 盘占用守护中 · 所有运行数据与缓存均在非系统盘"}
                    </div>
                    {stats && (
                      <button
                        type="button"
                        onClick={() => void api.revealInExplorer(stats.dataRoot)}
                        className="text-[11px] text-zinc-200 hover:underline shrink-0"
                      >
                        打开数据目录
                      </button>
                    )}
                  </div>

                  {/* Portable Data Root */}
                  <div className="space-y-1">
                    <div className="text-[10px] text-zinc-400">
                      便携数据根目录（SQLite 选片数据库 + WebView2 浏览器数据）
                    </div>
                    <div className="text-[11px] text-zinc-300 break-all bg-black/30 rounded-lg px-2.5 py-1.5 font-mono">
                      {stats?.dataRoot || "加载中..."}
                    </div>
                  </div>

                  {/* Customizable Image Cache Root */}
                  <div className="space-y-1.5 pt-1 border-t border-white/[0.07]">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] text-zinc-400">
                        图片缓存存放目录（缩略图 / 大图 / 全尺寸 ARW / 临时发图）
                      </span>
                      {stats && (
                        <button
                          type="button"
                          onClick={() => void api.revealInExplorer(stats.cacheRoot)}
                          className="text-[10px] text-amber-300 hover:underline"
                        >
                          打开缓存目录
                        </button>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <div className="flex-1 text-[11px] text-zinc-200 break-all bg-black/30 rounded-lg px-2.5 py-1.5 font-mono">
                        {stats?.cacheRoot || s.customCacheDir || "默认项目内缓存目录"}
                      </div>
                      <button
                        type="button"
                        onClick={() => void pickCustomCacheDir()}
                        className="px-2.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100 flex items-center gap-1 shrink-0 transition"
                      >
                        <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                        更改目录
                      </button>
                      {s.customCacheDir && (
                        <button
                          type="button"
                          onClick={() => {
                            void store.updateSettings({ customCacheDir: "" });
                            store.pushToast("已恢复为默认 D 盘便携缓存目录", "success");
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.11] text-zinc-300 shrink-0 transition"
                          title="恢复默认项目内目录"
                        >
                          恢复默认
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Stacked Bar + Per-Category Cleanup */}
                <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-medium text-zinc-100">
                        磁盘缓存分布与精细清理
                      </div>
                      <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
                        当前图片缓存共 {stats?.totalFiles ?? 0} 个文件，合计{" "}
                        <b className="text-zinc-200">{formatBytes(totalImgBytes)}</b>
                        {s.cacheLimitMb > 0 ? ` / 上限 ${s.cacheLimitMb >= 1024 ? `${(s.cacheLimitMb / 1024).toFixed(s.cacheLimitMb % 1024 === 0 ? 0 : 1)} GB` : `${s.cacheLimitMb} MB`}` : "（不限容量）"}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyCategory !== null || totalImgBytes === 0}
                      onClick={() => void handleClearCategory("all")}
                      className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 disabled:opacity-40 text-rose-200 border border-rose-500/30 flex items-center gap-1.5 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      清空全部图片缓存
                    </button>
                  </div>

                  {/* Stacked progress visualization */}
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

                  {/* Category breakdown rows */}
                  <div className="divide-y divide-white/[0.05]">
                    {cacheRows.map((row) => (
                      <div
                        key={row.id}
                        className="py-2 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${row.dotClass}`} />
                          <div className="min-w-0">
                            <div className="text-zinc-200 font-medium">{row.label}</div>
                            <div className="text-[10px] text-zinc-500 truncate">{row.desc}</div>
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

                    {/* WebView2 runtime size (informational) */}
                    <div className="py-2 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0 bg-zinc-500" />
                        <div className="min-w-0">
                          <div className="text-zinc-300 font-medium">WebView2 运行时数据</div>
                          <div className="text-[10px] text-zinc-500">
                            锁定在便携目录内，避免写入 C:\Users\...\AppData（运行中不可直接删除）
                          </div>
                        </div>
                      </div>
                      <span className="text-[11px] text-zinc-400 tabular-nums shrink-0">
                        {formatBytes(stats?.webview2Bytes ?? 0)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Cache Limit (LRU Eviction) */}
                <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] px-4">
                  <SettingRow
                    title="图片缓存容量上限（自动按最旧淘汰）"
                    desc="超过上限时自动清理最久未使用的缩略图与解码文件，防止磁盘无限膨胀"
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
                </div>

                {/* Database history maintenance */}
                <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] px-4">
                  <SettingRow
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
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
