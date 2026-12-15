import { FrameIndex } from "./Archive";
import { useShallow } from "zustand/react/shallow";
import React from "react";
import { FileHashCheck } from "./FileHashCheck";
import {
  Camera,
  ClipboardPaste,
  Copy,
  Crop,
  ExternalLink,
  Eye,
  FolderSearch,
  Info,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Undo2,
} from "lucide-react";
import * as api from "../lib/api";
import { assetCounts, selectFilteredAssets, usePhotoStore } from "../store/usePhotoStore";
import {
  DEFAULT_EDIT_RECIPE,
  formatBytes,
  formatDuration,
  isRecipeIdentity,
  rawExtensionLabel,
  type CropRect,
  type EditRecipe,
} from "../types/media";
import { EditableNumber } from "./EditableNumber";
import type { HistogramData } from "./NativePhoto";
import { useI18n } from "../i18n/useI18n";

interface RightInspectorProps {
  histogram: HistogramData | null;
  cropMode: boolean;
  setCropMode: (v: boolean) => void;
}

export const HistogramChart: React.FC<{ data: HistogramData | null }> = ({ data }) => {
  const { l } = useI18n();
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
          {l("RGB 直方图", "RGB Histogram")}
        </span>
        <span className="text-[10px] text-zinc-600">{l("实时联动", "Live")}</span>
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
            {l("进入大图查看实时直方图", "Open Loupe for live histogram")}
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
}) => {
  const { l } = useI18n();
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <button
          type="button"
          onDoubleClick={onReset}
          title={l("双击标签重置为 0", "Double-click label to reset to 0")}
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
          title={l(`点击直接输入「${label}」数值`, `Click to type a value for ${label}`)}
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
};

