import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Download,
  Eye,
  FolderOpen,
  FolderSearch,
  Frame,
  Loader2,
  RotateCcw,
  X,
} from "lucide-react";
import { ask } from "@tauri-apps/plugin-dialog";
import * as api from "../lib/api";
import {
  layoutCreativeFrame,
  type FramePadding,
  type FrameStyle,
} from "../lib/creativeFrame";
import { drawExifFrameCanvas } from "../lib/drawExifFrame";
import { usePhotoStore } from "../store/usePhotoStore";
import { EditableNumber } from "./EditableNumber";
import {
  mediaUrl,
  type ExifFrameFormat,
  type ExifFrameSaveResult,
  type MediaAsset,
} from "../types/media";

const OUTPUT_FORMATS: { id: ExifFrameFormat; label: string }[] = [
  { id: "jpg", label: "JPG" },
  { id: "png", label: "PNG" },
  { id: "webp", label: "WebP" },
];

const FRAME_STYLES: { id: FrameStyle; label: string; hint: string }[] = [
  { id: "galleryWhite", label: "极简画廊白边", hint: "经典策展白框 + 底部清爽参数" },
  { id: "darkroomBlack", label: "暗房黑胶边框", hint: "哑光深黑底边 + 银灰/琥珀字标" },
  { id: "polaroid", label: "拍立得留白", hint: "加宽下巴留白 + 居中机型署名" },
  { id: "blurBackdrop", label: "柔焦毛玻璃画框", hint: "原图柔焦背景 + 悬浮阴影主图" },
];

function formatLabel(fmt: ExifFrameFormat): string {
  return fmt === "png" ? "PNG" : fmt === "webp" ? "WebP" : "JPG";
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("加载照片预览失败"));
    img.src = src;
  });
}

