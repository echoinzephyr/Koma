import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import { usePhotoStore } from "../store/usePhotoStore";
import { albumCoverUrl } from "../types/media";
import { PickMark } from "./Archive";
import "./bookshelf.css";

const SAMPLE_COVERS: Record<string, string> = {
  "0135": new URL("../../preview/photos/0135.webp", import.meta.url).href,
  "0127": new URL("../../preview/photos/0127.webp", import.meta.url).href,
  "0132": new URL("../../preview/photos/0132.webp", import.meta.url).href,
  "0134": new URL("../../preview/photos/0134.webp", import.meta.url).href,
};

// Exact oblique parallel projection & wave geometry ported from Wenku8_Flutter
// (ArchiveShelfGeometry + _WavePose + ArchiveBoxDepthRender).
const DEPTH_X = 0.66;
const DEPTH_Y = -0.3;
const ROW_STEP = 2.5;
const WAVE_RADIUS = 1.48;
const SPINE_SHEAR = 0.1;

interface ShelfBook {
  id: string;
  index: number;
  title: string;
  subtitle: string;
  serialCode: string;
  itemCount: number;
  coverSrc: string | null;
  isSample: boolean;
}

const SAMPLE_BOOKS_ZH: ShelfBook[] = [
  {
    id: "sample-1",
    index: 0,
    title: "最后一道浪",
    subtitle: "湘南海岸 2026",
    serialCode: "KM-0001",
    itemCount: 24,
    coverSrc: SAMPLE_COVERS["0135"],
    isSample: true,
  },
  {
    id: "sample-2",
    index: 1,
    title: "江之电",
    subtitle: "湘南海岸 2026",
    serialCode: "KM-0002",
    itemCount: 36,
    coverSrc: SAMPLE_COVERS["0127"],
    isSample: true,
  },
  {
    id: "sample-3",
    index: 2,
    title: "转向",
    subtitle: "湘南海岸 2026",
    serialCode: "KM-0003",
    itemCount: 18,
    coverSrc: SAMPLE_COVERS["0132"],
    isSample: true,
  },
  {
    id: "sample-4",
    index: 3,
    title: "富士日暮",
    subtitle: "湘南海岸 2026",
    serialCode: "KM-0004",
    itemCount: 42,
    coverSrc: SAMPLE_COVERS["0134"],
    isSample: true,
  },
];

const SAMPLE_BOOKS_EN: ShelfBook[] = [
  { ...SAMPLE_BOOKS_ZH[0], title: "Last Wave", subtitle: "Shonan 2026" },
  { ...SAMPLE_BOOKS_ZH[1], title: "Enoden", subtitle: "Shonan 2026" },
  { ...SAMPLE_BOOKS_ZH[2], title: "In Flight", subtitle: "Shonan 2026" },
  { ...SAMPLE_BOOKS_ZH[3], title: "Fuji at Dusk", subtitle: "Shonan 2026" },
];

