import { FrameCorners, PickMark } from "./Archive";
import React, { useEffect, useRef, useState } from "react";
import {
  Focus,
  Link2,
  Link2Off,
  Star,
  Sun,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { getFocusPeakingOption } from "../lib/accentTheme";
import { selectFilteredAssets, usePhotoStore } from "../store/usePhotoStore";
import { kindBadge, mediaUrl } from "../types/media";
import { Filmstrip } from "./Filmstrip";
import { NativePhoto } from "./NativePhoto";
import { useI18n } from "../i18n/useI18n";

export const CompareView: React.FC = () => {
  const { l } = useI18n();
  const store = usePhotoStore();
  const filtered = selectFilteredAssets(store);

  const compareAssets = store.compareIds
    .map((id) => filtered.find((a) => a.id === id))
    .filter((a): a is NonNullable<typeof a> => Boolean(a));

  // Shared zoom/pan when sync-locked; per-pane overrides when unlocked
  const [pixelView, setPixelView] = useState(false);
  const [sharedZoom, setSharedZoom] = useState(1);
  const [sharedPan, setSharedPan] = useState({ x: 0, y: 0 });
  const [paneStates, setPaneStates] = useState<
    Record<string, { zoom: number; pan: { x: number; y: number } }>
  >({});
  const dragRef = useRef<{
    paneId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    if (store.zoomTrigger === 0) return;
    setPixelView(false);
    if (sharedZoom > 1.05) {
      setSharedZoom(1);
      setSharedPan({ x: 0, y: 0 });
    } else {
      setSharedZoom(2.4);
    }
  }, [store.zoomTrigger]);

  const getTransform = (id: string) => {
    if (store.compareSyncLocked) {
      return { zoom: sharedZoom, pan: sharedPan };
    }
    return paneStates[id] ?? { zoom: sharedZoom, pan: sharedPan };
  };

  const applyZoom = (id: string, nextZoom: number) => {
    setPixelView(false);
    const clamped = Math.max(1, Math.min(5, nextZoom));
    if (store.compareSyncLocked) {
      setSharedZoom(clamped);
      if (clamped <= 1.02) setSharedPan({ x: 0, y: 0 });
    } else {
      setPaneStates((prev) => ({
        ...prev,
        [id]: {
          zoom: clamped,
          pan: clamped <= 1.02 ? { x: 0, y: 0 } : prev[id]?.pan ?? sharedPan,
        },
      }));
    }
  };

  const handleMouseDown = (id: string, e: React.MouseEvent) => {
    const cur = getTransform(id);
    if (!pixelView && cur.zoom <= 1.02) return;
    e.preventDefault();
    dragRef.current = {
      paneId: id,
      startX: e.clientX,
      startY: e.clientY,
      origX: cur.pan.x,
      origY: cur.pan.y,
    };

    const onMove = (ev: MouseEvent) => {
      if (!dragRef.current) return;
      const nx = dragRef.current.origX + (ev.clientX - dragRef.current.startX);
      const ny = dragRef.current.origY + (ev.clientY - dragRef.current.startY);
      if (usePhotoStore.getState().compareSyncLocked) {
        setSharedPan({ x: nx, y: ny });
      } else {
        const pid = dragRef.current.paneId;
        setPaneStates((prev) => ({
          ...prev,
          [pid]: { zoom: prev[pid]?.zoom ?? sharedZoom, pan: { x: nx, y: ny } },
        }));
      }
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  if (compareAssets.length < 2) {
    return (
      <div className="flex-1 h-full darkroom-canvas flex flex-col items-center justify-center p-8 text-center">
        <div className="text-sm text-zinc-300">
          {l("请在网格中至少选择 2 张照片进行并排对比", "Select at least 2 photos in the gallery to compare side by side")}
        </div>
        <button
          onClick={() => store.setViewMode("grid")}
          className="mt-3 px-3.5 py-1.5 bg-amber-500 text-[var(--pv-accent-fg)] text-xs font-semibold"
        >
          {l("返回网格", "Back to Gallery")}
        </button>
      </div>
    );
  }

  const gridClass =
    compareAssets.length <= 2 ? "grid-cols-2" : compareAssets.length===3?"grid-cols-3":"grid-cols-2 grid-rows-2";

  return (
    <div className="flex-1 h-full flex flex-col overflow-hidden darkroom-canvas">
      {/* Compare control bar */}
      <div className="oa-controls h-10 shrink-0 px-4 bg-[var(--pv-topbar)] border-b border-white/[0.06] flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-zinc-200">
            {l(`连拍并排对比 (${compareAssets.length} 张)`, `Side-by-Side Compare (${compareAssets.length})`)}
          </span>
          <span className="text-[11px] text-zinc-500">
            {l("按 Z 快速放大，按 1:1 查看原始像素", "Press Z to zoom, or 1:1 for native pixels")}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => store.toggleFocusPeaking()}
            title={l("实时峰值对焦轮廓 (A) — 快速看出哪张最锐", "Real-time focus peaking (A) — spot the sharpest frame")}
            style={
              store.focusPeaking
                ? {
                    backgroundColor: `${getFocusPeakingOption(store.settings.focusPeakingColor).hex}2e`,
                    borderColor: `${getFocusPeakingOption(store.settings.focusPeakingColor).hex}80`,
                    color: getFocusPeakingOption(store.settings.focusPeakingColor).hex,
                  }
                : undefined
            }
            className={`flex items-center gap-1 px-2.5 py-1 border text-xs transition ${
              store.focusPeaking
                ? "font-medium"
                : "bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Focus className="w-3.5 h-3.5" />
            {l("峰值对焦", "Peaking")}
          </button>

          <button
            onClick={() => store.toggleShowClipping()}
            title={l("过曝/死黑斑马纹提示 (H)", "Highlight/shadow clipping zebra (H)")}
            className={`flex items-center gap-1 px-2.5 py-1 border text-xs transition ${
              store.showClipping
                ? "bg-rose-500/20 border-rose-500/45 text-rose-300 font-medium"
                : "bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            {l("过曝", "Clipping")}
          </button>

          <button
            onClick={() => store.toggleCompareSync()}
            className={`flex items-center gap-1.5 px-2.5 py-1 border text-xs transition ${
              store.compareSyncLocked
                ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                : "bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
            }`}
          >
            {store.compareSyncLocked ? (
              <Link2 className="w-3.5 h-3.5" />
            ) : (
              <Link2Off className="w-3.5 h-3.5" />
            )}
            {store.compareSyncLocked ? l("联动缩放已锁定", "Sync Zoom Locked") : l("独立缩放", "Independent Zoom")}
          </button>

          <button
            title={l("按原始像素查焦 (1:1)", "Inspect at 1:1 native pixels")}
            aria-pressed={pixelView}
            onClick={() => {
              setSharedPan({ x: 0, y: 0 });
              setSharedZoom(1);
              setPaneStates({});
              setPixelView(!pixelView);
            }}
            className="px-2 py-1 rounded text-zinc-300 hover:bg-white/10 aria-pressed:text-amber-300"
          >
            1:1
          </button>
          <div className="flex items-center gap-1 bg-black/40 px-1.5 py-0.5 border border-white/[0.08]">
            <button
              onClick={() => applyZoom(compareAssets[0].id, sharedZoom / 1.3)}
              className="p-1 text-zinc-300 hover:text-white"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => {
                setPixelView(false);
                if (pixelView || sharedZoom > 1.05) {
                  setSharedZoom(1);
                  setSharedPan({ x: 0, y: 0 });
                } else {
                  setSharedZoom(2.4);
                }
              }}
              className="px-1.5 text-[11px] tabular-nums text-zinc-200"
            >
              {pixelView ? "100%" : sharedZoom <= 1.02 ? l("适应", "Fit") : `${Math.round(sharedZoom * 100)}%`}
            </button>
            <button
              onClick={() => applyZoom(compareAssets[0].id, sharedZoom * 1.3)}
              className="p-1 text-zinc-300 hover:text-white"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Panes grid */}
      <div className={`oa-dark oa-compare flex-1 grid ${gridClass} gap-1.5 p-2 overflow-hidden`}>
        {compareAssets.map((asset, index) => {
          const tf = getTransform(asset.id);
          const badge = kindBadge(asset.kind);
          const isActive = store.activeAssetId === asset.id;
          const useFull = (pixelView || tf.zoom > 1.05) && asset.kind !== "video";

          return (
            <div
              key={asset.id}
              onClick={() => store.selectAsset(asset.id, "single")}
              className={`relative overflow-hidden bg-[#090a0d] border flex flex-col ${
                isActive
                  ? "border-amber-400/70"
                  : asset.flag === "picked"
                    ? "border-emerald-500/45"
                    : "border-white/[0.08]"
              }`}
            >
              {isActive && <FrameCorners/>}
              {/* Pane header */}
              <div className="h-9 shrink-0 px-3 bg-[#14161e] border-b border-white/[0.06] flex items-center justify-between gap-2 text-xs z-10">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`text-[9px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${badge.className}`}
                  >
                    {badge.label}
                  </span>
                  <span className="font-medium text-zinc-100 truncate">
                    {asset.flag==="picked" && <PickMark/>}{asset.stem}
                  </span>
                  <span className="text-[10px] text-zinc-400 tabular-nums truncate hidden xl:inline">
                    {[
                      asset.exif.focalLength,
                      asset.exif.aperture,
                      asset.exif.shutterSpeed,
                      asset.exif.iso ? `ISO ${asset.exif.iso}` : null,
                    ]
                      .filter(Boolean)
                      .join(" / ")}
                  </span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      onClick={(e) => {
                        e.stopPropagation();
                        void store.rateTargetAssets(
                          asset.rating === star ? 0 : star,
                          [asset.id]
                        );
                      }}
                    >
                      <Star
                        className={`w-3 h-3 ${
                          star <= asset.rating
                            ? "fill-amber-400 text-amber-400"
                            : "text-zinc-600 hover:text-amber-300"
                        }`}
                      />
                    </button>
                  ))}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      void store.flagTargetAssets(
                        asset.flag === "picked" ? "none" : "picked",
                        [asset.id]
                      );
                    }}
                    className={`ml-1 p-1 rounded ${
                      asset.flag === "picked"
                        ? "bg-emerald-500 text-zinc-950"
                        : "bg-white/[0.06] text-zinc-300 hover:bg-emerald-500/30"
                    }`}
                    title={l("入选", "Pick")}
                  >
                    <PickMark/>
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      void store.flagTargetAssets(
                        asset.flag === "rejected" ? "none" : "rejected",
                        [asset.id]
                      );
                    }}
                    className={`p-1 rounded ${
                      asset.flag === "rejected"
                        ? "bg-rose-500 text-white"
                        : "bg-white/[0.06] text-zinc-300 hover:bg-rose-500/30"
                    }`}
                    title={l("淘汰", "Reject")}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Pane canvas */}
              <div
                onWheel={(e) => {
                  e.preventDefault();
                  const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
                  applyZoom(asset.id, tf.zoom * factor);
                }}
                onMouseDown={(e) => handleMouseDown(asset.id, e)}
                onDoubleClick={() => applyZoom(asset.id, pixelView || tf.zoom > 1.05 ? 1 : 2.4)}
                className={`flex-1 overflow-hidden flex items-center justify-center p-2 ${
                  pixelView || tf.zoom > 1.02 ? "cursor-grab active:cursor-grabbing" : ""
                }`}
              >
                <div
                  style={{
                    transform: `translate(${tf.pan.x}px, ${tf.pan.y}px) scale(${tf.zoom})`,
                    transformOrigin: "center center",
                  }}
                  className="w-full h-full flex items-center justify-center"
                >
                  {!pixelView && !asset.editRecipe && !store.focusPeaking && !store.showClipping ? (
                    <img
                      alt={asset.stem}
                      draggable={false}
                      className="w-full h-full object-contain"
                      src={mediaUrl(useFull ?"full" : "preview", asset.id)}
                      onError={(e) => {
                        const preview = mediaUrl("preview", asset.id);
                        if (useFull && e.currentTarget.src !== preview) e.currentTarget.src = preview;
                      }}
                    />
                  ) : (
                    <NativePhoto
                      slot={index + 1}
                      assetId={asset.id}
                      full={useFull}
                      pixelView={pixelView}
                      recipe={asset.editRecipe}
                      focusPeaking={store.focusPeaking}
                      peakingColor={getFocusPeakingOption(store.settings.focusPeakingColor).rgb01}
                      showClipping={store.showClipping}
                      className="max-w-full max-h-full"
                    />
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <Filmstrip />
    </div>
  );
};
