import { FrameCorners, PickMark } from "./Archive";
import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { observeElementOffset, useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowUpToLine,
  BookMarked,
  BookX,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Columns2,
  Copy,
  Crosshair,
  Download,
  ExternalLink,
  FolderSearch,
  Frame,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Play,
  SlidersHorizontal,
  Sparkles,
  Star,
  WifiOff,
  X,
} from "lucide-react";
import * as api from "../lib/api";
import { computeMarqueeRect, type MarqueeRect } from "../lib/marquee";
import { selectFilteredAssets, usePhotoStore } from "../store/usePhotoStore";
import {
  externalEditorLabel,
  formatBytes,
  formatDuration,
  kindBadge,
  mediaUrl,
  type MediaAsset,
} from "../types/media";

interface ContextMenuState {
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  asset: MediaAsset;
}

interface HeaderRow {
  type: "header";
  key: string;
  date: string;
  label: string;
  shortLabel: string;
  weekday: string;
  year: string;
  monthKey: string;
  count: number;
  pickedCount: number;
  assetIds: string[];
  isNewYear: boolean;
}

interface PhotosRow {
  type: "photos";
  key: string;
  date: string;
  label: string;
  monthKey: string;
  sectionHeaderIndex: number;
  sectionCount: number;
  items: MediaAsset[];
}

type GridRow = HeaderRow | PhotosRow;

interface MonthAnchor {
  monthKey: string;
  year: string;
  monthNum: number;
  shortLabel: string;
  rowIndex: number;
  count: number;
}

import { displayStacks, type Stack } from "./grid/burstGrouping";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../i18n/useI18n";

const WEEKDAY_NAMES_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const WEEKDAY_NAMES_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_SHORT_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatDateMeta(dateStr: string, isEn: boolean): {
  year: string;
  monthNum: number;
  monthKey: string;
  label: string;
  shortLabel: string;
  weekday: string;
} {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) {
    return {
      year: "",
      monthNum: 0,
      monthKey: dateStr || "unknown",
      label: dateStr || (isEn ? "Unknown Date" : "未知日期"),
      shortLabel: dateStr || (isEn ? "Unknown" : "未知日期"),
      weekday: "",
    };
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  const weekday = (isEn ? WEEKDAY_NAMES_EN : WEEKDAY_NAMES_ZH)[dt.getDay()] ?? "";
  return {
    year: m[1],
    monthNum: mo,
    monthKey: `${m[1]}-${m[2]}`,
    label: isEn ? `${MONTH_SHORT_EN[mo - 1]} ${d}, ${y}` : `${y} 年 ${mo} 月 ${d} 日`,
    shortLabel: isEn ? `${MONTH_SHORT_EN[mo - 1]} ${d}` : `${mo}月${d}日`,
    weekday,
  };
}

// Track thumbnails already loaded in this session so revisiting them has 0ms delay
let nextThumbTicket = 0;
const loadedThumbIds = new Set<string>();

// Preserve exact gallery scroll position & measured row heights across Grid <-> Loupe / Compare switches
let savedGridScroll: {
  layoutKey: string;
  scrollTop: number;
  activeIdAtLeave: string | null;
  activeCardViewportTop: number | null;
  photoRowH: number | null;
  headerRowH: number | null;
} | null = null;

const SmartThumb: React.FC<{
  assetId: string;
  alt: string;
  dimmed: boolean;
  fit: "cover" | "contain";
  visible: boolean;
}> = ({ assetId, alt, dimmed, fit, visible }) => {
  const ticket = useMemo(() => "grid=" + ++nextThumbTicket, [assetId]);
  const fetching = useRef(false);
  const [background, setBackground] = useState(!visible);
  const currentVisibility = useRef(visible);
  currentVisibility.current = visible;
  useEffect(
    () => () => {
      if (fetching.current) api.releaseThumbnail(ticket);
    },
    [ticket],
  );
  const alreadyLoaded = useMemo(() => loadedThumbIds.has(assetId), [assetId]);
  const [readyToFetch, setReadyToFetch] = useState(alreadyLoaded);
  const [loaded, setLoaded] = useState(alreadyLoaded);

  useEffect(() => {
    if (loadedThumbIds.has(assetId)) {
      setReadyToFetch(true);
      setLoaded(true);
      return;
    }
    setReadyToFetch(false);
    setLoaded(false);
    const t = window.setTimeout(() => {
      fetching.current = true;
      setBackground(!currentVisibility.current);
      setReadyToFetch(true);
    }, 28);
    return () => window.clearTimeout(t);
  }, [assetId]);

  useEffect(() => {
    if (visible && background && readyToFetch && fetching.current) {
      api.prioritizeThumbnail(ticket);
    }
  }, [visible, background, readyToFetch, ticket]);

  return (
    <>
      {!loaded && (
        <div className="absolute inset-0 bg-gradient-to-br from-[#141720] via-[#191d28] to-[#12141c] animate-pulse" />
      )}
      {readyToFetch && (
        <img
          src={mediaUrl("thumb", assetId) + (alreadyLoaded ? "" : "?" + ticket + (background ? "&background=1" : ""))}
          alt={alt}
          decoding="async"
          draggable={false}
          onLoad={() => {
            fetching.current = false;
            if (loadedThumbIds.size >= 4096)
              loadedThumbIds.delete(loadedThumbIds.values().next().value!);
            loadedThumbIds.add(assetId);
            setLoaded(true);
          }}
          className={`w-full h-full ${
            fit === "contain"
              ? "object-contain"
              : "object-cover"
          } transition-all duration-200 ${
            loaded ? "opacity-100" : "opacity-0"
          } ${dimmed ? "opacity-30 grayscale-[60%]" : ""}`}
        />
      )}
    </>
  );
};

interface GridProps {
  inlineInfo?: React.ReactNode;
}