interface ShelfMetrics {
  scale: number;
  spine: number;
  pitch: number;
  cover: number;
  height: number;
  footprint: number;
  pullDistance: number;
  baseY: number;
  startX: number;
  offsetY: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeMetrics(stageW: number, stageH: number, compact: boolean): ShelfMetrics {
  const w = Math.max(stageW, compact ? 180 : 320);
  const h = Math.max(stageH, compact ? 120 : 260);
  // Canonical unit dimensions match Wenku8_Flutter's 430px phone bank, scaled smoothly
  // to fit both desktop Welcome plates and compact Settings thumbnails.
  const scale = compact
    ? clamp(Math.min(h / 395, w / 310), 0.32, 0.72)
    : clamp(Math.min(h / 415, w / 380), 0.62, 1.38);

  const spine = 18 * scale;
  const pitch = 29 * scale;
  const cover = 132 * scale;
  const height = (((132 - 20) * 166) / 118 + 54) * scale;
  const footprint = spine + cover * DEPTH_X;
  const pullDistance = cover * 0.84;
  const baseY = -cover * DEPTH_Y + height * 0.6 + 12 * scale;

  // Optical vertical centering inside the measured stage
  const topVisible = baseY - pullDistance * DEPTH_Y - height * 0.6 + cover * DEPTH_Y;
  const bottomVisible = baseY + height + spine * SPINE_SHEAR + 24 * scale;
  const contentHeight = bottomVisible - topVisible;
  const offsetY = (h - contentHeight) / 2 - topVisible;

  // Dead-center the focused volume's full footprint horizontally
  const startX = w / 2 - footprint / 2 + pullDistance * DEPTH_X;

  return {
    scale,
    spine,
    pitch,
    cover,
    height,
    footprint,
    pullDistance,
    baseY,
    startX,
    offsetY,
  };
}

function waveWeight(distance: number): number {
  const abs = Math.abs(distance);
  if (abs >= WAVE_RADIUS) return 0;
  const v = Math.cos((abs / WAVE_RADIUS) * (Math.PI / 2));
  return v * v;
}

function railY(distance: number, scale: number): number {
  const d = clamp(distance, -7, 7);
  return (d * ROW_STEP + d * d * 0.45) * scale;
}

function bookOrigin(m: ShelfMetrics, weight: number): { dx: number; dy: number } {
  const pull = m.pullDistance * weight * (1.24 - 0.24 * weight);
  const lift = weight * weight * (3 - 2 * weight);
  return {
    dx: -pull * DEPTH_X,
    dy: m.baseY - pull * DEPTH_Y - m.height * 0.6 * lift,
  };
}

/**
 * Smooth monotonic horizontal parting for volumes to the left of the active
 * pulled book so left neighbors keep uniform spine pitch and are never trapped
 * or clipped underneath the lifted volume's lower edge.
 */
function leftParting(dist: number, m: ShelfMetrics): number {
  if (dist >= 0) return 0;
  const t = clamp(-dist / 1.5, 0, 1);
  const smooth = t * t * (3 - 2 * t);
  return -m.pullDistance * DEPTH_X * smooth;
}

function mod(n: number, len: number): number {
  if (len <= 0) return 0;
  return ((n % len) + len) % len;
}

export const BookshelfCover: React.FC<{
  compact?: boolean;
  drag?: boolean;
}> = ({ compact = false, drag = false }) => {
  const store = usePhotoStore();
  const en = store.settings.uiLanguage === "en";
  const reducedMotion = store.settings.enableAnimations === false;
  const uid = useId().replace(/:/g, "");

  const books: ShelfBook[] = useMemo(() => {
    if (store.albums.length > 0) {
      return store.albums.map((alb, idx) => ({
        id: alb.id,
        index: idx,
        title: alb.title,
        subtitle: alb.subtitle,
        serialCode: alb.serialCode,
        itemCount: alb.itemCount,
        coverSrc: alb.hasCover ? albumCoverUrl(alb.id, alb.updatedAt) : null,
        isSample: false,
      }));
    }
    return en ? SAMPLE_BOOKS_EN : SAMPLE_BOOKS_ZH;
  }, [store.albums, en]);

  const displayMode = store.settings.bookshelfDisplayMode ?? "real";
  const infiniteLoop = displayMode === "infinite" && books.length >= 2;
  const canNavigate = books.length >= 2;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({
    w: compact ? 250 : 720,
    h: compact ? 168 : 500,
  });

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        setStageSize((prev) =>
          Math.abs(prev.w - rect.width) > 0.5 || Math.abs(prev.h - rect.height) > 0.5
            ? { w: rect.width, h: rect.height }
            : prev,
        );
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const metrics = useMemo(
    () => computeMetrics(stageSize.w, stageSize.h, compact),
    [stageSize.w, stageSize.h, compact],
  );

  // Continuous wave focus state & smooth animation loop
  const [focus, setFocus] = useState(0);
  const focusRef = useRef(0);
  const targetRef = useRef<number | null>(0);
  const rafRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number>(0);

  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startFocus: number;
    lastX: number;
    lastTime: number;
    velocity: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const wheelAccumRef = useRef(0);
  const wheelLockRef = useRef(0);

  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editSubtitle, setEditSubtitle] = useState("");

