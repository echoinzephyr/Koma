import React from "react";
import {
  Archive,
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

export type SettingsTab =
  | "appearance"
  | "culling"
  | "transfer"
  | "tools"
  | "storage"
  | "about";

export const NAV_ITEMS: {
  id: SettingsTab;
  label: string;
  subtitle: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    id: "appearance",
    label: "浏览与外观",
    subtitle: "暗房/浅色底色、动态强调色、语言字体与画廊网格",
    icon: Palette,
  },
  {
    id: "culling",
    label: "选片与交互",
    subtitle: "选片节奏、峰值对焦色彩、滚轮与工作区面板",
    icon: SlidersHorizontal,
  },
  {
    id: "transfer",
    label: "发图与归档",
    subtitle: "快速发图、EXIF 参数相框默认输出与批量归档规则",
    icon: Send,
  },
  {
    id: "tools",
    label: "工具与 MCP",
    subtitle: "PhotoCraft / darktable 等外部修图、FFmpeg 与只读 MCP",
    icon: Wrench,
  },
  {
    id: "storage",
    label: "缓存与存储",
    subtitle: "HDD/SSD/CF/SD 介质优化、缓存路径与空间管理",
    icon: HardDrive,
  },
  {
    id: "about",
    label: "配置与关于",
    subtitle: "设置 JSON 备份迁移、版本信息与快捷键入口",
    icon: Info,
  },
];

export type AppearancePage = "interface" | "cover" | "gallery";

