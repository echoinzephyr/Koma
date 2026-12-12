import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { splitBinaryResponse } from "../lib/api";
import { mediaUrl, type CropRect, type EditRecipe } from "../types/media";

export interface HistogramData {
  r: number[];
  g: number[];
  b: number[];
  max: number;
}
interface Props {
  slot: number;
  assetId: string;
  full: boolean;
  pixelView?: boolean;
  recipe?: EditRecipe | null;
  bypassEdits?: boolean;
  focusPeaking?: boolean;
  peakingColor?: [number, number, number];
  showClipping?: boolean;
  cropMode?: boolean;
  onCropChange?: (crop: CropRect | null) => void;
  onHistogram?: (hist: HistogramData) => void;
  onResolution?: (full: boolean, loading: boolean) => void;
  className?: string;
}
interface Frame {
  url: string;
  id: string;
  w: number;
  h: number;
  hist: HistogramData | null;
  warning: string | null;
  fallback: boolean;
  full: boolean;
}
export const NativePhoto: React.FC<Props> = ({
  slot,
  assetId,
  full,
  pixelView = false,
  recipe,
  bypassEdits,
  focusPeaking,
  peakingColor,
  showClipping = false,
  cropMode,
  onCropChange,
  onHistogram,
  onResolution,
  className = "",
}) => {
  const outerRef = useRef<HTMLDivElement>(null);
  const photoRef = useRef<HTMLImageElement>(null);
  const [frame, setFrame] = useState<Frame>();
  const [error, setError] = useState("");
  const [dpr, setDpr] = useState(window.devicePixelRatio);
  const [boxDims, setBoxDims] = useState({ w: 0, h: 0 });
  const events = useRef({ onHistogram, onResolution });
  events.current = { onHistogram, onResolution };
  const dragRef = useRef<{
    handle: string;
    startX: number;
    startY: number;
    orig: CropRect;
    rect: DOMRect;
  } | null>(null);
  const version = useRef(0);
  const stopDrag = useRef<(() => void) | undefined>(undefined);
  useEffect(
    () => () => {
      version.current++;
      stopDrag.current?.();
    },
    [assetId, cropMode],
  );
  const visible = frame?.id === assetId ? frame : undefined;
  const dims = visible ?? { w: 0, h: 0 };
  const adjustment = bypassEdits || !recipe ? null : cropMode ? { ...recipe, crop: null } : recipe;
  const key = JSON.stringify({
    slot,
    assetId,
    recipe: adjustment,
    clipping: showClipping,
    peak: focusPeaking ? peakingColor : null,
    histogram: !!onHistogram,
  });
  useEffect(() => {
    const el = outerRef.current;
    if (!el) return;
    const measure = () => {
      setDpr(window.devicePixelRatio);
      setBoxDims({ w: el.clientWidth, h: el.clientHeight });
    };
    window.addEventListener("resize", measure);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      window.removeEventListener("resize", measure);
      ro.disconnect();
    };
  }, []);
  useEffect(
    () => () => {
      version.current++;
      void invoke("close_inspector", { slot }).catch(() => {});
    },
    [slot],
  );
  useEffect(
    () => () => {
      if (frame) URL.revokeObjectURL(frame.url);
    },
    [frame],
  );
  useEffect(() => {
    let stale = false;
    setError("");
    events.current.onResolution?.(false, full);
    const request = async (high: boolean) => {
      const data = await invoke<ArrayBuffer>("inspect_photo", {
        options: { ...JSON.parse(key), full: high },
      });
      if (stale) return;
      const { metadata, payload } = splitBinaryResponse<Frame>(data);
      const url = URL.createObjectURL(new Blob([payload], { type: "image/jpeg" }));
      const img = new Image();
      img.src = url;
      try {
        await img.decode();
      } catch (e) {
        URL.revokeObjectURL(url);
        throw e;
      }
      if (stale) {
        URL.revokeObjectURL(url);
        return;
      }
      setFrame({
        ...metadata,
        fallback: high && !metadata.full,
        full: high && metadata.full,
        id: assetId,
        url,
      });
      if (metadata.hist) events.current.onHistogram?.(metadata.hist);
      if (high) events.current.onResolution?.(metadata.full, false);
    };
    const run = async () => {
      try {
        await request(false);
        if (full && !stale) {
          await new Promise((resolve) => setTimeout(resolve, 85));
          if (!stale) await request(true);
        }
      } catch (e) {
        if (!stale) {
          setError(String(e));
          events.current.onResolution?.(false, false);
        }
      }
    };
    const timer = window.setTimeout(() => void run(), visible ? 12 : 0);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [key, full]);
  const activeCropBox: CropRect = recipe?.crop ?? { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };
  const startCropDrag = (handle: string, e: React.MouseEvent) => {
    if (!cropMode || !onCropChange || !photoRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    stopDrag.current?.();
    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...activeCropBox },
      rect: photoRef.current.getBoundingClientRect(),
    };
    const move = (ev: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const seq = ++version.current;
      void invoke<CropRect>("adjust_crop", {
        crop: d.orig,
        handle: d.handle,
        dx: (ev.clientX - d.startX) / Math.max(1, d.rect.width),
        dy: (ev.clientY - d.startY) / Math.max(1, d.rect.height),
      })
        .then((crop) => {
          if (seq === version.current) onCropChange(crop);
        })
        .catch((e) => setError(String(e)));
    };
    const up = () => {
      dragRef.current = null;
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    stopDrag.current = up;
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  const scale =
    pixelView && visible?.full
      ? 1 / dpr
      : dims.w && dims.h
        ? Math.min(boxDims.w / dims.w, boxDims.h / dims.h)
        : 0;
  return (
    <div
      ref={outerRef}
      className={`w-full h-full flex items-center justify-center ${pixelView ? "overflow-visible" : "overflow-hidden"} relative ${className}`}
    >
      <div
        className="relative shrink-0"
        style={{
          width: scale ? dims.w * scale : "100%",
          height: scale ? dims.h * scale : "100%",
        }}
      >
        <img
          data-inspector-slot={slot}
          data-rendered={visible ? "true" : "false"}
          ref={photoRef}
          draggable={false}
          src={visible?.url ?? mediaUrl("preview", assetId)}
          alt=""
          className="block w-full h-full object-contain shadow-2xl"
        />
        {(error || visible?.warning || (full && visible?.fallback)) && (
          <span className="absolute top-0 left-0 bg-zinc-950/80 text-amber-200 text-xs px-2 py-1">
            {error || visible?.warning || "RAW 内嵌预览"}
          </span>
        )}
        {cropMode && visible && (
          <div className="absolute inset-0 pointer-events-auto">
            <div
              className="absolute bg-black/60 left-0 right-0 top-0"
              style={{ height: `${activeCropBox.y * 100}%` }}
            />
            <div
              className="absolute bg-black/60 left-0 right-0 bottom-0"
              style={{
                height: `${(1 - activeCropBox.y - activeCropBox.h) * 100}%`,
              }}
            />
            <div
              className="absolute bg-black/60 left-0"
              style={{
                top: `${activeCropBox.y * 100}%`,
                height: `${activeCropBox.h * 100}%`,
                width: `${activeCropBox.x * 100}%`,
              }}
            />
            <div
              className="absolute bg-black/60 right-0"
              style={{
                top: `${activeCropBox.y * 100}%`,
                height: `${activeCropBox.h * 100}%`,
                width: `${(1 - activeCropBox.x - activeCropBox.w) * 100}%`,
              }}
            />

            <div
              onMouseDown={(e) => startCropDrag("move", e)}
              className="absolute border-2 border-amber-400 cursor-move shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
              style={{
                left: `${activeCropBox.x * 100}%`,
                top: `${activeCropBox.y * 100}%`,
                width: `${activeCropBox.w * 100}%`,
                height: `${activeCropBox.h * 100}%`,
              }}
            >
              <div className="absolute inset-0 pointer-events-none">
                <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/30" />
                <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/30" />
                <div className="absolute top-1/3 left-0 right-0 h-px bg-white/30" />
                <div className="absolute top-2/3 left-0 right-0 h-px bg-white/30" />
              </div>

              {[
                { id: "nw", cls: "-top-1.5 -left-1.5 cursor-nwse-resize" },
                { id: "ne", cls: "-top-1.5 -right-1.5 cursor-nesw-resize" },
                { id: "sw", cls: "-bottom-1.5 -left-1.5 cursor-nesw-resize" },
                { id: "se", cls: "-bottom-1.5 -right-1.5 cursor-nwse-resize" },
                { id: "n", cls: "-top-1 left-1/2 -translate-x-1/2 cursor-ns-resize" },
                { id: "s", cls: "-bottom-1 left-1/2 -translate-x-1/2 cursor-ns-resize" },
                { id: "w", cls: "top-1/2 -left-1 -translate-y-1/2 cursor-ew-resize" },
                { id: "e", cls: "top-1/2 -right-1 -translate-y-1/2 cursor-ew-resize" },
              ].map((h) => (
                <div
                  key={h.id}
                  onMouseDown={(e) => startCropDrag(h.id, e)}
                  className={`absolute w-3.5 h-3.5 rounded-sm bg-amber-400 border border-zinc-950 shadow ${h.cls}`}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
