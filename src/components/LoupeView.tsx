import { PickMark } from "./Archive";
import React, { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  ExternalLink,
  Eye,
  Film,
  Focus,
  FolderSearch,
  Frame,
  GripVertical,
  Loader2,
  Maximize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Sparkles,
  Star,
  Sun,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { getFocusPeakingOption } from "../lib/accentTheme";
import * as api from "../lib/api";
import { selectFilteredAssets, usePhotoStore } from "../store/usePhotoStore";
import {
  DEFAULT_EDIT_RECIPE,
  kindBadge,
  mediaUrl,
  type CropRect,
} from "../types/media";
import { Filmstrip } from "./Filmstrip";
import { NativePhoto, type HistogramData } from "./NativePhoto";
import { useI18n } from "../i18n/useI18n";

function formatVideoTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

const LoupeVideo: React.FC<{
  src: string;
  poster: string;
  fallbackDuration?: number | null;
}> = ({ src, poster, fallbackDuration }) => {
  const { l } = useI18n();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(fallbackDuration ?? 0);
  const [rate, setRate] = useState(1);
  const [seeking, setSeeking] = useState(false);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(fallbackDuration ?? 0);
    setRate(1);
  }, [src, fallbackDuration]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  };

  const cycleRate = () => {
    const v = videoRef.current;
    const next = rate === 1 ? 0.5 : rate === 0.5 ? 2 : 1;
    setRate(next);
    if (v) v.playbackRate = next;
  };

  const toggleFullscreen = () => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void el.requestFullscreen().catch(() => {});
    }
  };

  const seekByClientX = (clientX: number) => {
    const v = videoRef.current;
    const tr = trackRef.current;
    if (!v || !tr) return;
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : duration;
    if (!dur) return;
    const rect = tr.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    v.currentTime = ratio * dur;
    setCurrentTime(ratio * dur);
  };

  const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      ref={wrapRef}
      className="oa-dark group/vid relative w-full h-full flex items-center justify-center bg-black overflow-hidden"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        playsInline
        onClick={togglePlay}
        onDoubleClick={toggleFullscreen}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          if (!seeking) setCurrentTime(e.currentTarget.currentTime);
        }}
        className="max-w-full max-h-full object-contain bg-black cursor-pointer block"
      />

      {/* Crisp 0px center play emblem when paused */}
      {!playing && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            togglePlay();
          }}
          aria-label={l("播放视频", "Play video")}
          className="absolute inset-0 m-auto w-12 h-12 flex items-center justify-center bg-black/65 hover:bg-[var(--pv-accent)] text-[#f6f6ef] hover:text-[var(--pv-accent-fg)] border border-white/25 transition-colors cursor-pointer"
        >
          <Play className="w-5 h-5 fill-current translate-x-[1px]" />
        </button>
      )}

      {/* Razor-sharp 0px Optical Archive transport bar (auto-recedes during playback) */}
      <div
        className={`absolute inset-x-0 bottom-0 z-20 px-3 py-2 bg-[#111214]/90 border-t border-white/15 flex items-center gap-3 text-[11px] font-mono text-[#eae9e2] transition-opacity duration-150 ${
          playing ? "opacity-0 group-hover/vid:opacity-100" : "opacity-100"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={togglePlay}
          title={playing ? l("暂停", "Pause") : l("播放", "Play")}
          className="w-6 h-6 flex items-center justify-center text-[#eae9e2] hover:bg-white/10 transition-colors cursor-pointer shrink-0"
        >
          {playing ? (
            <Pause className="w-3.5 h-3.5 fill-current" />
          ) : (
            <Play className="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
          )}
        </button>

        <span className="tabular-nums text-[11px] text-[#d6d8cf] shrink-0">
          {formatVideoTime(currentTime)} / {formatVideoTime(duration)}
        </span>

        {/* 0px Scrubber track */}
        <div
          ref={trackRef}
          onPointerDown={(e) => {
            e.stopPropagation();
            setSeeking(true);
            e.currentTarget.setPointerCapture(e.pointerId);
            seekByClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!seeking) return;
            seekByClientX(e.clientX);
          }}
          onPointerUp={() => setSeeking(false)}
          className="flex-1 h-5 flex items-center cursor-pointer relative"
        >
          <div className="w-full h-[2px] bg-white/20 relative">
            <div
              className="h-full"
              style={{ width: `${pct}%`, background: "var(--pv-accent)" }}
            />
            <span
              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[3px] h-3"
              style={{ left: `${pct}%`, background: "var(--pv-accent)" }}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={cycleRate}
          title={l("切换播放倍速", "Playback speed")}
          className="px-1.5 h-6 text-[10.5px] tabular-nums text-[#d6d8cf] hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
        >
          {rate}×
        </button>

        <button
          type="button"
          onClick={toggleMute}
          title={muted ? l("取消静音", "Unmute") : l("静音", "Mute")}
          className="w-6 h-6 flex items-center justify-center text-[#d6d8cf] hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
        >
          {muted ? (
            <VolumeX className="w-3.5 h-3.5" />
          ) : (
            <Volume2 className="w-3.5 h-3.5" />
          )}
        </button>

        <button
          type="button"
          onClick={toggleFullscreen}
          title={l("全屏播放", "Fullscreen")}
          className="w-6 h-6 flex items-center justify-center text-[#d6d8cf] hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
        >
          <Maximize className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

interface LoupeViewProps {
  cropMode: boolean;
  onHistogram: (hist: HistogramData) => void;
}

interface CachedPreview {
  img: HTMLImageElement;
  ready: boolean;
}

// Persistent bounded browser memory cache for instant PPT-speed slide switching & zero-flicker decode checks
const previewImgCache = new Map<string, CachedPreview>();

function warmBrowserPreview(assetId: string): CachedPreview {
  const existing = previewImgCache.get(assetId);
  if (existing) {
    // Refresh LRU order
    previewImgCache.delete(assetId);
    previewImgCache.set(assetId, existing);
    return existing;
  }
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.fetchPriority = "high";
  img.decoding = "async";
  const entry: CachedPreview = { img, ready: false };
  img.onload = () => {
    entry.ready = true;
  };
  img.onerror = () => {
    entry.ready = true;
  };
  img.src = mediaUrl("preview", assetId);
  if (img.complete && img.naturalWidth > 0) {
    entry.ready = true;
  }
  previewImgCache.set(assetId, entry);
  if (previewImgCache.size > 48) {
    const oldest = previewImgCache.keys().next().value;
    if (oldest) previewImgCache.delete(oldest);
  }
  return entry;
}

const LoupePhoto: React.FC<{
  previewSrc: string;
  fullSrc: string | null;
  assetId: string;
  stem: string;
}> = ({ previewSrc, fullSrc, assetId, stem }) => {
  const { l } = useI18n();
  const [previewLoaded, setPreviewLoaded] = useState<boolean>(() =>
    Boolean(previewImgCache.get(assetId)?.ready),
  );
  const [previewFailed, setPreviewFailed] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [fullReadySrc, setFullReadySrc] = useState<string | null>(null);
  const fullImgRef = useRef<HTMLImageElement | null>(null);

  const fullReady = Boolean(fullSrc && fullReadySrc === fullSrc);

  useEffect(() => {
    if (!fullSrc) {
      setFullReadySrc(null);
      return;
    }
    const img = fullImgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setFullReadySrc(fullSrc);
    }
  }, [fullSrc]);

  return (
    <div className="relative w-full h-full flex items-center justify-center">
      {!previewLoaded && !fullReady && !thumbFailed && (
        <img
          src={mediaUrl("thumb", assetId)}
          alt=""
          draggable={false}
          onError={() => setThumbFailed(true)}
          className="absolute inset-0 w-full h-full object-contain select-none"
        />
      )}
      {!previewLoaded && !fullReady && previewFailed && thumbFailed && (
        <span className="text-sm text-zinc-400">{l(`无法载入 ${stem}`, `Unable to load ${stem}`)}</span>
      )}
      {!previewFailed && (
        <img
          src={previewSrc}
          alt={stem}
          draggable={false}
          crossOrigin="anonymous"
          fetchPriority="high"
          decoding="async"
          onLoad={() => setPreviewLoaded(true)}
          onError={() => setPreviewFailed(true)}
          className={`w-full h-full object-contain select-none drop-shadow-[0_18px_38px_rgba(0,0,0,0.55)] ${
            previewLoaded ? "opacity-100" : "opacity-0"
          }`}
        />
      )}
      {fullSrc && (
        <img
          ref={fullImgRef}
          src={fullSrc}
          alt={stem}
          draggable={false}
          crossOrigin="anonymous"
          fetchPriority="high"
          decoding="sync"
          onLoad={() => setFullReadySrc(fullSrc)}
          className={`absolute inset-0 w-full h-full object-contain select-none ${
            fullReady ? "opacity-100" : "opacity-0 pointer-events-none"
          }`}
        />
      )}
    </div>
  );
};

export const LoupeView: React.FC<LoupeViewProps> = ({
  cropMode,
  onHistogram,
}) => {
  const { l } = useI18n();
  const store = usePhotoStore();
  const filtered = selectFilteredAssets(store);
  const activeIdx = filtered.findIndex((a) => a.id === store.activeAssetId);
  const asset = activeIdx >= 0 ? filtered[activeIdx] : filtered[0];

  // Double-buffered displayed asset ID prevents black flash when jumping far to uncached RAWs
  const [displayedId, setDisplayedId] = useState<string | null>(
    asset?.id ?? null,
  );
  const [loadingNextPreview, setLoadingNextPreview] = useState(false);

  // Edge bounce visual state
  const [bounceClass, setBounceClass] = useState<string>("");

  const [pixelView, setPixelView] = useState(false);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [fullLoadedId, setFullLoadedId] = useState<string | null>(null);
  const [decodingFull, setDecodingFull] = useState(false);
  const fullProbeRef = useRef<HTMLImageElement | null>(null);
  const lastWheelNavRef = useRef<number>(0);
  const draggingRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const preferredZoomScale = Math.max(
    1.2,
    Math.min(4, store.settings.loupeZoomScale || 2.2),
  );

  // Sync displayed asset with zero-flicker pre-decode
  useEffect(() => {
    if (!asset) {
      setDisplayedId(null);
      setLoadingNextPreview(false);
      return;
    }

    // Videos or already-warmed previews commit immediately (0ms delay)
    const cached = asset.kind !== "video" ? warmBrowserPreview(asset.id) : null;
    if (asset.kind === "video" || cached?.ready || store.rapidNav) {
      setDisplayedId(asset.id);
      setLoadingNextPreview(false);
      return;
    }

    // Uncached photo: hold previous frame briefly until decoded so screen never flashes black
    let cancelled = false;
    const spinnerTimer = window.setTimeout(() => {
      if (!cancelled) setLoadingNextPreview(true);
    }, 110);

    const commit = () => {
      if (cancelled) return;
      window.clearTimeout(spinnerTimer);
      setLoadingNextPreview(false);
      setDisplayedId(asset.id);
    };

    const img = cached!.img;
    if (img.complete && img.naturalWidth > 0) {
      cached!.ready = true;
      commit();
    } else if (typeof img.decode === "function") {
      img
        .decode()
        .then(() => {
          cached!.ready = true;
          commit();
        })
        .catch(() => {
          cached!.ready = true;
          commit();
        });
    } else {
      const prevOnLoad = img.onload;
      img.onload = (ev) => {
        cached!.ready = true;
        if (typeof prevOnLoad === "function") prevOnLoad.call(img, ev);
        commit();
      };
      img.onerror = () => {
        cached!.ready = true;
        commit();
      };
    }

    return () => {
      cancelled = true;
      window.clearTimeout(spinnerTimer);
    };
  }, [asset?.id, store.rapidNav]);

  // Trigger boundary elastic bounce when pressing ← at first or → at last
  useEffect(() => {
    if (!store.edgeBounce || !store.settings.enableAnimations) return;
    const cls =
      store.edgeBounce.side === "start"
        ? "pv-edge-bounce-left"
        : "pv-edge-bounce-right";
    setBounceClass("");
    const raf = window.requestAnimationFrame(() => setBounceClass(cls));
    const timer = window.setTimeout(() => setBounceClass(""), 260);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [store.edgeBounce?.seq, store.settings.enableAnimations]);

  useEffect(() => {
    setPixelView(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setFullLoadedId(null);
    setDecodingFull(false);
  }, [asset?.id]);

  // Preload adjacent photos in browser memory ONLY when active photo ID changes (zero churn!)
  useEffect(() => {
    if (!asset) return;
    const curList = selectFilteredAssets(usePhotoStore.getState());
    const idx = curList.findIndex((a) => a.id === asset.id);
    if (idx < 0) return;
    for (const offset of [1, 2, -1, 3, -2, 4, -3]) {
      const target = curList[idx + offset];
      if (!target || target.kind === "video") continue;
      warmBrowserPreview(target.id);
    }
  }, [asset?.id]);

  useEffect(() => {
    if (store.zoomTrigger === 0) return;
    setPixelView(false);
    setZoom((z) => {
      if (z > 1.05) {
        setPan({ x: 0, y: 0 });
        return 1;
      }
      return preferredZoomScale;
    });
  }, [store.zoomTrigger, preferredZoomScale]);

  const renderAsset =
    (displayedId ? filtered.find((a) => a.id === displayedId) : null) ?? asset;

  const inspect = pixelView || !!renderAsset?.editRecipe || cropMode || store.focusPeaking ||
    store.showClipping || (store.rightPanelOpen && !store.rapidNav);
  const wantsFull =
    renderAsset &&
    renderAsset.kind !== "video" &&
    (pixelView || zoom > 1.05 || (store.rightPanelOpen && store.rightPanelTab === "edit"));

  useEffect(() => {
    if (inspect || !renderAsset || !wantsFull || fullLoadedId === renderAsset.id) return;
    let cancelled = false;
    setDecodingFull(true);
    const probe = new Image();
    probe.crossOrigin = "anonymous";
    probe.decoding = "async";
    const commitFull = () => {
      if (cancelled) return;
      fullProbeRef.current = probe;
      setFullLoadedId(renderAsset.id);
      setDecodingFull(false);
    };
    probe.onload = () => {
      if (cancelled) return;
      if (typeof probe.decode === "function") {
        probe
          .decode()
          .then(commitFull)
          .catch(commitFull);
      } else {
        commitFull();
      }
    };
    probe.onerror = () => {
      if (!cancelled) setDecodingFull(false);
    };
    probe.src = mediaUrl("full", renderAsset.id);
    if (probe.complete && probe.naturalWidth > 0) {
      if (typeof probe.decode === "function") {
        probe.decode().then(commitFull).catch(commitFull);
      } else {
        commitFull();
      }
    }
    return () => {
      cancelled = true;
    };
  }, [renderAsset?.id, wantsFull, fullLoadedId, inspect]);

  if (!asset || !renderAsset) {
    return (
      <div className="flex-1 h-full darkroom-canvas flex items-center justify-center text-sm text-zinc-500">
        {l("没有可显示的照片", "No photos to display")}
      </div>
    );
  }

  const badge = kindBadge(asset.kind);
  // Directional transition class (auto-bypassed during rapid key-repeat for 0ms PPT-speed culling)
  const useAnim = store.settings.enableAnimations && !store.rapidNav;
  const stageAnimClass = !useAnim
    ? ""
    : store.navDirection > 0
      ? "pv-slide-next"
      : store.navDirection < 0
        ? "pv-slide-prev"
        : "pv-loupe-enter";

  const isFirst = activeIdx <= 0;
  const isLast = activeIdx >= filtered.length - 1;

  const handleWheel = (e: React.WheelEvent) => {
    if (cropMode || asset.kind === "video") return;
    e.preventDefault();
    if (
      store.settings.loupeWheelAction === "navigate" &&
      !e.ctrlKey &&
      !pixelView && zoom <= 1.02
    ) {
      const now = performance.now();
      if (now - lastWheelNavRef.current < 85) return;
      lastWheelNavRef.current = now;
      if (Math.abs(e.deltaY) >= 4) {
        store.navigate(e.deltaY > 0 ? 1 : -1);
      }
      return;
    }
    setPixelView(false);
    const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    setZoom((prev) => {
      const next = Math.max(1, Math.min(5, prev * factor));
      if (next <= 1.02) {
        setPan({ x: 0, y: 0 });
        return 1;
      }
      return next;
    });
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if ((!pixelView && zoom <= 1.02) || cropMode || asset.kind === "video") return;
    e.preventDefault();
    setIsPanning(true);
    draggingRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };

    const onMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return;
      setPan({
        x:
          draggingRef.current.origX + (ev.clientX - draggingRef.current.startX),
        y:
          draggingRef.current.origY + (ev.clientY - draggingRef.current.startY),
      });
    };
    const onUp = () => {
      draggingRef.current = null;
      setIsPanning(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleCropChange = (crop: CropRect | null) => {
    const cur = asset.editRecipe ?? { ...DEFAULT_EDIT_RECIPE };
    store.updateActiveEditRecipe({ ...cur, crop }, false);
  };

  const zoomTransition = isPanning
    ? "none"
    : "transform 190ms cubic-bezier(0.22, 1, 0.36, 1)";

  return (
    <div className="flex-1 h-full min-h-0 flex flex-col overflow-hidden bg-[var(--pv-stage)]">
      {/* 100% Unobstructed Photo Stage */}
      <div
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onDoubleClick={() => {
          if (cropMode || asset.kind === "video") return;
          setPixelView(false);
          if (pixelView || zoom > 1.05) {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          } else {
            setZoom(preferredZoomScale);
          }
        }}
        className={`oa-dark oa-viewer relative flex-1 min-h-0 min-w-0 overflow-hidden flex items-center justify-center px-12 py-3 ${
          (pixelView || zoom > 1.02) && !cropMode ? "cursor-grab active:cursor-grabbing" : ""
        }`}
      >
        {/* Subtle transient status badges */}
        {(store.showBeforeAfter ||
          loadingNextPreview ||
          (decodingFull && renderAsset.kind === "rawOnly") ||
          (!decodingFull &&
            fullLoadedId === renderAsset.id &&
            zoom > 1.05)) && (
          <div className="absolute top-3 right-4 z-20 flex items-center gap-2 pointer-events-none">
            {store.showBeforeAfter && (
              <span className="pv-popover-in px-2.5 py-1 bg-amber-500 text-[var(--pv-accent-fg)] text-[11px] font-bold shadow">
                {l("原图对比 (Before)", "Original (Before)")}
              </span>
            )}
            {loadingNextPreview && (
              <span className="pv-popover-in flex items-center gap-1.5 px-2.5 py-1 bg-black/65 border border-white/[0.12] text-zinc-300 text-[11px] ">
                <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                {l("正在加载预览...", "Loading preview...")}
              </span>
            )}
            {decodingFull && renderAsset.kind === "rawOnly" && (
              <span className="pv-popover-in flex items-center gap-1.5 px-2.5 py-1 bg-sky-500/20 border border-sky-400/35 text-sky-200 text-[11px] ">
                <Loader2 className="w-3 h-3 animate-spin" />
                {l("正在全尺寸真解码 ARW...", "Decoding full-res RAW...")}
              </span>
            )}
            {!decodingFull &&
              fullLoadedId === renderAsset.id &&
              zoom > 1.05 && (
                <span className="pv-popover-in px-2.5 py-1 bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 text-[11px] ">
                  {l("已加载全尺寸", "Full Resolution")}
                </span>
              )}
          </div>
        )}

        {/* Instant Pick/Reject/Rating Stage Stamp (non-obtrusive confirmation when auto-advancing) */}
        {store.stageStamp && (
          <div
            key={store.stageStamp.id}
            className={`pv-stage-stamp pointer-events-none absolute bottom-5 left-1/2 z-30 px-3.5 py-1.5 text-xs font-semibold border ${
              store.stageStamp.tone === "picked"
                ? "bg-emerald-500/20 border-emerald-400/45 text-emerald-200"
                : store.stageStamp.tone === "rejected"
                  ? "bg-rose-500/22 border-rose-400/45 text-rose-200"
                  : store.stageStamp.tone === "rating"
                    ? "bg-amber-500/20 border-amber-400/45 text-amber-200 tracking-wider"
                    : "bg-[var(--pv-panel)] border-white/[0.15] text-zinc-200"
            }`}
          >
            {store.stageStamp.text}
          </div>
        )}

        {/* Side navigation arrows (dedicated prev/next photo controls) */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            e.currentTarget.blur();
            store.navigate(-1);
          }}
          className={`absolute left-2.5 top-1/2 -translate-y-1/2 z-20 p-2 border transition-all duration-150 active:scale-90 ${
            isFirst
              ? "bg-white/[0.02] border-white/[0.04] text-zinc-700 cursor-default"
              : "bg-black/35 hover:bg-white/[0.14] border-white/[0.07] hover:border-white/[0.18] text-zinc-300 hover:text-white hover:scale-105 "
          }`}
          title={isFirst ? l("已是第一张", "First photo") : l("上一张 (←)", "Previous (←)")}
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            e.currentTarget.blur();
            store.navigate(1);
          }}
          className={`absolute right-2.5 top-1/2 -translate-y-1/2 z-20 p-2 border transition-all duration-150 active:scale-90 ${
            isLast
              ? "bg-white/[0.02] border-white/[0.04] text-zinc-700 cursor-default"
              : "bg-black/35 hover:bg-white/[0.14] border-white/[0.07] hover:border-white/[0.18] text-zinc-300 hover:text-white hover:scale-105 "
          }`}
          title={isLast ? l("已是最后一张", "Last photo") : l("下一张 (→)", "Next (→)")}
        >
          <ChevronRight className="w-5 h-5" />
        </button>

        {/* Outer boundary-bounce shell */}
        <div
          className={`w-full h-full flex items-center justify-center ${bounceClass}`}
        >
          {/* Directional enter/slide shell */}
          <div
            key={useAnim ? `${renderAsset.id}` : "rapid-stage"}
            className={`w-full h-full flex items-center justify-center ${stageAnimClass}`}
          >
            {renderAsset.kind === "video" ? (
              <LoupeVideo
                key={renderAsset.id}
                src={mediaUrl("video", renderAsset.id)}
                poster={mediaUrl("preview", renderAsset.id)}
                fallbackDuration={renderAsset.exif.durationSecs}
              />
            ) : !inspect ? (
              /* Fast native hardware-accelerated <img> path for instant PPT-speed arrow-key flipping! */
              <div
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                  transformOrigin: "center center",
                  transition: zoomTransition,
                }}
                className="w-full h-full flex items-center justify-center"
              >
                <LoupePhoto
                  key={renderAsset.id}
                  previewSrc={mediaUrl("preview", renderAsset.id)}
                  fullSrc={
                    fullLoadedId === renderAsset.id
                      ? mediaUrl("full", renderAsset.id)
                      : null
                  }
                  assetId={renderAsset.id}
                  stem={renderAsset.stem}
                />
              </div>
            ) : (
              <div
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                  transformOrigin: "center center",
                  transition: zoomTransition,
                }}
                className="w-full h-full flex items-center justify-center"
              >
                <NativePhoto
                  slot={0}
                  assetId={renderAsset.id}
                  full={!!wantsFull}
                  pixelView={pixelView}
                  onResolution={(ready, loading) => {
                    setFullLoadedId(ready ? renderAsset.id : null);
                    setDecodingFull(loading);
                  }}
                  recipe={renderAsset.editRecipe}
                  bypassEdits={store.showBeforeAfter}
                  focusPeaking={store.focusPeaking}
                  peakingColor={getFocusPeakingOption(store.settings.focusPeakingColor).rgb01}
                  showClipping={store.showClipping}
                  cropMode={cropMode}
                  onCropChange={handleCropChange}
                  onHistogram={onHistogram}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Dedicated slim Loupe control bar BELOW the photo (zero photo overlap!) */}
      <div className="oa-controls h-10 shrink-0 px-3.5 bg-[var(--pv-topbar)] border-t border-white/[0.07] flex items-center justify-between gap-3 text-xs whitespace-nowrap">
        {/* Left: File & EXIF summary */}
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${badge.className}`}
          >
            {badge.label}
          </span>
          <span className="font-semibold text-zinc-100 truncate">
            {asset.stem}
          </span>
          <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
            {activeIdx + 1} / {filtered.length}
          </span>
          {store.settings.showLoupeExifBar && asset.exif.focalLength && (
            <span className="hidden lg:inline text-[11px] text-zinc-400 tabular-nums border-l border-white/[0.08] pl-2 truncate">
              {[
                asset.exif.focalLength,
                asset.exif.aperture,
                asset.exif.shutterSpeed,
                asset.exif.iso ? `ISO ${asset.exif.iso}` : null,
              ]
                .filter(Boolean)
                .join(" / ")}
            </span>
          )}
        </div>

        {/* Center: Pick / Reject / Stars / Zoom / Rotate */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              void store.flagTargetAssets(
                asset.flag === "picked" ? "none" : "picked",
                [asset.id],
              );
            }}
            title={l("标为入选 (P)", "Mark as Picked (P)")}
            className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium transition active:scale-95 ${
              asset.flag === "picked"
                ? "bg-emerald-500 text-zinc-950"
                : "text-zinc-300 hover:bg-white/[0.07]"
            }`}
          >
            <PickMark/>
            {l("入选", "Pick")}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              void store.flagTargetAssets(
                asset.flag === "rejected" ? "none" : "rejected",
                [asset.id],
              );
            }}
            title={l("标为淘汰 (X)", "Mark as Rejected (X)")}
            className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium transition active:scale-95 ${
              asset.flag === "rejected"
                ? "bg-rose-500 text-white"
                : "text-zinc-300 hover:bg-white/[0.07]"
            }`}
          >
            <X className="w-3.5 h-3.5" />
            {l("淘汰", "Reject")}
          </button>

          <div className="h-3.5 w-px bg-white/[0.08] mx-1" />

          <div className="flex items-center gap-0.5">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  void store.rateTargetAssets(
                    asset.rating === star ? 0 : star,
                    [asset.id],
                  );
                }}
                className="p-0.5 hover:scale-115 active:scale-90 transition-transform"
                title={l(`评 ${star} 星`, `Rate ${star} ${star === 1 ? "star" : "stars"}`)}
              >
                <Star
                  className={`w-3.5 h-3.5 transition-colors ${
                    star <= asset.rating
                      ? "fill-amber-400 text-amber-400"
                      : "text-zinc-600 hover:text-amber-300"
                  }`}
                />
              </button>
            ))}
          </div>

          {asset.kind !== "video" && (
            <>
              <div className="h-3.5 w-px bg-white/[0.08] mx-1" />

              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setPixelView(false);
                  const next = Math.max(1, zoom / 1.3);
                  setZoom(next);
                  if (next <= 1.02) setPan({ x: 0, y: 0 });
                }}
                className="p-1 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] active:scale-90 transition"
                title={l("缩小", "Zoom out")}
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setPixelView(false);
                  if (pixelView || zoom > 1.05) {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  } else {
                    setZoom(preferredZoomScale);
                  }
                }}
                className="px-2 py-0.5 text-[11px] font-medium tabular-nums text-zinc-200 hover:bg-white/[0.07] active:scale-95 transition"
                title={l(
                  `切换 ${Math.round(preferredZoomScale * 100)}% 查对焦 (Z)`,
                  `Toggle ${Math.round(preferredZoomScale * 100)}% focus zoom (Z)`,
                )}
              >
                {pixelView ? "100%" : zoom <= 1.02 ? l("适应", "Fit") : `${Math.round(zoom * 100)}%`}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setPixelView(false);
                  setZoom(Math.min(5, zoom * 1.3));
                }}
                className="p-1 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] active:scale-90 transition"
                title={l("放大", "Zoom in")}
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                title={l("按原始像素查焦 (1:1)", "Inspect at 1:1 native pixels")}
                aria-pressed={pixelView}
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                  setPixelView(!pixelView);
                }}
                className="rounded px-1.5 py-0.5 text-[11px] text-zinc-300 hover:bg-white/10 aria-pressed:text-amber-300"
              >
                1:1
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  void store.rotateActive(-90);
                }}
                className="p-1 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] active:scale-90 transition"
                title={l("逆时针旋转 90° ([)", "Rotate 90° CCW ([)")}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  void store.rotateActive(90);
                }}
                className="p-1 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] active:scale-90 transition"
                title={l("顺时针旋转 90° (])", "Rotate 90° CW (])")}
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  store.toggleFocusPeaking();
                }}
                style={
                  store.focusPeaking
                    ? {
                        backgroundColor: `${getFocusPeakingOption(store.settings.focusPeakingColor).hex}33`,
                        color: getFocusPeakingOption(store.settings.focusPeakingColor).hex,
                      }
                    : undefined
                }
                className={`p-1 active:scale-90 transition ${
                  store.focusPeaking
                    ? ""
                    : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07]"
                }`}
                title={l("峰值对焦轮廓 (A)", "Focus peaking overlay (A)")}
              >
                <Focus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  store.toggleShowClipping();
                }}
                className={`p-1 active:scale-90 transition ${
                  store.showClipping
                    ? "bg-rose-500/20 text-rose-300"
                    : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07]"
                }`}
                title={l("高光过曝 / 暗部死黑提示 (H)", "Highlight / shadow clipping warning (H)")}
              >
                <Sun className="w-3.5 h-3.5" />
              </button>
              {asset.editRecipe && (
                <button
                  type="button"
                  onMouseDown={() => store.setShowBeforeAfter(true)}
                  onMouseUp={() => store.setShowBeforeAfter(false)}
                  onMouseLeave={() => store.setShowBeforeAfter(false)}
                  className="p-1 text-sky-300 hover:bg-sky-500/20 active:scale-90 transition"
                  title={l("按住对比原图 (\\)", "Hold to compare original (\\)")}
                >
                  <Eye className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          )}
        </div>

        {/* Right: EXIF Frame / Copy / Drag-Out / External / Filmstrip toggle */}
        <div className="flex items-center gap-1 shrink-0">
          {asset.kind !=="video" && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  store.openCreativeStudio(asset.id);
                }}
                className="flex items-center gap-1 px-2.5 py-1 bg-white/[0.06] hover:bg-amber-500/18 text-zinc-200 hover:text-amber-300 text-[11px] font-medium transition active:scale-95"
                title={l(
                  "在创意工坊中自动匹配相机机身排版",
                  "Open in Creative Studio with automatic camera frame layout",
                )}
              >
                <Sparkles className="w-3 h-3 text-amber-400" />
                {l("创意工坊", "Studio")}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  store.openExifFrame([asset.id]);
                }}
                className="flex items-center gap-1 px-2.5 py-1 bg-white/[0.06] hover:bg-amber-500/18 text-zinc-200 hover:text-amber-300 text-[11px] font-medium transition active:scale-95"
                title={l("打开 EXIF 参数相框并保存或复制发微信", "Open EXIF Frame to save or copy")}
              >
                <Frame className="w-3 h-3 text-amber-400" />
                {l("相框", "Frame")}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              void store.copySelectionToOsClipboard(undefined, [asset.id]);
            }}
            className="flex items-center gap-1 px-2.5 py-1 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[11px] font-medium transition active:scale-95"
            title={l(
              "复制文件到系统剪贴板，去微信/QQ/文件夹直接 Ctrl+V (Ctrl+C)",
              "Copy file to clipboard to paste into apps or folders (Ctrl+C)",
            )}
          >
            <ClipboardCopy className="w-3 h-3" />
            {l("复制", "Copy")}
          </button>
          <div
            onMouseDown={(e) => {
              e.stopPropagation();
              void store.dragSelectionOut([asset.id]);
            }}
            className="flex items-center gap-0.5 px-2.5 py-1 bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 text-[11px] cursor-grab active:cursor-grabbing transition"
            title={l(
              "按住拖出窗口，直接扔进微信/QQ/桌面/文件夹",
              "Drag out of the window into apps, desktop, or folders",
            )}
          >
            <GripVertical className="w-3 h-3 text-amber-400" />
            {l("拖出", "Drag")}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              void store.openSelectionInExternalEditor([asset.id]);
            }}
            className="p-1.5 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] active:scale-90 transition"
            title={l("用外部修图软件打开原片", "Open original in external editor")}
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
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
            className="p-1.5 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] active:scale-90 transition"
            title={l("在资源管理器中定位", "Show in Explorer")}
          >
            <FolderSearch className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              store.setFilmstripOpen(!store.filmstripOpen);
            }}
            className={`p-1.5 transition active:scale-90 ${
              store.filmstripOpen
                ? "text-amber-300 bg-amber-500/12"
                : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07]"
            }`}
            title={
              store.filmstripOpen
                ? l("收起底部胶片带（更大画面）", "Hide filmstrip for larger canvas")
                : l("展开底部胶片带", "Show filmstrip")
            }
          >
            <Film className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <Filmstrip />
    </div>
  );
};
