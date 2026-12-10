import React from "react";
import {
  ArrowRight,
  Clock,
  Film,
  Folder,
  FolderOpen,
  HardDrive,
  Keyboard,
  Loader2,
  MemoryStick,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { usePhotoStore } from "../store/usePhotoStore";
import {
  driveDeviceBadge,
  formatBytes,
  type DriveInfo,
} from "../types/media";
import { BrandIcon } from "./BrandIcon";
import { EjectIcon } from "./EjectIcon";

interface WelcomeViewProps {
  isDragOver?: boolean;
}

interface RecentFolderMeta {
  title: string;
  subtitle: string;
  isDrive: boolean;
  isSonyCard: boolean;
  isRemovable: boolean;
}

const FEATURE_HIGHLIGHTS = [
  "ARW + JPG/HIF 自动成组",
  "毫秒级预览",
  "100% 连拍对比",
  "轻量调色直出",
];

function formatRecentFolder(
  rawPath: string,
  drives: DriveInfo[],
): RecentFolderMeta {
  const trimmed = rawPath.trim().replace(/[\\/]+$/, "");
  const driveMatch = /^([a-zA-Z]):$/.exec(trimmed);
  if (driveMatch) {
    const letter = `${driveMatch[1].toUpperCase()}:`;
    const matched = drives.find(
      (d) => d.letter.toUpperCase() === letter,
    );
    if (matched) {
      return {
        title: `${matched.label} (${matched.letter})`,
        subtitle: matched.mountPath,
        isDrive: true,
        isSonyCard: matched.isSonyCard,
        isRemovable: matched.isRemovable || matched.hasDcim,
      };
    }
    return {
      title: `磁盘 (${letter})`,
      subtitle: `${letter}\\`,
      isDrive: true,
      isSonyCard: false,
      isRemovable: false,
    };
  }

  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  const name = parts.pop() || rawPath;
  const parent = parts.join("\\");
  return {
    title: name,
    subtitle: parent || rawPath,
    isDrive: false,
    isSonyCard: false,
    isRemovable: false,
  };
}

export const WelcomeView: React.FC<WelcomeViewProps> = ({
  isDragOver = false,
}) => {
  const {
    drives,
    loadingDrives,
    ejectingMounts,
    refreshDrives,
    ejectDrive,
    openFolder,
    browseAndOpenFolder,
    settings,
    updateSettings,
    clearRecentFolders,
    setShortcutsModalOpen,
  } = usePhotoStore();

  const cardDrives = drives.filter(
    (d) =>
      d.isSonyCard ||
      d.isRemovable ||
      d.hasDcim ||
      Boolean(d.canEject) ||
      Boolean(d.ejectBlockReason),
  );
  const isProbing = loadingDrives || drives.some((d) => d.probing);
  const recentFolders = settings.recentFolders.slice(0, 6);

  const removeRecentFolder = (dir: string) => {
    const next = settings.recentFolders.filter((item) => item !== dir);
    void updateSettings({ recentFolders: next });
  };

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[var(--pv-bg)] relative flex flex-col items-center justify-between px-6 py-7 sm:py-9">
      {/* Subtle darkroom dot matrix texture */}
      <div className="welcome-dot-grid pointer-events-none absolute inset-0" />

      {/* Theme-aware ambient darkroom radial glow */}
      <div
        className={`welcome-ambient-aura pointer-events-none absolute top-[28%] left-1/2 -translate-x-1/2 -translate-y-1/2 w-[620px] h-[340px] rounded-full blur-[125px] transition-opacity duration-300 ${
          isDragOver ? "opacity-50 scale-105" : "opacity-25"
        }`}
      />

      {/* Main Centered Launchpad */}
      <div className="w-full max-w-2xl relative z-10 my-auto flex flex-col gap-6">
        {/* Hero + Viewfinder Dropzone Stage */}
        <section
          className={`relative rounded-3xl px-6 py-8 sm:px-10 sm:py-9 text-center transition-all duration-200 overflow-hidden ${
            isDragOver
              ? "bg-amber-500/[0.08] border border-amber-400/75 ring-1 ring-amber-400/30 shadow-[0_24px_60px_rgba(0,0,0,0.45)] scale-[1.01]"
              : "bg-[var(--pv-panel)]/70 border border-white/[0.07] shadow-[0_20px_50px_rgba(0,0,0,0.32)] backdrop-blur-sm"
          }`}
        >
          {/* Minimal camera-viewfinder corner brackets */}
          <span
            className={`pointer-events-none absolute top-3.5 left-3.5 w-3.5 h-3.5 border-t-[1.5px] border-l-[1.5px] rounded-tl-sm transition-colors duration-200 ${
              isDragOver ? "border-amber-400" : "border-white/[0.16]"
            }`}
          />
          <span
            className={`pointer-events-none absolute top-3.5 right-3.5 w-3.5 h-3.5 border-t-[1.5px] border-r-[1.5px] rounded-tr-sm transition-colors duration-200 ${
              isDragOver ? "border-amber-400" : "border-white/[0.16]"
            }`}
          />
          <span
            className={`pointer-events-none absolute bottom-3.5 left-3.5 w-3.5 h-3.5 border-b-[1.5px] border-l-[1.5px] rounded-bl-sm transition-colors duration-200 ${
              isDragOver ? "border-amber-400" : "border-white/[0.16]"
            }`}
          />
          <span
            className={`pointer-events-none absolute bottom-3.5 right-3.5 w-3.5 h-3.5 border-b-[1.5px] border-r-[1.5px] rounded-br-sm transition-colors duration-200 ${
              isDragOver ? "border-amber-400" : "border-white/[0.16]"
            }`}
          />

          <div className="flex flex-col items-center">
            {/* Optical Large Brand Emblem (auto-follows Amber / Lime accent theme) */}
            <div
              className={`mb-4 transition-transform duration-200 ${
                isDragOver ? "scale-105" : ""
              }`}
            >
              <BrandIcon
                variant="large"
                className="w-16 h-16 drop-shadow-[0_14px_32px_rgba(0,0,0,0.55)]"
              />
            </div>

            <h1 className="text-[25px] font-semibold tracking-tight text-zinc-100 leading-tight">
              Koma 拾帧
            </h1>

            <p
              className={`mt-2 text-sm transition-colors ${
                isDragOver
                  ? "text-amber-300 font-medium"
                  : "text-zinc-300"
              }`}
            >
              {isDragOver
                ? "松开鼠标即可扫描并导入该目录"
                : "把索尼存储卡或照片目录拖到这里"}
            </p>

            {/* Value proposition chips */}
            <div className="mt-3.5 flex flex-wrap items-center justify-center gap-1.5">
              {FEATURE_HIGHLIGHTS.map((item) => (
                <span
                  key={item}
                  className="px-2.5 py-0.5 rounded-full text-[11px] text-zinc-400 bg-white/[0.035] border border-white/[0.06]"
                >
                  {item}
                </span>
              ))}
            </div>

            {/* Primary Actions */}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void browseAndOpenFolder()}
                className="flex items-center gap-2 pl-4 pr-3.5 py-2.5 rounded-full bg-amber-500 hover:bg-amber-400 text-[var(--pv-accent-fg)] font-semibold text-xs shadow-lg shadow-amber-500/20 transition active:scale-[0.98]"
              >
                <FolderOpen className="w-4 h-4" />
                <span>打开文件夹</span>
                <kbd className="ml-0.5 px-1.5 py-0.5 rounded-md bg-black/15 text-[10px] font-semibold tracking-tight text-[var(--pv-accent-fg-muted)]">
                  Ctrl+O
                </kbd>
              </button>
              <button
                type="button"
                onClick={() => void refreshDrives()}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white/[0.05] hover:bg-white/[0.09] text-zinc-200 border border-white/[0.08] text-xs font-medium transition active:scale-[0.98]"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    isProbing ? "animate-spin text-amber-400" : "text-zinc-400"
                  }`}
                />
                <span>{isProbing ? "正在扫描…" : "扫描存储卡"}</span>
              </button>
            </div>
          </div>
        </section>

        {/* Detected SD / CF / Portable SSD & HDD */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2 text-[11px] font-medium text-zinc-400">
              <MemoryStick className="w-3.5 h-3.5 text-amber-400/90" />
              <span>存储卡与移动设备</span>
              {cardDrives.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-white/[0.06] text-[10px] text-zinc-400 tabular-nums">
                  {cardDrives.length}
                </span>
              )}
            </div>
            {cardDrives.length > 0 && (
              <button
                type="button"
                onClick={() => void refreshDrives()}
                className="text-[11px] text-zinc-500 hover:text-zinc-200 transition"
              >
                刷新状态
              </button>
            )}
          </div>

          {cardDrives.length > 0 ? (
            <div
              className={`grid gap-3 ${
                cardDrives.length === 1
                  ? "grid-cols-1"
                  : "grid-cols-1 sm:grid-cols-2"
              }`}
            >
              {cardDrives.map((d) => {
                const hasCapacity = d.totalBytes > 0;
                const usedBytes = hasCapacity
                  ? Math.max(0, d.totalBytes - d.freeBytes)
                  : 0;
                const usedPct = hasCapacity
                  ? Math.min(100, Math.round((usedBytes / d.totalBytes) * 100))
                  : 0;
                const nearFull = usedPct >= 90;
                const isSingle = cardDrives.length === 1;
                const badge = driveDeviceBadge(d);
                const isEjecting = ejectingMounts.some(
                  (m) => m.toUpperCase() === d.mountPath.toUpperCase(),
                );
                const showEjectControl = Boolean(d.canEject || d.ejectBlockReason);

                return (
                  <div
                    key={d.mountPath}
                    role="button"
                    tabIndex={0}
                    onClick={() => void openFolder(d.mountPath)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        void openFolder(d.mountPath);
                      }
                    }}
                    className={`group rounded-2xl bg-[var(--pv-card)]/75 hover:bg-[var(--pv-card)] border transition-all text-left cursor-pointer focus:outline-none focus:ring-1 focus:ring-amber-400/50 ${
                      d.isSonyCard
                        ? "border-amber-500/25 hover:border-amber-400/60 shadow-[0_8px_24px_rgba(0,0,0,0.22)]"
                        : "border-white/[0.07] hover:border-white/[0.18]"
                    } ${isSingle ? "p-4 sm:p-5" : "p-4"}`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                            d.isSonyCard
                              ? "bg-amber-500/12 border-amber-400/25 text-amber-400"
                              : "bg-sky-500/12 border-sky-400/25 text-sky-400"
                          }`}
                        >
                          {badge.isCard ? (
                            <MemoryStick className="w-5 h-5" />
                          ) : (
                            <HardDrive className="w-5 h-5" />
                          )}
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-semibold text-zinc-100 truncate">
                              {d.label} ({d.letter})
                            </span>
                            {d.probing && (
                              <span className="text-[10px] text-amber-300/90 shrink-0">
                                检测中…
                              </span>
                            )}
                            {!d.probing && d.probeTimedOut && (
                              <span className="text-[10px] text-rose-300/90 shrink-0">
                                检测超时
                              </span>
                            )}
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.2 rounded-md border ${
                                d.isSonyCard
                                  ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                                  : "bg-white/[0.05] text-zinc-300 border-white/[0.08]"
                              }`}
                            >
                              {badge.label}
                            </span>
                            {d.hasDcim && (d.isSonyCard || !badge.isCard) && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded-md bg-white/[0.04] text-zinc-400 border border-white/[0.06]">
                                DCIM
                              </span>
                            )}
                            {d.hasSonyVideo && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded-md bg-rose-500/15 text-rose-300 border border-rose-500/30 inline-flex items-center gap-0.5">
                                <Film className="w-2.5 h-2.5" />
                                含视频
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {showEjectControl && (
                          <button
                            type="button"
                            disabled={!d.canEject || isEjecting}
                            onClick={(e) => {
                              e.stopPropagation();
                              void ejectDrive(d.mountPath);
                            }}
                            title={
                              d.canEject
                                ? `安全弹出 ${d.label} (${d.letter})`
                                : (d.ejectBlockReason ?? "当前不可弹出")
                            }
                            aria-label={`安全弹出 ${d.label} (${d.letter})`}
                            className={`p-2 rounded-xl border transition ${
                              d.canEject
                                ? "bg-white/[0.04] hover:bg-amber-500/18 border-white/[0.08] hover:border-amber-400/45 text-zinc-300 hover:text-amber-300 active:scale-95"
                                : "bg-white/[0.02] border-white/[0.05] text-zinc-600 cursor-not-allowed"
                            }`}
                          >
                            {isEjecting ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                            ) : (
                              <EjectIcon className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                        <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400 group-hover:text-amber-300 transition pl-1">
                          {isSingle && (
                            <span className="hidden sm:inline">进入选片</span>
                          )}
                          <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                        </div>
                      </div>
                    </div>

                    {/* Capacity bar + clear used/total/free readout */}
                    <div className="mt-3.5">
                      <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            nearFull
                              ? "bg-rose-400"
                              : d.isSonyCard
                                ? "bg-amber-400"
                                : "bg-sky-400"
                          }`}
                          style={{ width: `${usedPct}%` }}
                        />
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-zinc-400 tabular-nums">
                        <span>
                          {hasCapacity
                            ? `已用 ${formatBytes(usedBytes)} / ${formatBytes(d.totalBytes)}`
                            : d.probing
                              ? "正在读取设备容量…"
                              : "容量信息不可用"}
                        </span>
                        {hasCapacity && (
                          <span className="text-zinc-300">
                            可用 {formatBytes(d.freeBytes)}
                            <span className="text-zinc-500 ml-1">
                              ({100 - usedPct}%)
                            </span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl bg-white/[0.02] border border-dashed border-white/[0.08] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white/[0.04] border border-white/[0.06] flex items-center justify-center text-zinc-500 shrink-0">
                  <MemoryStick className="w-4 h-4" />
                </div>
                <div className="min-w-0 text-left">
                  <div className="text-xs font-medium text-zinc-300">
                    未检测到外接存储卡
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    插入索尼 SD / CFexpress 卡后点击扫描，或直接拖入本地照片目录
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void refreshDrives()}
                className="px-3 py-1.5 rounded-full text-[11px] font-medium bg-white/[0.05] hover:bg-white/[0.09] text-zinc-300 border border-white/[0.08] transition shrink-0"
              >
                重新检测
              </button>
            </div>
          )}
        </section>

        {/* Recent Folders */}
        {recentFolders.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                <Clock className="w-3.5 h-3.5 text-zinc-500" />
                <span>最近打开</span>
              </div>
              {settings.recentFolders.length >= 2 && (
                <button
                  type="button"
                  onClick={() => void clearRecentFolders()}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-200 transition"
                >
                  <Trash2 className="w-3 h-3" />
                  清空
                </button>
              )}
            </div>

            <div
              className={`grid gap-2 ${
                recentFolders.length === 1
                  ? "grid-cols-1"
                  : "grid-cols-1 sm:grid-cols-2"
              }`}
            >
              {recentFolders.map((dir) => {
                const meta = formatRecentFolder(dir, drives);
                return (
                  <div
                    key={dir}
                    className="group relative flex items-center rounded-xl bg-white/[0.025] hover:bg-white/[0.06] border border-white/[0.06] hover:border-white/[0.14] transition"
                  >
                    <button
                      type="button"
                      onClick={() => void openFolder(dir)}
                      title={dir}
                      className="flex-1 min-w-0 flex items-center gap-3 px-3.5 py-2.5 text-left"
                    >
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                          meta.isSonyCard
                            ? "bg-amber-500/12 border-amber-500/25 text-amber-400"
                            : meta.isDrive
                              ? "bg-white/[0.04] border-white/[0.08] text-zinc-300"
                              : "bg-white/[0.04] border-white/[0.07] text-zinc-400 group-hover:text-amber-300"
                        }`}
                      >
                        {meta.isRemovable || meta.isSonyCard ? (
                          <MemoryStick className="w-4 h-4" />
                        ) : meta.isDrive ? (
                          <HardDrive className="w-4 h-4" />
                        ) : (
                          <Folder className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 pr-6">
                        <div className="text-xs font-medium text-zinc-200 group-hover:text-zinc-100 truncate">
                          {meta.title}
                        </div>
                        <div className="text-[10.5px] text-zinc-500 truncate mt-0.5 font-mono">
                          {meta.subtitle}
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeRecentFolder(dir);
                      }}
                      title="从最近打开中移除"
                      className="absolute right-2 p-1.5 rounded-lg text-zinc-500 hover:text-zinc-100 hover:bg-white/[0.09] opacity-0 group-hover:opacity-100 focus:opacity-100 transition"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {/* Minimal Darkroom Shortcut Footer */}
      <footer className="relative z-10 mt-6 pt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] text-zinc-500">
        <span className="inline-flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[10px] text-zinc-400">
            Ctrl+O
          </kbd>
          打开目录
        </span>
        <span className="inline-flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[10px] text-zinc-400">
            P / X
          </kbd>
          入选 / 淘汰
        </span>
        <span className="inline-flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[10px] text-zinc-400">
            Space
          </kbd>
          大图查对焦
        </span>
        <span className="inline-flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[10px] text-zinc-400">
            C
          </kbd>
          连拍对比
        </span>
        <button
          type="button"
          onClick={() => setShortcutsModalOpen(true)}
          className="inline-flex items-center gap-1 text-zinc-400 hover:text-amber-300 transition"
        >
          <Keyboard className="w-3 h-3" />
          <span>全部快捷键</span>
          <kbd className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[10px] text-zinc-400">
            ?
          </kbd>
        </button>
      </footer>
    </div>
  );
};