export const RightInspector: React.FC<RightInspectorProps> = ({
  histogram,
  cropMode,
  setCropMode,
}) => {
  const { l } = useI18n();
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
      setRightPanelTab: s.setRightPanelTab,
      setShowBeforeAfter: s.setShowBeforeAfter,
      updateActiveEditRecipe: s.updateActiveEditRecipe,
      viewMode: s.viewMode,
    })),
  );
  const { pickedCount, rejectedCount, editedCount } = assetCounts(store.assets);
  const asset =
    store.activeAssetId
      ? store.assets.find((a) => a.id === store.activeAssetId)
      : undefined;

  const filtered = selectFilteredAssets(store);
  const isOpen = store.rightPanelOpen;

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
            {l("信息 EXIF", "EXIF Info")}
          </button>
          <button
            onClick={() => {
              if (!asset) {
                store.pushToast(
                  l("请先点击选中一张照片再进行轻量调整", "Select a photo first to make adjustments"),
                  "warn",
                );
                return;
              }
              store.setRightPanelTab("edit");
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
            {l("轻量调整", "Adjust")}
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
                {l("当前图库概览（未选中照片）", "Library Overview (No Selection)")}
              </div>
              <div className="text-[11px] text-zinc-400 leading-relaxed">
                {l(
                  "点击任意照片即可查看单张 EXIF 拍摄参数、直方图与轻量调整。",
                  "Click any photo to view its EXIF details, histogram, and quick adjustments.",
                )}
              </div>
            </div>

            {store.scanStats && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    {
                      label: l("素材总数", "Total Items"),
                      val: l(`${store.scanStats.totalGroups} 张`, `${store.scanStats.totalGroups}`),
                    },
                    {
                      label: l("合计容量", "Total Size"),
                      val: formatBytes(store.scanStats.totalBytes),
                    },
                    {
                      label: l("已标入选", "Picked"),
                      val: l(`${pickedCount} 张`, `${pickedCount}`),
                    },
                    {
                      label: l("已标淘汰", "Rejected"),
                      val: l(`${rejectedCount} 张`, `${rejectedCount}`),
                    },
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
                    {l("格式分布", "Format Breakdown")}
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">{l("RAW + JPG/HIF 合并", "RAW + JPG/HIF Pairs")}</span>
                    <span className="text-zinc-200 tabular-nums">
                      {l(`${store.scanStats.pairedCount} 张`, `${store.scanStats.pairedCount}`)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">{l("纯 RAW", "RAW Only")}</span>
                    <span className="text-zinc-200 tabular-nums">
                      {l(`${store.scanStats.rawOnlyCount} 张`, `${store.scanStats.rawOnlyCount}`)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">{l("纯 JPG / HIF", "JPG / HIF Only")}</span>
                    <span className="text-zinc-200 tabular-nums">
                      {l(
                        `${store.scanStats.jpgOnlyCount + store.scanStats.hifOnlyCount} 张`,
                        `${store.scanStats.jpgOnlyCount + store.scanStats.hifOnlyCount}`,
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">{l("视频文件", "Videos")}</span>
                    <span className="text-zinc-200 tabular-nums">
                      {l(`${store.scanStats.videoCount} 条`, `${store.scanStats.videoCount}`)}
                    </span>
                  </div>
                  {editedCount > 0 && (
                    <div className="flex justify-between pt-1 border-t border-white/[0.06]">
                      <span className="text-sky-300">{l("已非破坏性调色", "Edited (Non-Destructive)")}</span>
                      <span className="text-sky-200 tabular-nums">
                        {l(`${editedCount} 张`, `${editedCount}`)}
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
                  { label: l("焦距", "Focal Length"), val: asset.exif.focalLength || "—" },
                  { label: l("光圈", "Aperture"), val: asset.exif.aperture || "—" },
                  { label: l("快门", "Shutter"), val: asset.exif.shutterSpeed || "—" },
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

            {store.viewMode!=="compare" && <HistogramChart data={histogram} />}
            {/* Camera & Lens */}
            <div className="space-y-2 bg-[var(--pv-panel)] p-3 border border-white/[0.06]">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                <Camera className="w-3.5 h-3.5 text-amber-400" />
                {l("器材与拍摄参数", "Camera & Shooting Info")}
              </div>
              <div className="space-y-1.5 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500 shrink-0">{l("文件名", "Filename")}</span>
                  <span className="text-zinc-200 font-medium truncate">
                    {asset.stem}
                  </span>
                </div>
                {asset.exif.cameraModel && (
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500 shrink-0">{l("机身", "Camera")}</span>
                    <span className="text-zinc-200 truncate">
                      {asset.exif.cameraModel}
                    </span>
                  </div>
                )}
                {asset.exif.lensModel && (
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500 shrink-0">{l("镜头", "Lens")}</span>
                    <span className="text-zinc-200 text-right">
                      {asset.exif.lensModel}
                    </span>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500 shrink-0">{l("拍摄时间", "Captured")}</span>
                  <span className="text-zinc-300 tabular-nums">
                    {asset.capturedAt.replace("T"," ")}
                  </span>
                </div>
                {asset.exif.width && asset.exif.height && (
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500 shrink-0">{l("分辨率", "Resolution")}</span>
                    <span className="text-zinc-300 tabular-nums">
                      {asset.exif.width} × {asset.exif.height}
                    </span>
                  </div>
                )}
                {asset.kind === "video" && (
                  <>
                    <div className="flex justify-between gap-2">
                      <span className="text-zinc-500">{l("时长 / 帧率", "Duration / FPS")}</span>
                      <span className="text-zinc-200 tabular-nums">
                        {formatDuration(asset.exif.durationSecs)} /{" "}
                        {asset.exif.fps || "—"}
                      </span>
                    </div>
                    {asset.exif.videoCodec && (
                      <div className="flex justify-between gap-2">
                        <span className="text-zinc-500">{l("编码", "Codec")}</span>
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
                {l("成组文件构成", "Grouped Files")}
              </div>
              <div className="space-y-1.5 text-[11px]">
                {asset.rawPath && (
                  <div className="flex items-center justify-between bg-sky-500/10 border border-sky-500/20 px-2.5 py-1.5">
                    <span className="text-sky-300 font-semibold">
                      {l(`${rawExtensionLabel(asset.rawPath)} 原片`, `${rawExtensionLabel(asset.rawPath)} Original`)}
                    </span>
                    <span className="text-zinc-300 tabular-nums">
                      {formatBytes(asset.rawSizeBytes)}
                    </span>
                  </div>
                )}
                {asset.jpgPath && (
                  <div className="flex items-center justify-between bg-amber-500/10 border border-amber-500/20 px-2.5 py-1.5">
                    <span className="text-amber-300 font-semibold">
                      {l("JPG 直出", "Camera JPG")}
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
                      {l("视频原片", "Original Video")}
                    </span>
                    <span className="text-zinc-300 tabular-nums">
                      {formatBytes(asset.totalSizeBytes)}
                    </span>
                  </div>
                )}
                {asset.sidecarXml && (
                  <div className="text-[10px] text-zinc-500 px-1">
                    {l(
                      "已关联视频伴随元数据 XML（导出时可选同步拷贝）",
                      "Linked video sidecar XML (optional copy on export)",
                    )}
                  </div>
                )}
              </div>

              <div className="pt-2 flex items-center gap-1.5">
                <button
                  onClick={() => void store.openSelectionInExternalEditor([asset.id])}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 bg-white/[0.06] hover:bg-white/[0.11] text-zinc-200 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-amber-400" />
                  {l("外部修图打开", "Open in Editor")}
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
                  title={l("在 Windows 资源管理器中定位", "Show in Explorer")}
                  className="p-1.5 bg-white/[0.06] hover:bg-white/[0.11] text-zinc-200 transition"
                >
                  <FolderSearch className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <FileHashCheck asset={asset} />
          </div>
        ) : asset.kind === "video" ? (
          <div className="flex-1 flex items-center justify-center p-6 text-center text-xs text-zinc-500">
            {l(
              "视频素材暂不支持画面调色，可直接标入选后批量导出。",
              "Color adjustments are not available for videos yet. You can still pick and batch export them.",
            )}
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
                  {l("旋转与裁剪", "Rotate & Crop")}
                </span>
                <span className="text-[10px] text-zinc-500">
                  {l("无损配方 / 不改原卡", "Non-destructive / Original untouched")}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  onClick={() => void store.rotateActive(-90)}
                  className="flex items-center justify-center gap-1 py-1.5 bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-200 transition"
                  title={l("左转 90° ([)", "Rotate 90° CCW ([)")}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  -90°
                </button>
                <button
                  onClick={() => void store.rotateActive(90)}
                  className="flex items-center justify-center gap-1 py-1.5 bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-200 transition"
                  title={l("右转 90° (])", "Rotate 90° CW (])")}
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
                  {cropMode ? l("完成裁剪", "Done") : l("裁剪框", "Crop")}
                </button>
              </div>

              {/* Aspect ratio presets */}
              <div className="flex flex-wrap gap-1">
                {[
                  { label: l("无裁剪", "Original"), ratio: null },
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
                label={l("水平矫正", "Straighten")}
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
                {l("曝光与白平衡", "Exposure & White Balance")}
              </div>
              <SliderRow
                label={l("曝光 (EV)", "Exposure (EV)")}
                value={recipe.exposure}
                min={-2.5}
                max={2.5}
                step={0.05}
                display={`${recipe.exposure > 0 ? "+" : ""}${recipe.exposure.toFixed(2)}`}
                onChange={(v) => patchRecipe({ exposure: v })}
                onReset={() => patchRecipe({ exposure: 0 }, true)}
              />
              <SliderRow
                label={l("色温 (冷 ↔ 暖)", "Temp (Cool ↔ Warm)")}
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
                label={l("色调 (绿 ↔ 品红)", "Tint (Green ↔ Magenta)")}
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
                {l("光影与色彩", "Tone & Color")}
              </div>
              <SliderRow
                label={l("高光", "Highlights")}
                value={recipe.highlights}
                min={-100}
                max={100}
                step={1}
                display={`${recipe.highlights > 0 ? "+" : ""}${Math.round(recipe.highlights)}`}
                onChange={(v) => patchRecipe({ highlights: v })}
                onReset={() => patchRecipe({ highlights: 0 }, true)}
              />
              <SliderRow
                label={l("阴影", "Shadows")}
                value={recipe.shadows}
                min={-100}
                max={100}
                step={1}
                display={`${recipe.shadows > 0 ? "+" : ""}${Math.round(recipe.shadows)}`}
                onChange={(v) => patchRecipe({ shadows: v })}
                onReset={() => patchRecipe({ shadows: 0 }, true)}
              />
              <SliderRow
                label={l("对比度", "Contrast")}
                value={recipe.contrast}
                min={-100}
                max={100}
                step={1}
                display={`${recipe.contrast > 0 ? "+" : ""}${Math.round(recipe.contrast)}`}
                onChange={(v) => patchRecipe({ contrast: v })}
                onReset={() => patchRecipe({ contrast: 0 }, true)}
              />
              <SliderRow
                label={l("饱和度", "Saturation")}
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
                {l("复制参数", "Copy Edits")}
              </button>
              <button
                onClick={() => void store.pasteRecipeToSelection()}
                disabled={!store.copiedRecipe}
                className="flex items-center justify-center gap-1 py-1.5 bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 text-zinc-300 transition"
              >
                <ClipboardPaste className="w-3 h-3" />
                {l("粘贴参数", "Paste Edits")}
              </button>
              <button
                onMouseDown={() => store.setShowBeforeAfter(true)}
                onMouseUp={() => store.setShowBeforeAfter(false)}
                onMouseLeave={() => store.setShowBeforeAfter(false)}
                disabled={!hasEdits}
                className="flex items-center justify-center gap-1 py-1.5 bg-white/[0.05] hover:bg-sky-500/20 disabled:opacity-40 text-sky-300 transition"
              >
                <Eye className="w-3 h-3" />
                {l("按住看原图 (\\)", "Hold Original (\\)")}
              </button>
              <button
                onClick={() => {
                  setCropMode(false);
                  store.updateActiveEditRecipe(null, true);
                  store.pushToast(l("已重置该照片的所有调整", "Reset all adjustments for this photo"));
                }}
                disabled={!hasEdits}
                className="flex items-center justify-center gap-1 py-1.5 bg-white/[0.05] hover:bg-rose-500/20 disabled:opacity-40 text-rose-300 transition"
              >
                <Undo2 className="w-3 h-3" />
                {l("重置全部", "Reset All")}
              </button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};