export const PhotoGrid: React.FC<GridProps> = ({ inlineInfo }) => {
  const { isEn, l } = useI18n();
  const store = usePhotoStore();
  const filtered = selectFilteredAssets(store);
  const parentRef = useRef<HTMLDivElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [scrolledPastTop, setScrolledPastTop] = useState(false);
  const [timelineMonthFlash, setTimelineMonthFlash] = useState(false);
  const timelineFlashTimerRef = useRef<number | null>(null);
  const prevActiveMonthRef = useRef<string>("");
  const didDragRef = useRef(false);
  const lastScrolledNavSeqRef = useRef<number>(store.navSeq);

  useEffect(() => {
    return () => {
      if (timelineFlashTimerRef.current !== null) {
        window.clearTimeout(timelineFlashTimerRef.current);
      }
    };
  }, []);

  // Reset tracked month when switching folder so initial load stays collapsed
  useEffect(() => {
    prevActiveMonthRef.current = "";
    setTimelineMonthFlash(false);
    if (timelineFlashTimerRef.current !== null) {
      window.clearTimeout(timelineFlashTimerRef.current);
      timelineFlashTimerRef.current = null;
    }
  }, [store.rootPath]);

  const cols = store.gridCols;
  const grid = { x:16, y:14, gap:12, header:64, caption:store.settings.showCardExif?44:28 };
  const [gridWidth, setGridWidth] = useState(0);
  const syncOffset = useRef<((offset:number, scrolling:boolean)=>void) | null>(null);
  const isTimeSort =
    store.sortMode === "timeDesc" || store.sortMode === "timeAsc";

  const [groups, setGroups] = useState<{ assets: MediaAsset[]; rows: Stack[] }>();
  const stacking = store.burstStacking && isTimeSort && filtered.length > 1;
  useEffect(() => {
    if (!stacking) return;
    let stale = false;
    void invoke<Stack[]>("burst_groups", { ids: filtered.map((a) => a.id) })
      .then((rows) => {
        if (!stale) setGroups({ assets: filtered, rows });
      })
      .catch(() => {
        if (!stale) setGroups(undefined);
      });
    return () => {
      stale = true;
    };
  }, [filtered, stacking]);
  const { visibleAssets, burstMetaMap } = useMemo(
    () =>
      displayStacks(
        filtered,
        stacking && groups?.assets === filtered ? groups.rows : [],
        store.expandedBurstKeys,
      ),
    [filtered, groups, stacking, store.expandedBurstKeys],
  );

  const showDateGroups =
    store.settings.groupByDate && isTimeSort && visibleAssets.length > 0;

  // Build virtualized rows (mixed date header rows + photo rows) + quick lookup maps
  const { virtualRows, assetRowIndexMap, monthAnchors } = useMemo(() => {
    const rows: GridRow[] = [];
    const rowMap = new Map<string, number>();
    const anchors: MonthAnchor[] = [];
    const anchorByMonth = new Map<string, MonthAnchor>();

    if (!showDateGroups) {
      for (let i = 0; i < visibleAssets.length; i += cols) {
        const items = visibleAssets.slice(i, i + cols);
        const rowIndex = rows.length;
        rows.push({
          type: "photos",
          key: `flat-${i}-${items[0]?.id ?? ""}`,
          date: items[0]?.dateGroup ?? "",
          label: "",
          monthKey: items[0]?.dateGroup?.slice(0, 7) ?? "",
          sectionHeaderIndex: -1,
          sectionCount: visibleAssets.length,
          items,
        });
        for (const a of items) rowMap.set(a.id, rowIndex);
      }
      return {
        virtualRows: rows,
        assetRowIndexMap: rowMap,
        monthAnchors: anchors,
      };
    }

    // Group contiguous items by dateGroup (already sorted by capturedAt)
    let i = 0;
    let prevYear = "";
    let sectionSeq = 0;
    while (i < visibleAssets.length) {
      const dateStr = visibleAssets[i].dateGroup || "";
      let j = i + 1;
      while (
        j < visibleAssets.length &&
        (visibleAssets[j].dateGroup || "") === dateStr
      ) {
        j += 1;
      }
      const groupItems = visibleAssets.slice(i, j);
      const meta = formatDateMeta(dateStr, isEn);
      const headerRowIndex = rows.length;
      const isNewYear = Boolean(meta.year && meta.year !== prevYear);
      if (meta.year) prevYear = meta.year;

      let pickedCount = 0;
      const assetIds: string[] = [];
      for (const a of groupItems) {
        assetIds.push(a.id);
        if (a.flag === "picked") pickedCount += 1;
      }

      rows.push({
        type: "header",
        key: `hdr-${sectionSeq}-${dateStr || "unknown"}`,
        date: dateStr,
        label: meta.label,
        shortLabel: meta.shortLabel,
        weekday: meta.weekday,
        year: meta.year,
        monthKey: meta.monthKey,
        count: groupItems.length,
        pickedCount,
        assetIds,
        isNewYear,
      });

      if (meta.monthNum > 0) {
        const existingAnchor = anchorByMonth.get(meta.monthKey);
        if (existingAnchor) {
          existingAnchor.count += groupItems.length;
        } else {
          const anchor: MonthAnchor = {
            monthKey: meta.monthKey,
            year: meta.year,
            monthNum: meta.monthNum,
            shortLabel: isEn ? MONTH_SHORT_EN[meta.monthNum - 1] : `${meta.monthNum}月`,
            rowIndex: headerRowIndex,
            count: groupItems.length,
          };
          anchorByMonth.set(meta.monthKey, anchor);
          anchors.push(anchor);
        }
      }

      for (let k = 0; k < groupItems.length; k += cols) {
        const chunk = groupItems.slice(k, k + cols);
        const photoRowIndex = rows.length;
        rows.push({
          type: "photos",
          key: `row-${sectionSeq}-${dateStr || "unknown"}-${k}`,
          date: dateStr,
          label: meta.label,
          monthKey: meta.monthKey,
          sectionHeaderIndex: headerRowIndex,
          sectionCount: groupItems.length,
          items: chunk,
        });
        for (const a of chunk) rowMap.set(a.id, photoRowIndex);
      }

      sectionSeq += 1;
      i = j;
    }

    return {
      virtualRows: rows,
      assetRowIndexMap: rowMap,
      monthAnchors: anchors,
    };
  }, [visibleAssets, cols, showDateGroups, isEn]);

  const showMonthScrubber = showDateGroups && monthAnchors.length >= 2;
  const estPhotoRowHeight = Math.max(1, ((gridWidth || 1080)-2*grid.x-(cols-1)*grid.gap)/cols*2/3)+grid.caption+grid.gap;

  const layoutKey = [
    store.rootPath ?? "",
    store.formatFilter,
    store.flagFilter,
    store.minRating,
    store.selectedDate ?? "",
    store.lensFilter ?? "",
    store.editedOnly ? "1" : "0",
    store.searchQuery,
    store.sortMode,
    cols,
    grid.caption,
    store.colorLabelFilter,
    showDateGroups ? "1" : "0",
    store.burstStacking ? "1" : "0",
  ].join("|");
  const latestLayoutKeyRef = useRef(layoutKey);
  latestLayoutKeyRef.current = layoutKey;

  const initialSaved = useMemo(
    () =>
      savedGridScroll && savedGridScroll.layoutKey === layoutKey
        ? savedGridScroll
        : null,
    // Evaluate once on mount so returning from Loupe/Compare renders immediately at the saved offset
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const initialScrollOffset = initialSaved?.scrollTop ?? 0;
  const cachedPhotoRowH = gridWidth ? estPhotoRowHeight : (initialSaved?.photoRowH ?? estPhotoRowHeight);
  const cachedHeaderRowH = initialSaved?.headerRowH ?? grid.header;
  const latestScrollTopRef = useRef<number>(initialScrollOffset);

  const inlineIndex = inlineInfo && store.activeAssetId
    ? assetRowIndexMap.get(store.activeAssetId)
    : undefined;
  const rowVirtualizer = useVirtualizer({
    count: virtualRows.length,
    getScrollElement: () => parentRef.current,
    observeElementOffset(instance, notify) {
      syncOffset.current = notify;
      const cleanup = observeElementOffset(instance, notify);
      return () => {
        syncOffset.current = null;
        cleanup?.();
      };
    },
    getItemKey: (index) => index === inlineIndex ? virtualRows[index].key + ":info" : virtualRows[index]?.key ?? index,
    estimateSize: (index) =>
      virtualRows[index]?.type === "header"
        ? cachedHeaderRowH
        : cachedPhotoRowH + (index === inlineIndex ? 60 + grid.gap : 0),
    initialOffset: initialScrollOffset,
    overscan: 3,
  });

  useLayoutEffect(() => {
    if (inlineIndex !== undefined)
      rowVirtualizer.scrollToIndex(inlineIndex, { align: "auto" });
  }, [inlineIndex, rowVirtualizer]);

  // Save current scroll offset, active card viewport Y, and measured row heights BEFORE DOM detaches
  useLayoutEffect(() => {
    const el = parentRef.current;
    return () => {
      const activeId = usePhotoStore.getState().activeAssetId;
      let activeCardViewportTop: number | null = null;
      let photoRowH: number | null = null;
      let headerRowH: number | null = null;

      if (el) {
        const elRect = el.getBoundingClientRect();
        const samplePhoto = el.querySelector("[data-photo-row]:not([data-inline])") as HTMLElement | null;
        const sampleHeader = el.querySelector("[data-header-row]") as HTMLElement | null;
        if (samplePhoto) {
          const h = samplePhoto.getBoundingClientRect().height;
          if (h > 40) photoRowH = h;
        }
        if (sampleHeader) {
          const h = sampleHeader.getBoundingClientRect().height;
          if (h > 20) headerRowH = h;
        }
        if (activeId) {
          const cardEl = el.querySelector(
            `[data-asset-card="${CSS.escape(activeId)}"]`,
          ) as HTMLElement | null;
          if (cardEl) {
            const cardRect = cardEl.getBoundingClientRect();
            const relTop = cardRect.top - elRect.top;
            if (relTop >= -cardRect.height && relTop <= elRect.height) {
              activeCardViewportTop = relTop;
            }
          }
        }
      }

      savedGridScroll = {
        layoutKey: latestLayoutKeyRef.current,
        scrollTop: latestScrollTopRef.current,
        activeIdAtLeave: activeId,
        activeCardViewportTop,
        photoRowH,
        headerRowH,
      };
    };
  }, []);

  // Synchronously restore exact scroll position (or center newly navigated active photo) before paint
  useLayoutEffect(() => {
    const el = parentRef.current;
    if (!el) return;
    const saved = savedGridScroll;
    const activeId = store.activeAssetId;
    const activeRowIdx = activeId ? assetRowIndexMap.get(activeId) : undefined;

    if (saved && saved.layoutKey === layoutKey) {
      const changedWhileAway = Boolean(
        activeId && activeId !== saved.activeIdAtLeave,
      );
      if (changedWhileAway && activeRowIdx !== undefined) {
        const offsetInfo = rowVirtualizer.getOffsetForIndex(activeRowIdx, "start");
        const rowApproxTop = offsetInfo?.[0];
        const visibleInSaved =
          rowApproxTop !== undefined &&
          rowApproxTop >= saved.scrollTop &&
          rowApproxTop <= saved.scrollTop + Math.max(200, el.clientHeight - 160);
        if (visibleInSaved) {
          el.scrollTop = saved.scrollTop;
          rowVirtualizer.scrollToOffset(saved.scrollTop);
        } else {
          rowVirtualizer.scrollToIndex(activeRowIdx, { align: "center" });
        }
      } else if (
        activeRowIdx !== undefined &&
        saved.activeCardViewportTop !== null
      ) {
        // Place the exact clicked card back at its identical vertical pixel on screen
        const offsetInfo = rowVirtualizer.getOffsetForIndex(activeRowIdx, "start");
        const targetTop =
          offsetInfo !== undefined
            ? Math.max(0, Math.round(offsetInfo[0] - saved.activeCardViewportTop + grid.y))
            : saved.scrollTop;
        el.scrollTop = targetTop;
        rowVirtualizer.scrollToOffset(targetTop);
      } else if (saved.scrollTop > 0) {
        el.scrollTop = saved.scrollTop;
        rowVirtualizer.scrollToOffset(saved.scrollTop);
      }
    } else if (activeRowIdx !== undefined && activeRowIdx > 0) {
      rowVirtualizer.scrollToIndex(activeRowIdx, { align: "center" });
    }

    const curTop = el.scrollTop;
    latestScrollTopRef.current = curTop;
    setScrolledPastTop(curTop > 44);
    setShowBackToTop(curTop > 320);
    // Run once on mount when returning to Grid
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Row heights are deterministic (3:2 image + caption + gap). Keep one
  // logical row at a constant viewport Y for the entire width transition.
  // Measuring each rendered row independently would adjust scroll a second time.
  useLayoutEffect(() => {
    const el = parentRef.current;
    if (!el) return;
    let width = 0;
    let anchor: { index: number; key: string | number | bigint; top: number; scroll: number } | undefined;
    const observer = new ResizeObserver(() => {
      const nextWidth = el.clientWidth;
      if (!nextWidth || width === nextWidth) return;
      width = nextWidth;
      const scroll = el.scrollTop;
      const atEnd = scroll > 0 && el.scrollHeight - el.clientHeight - scroll < 1;
      const rows = rowVirtualizer.getVirtualItems();
      if (!anchor || Math.abs(scroll - anchor.scroll) > 1 ||
          rowVirtualizer.measurementsCache[anchor.index]?.key !== anchor.key) {
        const selected = el.querySelector('[data-current="true"][data-selected="true"]')?.closest<HTMLElement>("[data-photo-row]");
        const selectedRow = selected && rows.find(r => r.index === Number(selected.dataset.index));
        const focus = selectedRow && selectedRow.start + grid.y >= scroll &&
          selectedRow.start + grid.y < scroll + el.clientHeight
          ? selectedRow : rows.find(r => r.start + grid.y >= scroll);
        anchor = focus && {index:focus.index,key:focus.key,top:focus.start + grid.y - scroll,scroll};
      }
      // Commit the new virtual height before writing scrollTop so the browser
      // won't clamp against the old scroll range when the panel closes.
      flushSync(() => setGridWidth(nextWidth));
      if (scroll === 0) return;
      const row = anchor && rowVirtualizer.measurementsCache[anchor.index];
      if (atEnd) el.scrollTop = el.scrollHeight;
      else if (anchor && row) el.scrollTop = row.start + grid.y - anchor.top;
      if (anchor) anchor.scroll = el.scrollTop;
      latestScrollTopRef.current = el.scrollTop;
      // Native scroll events arrive a frame later. Refresh the rendered range
      // now so a deep folder cannot show a blank frame between two layouts.
      if (rowVirtualizer.scrollOffset !== el.scrollTop)
        flushSync(() => syncOffset.current?.(el.scrollTop, false));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [filtered.length > 0, rowVirtualizer, grid.y, store.activeAssetId]);

  // Re-measure cleanly whenever columns or date-grouping mode changes after mount
  const didMountMeasureRef = useRef(false);
  useLayoutEffect(() => {
    if (!didMountMeasureRef.current) {
      didMountMeasureRef.current = true;
      return;
    }
    const el = parentRef.current;
    const active = store.activeAssetId;
    const anchor = active && el?.querySelector<HTMLElement>(`[data-asset-card="${CSS.escape(active)}"]`);
    const offset = anchor && el ? anchor.getBoundingClientRect().top - el.getBoundingClientRect().top : null;
    rowVirtualizer.measure();
    if (active && el && offset !== null && offset >= 0 && offset < el.clientHeight) {
      const index = assetRowIndexMap.get(active);
      if (index !== undefined) {
        const target = rowVirtualizer.getVirtualItems().find(row=>row.index===index)?.start;
        if (target !== undefined) rowVirtualizer.scrollToOffset(Math.max(0,target - offset + grid.y));
      }
    }
  }, [cols, showDateGroups, grid.caption]);

  // Keep active asset scrolled into view ONLY on keyboard navigation
  // (NEVER yanks scrollback while mouse-scrolling or clicking cards!)
  useEffect(() => {
    if (store.navSeq === lastScrolledNavSeqRef.current) return;
    lastScrolledNavSeqRef.current = store.navSeq;
    if (store.navSource === "home") {
      rowVirtualizer.scrollToOffset(0);
      return;
    }
    if (store.navSource !== "keyboard") return;
    if (!store.activeAssetId || marquee) return;
    const rowIdx = assetRowIndexMap.get(store.activeAssetId);
    if (rowIdx === undefined) return;
    rowVirtualizer.scrollToIndex(rowIdx, { align: "auto" });
  }, [store.navSeq, store.navSource, store.activeAssetId]);

  // Measure actual rendered context menu dimensions (accounting for dynamic items & UI zoom)
  // and flip/clamp strictly inside the viewport before paint.
  useLayoutEffect(() => {
    if (!contextMenu || !contextMenuRef.current) return;
    const el = contextMenuRef.current;
    const rect = el.getBoundingClientRect();
    const pad = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let nextX = contextMenu.anchorX;
    let nextY = contextMenu.anchorY;
    if (nextX + rect.width + pad > vw) {
      nextX = contextMenu.anchorX - rect.width;
    }
    nextX = Math.max(pad, Math.min(nextX, vw - rect.width - pad));
    if (nextY + rect.height + pad > vh) {
      nextY = contextMenu.anchorY - rect.height;
    }
    nextY = Math.max(pad, Math.min(nextY, vh - rect.height - pad));
    el.style.left = `${Math.round(nextX)}px`;
    el.style.top = `${Math.round(nextY)}px`;
  }, [contextMenu]);

  // Close context menu on outside click, Escape, or window resize
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  // Silky-smooth Explorer-style Marquee Box Selection ANYWHERE in the grid
  // Works seamlessly across date section headers AND virtualized off-screen rows!
  const handleGridMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, [data-drag-handle], [data-timeline-scrubber]"))
      return;
    const scrollEl = parentRef.current;
    if (!scrollEl) return;

    // Alt + Left-Drag on a card -> immediate native OS Drag-Out
    if (e.altKey) {
      const cardEl = target.closest("[data-asset-card]") as HTMLElement | null;
      if (cardEl) {
        const cardId = cardEl.getAttribute("data-asset-card")!;
        const cur = usePhotoStore.getState();
        const ids = cur.selectedIds.includes(cardId)
          ? cur.selectedIds
          : [cardId];
        void cur.dragSelectionOut(ids);
        return;
      }
    }

    didDragRef.current = false;
    const containerRect = scrollEl.getBoundingClientRect();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const anchorContentX = e.clientX - containerRect.left;
    const initialAnchorContentY = e.clientY - containerRect.top + scrollEl.scrollTop;

    const additive = e.ctrlKey || e.metaKey || store.multiSelectMode;
    const baseSelected = additive ? [...store.selectedIds] : [];
    let lastClientX = e.clientX;
    let lastClientY = e.clientY;
    let rafId: number | null = null;

    const padLeft = grid.x;
    const padRight = grid.x;
    const padY = grid.y;
    const gap = grid.gap;

    const getLiveRowRange = (r: number): [number, number] => {
      const m = rowVirtualizer.measurementsCache[r];
      if (m && m.size > 0) {
        return [padY + m.start, m.size];
      }
      const prev = r > 0 ? rowVirtualizer.measurementsCache[r - 1] : undefined;
      const top = prev ? padY + prev.end : padY;
      const fallbackH =
        virtualRows[r].type === "header" ? grid.header : estPhotoRowHeight;
      return [top, fallbackH];
    };

    // Pin the vertical drag anchor to a specific virtual row + offset so
    // TanStack Virtual measuring unmeasured rows during upward scroll never drifts the anchor!
    let anchorRowIdx = -1;
    let anchorRowOffset = 0;
    for (let r = 0; r < virtualRows.length; r++) {
      const [rTop, rH] = getLiveRowRange(r);
      if (initialAnchorContentY >= rTop && initialAnchorContentY <= rTop + rH) {
        anchorRowIdx = r;
        anchorRowOffset = initialAnchorContentY - rTop;
        break;
      }
    }

    const resolveLiveAnchorY = () => {
      if (anchorRowIdx >= 0 && anchorRowIdx < virtualRows.length) {
        const [rTop] = getLiveRowRange(anchorRowIdx);
        return rTop + anchorRowOffset;
      }
      return initialAnchorContentY;
    };

    const measureColumnBounds = (rectLeft: number): [number[], number[]] => {
      const colLefts: number[] = [];
      const colRights: number[] = [];
      const rows = scrollEl.querySelectorAll("[data-photo-row]");
      for (const rowEl of rows) {
        const cards = rowEl.querySelectorAll("[data-asset-card]");
        if (cards.length === cols) {
          for (let c = 0; c < cols; c++) {
            const cr = cards[c].getBoundingClientRect();
            colLefts.push(cr.left - rectLeft);
            colRights.push(cr.right - rectLeft);
          }
          return [colLefts, colRights];
        }
      }
      const innerWidth = Math.max(1, scrollEl.clientWidth - padLeft - padRight);
      const colWidth = (innerWidth - gap * (cols - 1)) / cols;
      for (let c = 0; c < cols; c++) {
        const left = padLeft + c * (colWidth + gap);
        colLefts.push(left);
        colRights.push(left + colWidth);
      }
      return [colLefts, colRights];
    };

    const updateSelection = () => {
      const rect = scrollEl.getBoundingClientRect();
      const anchorContentY = resolveLiveAnchorY();
      const curContentX = lastClientX - rect.left;
      const curContentY = lastClientY - rect.top + scrollEl.scrollTop;

      const cLeft = Math.min(anchorContentX, curContentX);
      const cRight = Math.max(anchorContentX, curContentX);
      const cTop = Math.min(anchorContentY, curContentY);
      const cBottom = Math.max(anchorContentY, curContentY);

      setMarquee(
        computeMarqueeRect({
          containerLeft: rect.left,
          containerTop: rect.top,
          containerClientWidth: scrollEl.clientWidth,
          containerClientHeight: scrollEl.clientHeight,
          scrollTop: scrollEl.scrollTop,
          anchorContentX,
          anchorContentY,
          currentClientX: lastClientX,
          currentClientY: lastClientY,
        }),
      );

      const [colLefts, colRights] = measureColumnBounds(rect.left);
      const hit = new Set<string>(baseSelected);
      for (let r = 0; r < virtualRows.length; r++) {
        const [rowTop, rowH] = getLiveRowRange(r);
        if (rowTop > cBottom) break;
        const row = virtualRows[r];
        if (row.type !== "photos") continue;
        const cardBottom = rowTop + rowH - gap;
        if (cardBottom < cTop) continue;

        for (let c = 0; c < row.items.length; c++) {
          const cardLeft = colLefts[c];
          const cardRight = colRights[c];
          if (cardRight >= cLeft && cardLeft <= cRight) {
            hit.add(row.items[c].id);
          }
        }
      }

      usePhotoStore.getState().setSelectedIds(Array.from(hit));
    };

    const onScrollDuringDrag = () => {
      if (didDragRef.current) {
        updateSelection();
      }
    };

    const tickAutoScroll = () => {
      const rect = scrollEl.getBoundingClientRect();
      const edge = 48;
      let delta = 0;
      if (lastClientY < rect.top + edge) {
        delta = -Math.ceil(((rect.top + edge - lastClientY) / edge) * 18);
      } else if (lastClientY > rect.bottom - edge) {
        delta = Math.ceil(((lastClientY - (rect.bottom - edge)) / edge) * 18);
      }
      if (delta !== 0) {
        scrollEl.scrollTop += delta;
        updateSelection();
      }
      rafId = window.requestAnimationFrame(tickAutoScroll);
    };

    const onMove = (ev: MouseEvent) => {
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;
      const dist = Math.hypot(
        ev.clientX - startClientX,
        ev.clientY - startClientY,
      );
      if (!didDragRef.current) {
        if (dist < 6) return;
        didDragRef.current = true;
        rafId = window.requestAnimationFrame(tickAutoScroll);
      }
      updateSelection();
    };

    const onUp = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      setMarquee(null);
      scrollEl.removeEventListener("scroll", onScrollDuringDrag);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
      window.setTimeout(() => {
        didDragRef.current = false;
      }, 0);
    };

    scrollEl.addEventListener("scroll", onScrollDuringDrag, { passive: true });
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
  };

  const vItems = filtered.length > 0 ? rowVirtualizer.getVirtualItems() : [];

  // Determine the currently visible top row for the sticky date pill & active month scrubber highlight
  const currentScrollTop = parentRef.current?.scrollTop ?? 0;
  const currentScrollBottom = currentScrollTop + (parentRef.current?.clientHeight ?? 0);
  const topVisibleItem =
    vItems.find((vi) => vi.end > currentScrollTop + 16) ?? vItems[0];
  const topVisibleRow = topVisibleItem
    ? virtualRows[topVisibleItem.index]
    : undefined;
  const activeMonthKey = filtered.length > 0 ? (topVisibleRow?.monthKey ?? "") : "";

  // Briefly reveal the right-edge month ruler ONLY when scrolling crosses into a different month
  useEffect(() => {
    if (!showMonthScrubber || !activeMonthKey) return;
    const prev = prevActiveMonthRef.current;
    prevActiveMonthRef.current = activeMonthKey;
    if (!prev || prev === activeMonthKey) return;
    setTimelineMonthFlash(true);
    if (timelineFlashTimerRef.current !== null) {
      window.clearTimeout(timelineFlashTimerRef.current);
    }
    timelineFlashTimerRef.current = window.setTimeout(() => {
      setTimelineMonthFlash(false);
      timelineFlashTimerRef.current = null;
    }, 1100);
  }, [activeMonthKey, showMonthScrubber]);

  if (filtered.length === 0) {
    return (
      <div className="flex-1 h-full bg-[var(--pv-bg)] flex flex-col items-center justify-center text-center p-8">
        <div className="text-sm font-medium text-zinc-300">
          {l("当前筛选条件下没有匹配的照片或视频", "No photos or videos match the current filters")}
        </div>
        <button
          onClick={() => store.resetFilters()}
          className="mt-3 px-4 py-1.5 text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 transition"
        >
          {l("清除筛选条件", "Clear Filters")}
        </button>
      </div>
    );
  }

  const selectedSet = new Set(store.selectedIds);
  const stickyDateInfo =
    showDateGroups && scrolledPastTop && topVisibleRow?.type === "photos"
      ? {
          label: topVisibleRow.label,
          count: topVisibleRow.sectionCount,
          headerIndex: topVisibleRow.sectionHeaderIndex,
        }
      : null;

  const handleCardClick = (e: React.MouseEvent, asset: MediaAsset) => {
    if (didDragRef.current) return;
    if (e.shiftKey) {
      store.selectAsset(asset.id, "range", "click");
    } else if (e.ctrlKey || e.metaKey || store.multiSelectMode) {
      store.selectAsset(asset.id, "toggle", "click");
    } else {
      store.selectAsset(asset.id, "single", "click");
    }
  };

  const handleContextMenu = (e: React.MouseEvent, asset: MediaAsset) => {
    e.preventDefault();
    e.stopPropagation();
    if (!selectedSet.has(asset.id)) {
      store.selectAsset(asset.id, "single", "click");
    }
    const anchorX = e.clientX;
    const anchorY = e.clientY;
    const x = Math.max(10, Math.min(anchorX, window.innerWidth - 252));
    const y = Math.max(10, Math.min(anchorY, window.innerHeight - 440));
    setContextMenu({ anchorX, anchorY, x, y, asset });
  };

  const toggleSelectDay = (dayIds: string[]) => {
    const allSelected = dayIds.every((id) => selectedSet.has(id));
    if (allSelected) {
      const daySet = new Set(dayIds);
      const remaining = store.selectedIds.filter((id) => !daySet.has(id));
      store.setSelectedIds(remaining);
    } else {
      store.setSelectedIds(dayIds, dayIds[0]);
      store.pushToast(
        l(
          `已选中当天全部 ${dayIds.length} 张`,
          `Selected all ${dayIds.length} ${dayIds.length === 1 ? "item" : "items"} from this day`,
        ),
      );
    }
  };

  const jumpToRow = (rowIndex: number) => {
    rowVirtualizer.scrollToIndex(rowIndex, {
      align: "start",
      behavior: "smooth",
    });
  };

  // Years spanned across monthAnchors (show year prefix on scrubber if multi-year)
  const spansMultipleYears =
    monthAnchors.length >= 2 &&
    new Set(monthAnchors.map((a) => a.year)).size > 1;

  return (
    <div
      onMouseDown={handleGridMouseDown}
      onClick={(e) => {
        if (didDragRef.current) return;
        // In multi-select mode, accidental clicks in gaps between cards NEVER wipe selection!
        if (store.multiSelectMode) return;
        const target = e.target as HTMLElement;
        if (
          !target.closest(
            "[data-asset-card], [data-header-row], [data-timeline-scrubber], [data-context-menu], button, [data-drag-handle]",
          )
        ) {
          store.clearSelection();
        }
      }}
      className="relative flex-1 h-full overflow-hidden bg-[var(--pv-bg)]"
    >
      {/* Sticky Floating Current-Date Pill when scrolled inside a date section */}
      {stickyDateInfo && (
        <button
          type="button"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            e.currentTarget.blur();
            if (stickyDateInfo.headerIndex >= 0) {
              jumpToRow(stickyDateInfo.headerIndex);
            }
          }}
          title={l("点击回到当天起始位置", "Click to jump to the start of this day")}
          className="pv-popover-in absolute top-3 left-5 z-20 flex items-center gap-1.5 px-3 py-1 bg-[var(--pv-panel)] hover:bg-[var(--pv-panel)] border border-white/[0.12] text-[11px] text-zinc-200 transition active:scale-95"
        >
          <Calendar className="w-3 h-3 text-amber-400" />
          <span className="font-semibold tabular-nums">
            {stickyDateInfo.label}
          </span>
          <span className="text-zinc-400 tabular-nums">
            / {l(`${stickyDateInfo.count} 张`, `${stickyDateInfo.count} ${stickyDateInfo.count === 1 ? "item" : "items"}`)}
          </span>
        </button>
      )}

      {/* Right-Edge Darkroom Ruler Timeline Scrubber (collapsed by default; expands on pointer proximity or month change) */}
      {showMonthScrubber && (
        <div
          data-timeline-scrubber
          data-expanded={timelineMonthFlash ? "true" : "false"}
          onMouseDown={(e) => e.stopPropagation()}
          className="pv-timeline-wrap absolute right-3.5 top-1/2 -translate-y-1/2 z-20 pl-5 py-3 max-h-[72%] flex items-center"
          title={l("指针靠近展开，点击快速跳转到对应月份", "Hover to expand, click to jump to a month")}
        >
          <div className="pv-timeline-rail flex flex-col items-end gap-0.5 py-2 px-1 border border-transparent max-h-full overflow-y-auto no-scrollbar">
            {monthAnchors.map((anchor, idx) => {
              const active = anchor.monthKey === activeMonthKey;
              const prevYear = idx > 0 ? monthAnchors[idx - 1].year : "";
              const showYearPrefix =
                spansMultipleYears && (idx === 0 || anchor.year !== prevYear);
              return (
                <button
                  key={anchor.monthKey}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    e.currentTarget.blur();
                    jumpToRow(anchor.rowIndex);
                  }}
                  title={l(
                    `${anchor.year} 年 ${anchor.monthNum} 月 / ${anchor.count} 张`,
                    `${MONTH_SHORT_EN[anchor.monthNum - 1]} ${anchor.year} / ${anchor.count} ${anchor.count === 1 ? "item" : "items"}`,
                  )}
                  className={`group/tick flex items-center justify-end h-5 px-1.5 transition whitespace-nowrap ${
                    active
                      ? "pv-timeline-active"
                      : "hover:bg-white/[0.08]"
                  }`}
                >
                  <span
                    className={`pv-timeline-label text-[10.5px] tabular-nums text-right ${
                      active
                        ? "text-amber-300 font-semibold"
                        : "text-zinc-300 group-hover/tick:text-zinc-100"
                    }`}
                  >
                    {showYearPrefix
                      ? `${anchor.year.slice(2)}/${anchor.shortLabel}`
                      : anchor.shortLabel}
                  </span>
                  <span
                    className={`shrink-0 transition-all ${
                      active
                        ? "w-3.5 h-[3px] bg-amber-400"
                        : "w-2 h-[2px] bg-[var(--pv-text)]/35 group-hover/tick:w-3 group-hover/tick:bg-[var(--pv-text)]"
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div
        ref={parentRef}
        onScroll={(e) => {
          const top = e.currentTarget.scrollTop;
          latestScrollTopRef.current = top;
          const pastTop = top > 44;
          if (pastTop !== scrolledPastTop) setScrolledPastTop(pastTop);
          const backTop = top > 320;
          if (backTop !== showBackToTop) setShowBackToTop(backTop);
        }}
        className="w-full h-full overflow-y-auto pb-2" style={{paddingInline:grid.x,paddingTop:grid.y,overflowAnchor:"none"}}
      >
        <div
          style={{
            height: `${rowVirtualizer.getTotalSize()}px`,
            width: "100%",
            position: "relative",
          }}
        >
          {vItems.map((vRow) => {
            const row = virtualRows[vRow.index];
            if (!row) return null;

            if (row.type === "header") {
              const allDaySelected =
                row.assetIds.length > 0 &&
                row.assetIds.every((id) => selectedSet.has(id));
              return (
                <div
                  key={vRow.key}
                  data-index={vRow.index}
                  data-header-row
                  style={{
                    height: grid.header,
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${vRow.start}px)`,
                  }}
                  className="oa-day flex items-center gap-2.5 select-none"
                >
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="oa-date">{/^\d{4}-\d{2}-\d{2}$/.test(row.date)?row.date.slice(5).replace("-","."):row.label}</span>
                    {row.year && <span className="font-mono text-xs">{row.year}</span>}
                    {row.weekday && (
                      <span className="text-[11px] text-zinc-500">
                        {row.weekday}
                      </span>
                    )}
                    <span className="px-2 py-0.5 bg-white/[0.05] text-[10.5px] text-zinc-400 tabular-nums">
                      {l(`${row.count} 张`, `${row.count} ${row.count === 1 ? "item" : "items"}`)}
                    </span>
                    {row.pickedCount > 0 && (
                      <span className="px-2 py-0.5 bg-emerald-500/12 text-[10.5px] text-emerald-300 tabular-nums">
                        {l(`${row.pickedCount} 入选`, `${row.pickedCount} picked`)}
                      </span>
                    )}
                  </div>

                  <div className="flex-1 h-px bg-white/[0.07]" />

                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      e.currentTarget.blur();
                      toggleSelectDay(row.assetIds);
                    }}
                    className={`px-2.5 py-1 text-[11px] font-medium transition shrink-0 active:scale-95 ${
                      allDaySelected
                        ? "bg-amber-500/20 text-amber-300 border border-amber-400/40"
                        : "bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-100 border border-transparent"
                    }`}
                  >
                    {allDaySelected ? l("取消当天", "Deselect Day") : l("全选当天", "Select Day")}
                  </button>
                </div>
              );
            }

            return (
              <div
                key={vRow.key}
                data-index={vRow.index}
                data-photo-row
                data-inline={inlineIndex === vRow.index || undefined}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${vRow.start}px)`,
                  gap:grid.gap,paddingBottom:grid.gap,
                  gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                }}
                className="grid"
              >
                {row.items.map((asset) => {
                  const isActive = store.activeAssetId === asset.id;
                  const isSelected = selectedSet.has(asset.id);
                  const badge = kindBadge(asset.kind);
                  const isRejected = asset.flag === "rejected";
                  const isPicked = asset.flag === "picked";
                  const burst = burstMetaMap.get(asset.id);

                  return (
                    <div
                      key={asset.id}
                      data-asset-card={asset.id}
                      onClick={(e) => handleCardClick(e, asset)}
                      onDoubleClick={() => {
                        store.selectAsset(asset.id, "single");
                        store.setViewMode("loupe");
                      }}
                      onContextMenu={(e) => handleContextMenu(e, asset)}
                      className="oa-cell group relative cursor-pointer flex flex-col"
                      data-current={isActive}
                      data-selected={isSelected}
                      data-burst={burst ? (burst.expanded?"expanded":"folded") : undefined}
                    >
                      {/* Thumbnail stage */}
                      <div className="oa-negative oa-dark relative aspect-[3/2] bg-[#181818] overflow-hidden flex items-center justify-center">
                        {asset.offline ? (
                          <div
                            className="w-full h-full flex flex-col items-center justify-center gap-1.5 px-3 text-center text-zinc-400"
                            title={l(`原片位置：${asset.folder}`, `Original folder: ${asset.folder}`)}
                          >
                            <WifiOff className="w-5 h-5 text-zinc-500" />
                            <span className="text-[11px] font-medium text-zinc-300">
                              {l("原片离线", "Offline")}
                            </span>
                            <span className="text-[9.5px] font-mono text-zinc-500 truncate max-w-full">
                              {asset.folder}
                            </span>
                          </div>
                        ) : (
                          <SmartThumb
                            assetId={asset.id}
                            alt={asset.stem}
                            dimmed={isRejected}
                            visible={vRow.end > currentScrollTop && vRow.start < currentScrollBottom}
                            fit={store.settings.thumbFit}
                          />
                        )}

                        {isActive && <FrameCorners/>}
                        {/* Burst stack badge: lifts cleanly above hover quick-cull bar on hover */}
                        {burst && (!burst.expanded || burst.isHead) && (
                          <div className="absolute bottom-2 group-hover:bottom-9 left-2 z-20 flex items-center gap-1 transition-all duration-150">
                            <button
                              type="button"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                store.toggleBurstExpanded(burst.key);
                              }}
                              title={
                                burst.expanded
                                  ? l("收起这组连拍", "Collapse burst stack")
                                  : l(`展开这组 ${burst.count} 张连拍`, `Expand ${burst.count}-shot burst`)
                              }
                              className={`px-2 py-0.5 text-[10px] font-semibold flex items-center gap-1 border transition active:scale-95 ${
                                burst.expanded
                                  ? "bg-sky-500/85 text-zinc-950 border-sky-300"
                                  : "bg-black/75 hover:bg-amber-500 text-amber-300 hover:text-[var(--pv-accent-fg)] border-amber-400/50"
                              }`}
                            >
                              <Layers className="w-2.5 h-2.5" />
                              {burst.expanded
                                ? l(`收起 (${burst.count})`, `Fold (${burst.count})`)
                                : l(`${burst.count} 连拍`, `${burst.count} burst`)}
                            </button>
                            {!burst.expanded && (
                              <button
                                type="button"
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  store.openCompareWithIds(burst.ids);
                                }}
                                title={l("直接把这组连拍送入并排对比拾帧", "Open this burst directly in side-by-side Compare")}
                                className="px-1.5 py-0.5 bg-black/75 hover:bg-white/20 text-zinc-200 border border-white/15 text-[10px] flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition active:scale-95"
                              >
                                <Columns2 className="w-2.5 h-2.5 text-amber-400" />
                                {l("对比", "Compare")}
                              </button>
                            )}
                          </div>
                        )}

                        {/* Top-left: Clean format badge + selected indicator (no fiddly tiny checkbox!) */}
                        <div className="absolute top-2 left-2 flex items-center gap-1.5 z-10 pointer-events-none">
                          {isSelected && (
                            <span className="w-4 h-4 bg-amber-400 text-[var(--pv-accent-fg)] flex items-center justify-center shadow">
                              <Check className="w-3 h-3 stroke-[3.2]" />
                            </span>
                          )}

                          {store.settings.showFormatBadge && (
                            <span
                              className={`oa-format text-[9px] font-bold px-1.5 py-0.5`}
                            >
                              {badge.label}
                            </span>
                          )}
                          {asset.kind === "video" &&
                            asset.exif.durationSecs && (
                              <span className="text-[9px] font-medium px-1.5 py-0.5 bg-black/70 text-zinc-200 tabular-nums flex items-center gap-0.5">
                                <Play className="w-2.5 h-2.5 fill-current" />
                                {formatDuration(asset.exif.durationSecs)}
                              </span>
                            )}
                        </div>

                        {/* Top-right: Drag-out grip on hover + status pills */}
                        <div className="absolute top-2 right-2 flex items-center gap-1 z-10">
                          <div
                            data-drag-handle
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              const cur = usePhotoStore.getState();
                              const dragIds = cur.selectedIds.includes(asset.id)
                                ? cur.selectedIds
                                : [asset.id];
                              void cur.dragSelectionOut(dragIds);
                            }}
                            title={l("按住拖出窗口，直接扔进微信 / QQ / 桌面 / 文件夹", "Drag out of the window into apps, desktop, or folders")}
                            className="h-5 px-1.5 bg-black/65 hover:bg-amber-500 text-zinc-200 hover:text-[var(--pv-accent-fg)] border border-white/15 flex items-center gap-0.5 text-[9px] font-semibold cursor-grab active:cursor-grabbing opacity-0 group-hover:opacity-100 transition "
                          >
                            <GripVertical className="w-2.5 h-2.5" />
                            {l("拖出", "Drag")}
                          </div>

                          {asset.editRecipe && (
                            <span
                              title={l("已应用非破坏性调整", "Non-destructive edits applied")}
                              className="w-5 h-5 bg-sky-500/25 border border-sky-400/40 text-sky-300 flex items-center justify-center "
                            >
                              <SlidersHorizontal className="w-2.5 h-2.5" />
                            </span>
                          )}
                          {asset.exportedBefore && (
                            <span
                              title={l("曾经导出过", "Previously exported")}
                              className="w-5 h-5 bg-violet-500/25 border border-violet-400/40 text-violet-300 flex items-center justify-center "
                            >
                              <CheckCircle2 className="w-3 h-3" />
                            </span>
                          )}
                          {isRejected && (
                            <span className="w-5 h-5 bg-rose-500/90 text-white flex items-center justify-center shadow">
                              <X className="w-3.5 h-3.5 stroke-[2.8]" />
                            </span>
                          )}
                        </div>

                        {/* Hover quick culling bar */}
                        <div className="absolute inset-x-0 bottom-0 p-1.5 bg-gradient-to-t from-black/85 via-black/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-between z-10">
                          <div className="flex items-center gap-1">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                void store.flagTargetAssets(
                                  isPicked ? "none" : "picked",
                                  [asset.id],
                                );
                              }}
                              title={l("标为入选 (P)", "Mark as Picked (P)")}
                              className={`p-1 transition ${
                                isPicked
                                  ? "bg-emerald-500 text-zinc-950"
                                  : "bg-black/60 text-zinc-200 hover:bg-emerald-500 hover:text-zinc-950"
                              }`}
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                void store.flagTargetAssets(
                                  isRejected ? "none" : "rejected",
                                  [asset.id],
                                );
                              }}
                              title={l("标为淘汰 (X)", "Mark as Rejected (X)")}
                              className={`p-1 transition ${
                                isRejected
                                  ? "bg-rose-500 text-white"
                                  : "bg-black/60 text-zinc-200 hover:bg-rose-500 hover:text-white"
                              }`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>

                          <div className="flex items-center gap-0.5 bg-black/60 px-1 py-0.5">
                            {[1, 2, 3, 4, 5].map((star) => (
                              <button
                                key={star}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void store.rateTargetAssets(
                                    asset.rating === star ? 0 : star,
                                    [asset.id],
                                  );
                                }}
                                className="p-0.2 hover:scale-110 transition"
                              >
                                <Star
                                  className={`w-2.5 h-2.5 ${
                                    star <= asset.rating
                                      ? "fill-amber-400 text-amber-400"
                                      : "text-zinc-500 hover:text-amber-300"
                                  }`}
                                />
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Minimalist footer */}
                      <div style={{height:grid.caption}} className="oa-caption flex items-center justify-between gap-1.5">
                        <div className="min-w-0">
                          <div className="text-[11px] font-medium text-zinc-200 truncate">
                            {isPicked && <PickMark/>}{asset.stem}
                          </div>
                          {store.settings.showCardExif && (
                            <div className="text-[10px] text-zinc-500 tabular-nums truncate">
                              {asset.exif.focalLength && asset.exif.aperture
                                ? `${asset.exif.focalLength} / ${asset.exif.aperture}${
                                    asset.exif.shutterSpeed
                                      ? ` / ${asset.exif.shutterSpeed}`
                                      : ""
                                  }`
                                : formatBytes(asset.totalSizeBytes)}
                            </div>
                          )}
                        </div>

                        {asset.rating > 0 && (
                          <div className="flex items-center shrink-0">
                            <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                            <span className="text-[10px] text-amber-300 font-semibold ml-0.5 tabular-nums">
                              {asset.rating}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                {inlineIndex === vRow.index && (
                  <div className="gallery-inline" data-drag-handle onMouseDown={e => e.stopPropagation()}>
                    <i style={{ left: ((row.items.findIndex(a => a.id === store.activeAssetId) + 0.5) * 100 / cols) + "%" }} />
                    {inlineInfo}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Rubber-band marquee selection overlay (container-relative so it tracks cursor 1:1) */}
      {marquee && (
        <div
          className="absolute z-40 pointer-events-none border border-amber-400 bg-amber-400/18 shadow-[0_0_0_1px_rgba(0,0,0,0.25)]"
          style={{
            left: marquee.left,
            top: marquee.top,
            width: marquee.width,
            height: marquee.height,
          }}
        />
      )}

      {/* Grid navigation: Locate Active + Back to Top */}
      {(() => {
        const activeRow =
          store.selectedIds.length > 0 && store.activeAssetId
            ? (assetRowIndexMap.get(store.activeAssetId) ?? -1)
            : -1;
        const activeAsset =
          activeRow >= 0 && store.activeAssetId
            ? filtered.find((a) => a.id === store.activeAssetId)
            : undefined;
        const activeOffscreen =
          activeRow >= 0 &&
          vItems.length > 0 &&
          (activeRow < vItems[0].index + 1 ||
            activeRow > vItems[vItems.length - 1].index - 1);

        if (!showBackToTop && !activeOffscreen) return null;

        return (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="pv-dock-in absolute bottom-14 right-5 z-30 flex items-center gap-2"
          >
            {activeOffscreen && activeRow >= 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  e.currentTarget.blur();
                  rowVirtualizer.scrollToIndex(activeRow, {
                    align: "center",
                    behavior: "smooth",
                  });
                }}
                title={l(`定位到当前照片 (${activeAsset?.stem ?? ""})`, `Locate active photo (${activeAsset?.stem ?? ""})`)}
                className="flex items-center gap-1.5 px-3 py-2 bg-[var(--pv-panel)] hover:bg-amber-500 text-zinc-200 hover:text-[var(--pv-accent-fg)] border border-white/[0.12] hover:border-amber-400 text-xs font-medium transition-all"
              >
                <Crosshair className="w-3.5 h-3.5" />
                {l("回到当前", "Locate")}
              </button>
            )}
            {showBackToTop && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  e.currentTarget.blur();
                  // Keep the jump in the virtualizer so row measurements
                  // cannot interrupt a separate browser scroll animation.
                  rowVirtualizer.scrollToOffset(0);
                }}
                title={l("一键回到顶部 (Home)", "Back to top (Home)")}
                className="flex items-center gap-1.5 px-3 py-2 bg-[var(--pv-panel)] hover:bg-amber-500 text-zinc-200 hover:text-[var(--pv-accent-fg)] border border-white/[0.12] hover:border-amber-400 text-xs font-medium transition-all"
              >
                <ArrowUpToLine className="w-3.5 h-3.5" />
                {l("置顶", "Top")}
              </button>
            )}
          </div>
        );
      })()}

      {/* Custom native-style darkroom right-click menu */}
      {contextMenu &&
        createPortal(
          <div
            ref={contextMenuRef}
            data-context-menu
            onMouseDown={(e) => e.stopPropagation()}
            style={{ left: contextMenu.x, top: contextMenu.y }}
            className="pv-popover-in fixed z-50 w-60 max-h-[calc(100vh-20px)] overflow-y-auto py-1.5 bg-[var(--pv-panel)] border border-white/[0.12] text-xs text-zinc-200"
          >
          <button
            onClick={() =>
              void store.copySelectionToOsClipboard("jpgPreferred")
            }
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between text-amber-300 font-medium"
          >
            <span className="flex items-center gap-2">
              <ClipboardCopy className="w-3.5 h-3.5" />
              {l(`复制 JPG 发图 (${store.selectedIds.length})`, `Copy JPG (${store.selectedIds.length})`)}
            </span>
            <span className="text-[10px] text-zinc-500">Ctrl+C</span>
          </button>
          <button
            onClick={() => void store.copySelectionToOsClipboard("rawAndJpg")}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center gap-2"
          >
            <Copy className="w-3.5 h-3.5 text-zinc-400" />
            {l("复制 RAW + JPG 全套文件", "Copy RAW + JPG Pair")}
          </button>
          <button
            onClick={() => void store.copySelectionToOsClipboard("rawOnly")}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center gap-2"
          >
            <Copy className="w-3.5 h-3.5 text-sky-400" />
            {l("仅复制 RAW 原片文件", "Copy RAW Only")}
          </button>

          <div className="my-1 border-t border-white/[0.07]" />

          <button
            onClick={() => {
              const targetIds = store.selectedIds.includes(contextMenu.asset.id)
                ? store.selectedIds
                : [contextMenu.asset.id];
              store.openAlbumPicker(targetIds);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center gap-2 text-amber-300"
          >
            <BookMarked className="w-3.5 h-3.5" />
            {l("编入影集…", "Add to Album…")}
          </button>
          {store.activeAlbum && (
            <>
              <button
                onClick={() => void store.setActiveAlbumCover(contextMenu.asset.id)}
                className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center gap-2"
              >
                <ImageIcon className="w-3.5 h-3.5 text-zinc-400" />
                {l("设为影集封面", "Set as Album Cover")}
              </button>
              <button
                onClick={() => {
                  const targetIds = store.selectedIds.includes(contextMenu.asset.id)
                    ? store.selectedIds
                    : [contextMenu.asset.id];
                  void store.removeAssetsFromActiveAlbum(targetIds);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center gap-2 text-rose-300"
              >
                <BookX className="w-3.5 h-3.5" />
                {l("从影集移出（不删原片）", "Remove from Album (Keep Files)")}
              </button>
            </>
          )}

          <div className="my-1 border-t border-white/[0.07]" />

          <button
            onClick={() => {
              store.selectAsset(contextMenu.asset.id, "single");
              store.setViewMode("loupe");
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between"
          >
            <span>{l("打开大图检视", "Open in Loupe")}</span>
            <span className="text-[10px] text-zinc-500">Space</span>
          </button>
          <button
            onClick={() => store.openCompareWithSelection()}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between"
          >
            <span className="flex items-center gap-2">
              <Columns2 className="w-3.5 h-3.5 text-amber-400" />
              {l("并排对比选片", "Compare Side by Side")}
            </span>
            <span className="text-[10px] text-zinc-500">C</span>
          </button>
          <button
            onClick={() => store.openCreativeStudio()}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between text-amber-300"
          >
            <span className="flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              {l("进入创意工坊排版", "Open in Creative Studio")}
            </span>
            <span className="text-[10px] text-zinc-500">{l("镜中景", "Studio")}</span>
          </button>
          <button
            onClick={() => store.openExifFrame()}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between text-amber-300"
          >
            <span className="flex items-center gap-2">
              <Frame className="w-3.5 h-3.5 shrink-0" />
              {l("添加 EXIF 参数相框", "Add EXIF Frame")}
            </span>
            <span className="text-[10px] text-zinc-500">{l("发图边框", "Frame")}</span>
          </button>
          <button
            onClick={() => store.setExportModalOpen(true)}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between"
          >
            <span className="flex items-center gap-2">
              <Download className="w-3.5 h-3.5 text-zinc-400" />
              {l("批量归档导出...", "Batch Export...")}
            </span>
            <span className="text-[10px] text-zinc-500">Ctrl+E</span>
          </button>

          <div className="my-1 border-t border-white/[0.07]" />

          <button
            onClick={() => void store.flagTargetAssets("picked")}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between text-emerald-300"
          >
            <span className="flex items-center gap-2">
              <Check className="w-3.5 h-3.5" />
              {l("标为入选", "Mark as Picked")}
            </span>
            <span className="text-[10px] text-zinc-500">P</span>
          </button>
          <button
            onClick={() => void store.flagTargetAssets("rejected")}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between text-rose-300"
          >
            <span className="flex items-center gap-2">
              <X className="w-3.5 h-3.5" />
              {l("标为淘汰", "Mark as Rejected")}
            </span>
            <span className="text-[10px] text-zinc-500">X</span>
          </button>

          <div className="my-1 border-t border-white/[0.07]" />

          <button
            onClick={() => store.copyActiveRecipe()}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center gap-2"
          >
            <Copy className="w-3.5 h-3.5 text-zinc-400" />
            {l("复制调色参数", "Copy Edit Settings")}
          </button>
          {store.copiedRecipe && (
            <button
              onClick={() => void store.pasteRecipeToSelection()}
              className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center gap-2 text-sky-300"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {l("粘贴调色到选中项", "Paste Edit Settings")}
            </button>
          )}

          <div className="my-1 border-t border-white/[0.07]" />

          <button
            onClick={() => {
              const targetIds = store.selectedIds.includes(contextMenu.asset.id)
                ? store.selectedIds
                : [contextMenu.asset.id];
              void store.openSelectionInExternalEditor(targetIds);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center gap-2"
          >
            <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
            {l(
              `用 ${externalEditorLabel(store.settings.externalEditorPath)} 打开${
                store.selectedIds.includes(contextMenu.asset.id) &&
                store.selectedIds.length > 1
                  ? ` (${store.selectedIds.length} 张)`
                  : ""
              }`,
              `Open in ${externalEditorLabel(store.settings.externalEditorPath)}${
                store.selectedIds.includes(contextMenu.asset.id) &&
                store.selectedIds.length > 1
                  ? ` (${store.selectedIds.length})`
                  : ""
              }`,
            )}
          </button>
          <button
            onClick={() => {
              const p =
                contextMenu.asset.rawPath ||
                contextMenu.asset.jpgPath ||
                contextMenu.asset.hifPath ||
                contextMenu.asset.videoPath;
              if (p) {
                void api
                  .revealInExplorer(p)
                  .catch((err) => store.pushToast(String(err), "error"));
              }
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center gap-2"
          >
            <FolderSearch className="w-3.5 h-3.5 text-zinc-400" />
            {l("在资源管理器中定位", "Show in Explorer")}
          </button>
          </div>,
          document.body,
        )}
    </div>
  );
};
