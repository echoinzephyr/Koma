import React from "react";
import {
  Archive,
  ArrowDownToLine,
  Cpu,
  Database,
  Disc,
  EyeOff,
  FastForward,
  FileJson,
  Film,
  Focus,
  Gauge,
  HardDrive,
  Info,
  Languages,
  Layers,
  LayoutGrid,
  Monitor,
  Network,
  Palette,
  PanelRight,
  Send,
  SlidersHorizontal,
  Sparkles,
  Type,
  Wrench,
  Zap,
} from "lucide-react";
import type { StorageHardwareKind, StorageMediaMode } from "../../types/media";
import { SettingHelpTip } from "./SettingHelpTip";

export type SettingsTab =
  | "appearance"
  | "culling"
  | "transfer"
  | "tools"
  | "storage"
  | "update"
  | "about";

export const NAV_ITEMS: {
  id: SettingsTab;
  label: string;
  labelEn: string;
  subtitle: string;
  subtitleEn: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    id: "appearance",
    label: "浏览与外观",
    labelEn: "Appearance",
    subtitle: "暗房/浅色底色、动态强调色、语言字体与画廊网格",
    subtitleEn: "Surface tones, accent colors, language, font, and gallery grid",
    icon: Palette,
  },
  {
    id: "culling",
    label: "选片与交互",
    labelEn: "Culling & Controls",
    subtitle: "选片节奏、峰值对焦色彩、滚轮与工作区面板",
    subtitleEn: "Auto-advance, focus peaking, wheel controls, and panels",
    icon: SlidersHorizontal,
  },
  {
    id: "transfer",
    label: "发图与归档",
    labelEn: "Share & Archive",
    subtitle: "快速发图、EXIF 参数相框默认输出与批量归档规则",
    subtitleEn: "Quick share, EXIF frame defaults, and batch archive rules",
    icon: Send,
  },
  {
    id: "tools",
    label: "工具与 MCP",
    labelEn: "Tools & MCP",
    subtitle: "PhotoCraft / darktable 等外部修图、FFmpeg 与只读 MCP",
    subtitleEn: "External editors, FFmpeg decoder, and read-only MCP bridge",
    icon: Wrench,
  },
  {
    id: "storage",
    label: "缓存与存储",
    labelEn: "Cache & Storage",
    subtitle: "HDD/SSD/CF/SD 介质优化、缓存路径与空间管理",
    subtitleEn: "Disk media I/O profiles, cache paths, and cleanup",
    icon: HardDrive,
  },
  {
    id: "update",
    label: "软件更新",
    labelEn: "Software Update",
    subtitle: "检查 GitHub Releases 新版本、下载校验与一键更新",
    subtitleEn: "Check GitHub Releases, verify SHA-256, and install updates",
    icon: ArrowDownToLine,
  },
  {
    id: "about",
    label: "配置与关于",
    labelEn: "Config & About",
    subtitle: "设置 JSON 备份迁移、版本信息与快捷键入口",
    subtitleEn: "Camera profiles, settings backup, version info, and shortcuts",
    icon: Info,
  },
];

export type AppearancePage = "interface" | "cover" | "gallery";

