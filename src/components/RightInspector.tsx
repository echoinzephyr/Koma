import { FrameIndex } from "./Archive";
import { useShallow } from "zustand/react/shallow";
import React, { useEffect, useState } from "react";
import {
  Camera,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Crop,
  ExternalLink,
  Eye,
  FolderSearch,
  Hash,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  SlidersHorizontal,
  Undo2,
  XCircle,
} from "lucide-react";
import * as api from "../lib/api";
import { assetCounts, selectFilteredAssets, usePhotoStore } from "../store/usePhotoStore";
import {
  DEFAULT_EDIT_RECIPE,
  formatBytes,
  formatDuration,
  isRecipeIdentity,
  rawExtensionLabel,
  type AssetHashResult,
  type CropRect,
  type EditRecipe,
} from "../types/media";
import { EditableNumber } from "./EditableNumber";
import type { HistogramData } from "./NativePhoto";

interface RightInspectorProps {
  histogram: HistogramData | null;
  cropMode: boolean;
  setCropMode: (v: boolean) => void;
}

const HistogramChart: React.FC<{ data: HistogramData | null }> = ({ data }) => {
  const buildPath = (bins: number[], max: number) => {
    const w = 240;
    const h = 64;
    const step = w / (bins.length - 1);
    let d = `M 0 ${h}`;
    bins.forEach((v, i) => {
      const x = (i * step).toFixed(1);
      const y = (h - Math.min(1, v / max) * (h - 4)).toFixed(1);
      d += ` L ${x} ${y}`;
    });
    d += ` L ${w} ${h} Z`;
    return d;
  };

  return (
    <div className="oa-hist p-3 border-b border-white/[0.06]">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
          RGB 直方图
        </span>
        <span className="text-[10px] text-zinc-600">实时联动</span>
      </div>
      <div className="oa-dark h-16 w-full bg-[#181818] border border-white/[0.06] overflow-hidden relative">
        {data ? (
          <svg
            viewBox="0 0 240 64"
            preserveAspectRatio="none"
            className="w-full h-full"
          >
            {/* Subtle zone guide lines */}
            <line
              x1="60"
              y1="0"
              x2="60"
              y2="64"
              stroke="rgba(255,255,255,0.04)"
            />
            <line
              x1="120"
              y1="0"
              x2="120"
              y2="64"
              stroke="rgba(255,255,255,0.06)"
            />
            <line
              x1="180"
              y1="0"
              x2="180"
              y2="64"
              stroke="rgba(255,255,255,0.04)"
            />
            <path d={buildPath(data.r, data.max)} fill="rgba(244,63,94,0.42)" />
            <path d={buildPath(data.g, data.max)} fill="rgba(34,197,94,0.38)" />
            <path
              d={buildPath(data.b, data.max)}
              fill="rgba(59,130,246,0.45)"
            />
          </svg>
        ) : (
          <div className="w-full h-full flex items-center justify-center text-[10px] text-zinc-600">
            进入大图查看实时直方图
          </div>
        )}
      </div>
    </div>
  );
};

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  extraClass?: string;
  onChange: (v: number) => void;
  onReset: () => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step,
  display,
  extraClass = "",
  onChange,
  onReset,
}) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between text-[11px]">
      <button
        type="button"
        onDoubleClick={onReset}
        title="双击标签重置为 0"
        className="text-zinc-300 hover:text-amber-300 transition cursor-pointer"
      >
        {label}
      </button>
      <EditableNumber
        value={value}
        min={min}
        max={max}
        step={step}
        format={() => display}
        onCommit={onChange}
        className={`text-[11px] font-medium ${
          Math.abs(value) > 0.001 ? "text-amber-300" : "text-zinc-500"
        }`}
        inputClassName="w-14 text-[11px]"
        title={`点击直接输入「${label}」数值`}
        ariaLabel={label}
      />
    </div>
    <input
      type="range"
      aria-label={label}
      onDoubleClick={onReset}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      onMouseUp={(e) => e.currentTarget.blur()}
      onPointerUp={(e) => e.currentTarget.blur()}
      className={`oa-scale pro-slider w-full ${extraClass}`}
    />
  </div>
);

