import React from "react";
import {
  ArrowRight,
  Clock,
  FolderOpen,
  MemoryStick,
  RefreshCw,
} from "lucide-react";
import { usePhotoStore } from "../store/usePhotoStore";
import { formatBytes } from "../types/media";
import { BrandIcon } from "./BrandIcon";

export const WelcomeView: React.FC = () => {
  const {
    drives,
    loadingDrives,
    refreshDrives,
    openFolder,
    browseAndOpenFolder,
    settings,
  } = usePhotoStore();

  const cardDrives = drives.filter(
    (d) => d.isSonyCard || d.isRemovable || d.hasDcim
  );

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[var(--pv-bg)] flex items-center justify-center p-8 relative">
      {/* Subtle darkroom ambient radial light matching brand Electric Lime */}
      <div
        className="pointer-events-none absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[540px] h-[320px] rounded-full opacity-20 blur-[120px]"
        style={{
          background:
            "radial-gradient(circle, rgba(213,237,101,0.28) 0%, rgba(213,237,101,0) 70%)",
        }}
      />

      <div className="w-full max-w-xl relative z-10 flex flex-col items-center text-center">
        {/* Official Brand Emblem */}
        <BrandIcon className="w-14 h-14 mb-5 drop-shadow-[0_12px_28px_rgba(0,0,0,0.55)]" />

        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
          Koma 拾帧
        </h1>
        <p className="mt-2 text-sm text-zinc-300">把索尼存储卡或照片目录拖到这里</p>
        <p className="mt-2 text-xs text-zinc-500 max-w-md leading-relaxed">
          ARW 与 JPG / HIF 自动成组去重 · 毫秒级预览 · 100% 连拍对比 · 轻量调色直出
        </p>

        {/* Primary action */}
        <div className="mt-6 flex items-center gap-2.5">
          <button
            onClick={() => void browseAndOpenFolder()}
            className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs shadow-lg shadow-amber-500/20 transition"
          >
            <FolderOpen className="w-4 h-4" />
            打开文件夹
          </button>
          <button
            onClick={() => void refreshDrives()}
            className="flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white/[0.05] hover:bg-white/[0.09] text-zinc-300 border border-white/[0.07] text-xs transition"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loadingDrives ? "animate-spin text-amber-400" : ""}`}
            />
            扫描存储卡
          </button>
        </div>

        {/* Detected SD Cards */}
        {cardDrives.length > 0 && (
          <div className="w-full mt-9 space-y-2.5 text-left">
            <div className="text-[11px] font-medium text-zinc-500 px-1">
              已就绪的存储卡
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {cardDrives.map((d) => {
                const usedPct =
                  d.totalBytes > 0
                    ? Math.round(
                        ((d.totalBytes - d.freeBytes) / d.totalBytes) * 100
                      )
                    : 0;
                return (
                  <button
                    key={d.mountPath}
                    onClick={() => void openFolder(d.mountPath)}
                    className="group p-4 rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.07] hover:border-amber-400/50 transition text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <MemoryStick className="w-4 h-4 text-amber-400 shrink-0" />
                        <span className="text-sm font-medium text-zinc-100 truncate">
                          {d.label} ({d.letter})
                        </span>
                      </div>
                      <ArrowRight className="w-4 h-4 text-zinc-600 group-hover:text-amber-400 group-hover:translate-x-0.5 transition shrink-0" />
                    </div>
                    <div className="mt-3 h-1 rounded-full bg-white/[0.07] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-amber-400"
                        style={{ width: `${usedPct}%` }}
                      />
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500 tabular-nums">
                      <span>可用 {formatBytes(d.freeBytes)}</span>
                      <span>
                        {d.isSonyCard ? "SONY SD" : d.hasDcim ? "DCIM" : "可移动盘"}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Recent folders as minimal subtle chips */}
        {settings.recentFolders.length > 0 && (
          <div className="w-full mt-7">
            <div className="text-[11px] text-zinc-600 mb-2 flex items-center justify-center gap-1">
              <Clock className="w-3 h-3" />
              最近打开
            </div>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {settings.recentFolders.slice(0, 5).map((dir) => {
                const name = dir.split(/[\\/]/).filter(Boolean).pop() || dir;
                return (
                  <button
                    key={dir}
                    onClick={() => void openFolder(dir)}
                    title={dir}
                    className="px-3 py-1 rounded-full text-[11px] bg-white/[0.03] hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-100 border border-white/[0.06] transition max-w-[200px] truncate"
                  >
                    {name}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