export const SEARCH_INDEX: {
  page?: AppearancePage;
  tab: SettingsTab;
  title: string;
  titleEn: string;
  desc: string;
  descEn: string;
  keywords: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    tab: "appearance",
    page: "cover",
    title: "欢迎页封面、立体书架与相簿偏好",
    titleEn: "Welcome Cover, Bookshelf & Photobook",
    desc: "内置封面、立体书架陈列、精装影集与相簿默认装帧/纸张",
    descEn: "Welcome covers, bookshelf display mode, and photobook defaults",
    keywords: "封面 欢迎页 图片 照片 导入 换图 布局 左右 书架 相簿 影集 装帧 纸张 精装 摊开 年鉴 cover welcome bookshelf photobook album spread hardcover annual",
    icon: Film,
  },
  {
    tab: "appearance",
    title: "工作区底色（跟随系统 / 相纸白 / 石墨灰 / 中灰影棚 / 午夜深蓝 / 纯黑 / 浅色画廊）",
    titleEn: "Workspace Surface (System / Paper / Graphite / Studio / Midnight / OLED / Light)",
    desc: "随系统深浅色自动切换，或手动指定暗房与日间画廊底色",
    descEn: "Follow OS theme automatically or choose a darkroom / daylight surface",
    keywords: "跟随系统 自动 system auto 光学档案 推荐配色 恢复升级前配色 底色 主题 黑色 浅色 亮色 暗房 午夜 背景 surface light dark theme",
    icon: Monitor,
  },
  {
    tab: "appearance",
    title: "界面语言（简体中文 / English）",
    titleEn: "Interface Language (Simplified Chinese / English)",
    desc: "切换界面语言显示偏好",
    descEn: "Switch interface display language",
    keywords: "语言 英文 中文 i18n language english chinese",
    icon: Languages,
  },
  {
    tab: "appearance",
    title: "动态强调色 / 自定义 HEX / 跟随 Windows",
    titleEn: "Accent Color / Custom HEX / Follow Windows",
    desc: "10 款暗房与相机品牌预设、取色器与系统主题色联动",
    descEn: "10 curated presets, color picker, and Windows accent sync",
    keywords: "信号绿 强调色 配色 颜色 主题色 琥珀 青柠 索尼 尼康 银盐 hex windows accent nikon color",
    icon: Palette,
  },
  {
    tab: "appearance",
    title: "界面字体与缩放比例",
    titleEn: "Interface Font & UI Scale",
    desc: "选择界面字体与 90%–125% 缩放",
    descEn: "Choose UI font family and 90%–125% zoom scale",
    keywords: "字体 缩放 思源 鸿蒙 文楷 微软雅黑 zoom font scale",
    icon: Type,
  },
  {
    tab: "appearance",
    page: "gallery",
    title: "画廊网格显示、列数与排序",
    titleEn: "Gallery Grid, Columns & Default Sort",
    desc: "缩略图比例、按日期分组、EXIF 角标与列数",
    descEn: "Thumbnail crop, date grouping, EXIF badges, columns, and sort",
    keywords: "网格 缩略图 列数 排序 日期 角标 grid thumbnail sort columns",
    icon: LayoutGrid,
  },
  {
    tab: "appearance",
    page: "gallery",
    title: "界面过渡动效与启动行为",
    titleEn: "Transitions & Startup Behavior",
    desc: "切换动效与插卡自动打开策略",
    descEn: "Configure UI animations and auto-open camera card on launch",
    keywords: "动效 动画 启动 欢迎页 索尼卡 尼康卡 相机卡 存储卡 animation startup card",
    icon: Zap,
  },
  {
    tab: "culling",
    title: "标记入选/淘汰/评星自动切图",
    titleEn: "Auto-Advance on Flag / Rating",
    desc: "P/X 标记或 1–5 评星后自动前进下一张",
    descEn: "Automatically move to next frame after P/X flag or 1–5 star rating",
    keywords: "入选 淘汰 评星 自动 下一张 选片 pick reject rate auto advance",
    icon: FastForward,
  },
  {
    tab: "culling",
    title: "默认隐藏淘汰片",
    titleEn: "Hide Rejected Photos by Default",
    desc: "打开目录后自动过滤隐藏标 X 的淘汰照片",
    descEn: "Automatically filter out X-rejected frames when opening a folder",
    keywords: "隐藏 淘汰 过滤 rejected hide",
    icon: EyeOff,
  },
  {
    tab: "culling",
    title: "峰值对焦高亮颜色",
    titleEn: "Focus Peaking Highlight Color",
    desc: "切换荧光绿 / 徕卡红 / 监视青 / 高亮黄对焦轮廓",
    descEn: "Choose Lime, Leica Red, Cyan, or Yellow focus edge overlay",
    keywords: "峰值 对焦 peaking 颜色 红 绿 蓝 黄 focus color",
    icon: Focus,
  },
  {
    tab: "culling",
    title: "右侧参数栏、大图 EXIF 简栏与底部胶片带",
    titleEn: "Inspector, Loupe EXIF Bar & Filmstrip",
    desc: "默认展开侧栏、EXIF 浮层、滚轮与查对焦倍率",
    descEn: "Default panel states, mouse wheel mode, and zoom check level",
    keywords: "右侧 参数栏 exif 胶片带 滚轮 放大 对比 inspector filmstrip wheel zoom compare",
    icon: PanelRight,
  },
  {
    tab: "transfer",
    title: "复制发图默认格式、画质与限边",
    titleEn: "Quick Share Format, Quality & Max Edge",
    desc: "Ctrl+C 复制或拖出文件时的 JPG 质量与长边限制",
    descEn: "JPEG quality and long-edge resize for Ctrl+C copy and drag-out",
    keywords: "复制 拖出 发图 微信 画质 长边 copy drag share quality",
    icon: Send,
  },
  {
    tab: "transfer",
    title: "EXIF 参数相框默认格式 / 画质 / 尺寸与目录",
    titleEn: "EXIF Frame Output Defaults",
    desc: "设置相框默认 JPG/PNG/WebP 与保存路径",
    descEn: "Default JPG/PNG/WebP format, quality, size, and output directory",
    keywords: "相框 exif 边框 格式 png webp jpg 画质 尺寸 目录 frame border",
    icon: Sparkles,
  },
  {
    tab: "transfer",
    title: "批量归档默认目录、模式与 XMP 边车",
    titleEn: "Batch Archive Defaults & XMP Sidecar",
    desc: "设置默认归档路径、导出模式、目录结构与 XMP",
    descEn: "Default archive root, file pairing mode, folder structure, and XMP",
    keywords: "批量 归档 导出 xmp 目录 跳过 export archive batch",
    icon: Archive,
  },
  {
    tab: "tools",
    title: "外部修图软件与优先格式（PhotoCraft / Lightroom / darktable）",
    titleEn: "External Photo Editor & File Preference",
    desc: "PhotoCraft / Lightroom / Photoshop / Capture One / darktable / RawTherapee 路径偏好",
    descEn: "Configure PhotoCraft, Lightroom, Photoshop, Capture One, or darktable",
    keywords: "外部 修图 photocraft lightcraft lightroom photoshop capture one darktable rawtherapee gimp editor",
    icon: Wrench,
  },
  {
    tab: "tools",
    title: "FFmpeg 视频与 HIF 解码引擎",
    titleEn: "FFmpeg Video & HIF Decoder",
    desc: "配置 FFmpeg 路径并检测可用状态",
    descEn: "Configure custom FFmpeg executable path and verify availability",
    keywords: "ffmpeg 视频 hif heif 解码 video",
    icon: Film,
  },
  {
    tab: "tools",
    title: "MCP 只读摄影库联动（配合 PhotoCraft / AI 助手）",
    titleEn: "Read-Only MCP Gallery Bridge",
    desc: "画廊联动开关、koma-mcp 状态检测与一键复制客户端配置 JSON",
    descEn: "Enable local read-only MCP bridge and copy client JSON config",
    keywords: "mcp ai claude cursor antigravity codex photocraft 助手 联动 管道 自动化 只读",
    icon: Cpu,
  },
  {
    tab: "storage",
    title: "磁盘介质与 I/O 优化（HDD / SSD / CFexpress / SD）",
    titleEn: "Disk Media & I/O Optimization",
    desc: "查看各盘符硬件识别与并发策略，支持按盘四档覆写",
    descEn: "Inspect hardware detection and override per-drive concurrency profile",
    keywords: "hdd ssd nvme sata cf cfexpress sd 读卡器 机械盘 固态 硬盘 优化 并发 io 盘符 disk drive",
    icon: Gauge,
  },
  {
    tab: "storage",
    title: "缓存目录、容量上限与清理",
    titleEn: "Cache Directory, Quota & Cleanup",
    desc: "更改缓存存放盘符、设置 LRU 上限与分类清理",
    descEn: "Change cache folder, configure LRU quota, and clear cache buckets",
    keywords: "缓存 目录 清理 上限 存储 c盘 cache storage cleanup",
    icon: Database,
  },
  {
    tab: "update",
    title: "软件更新与检查新版本",
    titleEn: "Software Update & Release Channel",
    desc: "从 GitHub Releases 检查更新、下载校验、安装与镜像加速",
    descEn: "Check GitHub Releases, verify SHA-256, install updates, or set mirror",
    keywords: "更新 检查更新 版本 升级 镜像 测试版 beta rc github release update upgrade mirror",
    icon: ArrowDownToLine,
  },
  {
    tab: "about",
    title: "品牌与机型配置（data/profiles/*.toml）",
    titleEn: "Camera Brand & Model Profiles (data/profiles/*.toml)",
    desc: "免编译加载自定义相机品牌、存储卡识别规则、RAW 扩展名与创意工坊机型",
    descEn: "Hot-load custom camera brands, card rules, RAW extensions, and studio models",
    keywords: "品牌 机型 尼康 索尼 佳能 富士 toml profile profiles 配置 模板 热重载 nikon sony",
    icon: Layers,
  },
  {
    tab: "about",
    title: "导出 / 导入设置 JSON 备份",
    titleEn: "Export / Import Settings JSON Backup",
    desc: "换机迁移或恢复全部偏好设置",
    descEn: "Migrate or restore all preferences via JSON backup",
    keywords: "导出 导入 备份 迁移 json 配置 backup import export",
    icon: FileJson,
  },
  {
    tab: "about",
    title: "关于 Koma 拾帧与快捷键一览",
    titleEn: "About Koma & Keyboard Shortcuts",
    desc: "查看版本号、便携模式信息与快捷键表",
    descEn: "View version info, portable mode details, and keyboard shortcuts",
    keywords: "关于 版本 快捷键 about shortcuts",
    icon: Info,
  },
];