export const RightInspector: React.FC<RightInspectorProps> = ({
  histogram,
  cropMode,
  setCropMode,
}) => {
  const store = usePhotoStore(
    useShallow((s) => ({
      activeAssetId: s.activeAssetId,
      assets: s.assets,
      formatFilter: s.formatFilter, flagFilter: s.flagFilter, minRating: s.minRating,
      colorLabelFilter: s.colorLabelFilter, selectedDate: s.selectedDate, lensFilter: s.lensFilter,
      editedOnly: s.editedOnly, searchQuery: s.searchQuery, sortMode: s.sortMode,
      copiedRecipe: s.copiedRecipe,
      copyActiveRecipe: s.copyActiveRecipe,
      openSelectionInExternalEditor: s.openSelectionInExternalEditor,
      pasteRecipeToSelection: s.pasteRecipeToSelection,
      pushToast: s.pushToast,
      rightPanelOpen: s.rightPanelOpen,
      rightPanelTab: s.rightPanelTab,
      rotateActive: s.rotateActive,
      scanStats: s.scanStats,
      selectedIds: s.selectedIds,
      setRightPanelTab: s.setRightPanelTab,
      setShowBeforeAfter: s.setShowBeforeAfter,
      setViewMode: s.setViewMode,
      updateActiveEditRecipe: s.updateActiveEditRecipe,
      viewMode: s.viewMode,
    })),
  );
  const { pickedCount, rejectedCount, editedCount } = assetCounts(store.assets);
  const hasSelection =
    store.viewMode !== "grid" || store.selectedIds.length > 0;
  const asset =
    hasSelection && store.activeAssetId
      ? store.assets.find((a) => a.id === store.activeAssetId)
      : undefined;

  const filtered = selectFilteredAssets(store);
  const isOpen = store.rightPanelOpen;

  // On-demand file hash verification state (cached by asset id)
  const [hashAlgo, setHashAlgo] = useState<"sha256" | "blake3">("sha256");
  const [hashCache, setHashCache] = useState<Record<string, AssetHashResult>>({});
  const [hashingAssetId, setHashingAssetId] = useState<string | null>(null);
  const [copiedHashKey, setCopiedHashKey] = useState<string | null>(null);
  const [verifyInput, setVerifyInput] = useState("");

  useEffect(() => {
    setVerifyInput("");
    setCopiedHashKey(null);
  }, [asset?.id]);

  const currentHashResult = asset ? hashCache[asset.id] : undefined;
  const isHashingCurrent = Boolean(asset && hashingAssetId === asset.id);

  const handleComputeHashes = async () => {
    if (!asset || isHashingCurrent) return;
    const targetId = asset.id;
    setHashingAssetId(targetId);
    try {
      const res = await api.computeAssetHashes(targetId);
      setHashCache((prev) => {
        const keys = Object.keys(prev);
        const next = { ...prev, [targetId]: res };
        if (keys.length > 40) {
          delete next[keys[0]];
        }
        return next;
      });
    } catch (err) {
      store.pushToast(`计算哈希失败: ${String(err)}`, "error");
    } finally {
      setHashingAssetId((cur) => (cur === targetId ? null : cur));
    }
  };

  const handleCopyHash = async (key: string, label: string, digest: string) => {
    try {
      await navigator.clipboard.writeText(digest);
      setCopiedHashKey(key);
      store.pushToast(`已复制 ${label} (${hashAlgo.toUpperCase()})`, "success");
      window.setTimeout(() => {
        setCopiedHashKey((cur) => (cur === key ? null : cur));
      }, 1600);
    } catch (err) {
      store.pushToast(`复制失败: ${String(err)}`, "error");
    }
  };

  const verifyQuery = verifyInput.trim().toLowerCase();
  const verifyMatch =
    verifyQuery.length >= 8 && currentHashResult
      ? currentHashResult.files
          .map((f) => {
            if (f.sha256.toLowerCase() === verifyQuery) {
              return { label: f.label, algo: "SHA-256" };
            }
            if (f.blake3.toLowerCase() === verifyQuery) {
              return { label: f.label, algo: "BLAKE3" };
            }
            return null;
          })
          .find(Boolean) ?? null
      : null;

  const recipe: EditRecipe = asset?.editRecipe ?? { ...DEFAULT_EDIT_RECIPE };
  const hasEdits = !isRecipeIdentity(recipe);

  const patchRecipe = (partial: Partial<EditRecipe>, persist = false) => {
    store.updateActiveEditRecipe({ ...recipe, ...partial }, persist);
  };

  const applyAspectCrop = (ratio: number | null) => {
    if (ratio === null) {
      patchRecipe({ crop: null }, true);
      return;
    }
    // Centered crop box matching target aspect assuming typical 3:2 Sony sensor unless exif dims known
    const baseW = asset?.exif.width || 3;
    const baseH = asset?.exif.height || 2;
    const rotSwap = Math.abs(recipe.rotate90 % 180) === 90;
    const imgRatio = rotSwap ? baseH / baseW : baseW / baseH;

    let w = 0.9;
    let h = 0.9;
    if (ratio > imgRatio) {
      w = 0.92;
      h = (w * imgRatio) / ratio;
    } else {
      h = 0.92;
      w = (h * ratio) / imgRatio;
    }
    const rect: CropRect = {
      x: (1 - w) / 2,
      y: (1 - h) / 2,
      w: Math.min(1, Math.max(0.1, w)),
      h: Math.min(1, Math.max(0.1, h)),
    };
    setCropMode(true);
    patchRecipe({ crop: rect }, true);
  };

  return (
    <div
      style={{
        width: isOpen ? "var(--oa-side)" : "0px",
        opacity: isOpen ? 1 : 0,
        transition:
          "width 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms cubic-bezier(0.22, 1, 0.36, 1)",
      }}
      className={`oa-side shrink-0 h-full overflow-hidden ${
        isOpen
          ? "border-l border-white/[0.07]"
          : "border-l border-transparent pointer-events-none"
      }`}
    >
      <aside className="oa-panel w-full h-full bg-[var(--pv-panel)] flex flex-col overflow-hidden">
        {/* Tabs */}
        <div className="h-10 shrink-0 px-2 border-b border-white/[0.07] flex items-center gap-1">
          <button
            onClick={() => {
              setCropMode(false);
              store.setRightPanelTab("exif");
            }}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium transition ${
              store.rightPanelTab === "exif"
                ? "bg-white/[0.09] text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Info className="w-3.5 h-3.5" />
            信息 EXIF
          </button>
          <button
            onClick={() => {
              if (!asset) {
                store.pushToast("请先点击选中一张照片再进行轻量调整", "warn");
                return;
              }
              store.setRightPanelTab("edit");
              if (store.viewMode === "grid") store.setViewMode("loupe");
            }}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium transition ${
              store.rightPanelTab === "edit"
                ? "bg-amber-500/18 text-amber-300"
                : asset
                  ? "text-zinc-400 hover:text-zinc-200"
                  : "text-zinc-600 cursor-not-allowed"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            轻量调整
            {hasEdits && (
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
            )}
          </button>
        </div>

        {/* Live RGB Histogram (only shown when a photo is selected) */}
        {asset && store.viewMode==="loupe" && store.rightPanelTab==="edit" && <HistogramChart data={histogram} />}

        {!asset ? (
          <div
            key="overview-tab"
            className="pv-tab-in flex-1 overflow-y-auto p-3.5 space-y-3.5 text-xs"
          >
            <div className="p-3 bg-white/[0.03] border border-white/[0.07] space-y-1.5">
              <div className="text-[11px] font-semibold text-zinc-200">
                当前图库概览（未选中照片）
              </div>
              <div className="text-[11px] text-zinc-400 leading-relaxed">
                点击任意照片即可查看单张 EXIF 拍摄参数、直方图与轻量调整。
              </div>
            </div>

            {store.scanStats && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    {
                      label: "素材总数",
                      val: `${store.scanStats.totalGroups} 张`,
                    },
                    {
                      label: "合计容量",
                      val: formatBytes(store.scanStats.totalBytes),
                    },
                    { label: "已标入选", val: `${pickedCount} 张` },
                    { label: "已标淘汰", val: `${rejectedCount} 张` },
                  ].map((cell) => (
                    <div
                      key={cell.label}
                      className="px-2.5 py-2 bg-white/[0.03] border border-white/[0.06]"
                    >
                      <div className="text-[10px] text-zinc-500">
                        {cell.label}
                      </div>
                      <div className="text-xs font-semibold text-zinc-100 tabular-nums mt-0.5">
                        {cell.val}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="space-y-1.5 bg-white/[0.025] p-3 border border-white/[0.06] text-[11px]">
                  <div className="font-semibold text-zinc-300 mb-1">
                    格式分布
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">RAW + JPG/HIF 合并</span>
                    <span className="text-zinc-200 tabular-nums">
                      {store.scanStats.pairedCount} 张
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">纯 RAW</span>
                    <span className="text-zinc-200 tabular-nums">
                      {store.scanStats.rawOnlyCount} 张
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">纯 JPG / HIF</span>
                    <span className="text-zinc-200 tabular-nums">
                      {store.scanStats.jpgOnlyCount +
                        store.scanStats.hifOnlyCount}{" "}
                      张
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">视频文件</span>
                    <span className="text-zinc-200 tabular-nums">
                      {store.scanStats.videoCount} 条
                    </span>
                  </div>
                  {editedCount > 0 && (
                    <div className="flex justify-between pt-1 border-t border-white/[0.06]">
                      <span className="text-sky-300">已非破坏性调色</span>
                      <span className="text-sky-200 tabular-nums">
                        {editedCount} 张
                      </span>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        ) : store.rightPanelTab === "exif" ? (
          <div
            key="exif-tab"
            className="pv-tab-in flex-1 overflow-y-auto p-3.5 space-y-4 text-xs"
          >
            <FrameIndex stem={asset.stem} position={filtered.indexOf(asset)+1} total={filtered.length}/>
            {/* Exposure Triangle Cards */}
            {asset.kind !== "video" && (
              <div className="oa-stats grid grid-cols-2 gap-2">
                {[
                  { label:"焦距", val: asset.exif.focalLength || "—" },
                  { label: "光圈", val: asset.exif.aperture || "—" },
                  { label: "快门", val: asset.exif.shutterSpeed || "—" },
                  {
                    label: "ISO",
                    val: asset.exif.iso ? `ISO ${asset.exif.iso}` : "—",
                  },
                ].map((cell) => (
                  <div
                    key={cell.label}
                    className="px-2.5 py-2 bg-[var(--pv-panel)] border border-white/[0.06]"
                  >
                    <div className="text-[10px] text-zinc-500">
                      {cell.label}
                    </div>
                    <div className="text-xs font-semibold text-zinc-100 tabular-nums mt-0.5">
                      {cell.val}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {store.viewMode==="loupe" && <HistogramChart data={histogram} />}
            {/* Camera & Lens */}
            <div className="space-y-2 bg-[var(--pv-panel)] p-3 border border-white/[0.06]">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                <Camera className="w-3.5 h-3.5 text-amber-400" />
                器材与拍摄参数
              </div>
              <div className="space-y-1.5 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500 shrink-0">文件名</span>
                  <span className="text-zinc-200 font-medium truncate">
                    {asset.stem}
                  </span>
                </div>
                {asset.exif.cameraModel && (
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500 shrink-0">机身</span>
                    <span className="text-zinc-200 truncate">
                      {asset.exif.cameraModel}
                    </span>
                  </div>
                )}
                {asset.exif.lensModel && (
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500 shrink-0">镜头</span>
                    <span className="text-zinc-200 text-right">
                      {asset.exif.lensModel}
                    </span>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500 shrink-0">拍摄时间</span>
                  <span className="text-zinc-300 tabular-nums">
                    {asset.capturedAt.replace("T"," ")}
                  </span>
                </div>
                {asset.exif.width && asset.exif.height && (
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500 shrink-0">分辨率</span>
                    <span className="text-zinc-300 tabular-nums">
                      {asset.exif.width} × {asset.exif.height}
                    </span>
                  </div>
                )}
                {asset.kind === "video" && (
                  <>
                    <div className="flex justify-between gap-2">
                      <span className="text-zinc-500">时长 / 帧率</span>
                      <span className="text-zinc-200 tabular-nums">
                        {formatDuration(asset.exif.durationSecs)} ·{" "}
                        {asset.exif.fps || "—"}
                      </span>
                    </div>
                    {asset.exif.videoCodec && (
                      <div className="flex justify-between gap-2">
                        <span className="text-zinc-500">编码</span>
                        <span className="text-zinc-200">
                          {asset.exif.videoCodec}
                        </span>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Paired files breakdown */}
            <div className="space-y-2 bg-[var(--pv-panel)] p-3 border border-white/[0.06]">
              <div className="text-[11px] font-semibold text-zinc-300">
                成组文件构成
              </div>
              <div className="space-y-1.5 text-[11px]">
                {asset.rawPath && (
                  <div className="flex items-center justify-between bg-sky-500/10 border border-sky-500/20 px-2.5 py-1.5">
                    <span className="text-sky-300 font-semibold">
                      {rawExtensionLabel(asset.rawPath)} 原片
                    </span>
                    <span className="text-zinc-300 tabular-nums">
                      {formatBytes(asset.rawSizeBytes)}
                    </span>
                  </div>
                )}
                {asset.jpgPath && (
                  <div className="flex items-center justify-between bg-amber-500/10 border border-amber-500/20 px-2.5 py-1.5">
                    <span className="text-amber-300 font-semibold">
                      JPG 直出
                    </span>
                    <span className="text-zinc-300 tabular-nums">
                      {formatBytes(asset.jpgSizeBytes)}
                    </span>
                  </div>
                )}
                {asset.hifPath && (
                  <div className="flex items-center justify-between bg-purple-500/10 border border-purple-500/20 px-2.5 py-1.5">
                    <span className="text-purple-300 font-semibold">
                      10-bit HIF
                    </span>
                    <span className="text-zinc-300 tabular-nums">
                      {formatBytes(asset.totalSizeBytes - asset.rawSizeBytes)}
                    </span>
                  </div>
                )}
                {asset.videoPath && (
                  <div className="flex items-center justify-between bg-rose-500/10 border border-rose-500/20 px-2.5 py-1.5">
                    <span className="text-rose-300 font-semibold">
                      视频原片
                    </span>
                    <span className="text-zinc-300 tabular-nums">
                      {formatBytes(asset.totalSizeBytes)}
                    </span>
                  </div>
                )}
                {asset.sidecarXml && (
                  <div className="text-[10px] text-zinc-500 px-1">
                    已关联视频伴随元数据 XML（导出时可选同步拷贝）
                  </div>
                )}
              </div>

              <div className="pt-2 flex items-center gap-1.5">
                <button
                  onClick={() => void store.openSelectionInExternalEditor([asset.id])}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 bg-white/[0.06] hover:bg-white/[0.11] text-zinc-200 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-amber-400" />
                  外部修图打开
                </button>
                <button
                  onClick={() => {
                    const p =
                      asset.rawPath ||
                      asset.jpgPath ||
                      asset.hifPath ||
                      asset.videoPath;
                    if (p) {
                      void api
                        .revealInExplorer(p)
                        .catch((err) => store.pushToast(String(err), "error"));
                    }
                  }}
                  title="在 Windows 资源管理器中定位"
                  className="p-1.5 bg-white/[0.06] hover:bg-white/[0.11] text-zinc-200 transition"
                >
                  <FolderSearch className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* On-Demand Cryptographic File Hash Card */}
            <div className="space-y-2.5 bg-[var(--pv-panel)] p-3 border border-white/[0.06]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                  <Hash className="w-3.5 h-3.5 text-amber-400" />
                  文件哈希校验
                </div>
                <div className="inline-flex items-center p-0.5 bg-[var(--pv-input)] border border-white/[0.08] text-[9.5px]">
                  {(
                    [
                      ["sha256", "SHA-256"],
                      ["blake3", "BLAKE3"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setHashAlgo(id)}
                      className={`px-1.5 py-0.5 rounded transition ${
                        hashAlgo === id
                          ? "bg-amber-500 text-[var(--pv-accent-fg)] font-semibold"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {!currentHashResult ? (
                <div className="space-y-2">
                  <p className="text-[10.5px] text-zinc-500 leading-relaxed">
                    按需流式计算原片完整校验值（单次读取同步得出 SHA-256 与 BLAKE3），用于备份校验与版权留证。
                  </p>
                  <button
                    type="button"
                    disabled={isHashingCurrent}
                    onClick={() => void handleComputeHashes()}
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 bg-white/[0.06] hover:bg-white/[0.11] disabled:opacity-50 text-zinc-200 text-[11px] font-medium transition"
                  >
                    {isHashingCurrent ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                    )}
                    {isHashingCurrent ? "正在流式计算哈希…" : "计算文件哈希"}
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {currentHashResult.files.map((entry) => {
                    const digest = hashAlgo === "sha256" ? entry.sha256 : entry.blake3;
                    const copyKey = `${entry.role}-${hashAlgo}`;
                    const copied = copiedHashKey === copyKey;
                    const badgeClass =
                      entry.role === "raw"
                        ? "bg-sky-500/15 text-sky-300 border-sky-500/25"
                        : entry.role === "jpg"
                          ? "bg-amber-500/15 text-amber-300 border-amber-500/25"
                          : entry.role === "hif"
                            ? "bg-purple-500/15 text-purple-300 border-purple-500/25"
                            : entry.role === "video"
                              ? "bg-rose-500/15 text-rose-300 border-rose-500/25"
                              : "bg-white/[0.06] text-zinc-300 border-white/[0.1]";
                    return (
                      <div
                        key={entry.role}
                        className="bg-[var(--pv-input)] border border-white/[0.06] p-2 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[9.5px] font-semibold ${badgeClass}`}
                          >
                            {entry.label}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopyHash(copyKey, entry.label, digest)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.12] text-[10px] text-zinc-300 transition"
                            title={`复制完整 ${hashAlgo.toUpperCase()}`}
                          >
                            {copied ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3 text-zinc-400" />
                            )}
                            {copied ? "已复制" : "复制"}
                          </button>
                        </div>
                        <div
                          title={digest}
                          className="font-mono text-[10px] text-zinc-300 break-all leading-snug select-all bg-black/25 rounded px-1.5 py-1 border border-white/[0.04]"
                        >
                          {digest}
                        </div>
                      </div>
                    );
                  })}

                  {/* Quick Hash Verification Input */}
                  <div className="pt-1 border-t border-white/[0.06] space-y-1.5">
                    <input
                      type="text"
                      value={verifyInput}
                      onChange={(e) => setVerifyInput(e.target.value)}
                      onKeyDown={(e) => e.stopPropagation()}
                      placeholder="粘贴哈希值自动比对校验…"
                      className="w-full px-2 py-1 bg-[var(--pv-input)] border border-white/[0.09] text-[10.5px] font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/50"
                    />
                    {verifyQuery.length > 0 && (
                      <div
                        className={`flex items-center gap-1.5 px-2 py-1 text-[10.5px] border ${
                          verifyMatch
                            ? "bg-emerald-500/12 border-emerald-500/30 text-emerald-300"
                            : "bg-rose-500/12 border-rose-500/30 text-rose-300"
                        }`}
                      >
                        {verifyMatch ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              校验通过：匹配 {verifyMatch.label} ({verifyMatch.algo})
                            </span>
                          </>
                        ) : (
                          <>
                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>未匹配当前成组文件的 SHA-256 / BLAKE3</span>
                          </>
                        )}
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[10px] text-zinc-500">
                      <span className="tabular-nums">
                        耗时 {currentHashResult.elapsedMs} ms
                      </span>
                      <button
                        type="button"
                        disabled={isHashingCurrent}
                        onClick={() => void handleComputeHashes()}
                        className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200 transition"
                        title="重新读取文件计算哈希"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${isHashingCurrent ? "animate-spin" : ""}`}
                        />
                        重新计算
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : asset.kind === "video" ? (
          <div className="flex-1 flex items-center justify-center p-6 text-center text-xs text-zinc-500">
            视频素材暂不支持画面调色，可直接标入选后批量导出。
          </div>
        ) : (
          /* Quick Non-Destructive Edit Tab */
          <div
            key="edit-tab"
            className="pv-tab-in flex-1 overflow-y-auto p-3.5 space-y-4"
          >
            {/* Rotate & Crop */}
            <div className="space-y-2.5 pb-3 border-b border-white/[0.06]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-zinc-300">
                  旋转与裁剪
                </span>
                <span className="text-[10px] text-zinc-500">
                  无损配方 · 不改原卡
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  onClick={() => void store.rotateActive(-90)}
                  className="flex items-center justify-center gap-1 py-1.5 bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-200 transition"
                  title="左转 90° ([)"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  -90°
                </button>
                <button
                  onClick={() => void store.rotateActive(90)}
                  className="flex items-center justify-center gap-1 py-1.5 bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-200 transition"
                  title="右转 90° (])"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  +90°
                </button>
                <button
                  onClick={() => setCropMode(!cropMode)}
                  className={`flex items-center justify-center gap-1 py-1.5 text-xs font-medium border transition ${
                    cropMode
                      ? "bg-amber-500 text-[var(--pv-accent-fg)] border-amber-400"
                      : "bg-white/[0.05] hover:bg-white/[0.1] text-zinc-200 border-transparent"
                  }`}
                >
                  <Crop className="w-3.5 h-3.5" />
                  {cropMode ?"完成裁剪" :"裁剪框"}
                </button>
              </div>

              {/* Aspect ratio presets */}
              <div className="flex flex-wrap gap-1">
                {[
                  { label:"无裁剪", ratio: null },
                  { label: "3:2", ratio: 3 / 2 },
                  { label: "4:3", ratio: 4 / 3 },
                  { label: "16:9", ratio: 16 / 9 },
                  { label: "1:1", ratio: 1 },
                  { label: "4:5", ratio: 4 / 5 },
                  { label: "9:16", ratio: 9 / 16 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    onClick={() => applyAspectCrop(preset.ratio)}
                    className="px-2 py-1 text-[10px] bg-white/[0.04] hover:bg-amber-500/20 hover:text-amber-200 text-zinc-400 border border-white/[0.06] transition"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <SliderRow
                label="水平矫正"
                value={recipe.straighten}
                min={-25}
                max={25}
                step={0.2}
                display={`${recipe.straighten > 0 ? "+" : ""}${recipe.straighten.toFixed(1)}°`}
                onChange={(v) => patchRecipe({ straighten: v })}
                onReset={() => patchRecipe({ straighten: 0 }, true)}
              />
            </div>

            {/* Exposure & White Balance */}
            <div className="space-y-3 pb-3 border-b border-white/[0.06]">
              <div className="text-[11px] font-semibold text-zinc-300">
                曝光与白平衡
              </div>
              <SliderRow
                label="曝光 (EV)"
                value={recipe.exposure}
                min={-2.5}
                max={2.5}
                step={0.05}
                display={`${recipe.exposure > 0 ? "+" : ""}${recipe.exposure.toFixed(2)}`}
                onChange={(v) => patchRecipe({ exposure: v })}
                onReset={() => patchRecipe({ exposure: 0 }, true)}
              />
              <SliderRow
                label="色温 (冷 ↔ 暖)"
                value={recipe.temperature}
                min={-100}
                max={100}
                step={1}
                display={`${recipe.temperature > 0 ? "+" : ""}${Math.round(recipe.temperature)}`}
                extraClass="temp-gradient"
                onChange={(v) => patchRecipe({ temperature: v })}
                onReset={() => patchRecipe({ temperature: 0 }, true)}
              />
              <SliderRow
                label="色调 (绿 ↔ 品红)"
                value={recipe.tint}
                min={-100}
                max={100}
                step={1}
                display={`${recipe.tint > 0 ? "+" : ""}${Math.round(recipe.tint)}`}
                extraClass="tint-gradient"
                onChange={(v) => patchRecipe({ tint: v })}
                onReset={() => patchRecipe({ tint: 0 }, true)}
              />
            </div>

            {/* Tone & Color */}
            <div className="space-y-3">
              <div className="text-[11px] font-semibold text-zinc-300">
                光影与色彩
              </div>
              <SliderRow
                label="高光"
                value={recipe.highlights}
                min={-100}
                max={100}
                step={1}
                display={`${recipe.highlights > 0 ? "+" : ""}${Math.round(recipe.highlights)}`}
                onChange={(v) => patchRecipe({ highlights: v })}
                onReset={() => patchRecipe({ highlights: 0 }, true)}
              />
              <SliderRow
                label="阴影"
                value={recipe.shadows}
                min={-100}
                max={100}
                step={1}
                display={`${recipe.shadows > 0 ? "+" : ""}${Math.round(recipe.shadows)}`}
                onChange={(v) => patchRecipe({ shadows: v })}
                onReset={() => patchRecipe({ shadows: 0 }, true)}
              />
              <SliderRow
                label="对比度"
                value={recipe.contrast}
                min={-100}
                max={100}
                step={1}
                display={`${recipe.contrast > 0 ? "+" : ""}${Math.round(recipe.contrast)}`}
                onChange={(v) => patchRecipe({ contrast: v })}
                onReset={() => patchRecipe({ contrast: 0 }, true)}
              />
              <SliderRow
                label="饱和度"
                value={recipe.saturation}
                min={-100}
                max={100}
                step={1}
                display={`${recipe.saturation > 0 ? "+" : ""}${Math.round(recipe.saturation)}`}
                onChange={(v) => patchRecipe({ saturation: v })}
                onReset={() => patchRecipe({ saturation: 0 }, true)}
              />
            </div>

            {/* Quick recipe tools */}
            <div className="pt-2 border-t border-white/[0.06] grid grid-cols-2 gap-1.5 text-[11px]">
              <button
                onClick={() => store.copyActiveRecipe()}
                className="flex items-center justify-center gap-1 py-1.5 bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 transition"
              >
                <Copy className="w-3 h-3" />
                复制参数
              </button>
              <button
                onClick={() => void store.pasteRecipeToSelection()}
                disabled={!store.copiedRecipe}
                className="flex items-center justify-center gap-1 py-1.5 bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 text-zinc-300 transition"
              >
                <ClipboardPaste className="w-3 h-3" />
                粘贴参数
              </button>
              <button
                onMouseDown={() => store.setShowBeforeAfter(true)}
                onMouseUp={() => store.setShowBeforeAfter(false)}
                onMouseLeave={() => store.setShowBeforeAfter(false)}
                disabled={!hasEdits}
                className="flex items-center justify-center gap-1 py-1.5 bg-white/[0.05] hover:bg-sky-500/20 disabled:opacity-40 text-sky-300 transition"
              >
                <Eye className="w-3 h-3" />
                按住看原图 (\)
              </button>
              <button
                onClick={() => {
                  setCropMode(false);
                  store.updateActiveEditRecipe(null, true);
                  store.pushToast("已重置该照片的所有调整");
                }}
                disabled={!hasEdits}
                className="flex items-center justify-center gap-1 py-1.5 bg-white/[0.05] hover:bg-rose-500/20 disabled:opacity-40 text-rose-300 transition"
              >
                <Undo2 className="w-3 h-3" />
                重置全部
              </button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};