  const stopAnimation = useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const animateTo = useCallback(
    (nextTarget: number) => {
      const clamped = !canNavigate
        ? 0
        : infiniteLoop
          ? nextTarget
          : clamp(nextTarget, 0, books.length - 1);
      targetRef.current = clamped;
      if (reducedMotion || compact) {
        stopAnimation();
        focusRef.current = clamped;
        setFocus(clamped);
        return;
      }
      if (rafRef.current != null) return;
      lastTimeRef.current = performance.now();
      const tick = (now: number) => {
        const target = targetRef.current;
        if (target == null) {
          rafRef.current = null;
          return;
        }
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTimeRef.current) / 1000));
        lastTimeRef.current = now;
        const diff = target - focusRef.current;
        if (Math.abs(diff) < 0.0008) {
          focusRef.current = target;
          setFocus(target);
          rafRef.current = null;
          return;
        }
        // Smooth exponential decay (~11 rad/s) matching a tactile physical shelf glide
        const next = focusRef.current + diff * (1 - Math.exp(-11.5 * dt));
        focusRef.current = next;
        setFocus(next);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [canNavigate, infiniteLoop, books.length, reducedMotion, compact, stopAnimation],
  );

  useEffect(() => () => stopAnimation(), [stopAnimation]);

  // Keep focus within real bounds when switching display mode or album count changes
  useEffect(() => {
    if (!canNavigate) {
      if (focusRef.current !== 0) {
        stopAnimation();
        focusRef.current = 0;
        targetRef.current = 0;
        setFocus(0);
      }
      return;
    }
    if (!infiniteLoop) {
      const wrapped = mod(Math.round(focusRef.current), books.length);
      if (focusRef.current < 0 || focusRef.current > books.length - 1) {
        stopAnimation();
        focusRef.current = wrapped;
        targetRef.current = wrapped;
        setFocus(wrapped);
      }
    }
  }, [canNavigate, infiniteLoop, books.length, stopAnimation]);

  const activeLane = Math.round(focus);
  const activeIndex = mod(activeLane, books.length);
  const activeBook = books[activeIndex] ?? books[0];
  const isSampleMode = activeBook?.isSample ?? true;

  useEffect(() => {
    setEditing(false);
  }, [activeIndex, books.length]);

  const step = useCallback(
    (delta: number) => {
      if (!canNavigate) return;
      const base = targetRef.current != null ? Math.round(targetRef.current) : Math.round(focusRef.current);
      if (infiniteLoop) {
        animateTo(base + delta);
      } else {
        animateTo(mod(base + delta, books.length));
      }
    },
    [canNavigate, infiniteLoop, books.length, animateTo],
  );

  const handleOpenActive = useCallback(() => {
    if (!activeBook) return;
    if (activeBook.isSample) {
      store.pushToast(
        en
          ? "Open a folder, select photos, and add them to create your first album"
          : "请先打开照片目录，在画廊选中照片后点「加入影集」创建第一本影集",
        "neutral",
      );
      void store.browseAndOpenFolder();
      return;
    }
    void store.openAlbum(activeBook.id);
  }, [activeBook, store, en]);

  const handleLaneTap = useCallback(
    (lane: number) => {
      if (compact || suppressClickRef.current) return;
      if (Math.abs(focusRef.current - lane) < 0.08) {
        handleOpenActive();
      } else {
        animateTo(lane);
      }
    },
    [compact, handleOpenActive, animateTo],
  );

  // Direct horizontal pointer drag scrubbing across the wave
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (compact || !canNavigate || e.button !== 0) return;
    stopAnimation();
    targetRef.current = null;
    suppressClickRef.current = false;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startFocus: focusRef.current,
      lastX: e.clientX,
      lastTime: performance.now(),
      velocity: 0,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    const dxTotal = e.clientX - state.startX;
    if (!state.moved && Math.abs(dxTotal) >= 5) {
      state.moved = true;
      setDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (!state.moved) return;

    const now = performance.now();
    const dt = Math.max(1, now - state.lastTime);
    const dxStep = e.clientX - state.lastX;
    const pixelsPerLane = Math.max(22, metrics.pitch * 1.15);
    const instVel = (-dxStep / pixelsPerLane) / (dt / 1000);
    state.velocity = state.velocity * 0.6 + instVel * 0.4;
    state.lastX = e.clientX;
    state.lastTime = now;

    const rawNext = state.startFocus - dxTotal / pixelsPerLane;
    const next = infiniteLoop
      ? rawNext
      : clamp(rawNext, -0.35, books.length - 1 + 0.35);
    focusRef.current = next;
    setFocus(next);
  };

  const finishPointerDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (state.moved) {
      setDragging(false);
      suppressClickRef.current = true;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      // Subtle momentum snap to nearest integer book lane
      const projected = focusRef.current + clamp(state.velocity * 0.14, -2.2, 2.2);
      const snapped = infiniteLoop
        ? Math.round(projected)
        : clamp(Math.round(projected), 0, books.length - 1);
      animateTo(snapped);
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 40);
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (compact || !canNavigate) return;
    const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(raw) < 2) return;
    const now = performance.now();
    if (now - wheelLockRef.current < 95) return;
    wheelAccumRef.current += raw;
    if (Math.abs(wheelAccumRef.current) < 20) return;
    const dir = wheelAccumRef.current > 0 ? 1 : -1;
    wheelAccumRef.current = 0;
    wheelLockRef.current = now;
    step(dir);
  };

  const startEdit = () => {
    if (!activeBook || activeBook.isSample) return;
    setEditTitle(activeBook.title);
    setEditSubtitle(activeBook.subtitle);
    setEditing(true);
  };

  const commitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBook || activeBook.isSample || !editTitle.trim()) return;
    await store.updateAlbumMeta(
      activeBook.id,
      editTitle.trim(),
      editSubtitle.trim(),
    );
    setEditing(false);
  };

  // Compute exact visible lane window: either only real books ("real") or edge-to-edge loop ("infinite")
  const visibleLanes = useMemo(() => {
    if (books.length === 0) return [];
    if (!infiniteLoop) {
      return books.map((_, idx) => idx);
    }
    const center = Math.floor(focus);
    const minDelta =
      -Math.ceil((metrics.startX + metrics.footprint + metrics.pullDistance * DEPTH_X + 24) / metrics.pitch) - 1;
    const maxDelta =
      Math.ceil(
        (stageSize.w - metrics.startX + metrics.pullDistance * DEPTH_X + 24) /
          metrics.pitch,
      ) + 1;
    const lanes: number[] = [];
    for (let lane = center + minDelta; lane <= center + maxDelta; lane++) {
      lanes.push(lane);
    }
    return lanes;
  }, [books, infiniteLoop, focus, metrics, stageSize.w]);

  // Precompute shared top-cap & floor-shadow geometry for current metrics
  const capGeom = useMemo(() => {
    const dx = metrics.cover * DEPTH_X;
    const dy = metrics.cover * DEPTH_Y; // negative
    const sy = metrics.spine * SPINE_SHEAR;
    const y0 = -dy + 1; // shift all vertices into positive SVG space
    const w = Math.ceil(metrics.footprint + 2);
    const h = Math.ceil(y0 + sy + 2);
    const points = [
      `${1},${y0}`,
      `${1 + metrics.spine},${y0 + sy}`,
      `${1 + metrics.footprint},${y0 + sy + dy}`,
      `${1 + dx},${y0 + dy}`,
    ].join(" ");
    return { w, h, yOffset: -y0, points };
  }, [metrics]);

  const floorPoly = useMemo(() => {
    const dx = metrics.cover * DEPTH_X;
    const dy = metrics.cover * DEPTH_Y;
    const s = metrics.scale;
    const tailX = -10 * s;
    const tailY = 10 * s;
    const frontX = metrics.spine;
    const frontY = 1.4 * s;
    return [
      `0,0`,
      `${frontX},${frontY}`,
      `${frontX + dx},${frontY + dy}`,
      `${dx},${dy}`,
      `${dx + tailX},${dy + tailY}`,
      `${tailX},${tailY}`,
    ].join(" ");
  }, [metrics]);

  const capGradId = `oa-cap-grad-${uid}`;
  const floorGradId = `oa-floor-grad-${uid}`;

  // Dynamic font sizing scaled cleanly with metrics.scale
  const spineNumSize = Math.max(6, Math.round(9.5 * metrics.scale * 10) / 10);
  const spineTitleSize = Math.max(7, Math.round(11.5 * metrics.scale * 10) / 10);
  const spineRingSize = Math.max(3.5, Math.round(6 * metrics.scale * 10) / 10);
  const coverCodeSize = Math.max(6, Math.round(9.5 * metrics.scale * 10) / 10);
  const coverPadX = Math.max(4, Math.round(10 * metrics.scale * 10) / 10);
  const coverPadTop = Math.max(3.5, Math.round(9 * metrics.scale * 10) / 10);
  const coverPadBot = Math.max(3, Math.round(8 * metrics.scale * 10) / 10);
  const coverGap = Math.max(2.5, Math.round(6.5 * metrics.scale * 10) / 10);

  const shelfStage = (
    <div
      className={
        "oa-bookshelf" +
        (compact ? " oa-bookshelf-compact" : "") +
        (drag ? " dropping" : "")
      }
      onWheel={handleWheel}
    >
      {!compact && (
        <div className="oa-shelf-top">
          <div className="oa-shelf-eyebrow">
            <span>{String(activeIndex + 1).padStart(2, "0")} / CATALOG</span>
            <i aria-hidden="true" />
            <span className="oa-shelf-badge">
              {isSampleMode
                ? en
                  ? "SAMPLE"
                  : "示例书架"
                : en
                  ? "ALBUMS"
                  : "个人影集"}
            </span>
          </div>
          <div className="oa-shelf-title-row">
            <span>
              {isSampleMode
                ? en
                  ? "Bunko Shelf"
                  : "影集书架"
                : en
                  ? "My Albums"
                  : "我的影集"}
            </span>
            <small>
              {String(books.length).padStart(2, "0")} {en ? "VOL" : "册"}
            </small>
          </div>
        </div>
      )}

      <div
        ref={stageRef}
        className={"oa-shelf-stage" + (dragging ? " is-dragging" : "")}
        role="listbox"
        aria-label={en ? "Albums bookshelf" : "影集书架"}
        tabIndex={compact ? -1 : 0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointerDrag}
        onPointerCancel={finishPointerDrag}
        onKeyDown={(e) => {
          if (compact) return;
          if (e.key === "ArrowRight") {
            e.preventDefault();
            step(1);
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            step(-1);
          } else if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleOpenActive();
          }
        }}
      >
        {/* Shared SVG definitions + subtle ground shadow beneath every volume */}
        <svg
          className="oa-shelf-floor"
          width={stageSize.w}
          height={stageSize.h}
          viewBox={`0 0 ${stageSize.w} ${stageSize.h}`}
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={capGradId} x1="0%" y1="50%" x2="100%" y2="50%">
              <stop offset="0%" style={{ stopColor: "var(--shelf-cap-a)" }} />
              <stop offset="100%" style={{ stopColor: "var(--shelf-cap-b)" }} />
            </linearGradient>
            <linearGradient id={floorGradId} x1="100%" y1="0%" x2="0%" y2="100%">
              <stop
                offset="0%"
                style={{ stopColor: "var(--shelf-floor-ink)", stopOpacity: 0.12 }}
              />
              <stop
                offset="100%"
                style={{ stopColor: "var(--shelf-floor-ink)", stopOpacity: 0 }}
              />
            </linearGradient>
          </defs>
          {visibleLanes.map((lane) => {
            const dist = lane - focus;
            const slotX = metrics.startX + dist * metrics.pitch + leftParting(dist, metrics);
            const slotY = metrics.offsetY + railY(dist, metrics.scale);
            const floorY = slotY + metrics.baseY + metrics.height;
            return (
              <polygon
                key={`f-${lane}`}
                points={floorPoly}
                fill={`url(#${floorGradId})`}
                transform={`translate(${slotX.toFixed(2)}, ${floorY.toFixed(2)})`}
              />
            );
          })}
        </svg>

        {/* Strict left-to-right physical occlusion order — exact parallel projection */}
        {visibleLanes.map((lane) => {
          const dist = lane - focus;
          const weight = waveWeight(dist);
          const origin = bookOrigin(metrics, weight);
          const slotX = metrics.startX + dist * metrics.pitch + leftParting(dist, metrics);
          const slotY = metrics.offsetY + railY(dist, metrics.scale);

          const bookIdx = mod(lane, books.length);
          const book = books[bookIdx];
          const isSelected = lane === activeLane;
          const num = String(book.index + 1).padStart(2, "0");
          const noCode = `NO.${String(book.index + 1).padStart(3, "0")}`;

          const coverTx = origin.dx + metrics.spine - 0.5;
          const coverTy = origin.dy + metrics.spine * SPINE_SHEAR;
          const showCoverArt = true;

          return (
            <div
              key={lane}
              role="option"
              aria-selected={isSelected}
              className={"oa-vol" + (isSelected ? " is-selected" : "")}
              style={{
                transform: `translate3d(${slotX.toFixed(2)}px, ${slotY.toFixed(2)}px, 0)`,
              }}
            >
              {/* 1. Projected Front Cover Face */}
              <div
                className="oa-vol-cover"
                onClick={() => handleLaneTap(lane)}
                title={
                  compact
                    ? book.title
                    : isSelected
                      ? book.isSample
                        ? en
                          ? "Click to open a folder and create an album"
                          : "点击打开目录创建影集"
                        : `${book.title}（点击进入影集）`
                      : book.title
                }
                style={{
                  width: `${metrics.cover}px`,
                  height: `${metrics.height}px`,
                  padding: `${coverPadTop}px ${coverPadX}px ${coverPadBot}px`,
                  gap: `${coverGap}px`,
                  transform: `matrix(${DEPTH_X}, ${DEPTH_Y}, 0, 1, ${coverTx.toFixed(2)}, ${coverTy.toFixed(2)})`,
                }}
              >
                <div
                  className="oa-vol-cover-head"
                  style={{ fontSize: `${coverCodeSize}px` }}
                >
                  <span>{noCode}</span>
                  {!compact && <PickMark className="oa-vol-swallow" />}
                </div>
                <div className="oa-vol-cover-art">
                  {showCoverArt && book.coverSrc ? (
                    <img src={book.coverSrc} alt="" draggable={false} />
                  ) : (
                    <div className="oa-vol-cover-plate">
                      <strong style={{ fontSize: `${Math.max(8, 13.5 * metrics.scale)}px` }}>
                        {book.title}
                      </strong>
                      {book.subtitle && (
                        <span style={{ fontSize: `${Math.max(6, 9 * metrics.scale)}px` }}>
                          {book.subtitle}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <div
                  className="oa-vol-cover-foot"
                  style={{ fontSize: `${coverCodeSize}px` }}
                >
                  <span>{book.serialCode}</span>
                </div>
              </div>

              {/* 2. Projected Top Cap Parallelogram (exact shared vertices) */}
              <svg
                className="oa-vol-cap"
                width={capGeom.w}
                height={capGeom.h}
                viewBox={`0 0 ${capGeom.w} ${capGeom.h}`}
                style={{
                  transform: `translate(${(origin.dx - 1).toFixed(2)}px, ${(origin.dy + capGeom.yOffset).toFixed(2)}px)`,
                }}
                aria-hidden="true"
              >
                <polygon
                  points={capGeom.points}
                  fill={`url(#${capGradId})`}
                  className="oa-vol-cap-poly"
                  onClick={() => handleLaneTap(lane)}
                />
              </svg>

              {/* 3. Projected Spine Face (front-most face of this volume) */}
              <div
                className="oa-vol-spine"
                onClick={() => handleLaneTap(lane)}
                title={book.title}
                style={{
                  width: `${metrics.spine}px`,
                  height: `${metrics.height}px`,
                  padding: `${Math.max(4, 9 * metrics.scale)}px 1px`,
                  transform: `matrix(1, ${SPINE_SHEAR}, 0, 1, ${origin.dx.toFixed(2)}, ${origin.dy.toFixed(2)})`,
                }}
              >
                <span
                  className="oa-vol-num"
                  style={{ fontSize: `${spineNumSize}px` }}
                >
                  {num}
                </span>
                <span
                  className="oa-vol-title"
                  style={{ fontSize: `${spineTitleSize}px` }}
                >
                  {book.title}
                </span>
                <span
                  className="oa-vol-ring"
                  style={{
                    width: `${spineRingSize}px`,
                    height: `${spineRingSize}px`,
                  }}
                  aria-hidden="true"
                />
              </div>
            </div>
          );
        })}
      </div>

      {!compact && activeBook && (
        <div className="oa-shelf-bar">
          {editing ? (
            <form className="oa-shelf-edit" onSubmit={(e) => void commitEdit(e)}>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder={en ? "Title" : "书名"}
                autoFocus
              />
              <input
                type="text"
                value={editSubtitle}
                onChange={(e) => setEditSubtitle(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder={en ? "Subtitle" : "副标题"}
              />
              <button type="submit" title={en ? "Save" : "保存"}>
                <Check size={14} />
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                title={en ? "Cancel" : "取消"}
              >
                <X size={14} />
              </button>
            </form>
          ) : (
            <>
              <button
                type="button"
                className="oa-shelf-meta"
                onClick={handleOpenActive}
              >
                <strong>{activeBook.title}</strong>
                <div className="oa-shelf-sub">
                  <span>{activeBook.serialCode}</span>
                  <span>
                    {activeBook.itemCount} {en ? "frames" : "张"}
                  </span>
                  {activeBook.subtitle && <span>{activeBook.subtitle}</span>}
                </div>
              </button>

              <div className="oa-shelf-actions">
                {!isSampleMode && (
                  <>
                    <button
                      type="button"
                      className="oa-shelf-icon"
                      onClick={startEdit}
                      title={en ? "Rename album" : "编辑影集名称"}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="oa-shelf-icon"
                      onClick={() => void store.deleteAlbum(activeBook.id)}
                      title={
                        en
                          ? "Delete album (keeps original files)"
                          : "删除影集（不删硬盘原片）"
                      }
                    >
                      <Trash2 size={13} />
                    </button>
                  </>
                )}

                {books.length > 1 && (
                  <div className="oa-shelf-pager">
                    <button
                      type="button"
                      onClick={() => step(-1)}
                      title={en ? "Previous" : "上一本"}
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <span>
                      {String(activeIndex + 1).padStart(2, "0")} /{" "}
                      {String(books.length).padStart(2, "0")}
                    </span>
                    <button
                      type="button"
                      onClick={() => step(1)}
                      title={en ? "Next" : "下一本"}
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  className="oa-shelf-open"
                  onClick={handleOpenActive}
                  title={
                    isSampleMode
                      ? en
                        ? "Open a folder to create your first album"
                        : "打开照片目录以编入第一本影集"
                      : en
                        ? "Open album"
                        : "打开影集"
                  }
                >
                  {isSampleMode ? (
                    <>
                      <FolderOpen size={13} />
                      <span>{en ? "New" : "选片建册"}</span>
                    </>
                  ) : (
                    <ArrowUpRight size={18} />
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );

  if (compact) return shelfStage;

  return (
    <figure
      className={"oa-plate oa-plate-bookshelf" + (drag ? " dropping" : "")}
    >
      {shelfStage}
    </figure>
  );
};