export const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ checked, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-5 w-9 shrink-0 items-center border transition-colors ${
      checked
        ? "bg-amber-500 border-amber-400"
        : "bg-white/[0.08] border-white/[0.12] hover:bg-white/[0.12]"
    }`}
  >
    <span
      className={`inline-block h-3.5 w-3.5 transform transition-transform shadow ${
        checked
          ? "translate-x-4 bg-[var(--pv-accent-fg)]"
          : "translate-x-0.5 bg-zinc-300"
      }`}
    />
  </button>
);

export const SettingsSection: React.FC<{
  icon: React.FC<{ className?: string }>;
  title: string;
  subtitle?: string;
  meta?: React.ReactNode;
  headerRight?: React.ReactNode;
  accent?: "default" | "warn";
  bodyClassName?: string;
  children: React.ReactNode;
}> = ({
  icon: Icon,
  title,
  subtitle,
  meta,
  headerRight,
  accent = "default",
  bodyClassName = "px-4 py-1",
  children,
}) => (
  <section
    className={`oa-section border-t overflow-hidden ${
      accent === "warn"
        ? "bg-amber-500/[0.045] border-amber-500/30"
        : "bg-white/[0.032] border-white/[0.085]"
    }`}
  >
    <div
      className={`px-4 py-2.5 border-b flex items-center justify-between gap-3 flex-wrap ${
        accent === "warn"
          ? "bg-amber-500/[0.06] border-amber-500/20"
          : "bg-white/[0.025] border-white/[0.06]"
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
        <SettingHelpTip
          text={subtitle}
          className="inline-flex items-center gap-2.5 min-w-0"
        >
          <span
            className={`w-7 h-7 border flex items-center justify-center shrink-0 ${
              accent === "warn"
                ? "bg-amber-500/18 border-amber-400/35 text-amber-300"
                : "bg-amber-500/12 border-amber-400/22 text-amber-300"
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
          </span>
          <div className="text-[13px] font-semibold text-zinc-100 leading-tight">
            {title}
          </div>
        </SettingHelpTip>
        {meta && (
          <div className="text-[11px] font-mono text-zinc-400 tabular-nums whitespace-nowrap">
            {meta}
          </div>
        )}
      </div>
      {headerRight && <div className="shrink-0">{headerRight}</div>}
    </div>
    <div className={bodyClassName}>{children}</div>
  </section>
);

export const SettingRow: React.FC<{
  icon?: React.FC<{ className?: string }>;
  title: string;
  desc?: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
}> = ({ icon: Icon, title, desc, badge, children }) => (
  <div className="oa-setting-row group flex items-center justify-between gap-4 py-2.5 border-b border-white/[0.055] last:border-b-0">
    <SettingHelpTip
      text={desc}
      className="flex items-center gap-3 min-w-0 flex-1"
    >
      {Icon && (
        <span className="oa-row-icon w-7 h-7 bg-white/[0.04] border border-white/[0.07] text-zinc-400 group-hover:text-amber-300 group-hover:border-amber-400/25 flex items-center justify-center shrink-0 transition">
          <Icon className="w-3.5 h-3.5" />
        </span>
      )}
      <div className="text-[12.5px] font-medium text-zinc-100 leading-snug">
        {title}
      </div>
      {badge && (
        <div className="text-[10.5px] font-mono text-zinc-400 tabular-nums shrink-0">
          {badge}
        </div>
      )}
    </SettingHelpTip>
    <div className="shrink-0">{children}</div>
  </div>
);

export function SegmentGroup<T extends string | number>({
  value,
  options,
  onChange,
  compact = false,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (val: T) => void;
  compact?: boolean;
}) {
  return (
    <div className="oa-settings-segment inline-flex items-center p-0.5 bg-[var(--pv-input)] border border-white/[0.08]">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            aria-pressed={active}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`${compact ? "px-2 py-0.5 text-[10.5px]" : "px-2.5 py-1 text-[11px]"} font-medium transition whitespace-nowrap ${
              active
                ? "bg-amber-500 text-[var(--pv-accent-fg)] font-semibold"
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

export function isOnCDrive(path?: string | null): boolean {
  if (!path) return false;
  const trimmed = path.trim();
  return /^c:[\\/]/i.test(trimmed);
}

export function hardwareKindMeta(
  kind: StorageHardwareKind,
  isEn = false,
): {
  label: string;
  badgeClass: string;
  icon: React.FC<{ className?: string }>;
} {
  switch (kind) {
    case "nvmeSsd":
      return {
        label: "NVMe SSD",
        badgeClass: "bg-emerald-500/12 text-emerald-300 border-emerald-500/30",
        icon: Zap,
      };
    case "sataSsd":
      return {
        label: "SATA SSD",
        badgeClass: "bg-emerald-500/12 text-emerald-300 border-emerald-500/30",
        icon: HardDrive,
      };
    case "cfexpress":
      return {
        label: "CFexpress",
        badgeClass: "bg-cyan-500/14 text-cyan-300 border-cyan-500/35",
        icon: Cpu,
      };
    case "portableSsd":
      return {
        label: isEn ? "Portable SSD" : "便携固态",
        badgeClass: "bg-teal-500/14 text-teal-300 border-teal-500/35",
        icon: HardDrive,
      };
    case "sdCard":
      return {
        label: isEn ? "SD Card" : "SD 存储卡",
        badgeClass: "bg-sky-500/14 text-sky-300 border-sky-500/35",
        icon: Layers,
      };
    case "hdd":
      return {
        label: isEn ? "HDD" : "机械硬盘 HDD",
        badgeClass: "bg-amber-500/14 text-amber-300 border-amber-500/35",
        icon: Disc,
      };
    case "network":
      return {
        label: isEn ? "Network / NAS" : "网络盘 / NAS",
        badgeClass: "bg-violet-500/14 text-violet-300 border-violet-500/35",
        icon: Network,
      };
    default:
      return {
        label: isEn ? "Standard Disk" : "常规磁盘",
        badgeClass: "bg-zinc-500/15 text-zinc-300 border-white/15",
        icon: HardDrive,
      };
  }
}

export function effectiveMediaSummary(
  media: StorageMediaMode,
  readConcurrency: number,
  exportStreams: number,
  isEn = false,
): string {
  switch (media) {
    case "fast":
      return isEn
        ? `High Speed / ${readConcurrency} reads / ${exportStreams} exports`
        : `高速并发 / ${readConcurrency} 读 / ${exportStreams} 导出流`;
    case "fastCard":
      return isEn
        ? `Fast Card / ${readConcurrency} reads / ${exportStreams} exports`
        : `高速卡模式 / ${readConcurrency} 读 / ${exportStreams} 导出流`;
    case "constrained":
      return isEn
        ? `Card Safe / ${readConcurrency} reads / ${exportStreams} export / EXIF cache`
        : `护卡限流 / ${readConcurrency} 读 / ${exportStreams} 导出 / EXIF 缓存`;
    case "mechanical":
      return isEn
        ? "HDD Safe / serialized I/O & EXIF cache"
        : "机械盘保护 / 单线程互斥防抖动 / 顺序扫与 EXIF 缓存";
  }
}