export const SEARCH_INDEX: {
  page?: AppearancePage;
  tab: SettingsTab;
  title: string;
  desc: string;
  keywords: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    tab: "appearance",
    page: "cover",
    title: "欢迎页封面与位置",
    desc: "内置照片、本地封面与左右布局",
    keywords: "封面 欢迎页 图片 照片 导入 换图 布局 左右 cover",
    icon: Film,
  },
  {
    tab: "appearance",
    title: "工作区底色（相纸白 / 石墨灰 / 中灰影棚 / 午夜深蓝 / 纯黑 / 浅色画廊）",
    desc: "调整暗房或日间浅色画廊背景色调",
    keywords: "光学档案 推荐配色 恢复升级前配色 底色 主题 黑色 浅色 亮色 暗房 午夜 背景 surface light dark",
    icon: Monitor,
  },
  {
    tab: "appearance",
    title: "界面语言（简体中文 / English）",
    desc: "切换界面语言显示偏好",
    keywords: "语言 英文 中文 i18n language english chinese",
    icon: Languages,
  },
  {
    tab: "appearance",
    title: "动态强调色 / 自定义 HEX / 跟随 Windows",
    desc: "10 款暗房与相机品牌预设、取色器与系统主题色联动",
    keywords: "信号绿 强调色 配色 颜色 主题色 琥珀 青柠 索尼 尼康 银盐 hex windows accent nikon",
    icon: Palette,
  },
  {
    tab: "appearance",
    title: "界面字体与缩放比例",
    desc: "选择界面字体与 90%–125% 缩放",
    keywords: "字体 缩放 思源 鸿蒙 文楷 微软雅黑 zoom font",
    icon: Type,
  },
  {
    tab: "appearance",
    page: "gallery",
    title: "画廊网格显示、列数与排序",
    desc: "缩略图比例、按日期分组、EXIF 角标与列数",
    keywords: "网格 缩略图 列数 排序 日期 角标",
    icon: LayoutGrid,
  },
  {
    tab: "appearance",
    page: "gallery",
    title: "界面过渡动效与启动行为",
    desc: "切换动效与插卡自动打开策略",
    keywords: "动效 动画 启动 欢迎页 索尼卡 尼康卡 相机卡 存储卡",
    icon: Zap,
  },
  {
    tab: "culling",
    title: "标记入选/淘汰/评星自动切图",
    desc: "P/X 标记或 1–5 评星后自动前进下一张",
    keywords: "入选 淘汰 评星 自动 下一张 选片",
    icon: FastForward,
  },
  {
    tab: "culling",
    title: "默认隐藏淘汰片",
    desc: "打开目录后自动过滤隐藏标 X 的淘汰照片",
    keywords: "隐藏 淘汰 过滤 rejected",
    icon: EyeOff,
  },
  {
    tab: "culling",
    title: "峰值对焦高亮颜色",
    desc: "切换荧光绿 / 徕卡红 / 监视青 / 高亮黄对焦轮廓",
    keywords: "峰值 对焦 peaking 颜色 红 绿 蓝 黄",
    icon: Focus,
  },
  {
    tab: "culling",
    title: "右侧参数栏、大图 EXIF 简栏与底部胶片带",
    desc: "默认展开侧栏、EXIF 浮层、滚轮与查对焦倍率",
    keywords: "右侧 参数栏 exif 胶片带 滚轮 放大 对比",
    icon: PanelRight,
  },
  {
    tab: "transfer",
    title: "复制发图默认格式、画质与限边",
    desc: "Ctrl+C 复制或拖出文件时的 JPG 质量与长边限制",
    keywords: "复制 拖出 发图 微信 画质 长边",
    icon: Send,
  },
  {
    tab: "transfer",
    title: "EXIF 参数相框默认格式 / 画质 / 尺寸与目录",
    desc: "设置相框默认 JPG/PNG/WebP 与保存路径",
    keywords: "相框 exif 边框 格式 png webp jpg 画质 尺寸 目录",
    icon: Sparkles,
  },
  {
    tab: "transfer",
    title: "批量归档默认目录、模式与 XMP 边车",
    desc: "设置默认归档路径、导出模式、目录结构与 XMP",
    keywords: "批量 归档 导出 xmp 目录 跳过",
    icon: Archive,
  },
  {
    tab: "tools",
    title: "外部修图软件与优先格式（PhotoCraft / Lightroom / darktable）",
    desc: "PhotoCraft / Lightroom / Photoshop / Capture One / darktable / RawTherapee 路径偏好",
    keywords: "外部 修图 photocraft lightcraft lightroom photoshop capture one darktable rawtherapee gimp",
    icon: Wrench,
  },
  {
    tab: "tools",
    title: "FFmpeg 视频与 HIF 解码引擎",
    desc: "配置 FFmpeg 路径并检测可用状态",
    keywords: "ffmpeg 视频 hif heif 解码",
    icon: Film,
  },
  {
    tab: "tools",
    title: "MCP 只读摄影库联动（配合 PhotoCraft / AI 助手）",
    desc: "画廊联动开关、koma-mcp 状态检测与一键复制客户端配置 JSON",
    keywords: "mcp ai claude cursor antigravity codex photocraft 助手 联动 管道 自动化 只读",
    icon: Cpu,
  },
  {
    tab: "storage",
    title: "磁盘介质与 I/O 优化（HDD / SSD / CFexpress / SD）",
    desc: "查看各盘符硬件识别与并发策略，支持按盘四档覆写",
    keywords: "hdd ssd nvme sata cf cfexpress sd 读卡器 机械盘 固态 硬盘 优化 并发 io 盘符",
    icon: Gauge,
  },
  {
    tab: "storage",
    title: "缓存目录、容量上限与清理",
    desc: "更改缓存存放盘符、设置 LRU 上限与分类清理",
    keywords: "缓存 目录 清理 上限 存储 c盘",
    icon: Database,
  },
  {
    tab: "about",
    title: "品牌与机型配置（data/profiles/*.toml）",
    desc: "免编译加载自定义相机品牌、存储卡识别规则、RAW 扩展名与创意工坊机型",
    keywords: "品牌 机型 尼康 索尼 佳能 富士 toml profile profiles 配置 模板 热重载 nikon sony",
    icon: Layers,
  },
  {
    tab: "about",
    title: "导出 / 导入设置 JSON 备份",
    desc: "换机迁移或恢复全部偏好设置",
    keywords: "导出 导入 备份 迁移 json 配置",
    icon: FileJson,
  },
  {
    tab: "about",
    title: "关于 Koma 拾帧与快捷键一览",
    desc: "查看版本号、便携模式信息与快捷键表",
    keywords: "关于 版本 快捷键 about",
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
  headerRight?: React.ReactNode;
  accent?: "default" | "warn";
  bodyClassName?: string;
  children: React.ReactNode;
}> = ({
  icon: Icon,
  title,
  subtitle,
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
      className={`px-4 py-3 border-b flex items-center justify-between gap-3 flex-wrap ${
        accent === "warn"
          ? "bg-amber-500/[0.06] border-amber-500/20"
          : "bg-white/[0.025] border-white/[0.06]"
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className={`w-7 h-7 border flex items-center justify-center shrink-0 ${
            accent === "warn"
              ? "bg-amber-500/18 border-amber-400/35 text-amber-300"
              : "bg-amber-500/12 border-amber-400/22 text-amber-300"
          }`}
        >
          <Icon className="w-3.5 h-3.5" />
        </span>
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-zinc-100 leading-tight">
            {title}
          </div>
          {subtitle && (
            <div className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
              {subtitle}
            </div>
          )}
        </div>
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
  children: React.ReactNode;
}> = ({ icon: Icon, title, desc, children }) => (
  <div className="oa-setting-row group flex items-center justify-between gap-4 py-3 border-b border-white/[0.055] last:border-b-0">
    <div className="flex items-start gap-3 min-w-0">
      {Icon && (
        <span className="mt-0.5 w-7 h-7 bg-white/[0.04] border border-white/[0.07] text-zinc-400 group-hover:text-amber-300 group-hover:border-amber-400/25 flex items-center justify-center shrink-0 transition">
          <Icon className="w-3.5 h-3.5" />
        </span>
      )}
      <div className="min-w-0">
        <div className="text-[12.5px] font-medium text-zinc-100 leading-snug">
          {title}
        </div>
        {desc && (
          <div className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
            {desc}
          </div>
        )}
      </div>
    </div>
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

export function hardwareKindMeta(kind: StorageHardwareKind): {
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
        label: "便携固态",
        badgeClass: "bg-teal-500/14 text-teal-300 border-teal-500/35",
        icon: HardDrive,
      };
    case "sdCard":
      return {
        label: "SD 存储卡",
        badgeClass: "bg-sky-500/14 text-sky-300 border-sky-500/35",
        icon: Layers,
      };
    case "hdd":
      return {
        label: "机械硬盘 HDD",
        badgeClass: "bg-amber-500/14 text-amber-300 border-amber-500/35",
        icon: Disc,
      };
    case "network":
      return {
        label: "网络盘 / NAS",
        badgeClass: "bg-violet-500/14 text-violet-300 border-violet-500/35",
        icon: Network,
      };
    default:
      return {
        label: "常规磁盘",
        badgeClass: "bg-zinc-500/15 text-zinc-300 border-white/15",
        icon: HardDrive,
      };
  }
}

export function effectiveMediaSummary(
  media: StorageMediaMode,
  readConcurrency: number,
  exportStreams: number,
): string {
  switch (media) {
    case "fast":
      return `高速并发 / ${readConcurrency} 读 / ${exportStreams} 导出流`;
    case "fastCard":
      return `高速卡模式 / ${readConcurrency} 读 / ${exportStreams} 导出流`;
    case "constrained":
      return `护卡限流 / ${readConcurrency} 读 / ${exportStreams} 导出 / EXIF 缓存`;
    case "mechanical":
      return "机械盘保护 / 单线程互斥防抖动 / 顺序扫与 EXIF 缓存";
  }
}