export const ExifFrameModal: React.FC = () => {
  const store = usePhotoStore();

  const [activeId, setActiveId] = useState<string | null>(null);
  const [frameStyle, setFrameStyle] = useState<FrameStyle>("galleryWhite");
  const [framePadding, setFramePadding] = useState<FramePadding>("standard");
  const [showCamera, setShowCamera] = useState(true);
  const [showLens, setShowLens] = useState(true);
  const [showParams, setShowParams] = useState(true);
  const [showDate, setShowDate] = useState(true);
  const [customCaption, setCustomCaption] = useState("");
  const [frameInset, setFrameInset] = useState(1);
  const [captionScale, setCaptionScale] = useState(1);
  const [captionOffset, setCaptionOffset] = useState(0);

  const [outputDirOverride, setOutputDirOverride] = useState("");
  const [outputFormat, setOutputFormat] = useState<ExifFrameFormat>("jpg");
  const [jpegQuality, setJpegQuality] = useState(94);
  const [maxLongEdge, setMaxLongEdge] = useState<number | null>(null);
  const [customEdgeMode, setCustomEdgeMode] = useState(false);
  const [customEdgeValue, setCustomEdgeValue] = useState(3200);

  const [sourceImg, setSourceImg] = useState<HTMLImageElement | null>(null);
  const [sourceSize, setSourceSize] = useState<[number, number, boolean] | null>(null);
  const [loadingSource, setLoadingSource] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [frameInfo, setFrameInfo] = useState({ width: 0, height: 0, textOverflow: false });
  const [showOriginal, setShowOriginal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<ExifFrameSaveResult | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const captionDragRef = useRef<{ y: number; offset: number } | null>(null);
  const saveAbortRef = useRef<AbortController | null>(null);

  const assetMap = useMemo(() => {
    const map = new Map<string, MediaAsset>();
    for (const a of store.assets) map.set(a.id, a);
    return map;
  }, [store.assets]);

  const orderedAssets = useMemo(
    () =>
      store.frameAssetIds
        .map((id) => assetMap.get(id))
        .filter((a): a is MediaAsset => Boolean(a)),
    [store.frameAssetIds, assetMap],
  );

  const currentAsset = activeId ? (assetMap.get(activeId) ?? orderedAssets[0] ?? null) : (orderedAssets[0] ?? null);

  // Reset modal defaults whenever opened
  useEffect(() => {
    if (!store.frameModalOpen) return;
    setActiveId(store.frameAssetIds[0] ?? null);
    setLastSaved(null);
    setSourceError(null);
    setShowOriginal(false);
    const fmt = store.settings.frameDefaultFormat;
    setOutputFormat(fmt === "png" || fmt === "webp" ? fmt : "jpg");
    setJpegQuality(store.settings.frameDefaultQuality ?? 94);
    setOutputDirOverride("");
    const defEdge = store.settings.frameDefaultMaxLongEdge ?? null;
    if (defEdge === null || defEdge === 4000 || defEdge === 2560) {
      setCustomEdgeMode(false);
      setMaxLongEdge(defEdge);
    } else {
      setCustomEdgeMode(true);
      setCustomEdgeValue(defEdge);
      setMaxLongEdge(defEdge);
    }
    return () => {
      saveAbortRef.current?.abort();
      saveAbortRef.current = null;
    };
  }, [store.frameModalOpen, store.frameAssetIds]);

  // Load edited preview image + true full dimensions whenever currentAsset changes
  useEffect(() => {
    if (!store.frameModalOpen || !currentAsset) return;
    let alive = true;
    setLoadingSource(true);
    setSourceError(null);
    setSourceImg(null);
    setSourceSize(null);
    setLastSaved(null);

    void api
      .prepareExifFrameSource(currentAsset.id, false)
      .then(async ({ size, image }) => {
        if (!alive) return;
        const url = URL.createObjectURL(image);
        try {
          const loaded = await loadHtmlImage(url);
          if (!alive) return;
          setSourceImg(loaded);
          setSourceSize(size);
        } finally {
          URL.revokeObjectURL(url);
        }
      })
      .catch((err) => {
        if (alive) setSourceError(String(err));
      })
      .finally(() => {
        if (alive) setLoadingSource(false);
      });

    return () => {
      alive = false;
    };
  }, [store.frameModalOpen, currentAsset?.id, currentAsset?.editRecipe]);

  const frameOptions = useMemo(
    () => ({
      style: frameStyle,
      padding: framePadding,
      showCamera,
      showLens,
      showParams,
      showDate,
      customText: customCaption,
      inset: frameInset,
      captionScale,
      captionOffset,
    }),
    [
      frameStyle,
      framePadding,
      showCamera,
      showLens,
      showParams,
      showDate,
      customCaption,
      frameInset,
      captionScale,
      captionOffset,
    ],
  );

  const frameOutput = sourceSize
    ? layoutCreativeFrame(
        sourceSize[0],
        sourceSize[1],
        frameStyle,
        framePadding,
        maxLongEdge ?? Infinity,
        frameInset,
      )
    : null;

  // Render live 60fps canvas preview
  useEffect(() => {
    if (!store.frameModalOpen || !currentAsset || !sourceImg) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const raf = requestAnimationFrame(() => {
      if (showOriginal) {
        const ratio = Math.min(
          1,
          1400 / Math.max(sourceImg.naturalWidth, sourceImg.naturalHeight),
        );
        canvas.width = Math.max(1, Math.round(sourceImg.naturalWidth * ratio));
        canvas.height = Math.max(1, Math.round(sourceImg.naturalHeight * ratio));
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(sourceImg, 0, 0, canvas.width, canvas.height);
        return;
      }
      const info = drawExifFrameCanvas(canvas, sourceImg, currentAsset, {
        ...frameOptions,
        maxLongEdge: maxLongEdge ?? Infinity,
        referenceSize: sourceSize ? [sourceSize[0], sourceSize[1]] : undefined,
        previewLongEdge: 1400,
      });
      if (info) setFrameInfo(info);
    });
    return () => cancelAnimationFrame(raf);
  }, [
    store.frameModalOpen,
    currentAsset,
    sourceImg,
    sourceSize,
    frameOptions,
    maxLongEdge,
    showOriginal,
  ]);

  if (!store.frameModalOpen) return null;

  const effectiveOutputDir =
    outputDirOverride.trim() ||
    store.settings.frameOutputDir.trim() ||
    store.frameOutputDirResolved ||
    "本地相框目录";

  const pickOutputDir = async () => {
    const dir = await api.pickFolderDialog("选择 EXIF 相框默认保存目录（绝不写卡）");
    if (dir) {
      setOutputDirOverride(dir);
      await store.updateSettings({ frameOutputDir: dir });
      await store.refreshFrameOutputDir();
      store.pushToast("已更新相框保存目录", "success");
    }
  };

  const handleSave = async (copyToClipboard: boolean) => {
    if (!currentAsset || saving) return;
    const controller = new AbortController();
    saveAbortRef.current = controller;
    setSaving(true);
    setLastSaved(null);
    const fmtLabel = formatLabel(outputFormat);

    try {
      const source = await api.prepareExifFrameSource(currentAsset.id, true);
      controller.signal.throwIfAborted();
      const isFull = source.size[2];
      const url = URL.createObjectURL(source.image);
      const off = document.createElement("canvas");
      try {
        const image = await loadHtmlImage(url);
        controller.signal.throwIfAborted();
        if (
          !isFull &&
          !(await ask(
            `${currentAsset.stem} 只能读取嵌入预览，调色后尺寸为 ${image.naturalWidth} × ${image.naturalHeight}。仍要生成相框吗？`,
            { title: "素材分辨率下降", kind: "warning" },
          ))
        ) {
          return;
        }
        controller.signal.throwIfAborted();

        const info = drawExifFrameCanvas(off, image, currentAsset, {
          ...frameOptions,
          maxLongEdge: maxLongEdge ?? Infinity,
        });
        if (
          info?.textOverflow &&
          !(await ask(
            `输出画布为 ${info.width} × ${info.height}，部分文字将缩窄以适应可用宽度。仍要生成？`,
            { title: "相框文字空间不足", kind: "warning" },
          ))
        ) {
          return;
        }
        controller.signal.throwIfAborted();

        const mime = outputFormat === "jpg" ? "image/jpeg" : "image/png";
        const blob = await new Promise<Blob>((resolve, reject) => {
          off.toBlob(
            (result) =>
              result ? resolve(result) : reject(new Error(`无法编码相框 ${fmtLabel}`)),
            mime,
            outputFormat === "jpg" ? jpegQuality / 100 : undefined,
          );
        });
        const res = await api.saveExifFrame(
          {
            assetId: currentAsset.id,
            outputFormat,
            outputDirOverride: outputDirOverride.trim() || null,
            copyToClipboard,
          },
          blob,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setLastSaved(res);
          store.pushToast(
            res.clipboardError
              ? "相框已保存，复制到剪贴板失败，可在右侧重试"
              : res.copiedToClipboard
                ? `已保存 ${fmtLabel} 相框并复制，可直接 Ctrl+V 发微信（${res.elapsedMs}ms）`
                : `已保存 ${fmtLabel} 相框到本地（${res.elapsedMs}ms）`,
            res.clipboardError ? "warn" : "success",
          );
        }
      } finally {
        URL.revokeObjectURL(url);
        off.width = 1;
        off.height = 1;
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        store.pushToast(`生成失败：${String(err)}`, "error");
      }
    } finally {
      saveAbortRef.current = null;
      setSaving(false);
    }
  };

  const retryCopy = async () => {
    if (!lastSaved) return;
    try {
      await api.copyFilePathToClipboard(lastSaved.outputPath);
      setLastSaved({ ...lastSaved, clipboardError: null, copiedToClipboard: true });
      store.pushToast("已复制到剪贴板，可直接 Ctrl+V 发送", "success");
    } catch (err) {
      store.pushToast(`复制失败：${String(err)}`, "warn");
    }
  };

  return (
    <div className="pv-backdrop-in fixed inset-0 z-50 bg-black/78 backdrop-blur-md flex items-center justify-center p-4">
      <div className="pv-modal-in w-full max-w-6xl h-[86vh] rounded-2xl bg-[var(--pv-panel)] border border-white/[0.1] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="h-13 shrink-0 px-4 bg-[var(--pv-topbar)] border-b border-white/[0.07] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-400 shrink-0">
              <Frame className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-zinc-100 leading-tight flex items-center gap-2">
                <span>EXIF 参数相框</span>
                {currentAsset && (
                  <span className="text-[11px] font-mono font-normal text-zinc-400 truncate">
                    · {currentAsset.stem}
                  </span>
                )}
              </div>
              <div className="text-[10px] text-zinc-500">
                实时排版预览 · 自动回写 EXIF · 绝不写入存储卡
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => store.closeExifFrame()}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] transition shrink-0"
            title="关闭 (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Workspace */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left: Live Canvas Stage + Optional Multi-Photo Strip */}
          <div className="flex-1 min-w-0 flex flex-col bg-[var(--pv-stage)] overflow-hidden">
            <div className="flex-1 min-h-0 relative flex items-center justify-center p-6 overflow-hidden darkroom-canvas">
              {!currentAsset ? (
                <div className="text-xs text-zinc-500">未找到可用照片素材</div>
              ) : sourceError ? (
                <div className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-xl px-4 py-3 max-w-md text-center">
                  {sourceError}
                </div>
              ) : loadingSource && !sourceImg ? (
                <div className="flex flex-col items-center gap-2.5 text-zinc-400">
                  <Loader2 className="w-6 h-6 text-amber-400 animate-spin" />
                  <span className="text-xs">正在加载照片与无损调色预览…</span>
                </div>
              ) : (
                <canvas
                  ref={canvasRef}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    captionDragRef.current = { y: e.clientY, offset: captionOffset };
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    const drag = captionDragRef.current;
                    if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const delta = (e.clientY - drag.y) / Math.max(80, rect.height * 0.25);
                    setCaptionOffset(
                      Math.max(-0.25, Math.min(0.25, Number((drag.offset + delta).toFixed(3)))),
                    );
                  }}
                  onPointerUp={() => {
                    captionDragRef.current = null;
                  }}
                  onPointerCancel={() => {
                    captionDragRef.current = null;
                  }}
                  title="上下拖动可微调底部署名垂直位置"
                  className="max-w-full max-h-full object-contain rounded-lg shadow-2xl cursor-ns-resize select-none"
                />
              )}

              {/* Top-left Status Pills */}
              {currentAsset && (
                <div className="absolute top-3 left-3 flex items-center gap-1.5 pointer-events-none">
                  {frameOutput && (
                    <span className="px-2.5 py-1 rounded-full bg-black/65 border border-white/[0.1] text-[10.5px] text-zinc-200 font-mono backdrop-blur-md">
                      {frameOutput.totalW} × {frameOutput.totalH} px
                      {sourceSize && !sourceSize[2] ? " · 嵌入预览" : ""}
                    </span>
                  )}
                  {showOriginal && (
                    <span className="px-2.5 py-1 rounded-full bg-amber-500 text-[var(--pv-accent-fg)] text-[10.5px] font-bold">
                      对比原图 (Before)
                    </span>
                  )}
                </div>
              )}

              {/* Hold-to-Compare */}
              {sourceImg && (
                <button
                  type="button"
                  onMouseDown={() => setShowOriginal(true)}
                  onMouseUp={() => setShowOriginal(false)}
                  onMouseLeave={() => setShowOriginal(false)}
                  className="absolute bottom-3 right-3 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/65 hover:bg-black/85 border border-white/[0.12] text-[11px] text-zinc-200 backdrop-blur-md transition active:scale-95"
                >
                  <Eye className="w-3.5 h-3.5 text-amber-400" />
                  按住对比原图
                </button>
              )}
            </div>

            {/* Bottom Strip when multiple photos were selected */}
            {orderedAssets.length > 1 && (
              <div className="h-[84px] shrink-0 px-3 bg-[#111319] border-t border-white/[0.06] flex items-center gap-2">
                <div className="text-[10.5px] text-zinc-400 tabular-nums shrink-0 pr-1">
                  切换照片 ({orderedAssets.length})
                </div>

                {orderedAssets.length > 6 && (
                  <button
                    type="button"
                    onClick={() => stripRef.current?.scrollBy({ left: -320, behavior: "smooth" })}
                    className="p-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-zinc-300 shrink-0 transition"
                    title="向左滚动"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                )}

                <div
                  ref={stripRef}
                  onWheel={(e) => {
                    const el = stripRef.current;
                    if (!el || el.scrollWidth <= el.clientWidth) return;
                    if (Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
                      e.preventDefault();
                      el.scrollLeft += e.deltaY;
                    }
                  }}
                  className="flex-1 min-w-0 h-full flex items-center gap-2 overflow-x-auto py-1.5"
                >
                  {orderedAssets.map((a) => {
                    const active = currentAsset?.id === a.id;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => setActiveId(a.id)}
                        title={`切换到 ${a.stem}`}
                        className={`relative h-14 aspect-[3/2] rounded-lg overflow-hidden border shrink-0 transition ${
                          active
                            ? "border-amber-400 ring-1 ring-amber-400/40"
                            : "border-white/[0.1] hover:border-white/[0.3] opacity-75 hover:opacity-100"
                        }`}
                      >
                        <img
                          src={mediaUrl("thumb", a.id)}
                          alt={a.stem}
                          loading="lazy"
                          draggable={false}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    );
                  })}
                </div>

                {orderedAssets.length > 6 && (
                  <button
                    type="button"
                    onClick={() => stripRef.current?.scrollBy({ left: 320, behavior: "smooth" })}
                    className="p-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-zinc-300 shrink-0 transition"
                    title="向右滚动"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Right Controls */}
          <aside className="w-80 shrink-0 bg-[var(--pv-panel)] border-l border-white/[0.07] flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              {/* Frame Styles */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-zinc-400">相框风格模板</div>
                <div className="space-y-1.5">
                  {FRAME_STYLES.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setFrameStyle(st.id)}
                      className={`w-full text-left px-3 py-2 rounded-xl border transition ${
                        frameStyle === st.id
                          ? "bg-amber-500/12 border-amber-400/60"
                          : "bg-white/[0.025] border-white/[0.06] hover:border-white/[0.16]"
                      }`}
                    >
                      <div className="font-semibold text-zinc-100">{st.label}</div>
                      <div className="text-[10.5px] text-zinc-400 mt-0.5">{st.hint}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Padding & Typography Fine-tuning */}
              <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-zinc-300">边框留白</span>
                  <div className="inline-flex bg-[#0b0d12] p-0.5 rounded-lg border border-white/[0.08]">
                    {(
                      [
                        ["compact", "紧凑"],
                        ["standard", "标准"],
                        ["wide", "宽画廊"],
                      ] as [FramePadding, string][]
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setFramePadding(val)}
                        className={`px-2 py-0.5 rounded-md text-[10.5px] transition ${
                          framePadding === val
                            ? "bg-amber-500 text-[var(--pv-accent-fg)] font-semibold"
                            : "text-zinc-400 hover:text-zinc-100"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 pt-1 border-t border-white/[0.05]">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">边距比例</span>
                    <span className="text-zinc-300 font-mono">{Math.round(frameInset * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2}
                    step={0.05}
                    value={frameInset}
                    onChange={(e) => setFrameInset(Number(e.target.value))}
                    className="pro-slider w-full"
                  />

                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">文字大小</span>
                    <span className="text-zinc-300 font-mono">{Math.round(captionScale * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.6}
                    max={1.8}
                    step={0.05}
                    value={captionScale}
                    onChange={(e) => setCaptionScale(Number(e.target.value))}
                    className="pro-slider w-full"
                  />

                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">署名垂直位置</span>
                    <button
                      type="button"
                      onClick={() => {
                        setFrameInset(1);
                        setCaptionScale(1);
                        setCaptionOffset(0);
                      }}
                      className="text-[10px] text-zinc-400 hover:text-amber-300 flex items-center gap-1"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      重置排版
                    </button>
                  </div>
                  <input
                    type="range"
                    min={-0.25}
                    max={0.25}
                    step={0.01}
                    value={captionOffset}
                    onChange={(e) => setCaptionOffset(Number(e.target.value))}
                    className="pro-slider w-full"
                  />
                  {frameInfo.textOverflow && (
                    <p className="text-[10.5px] text-amber-300">
                      文字超出当前版面，可调小字号或调整署名位置。
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5 text-[11px] text-zinc-300 pt-1 border-t border-white/[0.05]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showCamera}
                      onChange={(e) => setShowCamera(e.target.checked)}
                      className="accent-amber-500"
                    />
                    机身型号
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showLens}
                      onChange={(e) => setShowLens(e.target.checked)}
                      className="accent-amber-500"
                    />
                    镜头信息
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showParams}
                      onChange={(e) => setShowParams(e.target.checked)}
                      className="accent-amber-500"
                    />
                    曝光参数
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showDate}
                      onChange={(e) => setShowDate(e.target.checked)}
                      className="accent-amber-500"
                    />
                    拍摄日期
                  </label>
                </div>

                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    自定义文字 / 摄影署名（可选）
                  </label>
                  <input
                    type="text"
                    value={customCaption}
                    onChange={(e) => setCustomCaption(e.target.value)}
                    placeholder="留空则默认显示机身与镜头参数"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b0d12] border border-white/[0.1] text-zinc-100 placeholder:text-zinc-600 text-[11px] focus:outline-none focus:border-amber-500/50"
                  />
                </div>
              </div>

              {/* Output Spec */}
              <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-400 shrink-0">输出格式</span>
                  <div className="inline-flex bg-[#0b0d12] p-0.5 rounded-lg border border-white/[0.08]">
                    {OUTPUT_FORMATS.map((fmt) => (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => setOutputFormat(fmt.id)}
                        className={`px-2 py-0.5 rounded-md text-[10px] transition ${
                          outputFormat === fmt.id
                            ? "bg-amber-500 text-[var(--pv-accent-fg)] font-semibold"
                            : "text-zinc-500 hover:text-zinc-200"
                        }`}
                      >
                        {fmt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-400 shrink-0">输出尺寸</span>
                  <div className="inline-flex bg-[#0b0d12] p-0.5 rounded-lg border border-white/[0.08]">
                    {[
                      { v: null as number | null, l: "原尺寸" },
                      { v: 4000, l: "4000" },
                      { v: 2560, l: "2560" },
                    ].map((opt) => (
                      <button
                        key={opt.l}
                        type="button"
                        onClick={() => {
                          setCustomEdgeMode(false);
                          setMaxLongEdge(opt.v);
                        }}
                        className={`px-2 py-0.5 rounded-md text-[10px] transition ${
                          !customEdgeMode && maxLongEdge === opt.v
                            ? "bg-white/[0.14] text-zinc-100 font-medium"
                            : "text-zinc-500 hover:text-zinc-200"
                        }`}
                      >
                        {opt.l}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setCustomEdgeMode(true);
                        setMaxLongEdge(customEdgeValue);
                      }}
                      className={`px-2 py-0.5 rounded-md text-[10px] transition ${
                        customEdgeMode
                          ? "bg-white/[0.14] text-zinc-100 font-medium"
                          : "text-zinc-500 hover:text-zinc-200"
                      }`}
                    >
                      自定义
                    </button>
                  </div>
                </div>

                {customEdgeMode && (
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[10.5px] text-zinc-400">最大长边 (640–12000)</span>
                    <EditableNumber
                      value={customEdgeValue}
                      min={640}
                      max={12000}
                      step={1}
                      decimals={0}
                      suffix="px"
                      onCommit={(next) => {
                        setCustomEdgeValue(next);
                        setMaxLongEdge(next);
                      }}
                      className="text-[11px] text-amber-300 font-semibold border border-white/[0.1] bg-[#0b0d12] px-2 py-0.5"
                      inputClassName="w-20 text-[11px] py-0.5"
                      title="点击输入自定义长边像素（640–12000）"
                      ariaLabel="自定义输出最大长边像素"
                    />
                  </div>
                )}

                {outputFormat === "jpg" ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-zinc-400">JPG 画质</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={60}
                        max={100}
                        step={1}
                        value={jpegQuality}
                        onChange={(e) => setJpegQuality(Number(e.target.value))}
                        className="pro-slider w-24"
                      />
                      <EditableNumber
                        value={jpegQuality}
                        min={60}
                        max={100}
                        step={1}
                        decimals={0}
                        suffix="%"
                        onCommit={setJpegQuality}
                        className="text-[11px] text-amber-300 font-semibold min-w-[2.75rem]"
                        inputClassName="w-11 text-[11px]"
                        title="点击直接输入 JPG 画质（60–100%）"
                        ariaLabel="JPG 画质百分比"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span className="text-zinc-400">编码规格</span>
                    <span className="text-emerald-300/90 font-medium">
                      {outputFormat === "png" ? "无损 · 8-bit RGB" : "无损 WebP · 体积更小"}
                    </span>
                  </div>
                )}
              </div>

              {/* Saved Result Card */}
              {lastSaved && (
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/35 p-3 space-y-2">
                  <div className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5" />
                    {lastSaved.copiedToClipboard
                      ? "已保存并复制到剪贴板"
                      : "相框图片已保存到本地"}
                  </div>
                  <div
                    className="text-[10px] text-zinc-400 truncate font-mono"
                    title={lastSaved.outputPath}
                  >
                    {lastSaved.outputPath}
                  </div>
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void api.revealInExplorer(lastSaved.outputPath)}
                      className="flex-1 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-[11px] flex items-center justify-center gap-1 transition"
                    >
                      <FolderSearch className="w-3.5 h-3.5" />
                      在资源管理器中定位
                    </button>
                    {lastSaved.clipboardError && (
                      <button
                        type="button"
                        onClick={() => void retryCopy()}
                        title={lastSaved.clipboardError}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-[11px] transition"
                      >
                        重试复制
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="p-3.5 bg-[#12141c] border-t border-white/[0.07] space-y-2.5">
              <button
                type="button"
                onClick={() => void pickOutputDir()}
                title={`保存目录：${effectiveOutputDir}（点击更改）`}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.06] text-left transition"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="text-[10.5px] text-zinc-400 truncate font-mono">
                    {effectiveOutputDir}
                  </span>
                </div>
                <span className="text-[10px] text-zinc-500 shrink-0">更改</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!currentAsset || !sourceImg || saving}
                  onClick={() => void handleSave(false)}
                  className="py-2 px-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] disabled:opacity-40 text-zinc-100 font-medium text-xs flex items-center justify-center gap-1.5 transition"
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  保存到本地
                </button>
                <button
                  type="button"
                  disabled={!currentAsset || !sourceImg || saving}
                  onClick={() => void handleSave(true)}
                  className="py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-[var(--pv-accent-fg)] font-semibold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-amber-500/20 transition"
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ClipboardCopy className="w-3.5 h-3.5" />
                  )}
                  保存并复制
                </button>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
};
