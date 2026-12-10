import React, { useCallback, useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Check, ChevronLeft, ChevronRight, Crosshair, Film, X } from "lucide-react";
import { selectFilteredAssets, usePhotoStore } from "../store/usePhotoStore";
import { mediaUrl } from "../types/media";

const ITEM_WIDTH = 84;
const ITEM_GAP = 8;
const ITEM_STRIDE = ITEM_WIDTH + ITEM_GAP;

export const Filmstrip: React.FC = () => {
  const store = usePhotoStore();
  const filtered = selectFilteredAssets(store);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const wheelTargetRef = useRef<number | null>(null);
  const didDragRef = useRef(false);
  const [draggingStrip, setDraggingStrip] = useState(false);

  const [scrollState, setScrollState] = useState({
    canLeft: false,
    canRight: false,
    activeOffscreen: false,
  });

  const activeIdx = store.activeAssetId
    ? filtered.findIndex((a) => a.id === store.activeAssetId)
    : -1;

  const virtualizer = useVirtualizer({
    horizontal: true,
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ITEM_STRIDE,
    overscan: 3,
  });

  const cancelScrollAnim = useCallback(() => {
    if (animFrameRef.current !== null) {
      window.cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    wheelTargetRef.current = null;
  }, []);

  const syncScrollIndicators = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const canLeft = el.scrollLeft > 4;
    const canRight = el.scrollLeft < maxScroll - 4;

    let activeOffscreen = false;
    if (activeIdx >= 0) {
      const itemLeft = activeIdx * ITEM_STRIDE;
      const itemRight = itemLeft + ITEM_WIDTH;
      activeOffscreen =
        itemRight < el.scrollLeft + 8 ||
        itemLeft > el.scrollLeft + el.clientWidth - 8;
    }

    setScrollState((prev) =>
      prev.canLeft === canLeft &&
      prev.canRight === canRight &&
      prev.activeOffscreen === activeOffscreen
        ? prev
        : { canLeft, canRight, activeOffscreen }
    );
  }, [activeIdx]);

  const smoothScrollTo = useCallback(
    (rawTarget: number, durationMs = 240) => {
      const el = scrollRef.current;
      if (!el) return;
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      const target = Math.max(0, Math.min(maxScroll, rawTarget));

      if (
        !usePhotoStore.getState().settings.enableAnimations ||
        durationMs <= 16 ||
        Math.abs(target - el.scrollLeft) < 1.5
      ) {
        cancelScrollAnim();
        el.scrollLeft = target;
        syncScrollIndicators();
        return;
      }

      if (animFrameRef.current !== null) {
        window.cancelAnimationFrame(animFrameRef.current);
      }
      const startLeft = el.scrollLeft;
      const delta = target - startLeft;
      const startTime = performance.now();

      const step = (now: number) => {
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / durationMs);
        // Smooth ease-out cubic
        const eased = 1 - Math.pow(1 - t, 3);
        el.scrollLeft = startLeft + delta * eased;
        syncScrollIndicators();
        if (t < 1) {
          animFrameRef.current = window.requestAnimationFrame(step);
        } else {
          animFrameRef.current = null;
          wheelTargetRef.current = null;
        }
      };

      animFrameRef.current = window.requestAnimationFrame(step);
    },
    [cancelScrollAnim, syncScrollIndicators]
  );

  // Clean up animation frame on unmount
  useEffect(() => cancelScrollAnim, [cancelScrollAnim]);

  // Smart lookahead tracking when active photo changes
  useEffect(() => {
    if (!store.filmstripOpen || activeIdx < 0) return;
    const el = scrollRef.current;
    if (!el || el.clientWidth === 0) return;

    const itemLeft = activeIdx * ITEM_STRIDE;
    const itemRight = itemLeft + ITEM_WIDTH;
    const viewLeft = el.scrollLeft;
    const viewRight = viewLeft + el.clientWidth;

    if (store.navSource === "filmstrip") {
      // User clicked a visible thumbnail: NEVER yank it away from cursor!
      // Only gently reveal 1.5 cards of lookahead if clicking right at the clipped edge.
      if (itemLeft < viewLeft + 18) {
        smoothScrollTo(itemLeft - ITEM_STRIDE * 1.4, 210);
      } else if (itemRight > viewRight - 18) {
        smoothScrollTo(itemRight - el.clientWidth + ITEM_STRIDE * 1.4, 210);
      } else {
        syncScrollIndicators();
      }
      return;
    }

    // Keyboard / Loupe arrows / Entering Loupe:
    // Keep at least 2 cards of lookahead space in the direction of travel, or center on large jump.
    const lookaheadPx = Math.min(ITEM_STRIDE * 2.2, el.clientWidth * 0.32);
    const farOffscreen =
      itemRight < viewLeft - ITEM_STRIDE * 3 ||
      itemLeft > viewRight + ITEM_STRIDE * 3;

    if (store.navSource === "enter" || farOffscreen) {
      const centerTarget = itemLeft - (el.clientWidth - ITEM_WIDTH) / 2;
      smoothScrollTo(centerTarget, store.rapidNav ? 85 : 260);
    } else if (itemRight > viewRight - lookaheadPx) {
      const target = itemRight - el.clientWidth + lookaheadPx;
      smoothScrollTo(target, store.rapidNav ? 85 : 210);
    } else if (itemLeft < viewLeft + lookaheadPx) {
      const target = itemLeft - lookaheadPx;
      smoothScrollTo(target, store.rapidNav ? 85 : 210);
    } else {
      syncScrollIndicators();
    }
  }, [
    activeIdx,
    store.navSeq,
    store.navSource,
    store.rapidNav,
    store.filmstripOpen,
    filtered.length,
    smoothScrollTo,
    syncScrollIndicators,
  ]);

  // Update scroll edge indicators on resize or open
  useEffect(() => {
    if (!store.filmstripOpen) return;
    const raf = window.requestAnimationFrame(syncScrollIndicators);
    window.addEventListener("resize", syncScrollIndicators);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", syncScrollIndicators);
    };
  }, [store.filmstripOpen, filtered.length, syncScrollIndicators]);

  if (filtered.length === 0) return null;

  const pageScroll = (direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const step = Math.max(ITEM_STRIDE * 3, Math.round(el.clientWidth * 0.68));
    const base = wheelTargetRef.current ?? el.scrollLeft;
    const next = base + direction * step;
    wheelTargetRef.current = next;
    smoothScrollTo(next, 260);
  };

  const locateActiveInStrip = () => {
    const el = scrollRef.current;
    if (!el || activeIdx < 0) return;
    const target = activeIdx * ITEM_STRIDE - (el.clientWidth - ITEM_WIDTH) / 2;
    smoothScrollTo(target, 280);
  };

  const handleStripWheel = (e: React.WheelEvent) => {
    const el = scrollRef.current;
    if (!el) return;
    const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(delta) < 1) return;
    e.preventDefault();
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const currentTarget = wheelTargetRef.current ?? el.scrollLeft;
    const nextTarget = Math.max(0, Math.min(maxScroll, currentTarget + delta * 1.45));
    wheelTargetRef.current = nextTarget;
    smoothScrollTo(nextTarget, 175);
  };

  const handleStripMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const el = scrollRef.current;
    if (!el) return;
    didDragRef.current = false;
    const startX = e.clientX;
    const startScrollLeft = el.scrollLeft;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      if (!didDragRef.current) {
        if (Math.abs(dx) < 6) return;
        didDragRef.current = true;
        cancelScrollAnim();
        setDraggingStrip(true);
      }
      el.scrollLeft = startScrollLeft - dx;
      syncScrollIndicators();
    };

    const onUp = () => {
      setDraggingStrip(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.setTimeout(() => {
        didDragRef.current = false;
      }, 0);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const isOpen = store.filmstripOpen;

  return (
    <div
      style={{
        height: isOpen ? "94px" : "0px",
        opacity: isOpen ? 1 : 0,
        transition:
          "height 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms cubic-bezier(0.22, 1, 0.36, 1)",
      }}
      className={`shrink-0 bg-[var(--pv-panel)] overflow-hidden ${
        isOpen ? "border-t border-white/[0.08]" : "border-t border-transparent pointer-events-none"
      }`}
    >
      <div className="h-[94px] px-1.5 py-2 flex items-center gap-1.5">
        {/* Left filmstrip page scroll button */}
        <button
          type="button"
          disabled={!scrollState.canLeft}
          onClick={(e) => {
            e.currentTarget.blur();
            pageScroll(-1);
          }}
          title="向左快速滚动胶片带"
          className={`w-7 h-full shrink-0 rounded-lg flex items-center justify-center transition-all active:scale-90 ${
            scrollState.canLeft
              ? "bg-white/[0.04] hover:bg-white/[0.11] text-zinc-300 hover:text-white"
              : "bg-white/[0.015] text-zinc-700 cursor-default"
          }`}
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        {/* Scrollable virtualized strip with fade masks + drag-to-pan */}
        <div className="relative flex-1 h-full min-w-0">
          {/* Left edge fade mask */}
          <div
            className={`pointer-events-none absolute inset-y-0 left-0 w-7 z-20 bg-gradient-to-r from-[var(--pv-panel)] to-transparent transition-opacity duration-200 ${
              scrollState.canLeft ? "opacity-100" : "opacity-0"
            }`}
          />
          {/* Right edge fade mask */}
          <div
            className={`pointer-events-none absolute inset-y-0 right-0 w-7 z-20 bg-gradient-to-l from-[var(--pv-panel)] to-transparent transition-opacity duration-200 ${
              scrollState.canRight ? "opacity-100" : "opacity-0"
            }`}
          />

          {/* Floating mini "回到当前" pill when active photo is scrolled out of view */}
          {scrollState.activeOffscreen && activeIdx >= 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                e.currentTarget.blur();
                locateActiveInStrip();
              }}
              title="胶片带快速回到当前正在查看的照片"
              className="pv-dock-in absolute right-2 top-1/2 -translate-y-1/2 z-30 flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#171a24]/95 hover:bg-amber-500 text-zinc-200 hover:text-[var(--pv-accent-fg)] border border-white/[0.14] hover:border-amber-400 shadow-xl backdrop-blur-xl text-[11px] font-medium transition active:scale-95"
            >
              <Crosshair className="w-3 h-3" />
              回到当前
            </button>
          )}

          <div
            ref={scrollRef}
            onWheel={handleStripWheel}
            onMouseDown={handleStripMouseDown}
            onScroll={syncScrollIndicators}
            className={`w-full h-full overflow-x-auto overflow-y-hidden no-scrollbar py-0.5 ${
              draggingStrip ? "cursor-grabbing" : "cursor-grab"
            }`}
          >
            <div
              style={{
                width: `${virtualizer.getTotalSize()}px`,
                height: "100%",
                position: "relative",
              }}
            >
              {virtualizer.getVirtualItems().map((item) => {
                const asset = filtered[item.index];
                if (!asset) return null;
                const isActive = asset.id === store.activeAssetId;
                const inCompare =
                  store.viewMode === "compare" &&
                  store.compareIds.includes(asset.id);
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      if (didDragRef.current) return;
                      store.selectAsset(asset.id, "single", "filmstrip");
                    }}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: `${ITEM_WIDTH}px`,
                      height: "100%",
                      transform: `translate3d(${item.start}px, 0, 0)`,
                    }}
                    className={`group rounded-lg overflow-hidden bg-[#0a0b0e] border relative transition-all duration-150 ${
                      isActive
                        ? "border-amber-400 ring-2 ring-amber-400/35 z-10 shadow-lg shadow-black/60 opacity-100"
                        : inCompare
                          ? "border-sky-400/80 opacity-95"
                          : "border-white/[0.08] opacity-72 hover:opacity-100 hover:border-white/30"
                    }`}
                  >
                    <img
                      src={mediaUrl("thumb", asset.id)}
                      alt={asset.stem}
                      loading="lazy"
                      draggable={false}
                      className={`w-full h-full object-cover transition-transform duration-200 ${
                        isActive ? "scale-[1.04]" : "group-hover:scale-[1.04]"
                      } ${asset.flag === "rejected" ? "opacity-35 grayscale" : ""}`}
                    />
                    {asset.kind === "video" && (
                      <Film className="w-3 h-3 text-rose-300 absolute bottom-4 left-1 drop-shadow" />
                    )}
                    {asset.flag === "picked" && (
                      <span className="absolute top-1 right-1 w-3.5 h-3.5 rounded bg-emerald-500 text-zinc-950 flex items-center justify-center shadow">
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </span>
                    )}
                    {asset.flag === "rejected" && (
                      <span className="absolute top-1 right-1 w-3.5 h-3.5 rounded bg-rose-500 text-white flex items-center justify-center shadow">
                        <X className="w-2.5 h-2.5 stroke-[3]" />
                      </span>
                    )}
                    <div
                      className={`absolute inset-x-0 bottom-0 text-[9px] px-1 py-0.5 truncate text-left transition-colors ${
                        isActive
                          ? "bg-black/75 text-amber-200 font-medium"
                          : "bg-black/60 text-zinc-300"
                      }`}
                    >
                      {asset.stem}
                    </div>
                    {isActive && (
                      <div className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-amber-400" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right filmstrip page scroll button */}
        <button
          type="button"
          disabled={!scrollState.canRight}
          onClick={(e) => {
            e.currentTarget.blur();
            pageScroll(1);
          }}
          title="向右快速滚动胶片带"
          className={`w-7 h-full shrink-0 rounded-lg flex items-center justify-center transition-all active:scale-90 ${
            scrollState.canRight
              ? "bg-white/[0.04] hover:bg-white/[0.11] text-zinc-300 hover:text-white"
              : "bg-white/[0.015] text-zinc-700 cursor-default"
          }`}
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
