import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowUpToLine,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  ClipboardCopy,
  Columns2,
  Copy,
  Crosshair,
  Download,
  ExternalLink,
  FolderSearch,
  Frame,
  GripVertical,
  Layers,
  Play,
  SlidersHorizontal,
  Sparkles,
  Star,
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

interface BurstMeta {
  key: string;
  ids: string[];
  count: number;
  expanded: boolean;
  isHead: boolean;
}

const BURST_WINDOW_MS = 1500;

function parseCapturedMs(ts: string): number {
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : NaN;
}

function pickBestBurstCover(group: MediaAsset[]): MediaAsset {
  let best = group[0];
  let bestScore =
    (best.flag === "picked" ? 100 : best.flag === "rejected" ? -10 : 0) +
    best.rating * 10;
  for (let i = 1; i < group.length; i++) {
    const a = group[i];
    const score =
      (a.flag === "picked" ? 100 : a.flag === "rejected" ? -10 : 0) +
      a.rating * 10;
    if (score > bestScore) {
      best = a;
      bestScore = score;
    }
  }
  return best;
}

const WEEKDAY_NAMES = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function formatDateMeta(dateStr: string): {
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
      label: dateStr || "未知日期",
      shortLabel: dateStr || "未知日期",
      weekday: "",
    };
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  const weekday = WEEKDAY_NAMES[dt.getDay()] ?? "";
  return {
    year: m[1],
    monthNum: mo,
    monthKey: `${m[1]}-${m[2]}`,
    label: `${y} 年 ${mo} 月 ${d} 日`,
    shortLabel: `${mo}月${d}日`,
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
              ? "object-contain p-1 group-hover:scale-[1.015]"
              : "object-cover group-hover:scale-[1.03]"
          } transition-all duration-200 ${
            loaded ? "opacity-100" : "opacity-0"
          } ${dimmed ? "opacity-30 grayscale-[60%]" : ""}`}
        />
      )}
    </>
  );
};

export const PhotoGrid: React.FC = () => {
  const store = usePhotoStore();
  const filtered = useMemo(
    () => selectFilteredAssets(store),
    [
      store.assets,
      store.selectedDate,
      store.lensFilter,
      store.editedOnly,
      store.minRating,
      store.formatFilter,
      store.flagFilter,
      store.searchQuery,
      store.sortMode,
    ],
  );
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
  const isTimeSort =
    store.sortMode === "timeDesc" || store.sortMode === "timeAsc";

  // Non-destructive Burst Stacking: fold contiguous shots within <= 1.5s into one clean stack card
  const { visibleAssets, burstMetaMap } = useMemo(() => {
    const metaMap = new Map<string, BurstMeta>();
    if (!store.burstStacking || !isTimeSort || filtered.length < 2) {
      return { visibleAssets: filtered, burstMetaMap: metaMap };
    }

    const expandedSet = new Set(store.expandedBurstKeys);
    const out: MediaAsset[] = [];
    let i = 0;

    while (i < filtered.length) {
      const first = filtered[i];
      if (first.kind === "video") {
        out.push(first);
        i += 1;
        continue;
      }

      const cluster: MediaAsset[] = [first];
      let prevMs = parseCapturedMs(first.capturedAt);
      let j = i + 1;
      while (j < filtered.length) {
        const cur = filtered[j];
        if (cur.kind === "video" || cur.dateGroup !== first.dateGroup) break;
        const curMs = parseCapturedMs(cur.capturedAt);
        if (
          Number.isFinite(prevMs) &&
          Number.isFinite(curMs) &&
          Math.abs(curMs - prevMs) <= BURST_WINDOW_MS
        ) {
          cluster.push(cur);
          prevMs = curMs;
          j += 1;
        } else {
          break;
        }
      }

      if (cluster.length >= 2) {
        const key = `${cluster[0].id}__${cluster.length}`;
        const ids = cluster.map((a) => a.id);
        const expanded = expandedSet.has(key);
        if (expanded) {
          cluster.forEach((a, idx) => {
            metaMap.set(a.id, {
              key,
              ids,
              count: cluster.length,
              expanded: true,
              isHead: idx === 0,
            });
            out.push(a);
          });
        } else {
          const cover = pickBestBurstCover(cluster);
          metaMap.set(cover.id, {
            key,
            ids,
            count: cluster.length,
            expanded: false,
            isHead: true,
          });
          out.push(cover);
        }
      } else {
        out.push(first);
      }
      i = j;
    }

    return { visibleAssets: out, burstMetaMap: metaMap };
  }, [filtered, store.burstStacking, store.expandedBurstKeys, isTimeSort]);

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
      const dateStr = visibleAssets[i].dateGroup || "未知日期";
      let j = i + 1;
      while (
        j < visibleAssets.length &&
        (visibleAssets[j].dateGroup || "未知日期") === dateStr
      ) {
        j += 1;
      }
      const groupItems = visibleAssets.slice(i, j);
      const meta = formatDateMeta(dateStr);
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
        key: `hdr-${sectionSeq}-${dateStr}`,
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
            shortLabel: `${meta.monthNum}月`,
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
          key: `row-${sectionSeq}-${dateStr}-${k}`,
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
  }, [visibleAssets, cols, showDateGroups]);

  const showMonthScrubber = showDateGroups && monthAnchors.length >= 2;
  const estPhotoRowHeight = Math.max(170, Math.round(1080 / cols) + 46);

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
  const cachedPhotoRowH = initialSaved?.photoRowH ?? estPhotoRowHeight;
  const cachedHeaderRowH = initialSaved?.headerRowH ?? 48;
  const latestScrollTopRef = useRef<number>(initialScrollOffset);

  const rowVirtualizer = useVirtualizer({
    count: virtualRows.length,
    getScrollElement: () => parentRef.current,
    getItemKey: (index) => virtualRows[index]?.key ?? index,
    estimateSize: (index) =>
      virtualRows[index]?.type === "header"
        ? cachedHeaderRowH
        : cachedPhotoRowH,
    initialOffset: initialScrollOffset,
    overscan: 3,
  });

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
        const samplePhoto = el.querySelector("[data-photo-row]") as HTMLElement | null;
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
            ? Math.max(0, Math.round(offsetInfo[0] - saved.activeCardViewportTop + 14))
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

  // Re-measure cleanly whenever columns or date-grouping mode changes after mount
  const didMountMeasureRef = useRef(false);
  useEffect(() => {
    if (!didMountMeasureRef.current) {
      didMountMeasureRef.current = true;
      return;
    }
    rowVirtualizer.measure();
  }, [cols, showDateGroups]);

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

    const padLeft = 16; // pl-4
    const padRight = 16; // pr-4
    const padY = 14; // py-3.5
    const gap = 12; // gap-3

    const getLiveRowRange = (r: number): [number, number] => {
      const m = rowVirtualizer.measurementsCache[r];
      if (m && m.size > 0) {
        return [padY + m.start, m.size];
      }
      const prev = r > 0 ? rowVirtualizer.measurementsCache[r - 1] : undefined;
      const top = prev ? padY + prev.end : padY;
      const fallbackH =
        virtualRows[r].type === "header" ? 48 : estPhotoRowHeight;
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
          当前筛选条件下没有匹配的照片或视频
        </div>
        <button
          onClick={() => store.resetFilters()}
          className="mt-3 px-4 py-1.5 rounded-full text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 transition"
        >
          清除筛选条件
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
      store.pushToast(`已选中当天全部 ${dayIds.length} 张`);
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
          title="点击回到当天起始位置"
          className="pv-popover-in absolute top-3 left-5 z-20 flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#161923]/90 hover:bg-[#1d212e] border border-white/[0.12] shadow-xl backdrop-blur-xl text-[11px] text-zinc-200 transition active:scale-95"
        >
          <Calendar className="w-3 h-3 text-amber-400" />
          <span className="font-semibold tabular-nums">
            {stickyDateInfo.label}
          </span>
          <span className="text-zinc-400 tabular-nums">
            · {stickyDateInfo.count} 张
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
          title="指针靠近展开，点击快速跳转到对应月份"
        >
          <div className="pv-timeline-rail flex flex-col items-end gap-0.5 py-2 px-1 rounded-xl border border-transparent max-h-full overflow-y-auto no-scrollbar">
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
                  title={`${anchor.year} 年 ${anchor.monthNum} 月 · ${anchor.count} 张`}
                  className={`group/tick flex items-center justify-end h-5 px-1.5 rounded-md transition whitespace-nowrap ${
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
                    className={`rounded-full shrink-0 transition-all ${
                      active
                        ? "w-3.5 h-[3px] bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.45)]"
                        : "w-2 h-[2px] bg-white/[0.26] group-hover/tick:w-3 group-hover/tick:bg-zinc-200"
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
        className="w-full h-full overflow-y-auto px-4 py-3.5 pb-20"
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
                  ref={rowVirtualizer.measureElement}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${vRow.start}px)`,
                  }}
                  className={`${vRow.index === 0 ? "pt-0.5 pb-2.5" : "pt-4 pb-2.5"} flex items-center gap-2.5 select-none`}
                >
                  <div className="flex items-center gap-2 shrink-0">
                    {row.isNewYear && row.year && (
                      <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-bold tabular-nums">
                        {row.year}
                      </span>
                    )}
                    <span className="text-[13px] font-semibold text-zinc-100 tabular-nums tracking-tight">
                      {row.isNewYear ? row.shortLabel : row.label}
                    </span>
                    {row.weekday && (
                      <span className="text-[11px] text-zinc-500">
                        {row.weekday}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-full bg-white/[0.05] text-[10.5px] text-zinc-400 tabular-nums">
                      {row.count} 张
                    </span>
                    {row.pickedCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-[10.5px] text-emerald-300 tabular-nums">
                        {row.pickedCount} 入选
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
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition shrink-0 active:scale-95 ${
                      allDaySelected
                        ? "bg-amber-500/20 text-amber-300 border border-amber-400/40"
                        : "bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-100 border border-transparent"
                    }`}
                  >
                    {allDaySelected ? "取消当天" : "全选当天"}
                  </button>
                </div>
              );
            }

            return (
              <div
                key={vRow.key}
                data-index={vRow.index}
                data-photo-row
                ref={rowVirtualizer.measureElement}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${vRow.start}px)`,
                  gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                }}
                className="grid gap-3 pb-3"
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
                      className={`group relative rounded-xl overflow-hidden bg-[var(--pv-card)] border transition-all cursor-pointer flex flex-col ${
                        isSelected
                          ? "border-amber-400 ring-2 ring-amber-400/35 shadow-lg shadow-black/50"
                          : burst && !burst.expanded
                            ? "border-amber-400/40 shadow-[4px_4px_0_0_rgba(255,255,255,0.06)] hover:border-amber-400/75"
                            : burst && burst.expanded
                              ? "border-sky-400/35 hover:border-sky-400/70"
                              : isPicked
                                ? "border-emerald-500/35 hover:border-emerald-400/60"
                                : isActive
                                  ? "border-white/[0.16]"
                                  : "border-white/[0.05] hover:border-white/[0.16]"
                      }`}
                    >
                      {/* Thumbnail stage */}
                      <div className="relative aspect-[3/2] bg-[#0e1015] overflow-hidden flex items-center justify-center">
                        <SmartThumb
                          assetId={asset.id}
                          alt={asset.stem}
                          dimmed={isRejected}
                          visible={vRow.end > currentScrollTop && vRow.start < currentScrollBottom}
                          fit={store.settings.thumbFit}
                        />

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
                                  ? "收起这组连拍"
                                  : `展开这组 ${burst.count} 张连拍`
                              }
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold flex items-center gap-1 backdrop-blur-md border transition active:scale-95 ${
                                burst.expanded
                                  ? "bg-sky-500/85 text-zinc-950 border-sky-300"
                                  : "bg-black/75 hover:bg-amber-500 text-amber-300 hover:text-[var(--pv-accent-fg)] border-amber-400/50"
                              }`}
                            >
                              <Layers className="w-2.5 h-2.5" />
                              {burst.expanded
                                ? `收起 (${burst.count})`
                                : `${burst.count} 连拍`}
                            </button>
                            {!burst.expanded && (
                              <button
                                type="button"
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  store.openCompareWithIds(burst.ids);
                                }}
                                title="直接把这组连拍送入并排对比拾帧"
                                className="px-1.5 py-0.5 rounded-full bg-black/75 hover:bg-white/20 text-zinc-200 border border-white/15 text-[10px] flex items-center gap-0.5 backdrop-blur-md opacity-0 group-hover:opacity-100 transition active:scale-95"
                              >
                                <Columns2 className="w-2.5 h-2.5 text-amber-400" />
                                对比
                              </button>
                            )}
                          </div>
                        )}

                        {/* Top-left: Clean format badge + selected indicator (no fiddly tiny checkbox!) */}
                        <div className="absolute top-2 left-2 flex items-center gap-1.5 z-10 pointer-events-none">
                          {isSelected && (
                            <span className="w-4 h-4 rounded-full bg-amber-400 text-[var(--pv-accent-fg)] flex items-center justify-center shadow">
                              <Check className="w-2.5 h-2.5 stroke-[3.2]" />
                            </span>
                          )}

                          {store.settings.showFormatBadge && (
                            <span
                              className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md border backdrop-blur-md ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                          )}
                          {asset.kind === "video" &&
                            asset.exif.durationSecs && (
                              <span className="text-[9px] font-medium px-1.5 py-0.5 rounded-md bg-black/70 text-zinc-200 tabular-nums flex items-center gap-0.5">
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
                            title="按住拖出窗口，直接扔进微信 / QQ / 桌面 / 文件夹"
                            className="h-5 px-1.5 rounded-md bg-black/65 hover:bg-amber-500 text-zinc-200 hover:text-[var(--pv-accent-fg)] border border-white/15 flex items-center gap-0.5 text-[9px] font-semibold cursor-grab active:cursor-grabbing opacity-0 group-hover:opacity-100 transition backdrop-blur-sm"
                          >
                            <GripVertical className="w-2.5 h-2.5" />
                            拖出
                          </div>

                          {asset.editRecipe && (
                            <span
                              title="已应用非破坏性调整"
                              className="w-5 h-5 rounded-md bg-sky-500/25 border border-sky-400/40 text-sky-300 flex items-center justify-center backdrop-blur-sm"
                            >
                              <SlidersHorizontal className="w-2.5 h-2.5" />
                            </span>
                          )}
                          {asset.exportedBefore && (
                            <span
                              title="曾经导出过"
                              className="w-5 h-5 rounded-md bg-violet-500/25 border border-violet-400/40 text-violet-300 flex items-center justify-center backdrop-blur-sm"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                            </span>
                          )}
                          {isPicked && (
                            <span className="w-5 h-5 rounded-md bg-emerald-500 text-zinc-950 flex items-center justify-center shadow">
                              <Check className="w-3.5 h-3.5 stroke-[2.8]" />
                            </span>
                          )}
                          {isRejected && (
                            <span className="w-5 h-5 rounded-md bg-rose-500/90 text-white flex items-center justify-center shadow">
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
                              title="标为入选 (P)"
                              className={`p-1 rounded-md transition ${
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
                              title="标为淘汰 (X)"
                              className={`p-1 rounded-md transition ${
                                isRejected
                                  ? "bg-rose-500 text-white"
                                  : "bg-black/60 text-zinc-200 hover:bg-rose-500 hover:text-white"
                              }`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>

                          <div className="flex items-center gap-0.5 bg-black/60 rounded-md px-1 py-0.5">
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
                      <div className="px-2.5 py-1.5 flex items-center justify-between gap-1.5 bg-[var(--pv-card)]">
                        <div className="min-w-0">
                          <div className="text-[11px] font-medium text-zinc-200 truncate">
                            {asset.stem}
                          </div>
                          {store.settings.showCardExif && (
                            <div className="text-[10px] text-zinc-500 tabular-nums truncate">
                              {asset.exif.focalLength && asset.exif.aperture
                                ? `${asset.exif.focalLength} · ${asset.exif.aperture}${
                                    asset.exif.shutterSpeed
                                      ? ` · ${asset.exif.shutterSpeed}`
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
              </div>
            );
          })}
        </div>
      </div>

      {/* Rubber-band marquee selection overlay (container-relative so it tracks cursor 1:1) */}
      {marquee && (
        <div
          className="absolute z-40 pointer-events-none rounded-md border border-amber-400 bg-amber-400/18 shadow-[0_0_0_1px_rgba(0,0,0,0.25)]"
          style={{
            left: marquee.left,
            top: marquee.top,
            width: marquee.width,
            height: marquee.height,
          }}
        />
      )}

      {/* Floating selection action dock (always handy when >=1 photo selected!) */}
      {store.selectedIds.length >= 1 && (
        <div
          data-drag-handle
          onMouseDown={(e) => e.stopPropagation()}
          className="pv-dock-in absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#161922]/94 border border-white/[0.12] shadow-2xl backdrop-blur-xl text-xs"
        >
          <span className="font-semibold text-amber-300 tabular-nums px-1 whitespace-nowrap">
            已选 {store.selectedIds.length} 张
          </span>
          <button
            onClick={() => store.toggleMultiSelectMode()}
            title="开启后直接点任意整张照片卡片即可累加/取消选中，不会清空已选"
            className={`flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium transition whitespace-nowrap ${
              store.multiSelectMode
                ? "bg-amber-500/20 text-amber-300 border border-amber-400/40"
                : "bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300"
            }`}
          >
            <CheckSquare className="w-3 h-3" />
            {store.multiSelectMode ? "连选中" : "连选"}
          </button>
          <div className="h-3.5 w-px bg-white/[0.12]" />
          <button
            onClick={() => void store.copySelectionToOsClipboard()}
            title="复制到系统剪贴板，去微信/QQ/文件夹直接 Ctrl+V (Ctrl+C)"
            className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500 hover:bg-amber-400 text-[var(--pv-accent-fg)] font-semibold transition whitespace-nowrap"
          >
            <ClipboardCopy className="w-3.5 h-3.5" />
            复制文件
          </button>
          <div
            data-drag-handle
            onMouseDown={(e) => {
              e.stopPropagation();
              void store.dragSelectionOut();
            }}
            title="按住直接拖出窗口，扔进微信、QQ、桌面或文件夹"
            className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/[0.09] hover:bg-white/[0.16] text-zinc-100 font-medium cursor-grab active:cursor-grabbing transition whitespace-nowrap"
          >
            <GripVertical className="w-3.5 h-3.5 text-amber-400" />
            按住拖出
          </div>
          {store.selectedIds.length >= 2 && (
            <button
              onClick={() => store.openCompareWithSelection()}
              className="flex items-center gap-1 px-2.5 py-1 rounded-full hover:bg-white/[0.08] text-zinc-200 transition whitespace-nowrap"
            >
              <Columns2 className="w-3.5 h-3.5 text-amber-400" />
              对比
            </button>
          )}
          <button
            onClick={() => store.openCreativeStudio()}
            title="在创意工坊中自动匹配相机机身排版"
            className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/14 hover:bg-amber-500/24 text-amber-300 border border-amber-400/35 font-medium transition whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            创意工坊
          </button>
          <button
            onClick={() => store.openExifFrame()}
            title="为选中照片添加 EXIF 参数相框并保存或复制发微信"
            className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/14 hover:bg-amber-500/24 text-amber-300 border border-amber-400/35 font-medium transition whitespace-nowrap"
          >
            <Frame className="w-3.5 h-3.5" />
            EXIF 相框
          </button>
          <button
            onClick={() => void store.openSelectionInExternalEditor()}
            title={`将选中的 ${store.selectedIds.length} 张照片送入 ${externalEditorLabel(store.settings.externalEditorPath)} 打开`}
            className="flex items-center gap-1 px-2.5 py-1 rounded-full hover:bg-white/[0.08] text-zinc-200 transition whitespace-nowrap"
          >
            <ExternalLink className="w-3.5 h-3.5 text-amber-400" />
            {externalEditorLabel(store.settings.externalEditorPath)}
          </button>
          <button
            onClick={() => void store.flagTargetAssets("picked")}
            className="flex items-center gap-1 px-2 py-1 rounded-full hover:bg-emerald-500/20 text-emerald-300 transition whitespace-nowrap"
          >
            <Check className="w-3.5 h-3.5" />
            入选
          </button>
          <button
            onClick={() => void store.flagTargetAssets("rejected")}
            className="flex items-center gap-1 px-2 py-1 rounded-full hover:bg-rose-500/20 text-rose-300 transition whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            淘汰
          </button>
          {store.copiedRecipe && (
            <button
              onClick={() => void store.pasteRecipeToSelection()}
              className="flex items-center gap-1 px-2 py-1 rounded-full hover:bg-sky-500/20 text-sky-300 transition whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              粘贴调色
            </button>
          )}
          <button
            onClick={() => store.clearSelection()}
            title="取消选中 (Esc)"
            className="p-1 rounded-full text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.1]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Bottom-right floating navigation pills: Locate Active + Back to Top */}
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
            className="pv-dock-in absolute bottom-5 right-5 z-30 flex items-center gap-2"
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
                title={`定位到当前照片 (${activeAsset?.stem ?? ""})`}
                className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-[#181b25]/92 hover:bg-amber-500 text-zinc-200 hover:text-[var(--pv-accent-fg)] border border-white/[0.12] hover:border-amber-400 shadow-2xl backdrop-blur-xl text-xs font-medium transition-all"
              >
                <Crosshair className="w-3.5 h-3.5" />
                回到当前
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
                title="一键回到顶部 (Home)"
                className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-[#181b25]/92 hover:bg-amber-500 text-zinc-200 hover:text-[var(--pv-accent-fg)] border border-white/[0.12] hover:border-amber-400 shadow-2xl backdrop-blur-xl text-xs font-medium transition-all"
              >
                <ArrowUpToLine className="w-3.5 h-3.5" />
                置顶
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
            className="pv-popover-in fixed z-50 w-60 max-h-[calc(100vh-20px)] overflow-y-auto py-1.5 rounded-xl bg-[#161922]/98 border border-white/[0.12] shadow-2xl backdrop-blur-xl text-xs text-zinc-200"
          >
          <button
            onClick={() =>
              void store.copySelectionToOsClipboard("jpgPreferred")
            }
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between text-amber-300 font-medium"
          >
            <span className="flex items-center gap-2">
              <ClipboardCopy className="w-3.5 h-3.5" />
              复制 JPG 发图 ({store.selectedIds.length})
            </span>
            <span className="text-[10px] text-zinc-500">Ctrl+C</span>
          </button>
          <button
            onClick={() => void store.copySelectionToOsClipboard("rawAndJpg")}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center gap-2"
          >
            <Copy className="w-3.5 h-3.5 text-zinc-400" />
            复制 ARW + JPG 全套文件
          </button>
          <button
            onClick={() => void store.copySelectionToOsClipboard("rawOnly")}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center gap-2"
          >
            <Copy className="w-3.5 h-3.5 text-sky-400" />
            仅复制 ARW 原片文件
          </button>

          <div className="my-1 border-t border-white/[0.07]" />

          <button
            onClick={() => {
              store.selectAsset(contextMenu.asset.id, "single");
              store.setViewMode("loupe");
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between"
          >
            <span>打开大图检视</span>
            <span className="text-[10px] text-zinc-500">Space</span>
          </button>
          <button
            onClick={() => store.openCompareWithSelection()}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between"
          >
            <span className="flex items-center gap-2">
              <Columns2 className="w-3.5 h-3.5 text-amber-400" />
              并排对比选片
            </span>
            <span className="text-[10px] text-zinc-500">C</span>
          </button>
          <button
            onClick={() => store.openCreativeStudio()}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between text-amber-300"
          >
            <span className="flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              进入创意工坊排版
            </span>
            <span className="text-[10px] text-zinc-500">镜中景</span>
          </button>
          <button
            onClick={() => store.openExifFrame()}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between text-amber-300"
          >
            <span className="flex items-center gap-2">
              <Frame className="w-3.5 h-3.5 shrink-0" />
              添加 EXIF 参数相框
            </span>
            <span className="text-[10px] text-zinc-500">发图边框</span>
          </button>
          <button
            onClick={() => store.setExportModalOpen(true)}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between"
          >
            <span className="flex items-center gap-2">
              <Download className="w-3.5 h-3.5 text-zinc-400" />
              批量归档导出...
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
              标为入选
            </span>
            <span className="text-[10px] text-zinc-500">P</span>
          </button>
          <button
            onClick={() => void store.flagTargetAssets("rejected")}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center justify-between text-rose-300"
          >
            <span className="flex items-center gap-2">
              <X className="w-3.5 h-3.5" />
              标为淘汰
            </span>
            <span className="text-[10px] text-zinc-500">X</span>
          </button>

          <div className="my-1 border-t border-white/[0.07]" />

          <button
            onClick={() => store.copyActiveRecipe()}
            className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center gap-2"
          >
            <Copy className="w-3.5 h-3.5 text-zinc-400" />
            复制调色参数
          </button>
          {store.copiedRecipe && (
            <button
              onClick={() => void store.pasteRecipeToSelection()}
              className="w-full px-3 py-1.5 text-left hover:bg-white/[0.07] flex items-center gap-2 text-sky-300"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              粘贴调色到选中项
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
            用 {externalEditorLabel(store.settings.externalEditorPath)} 打开
            {store.selectedIds.includes(contextMenu.asset.id) &&
            store.selectedIds.length > 1
              ? ` (${store.selectedIds.length} 张)`
              : ""}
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
            在资源管理器中定位
          </button>
          </div>,
          document.body,
        )}
    </div>
  );
};
