import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Check,
  ClipboardCopy,
  Download,
  Eye,
  FlipHorizontal2,
  Focus,
  FolderOpen,
  FolderSearch,
  Frame,
  Layers,
  Loader2,
  RotateCcw,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import * as api from "../lib/api";
import { usePhotoStore } from "../store/usePhotoStore";
import {
  mediaUrl,
  type CreativeSaveResult,
  type CreativeTool,
  type DoubleExposureBlend,
  type MediaAsset,
  type StackMode,
} from "../types/media";

type FrameStyle = "galleryWhite" | "darkroomBlack" | "polaroid" | "blurBackdrop";
type FramePadding = "compact" | "standard" | "wide";

const TOOLS: {
  id: CreativeTool;
  label: string;
  shortDesc: string;
  minPhotos: number;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    id: "doubleExposure",
    label: "多重曝光",
    shortDesc: "2 张创意叠曝",
    minPhotos: 2,
    icon: Sparkles,
  },
  {
    id: "stack",
    label: "多张堆栈",
    shortDesc: "慢门 / 星轨 / 去路人",
    minPhotos: 2,
    icon: Layers,
  },
  {
    id: "exifFrame",
    label: "EXIF 相框",
    shortDesc: "画廊 / 拍立得参数边框",
    minPhotos: 1,
    icon: Frame,
  },
  {
    id: "hdr",
    label: "曝光融合 HDR",
    shortDesc: "逆光保高光提暗部",
    minPhotos: 2,
    icon: Sun,
  },
  {
    id: "focusStack",
    label: "景深合成",
    shortDesc: "微距多焦平面融合",
    minPhotos: 2,
    icon: Focus,
  },
];

const DOUBLE_EXPOSURE_MODES: {
  id: DoubleExposureBlend;
  label: string;
  hint: string;
}[] = [
  { id: "average", label: "平均", hint: "自动平衡曝光 · 重影创意人像/静物" },
  { id: "additive", label: "加法", hint: "真实胶片叠曝 · 夜景灯光/烟花" },
  { id: "lighten", label: "变亮", hint: "取最亮像素 · 剪影填景/月亮/星光" },
  { id: "darken", label: "变暗", hint: "取最暗像素 · 极简线条与深色剪影" },
  { id: "screen", label: "滤色", hint: "柔和光斑叠加 · 高光不易死白" },
];

const STACK_MODES: {
  id: StackMode;
  label: string;
  hint: string;
}[] = [
  { id: "mean", label: "平均值 · 慢门/降噪", hint: "模拟 ND 丝滑水流云彩 / 高 ISO 夜景降噪" },
  { id: "max", label: "最大值 · 星轨/车轨", hint: "保留每帧最亮光点 · 烟花/车流/星轨叠加" },
  { id: "median", label: "中位数 · 一键去路人", hint: "固定机位连拍 3~15 张，自动消除行人车辆" },
  { id: "min", label: "最小值 · 压暗高光", hint: "保留最暗像素 · 极简暗部或反光抑制" },
];

const FRAME_STYLES: { id: FrameStyle; label: string; hint: string }[] = [
  { id: "galleryWhite", label: "极简画廊白边", hint: "经典策展白框 + 底部清爽参数" },
  { id: "darkroomBlack", label: "暗房黑胶边框", hint: "哑光深黑底边 + 银灰/琥珀字标" },
  { id: "polaroid", label: "拍立得留白", hint: "加宽下巴留白 + 机型署名更有仪式感" },
  { id: "blurBackdrop", label: "柔焦毛玻璃画框", hint: "原图柔焦背景 + 悬浮阴影主图" },
];

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`加载图片失败: ${src}`));
    img.src = src;
  });
}

function drawDoubleExposureCanvas(
  canvas: HTMLCanvasElement,
  base: HTMLImageElement,
  over: HTMLImageElement,
  opts: {
    blendMode: DoubleExposureBlend;
    weight: number;
    offsetX: number;
    offsetY: number;
    scale: number;
    flipX: boolean;
    showBaseOnly: boolean;
  },
) {
  const maxDim = 1100;
  const ratio = Math.min(1, maxDim / Math.max(base.naturalWidth, base.naturalHeight));
  const w = Math.max(1, Math.round(base.naturalWidth * ratio));
  const h = Math.max(1, Math.round(base.naturalHeight * ratio));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(base, 0, 0, w, h);
  if (opts.showBaseOnly) return;

  const baseData = ctx.getImageData(0, 0, w, h);

  // Render transformed overlay into offscreen canvas matching exact Rust math
  const overCanvas = document.createElement("canvas");
  overCanvas.width = w;
  overCanvas.height = h;
  const octx = overCanvas.getContext("2d", { willReadFrequently: true });
  if (!octx) return;

  octx.save();
  octx.translate(w * 0.5 + opts.offsetX * w, h * 0.5 + opts.offsetY * h);
  octx.scale(opts.flipX ? -opts.scale : opts.scale, opts.scale);
  octx.drawImage(over, -w * 0.5, -h * 0.5, w, h);
  octx.restore();

  const overData = octx.getImageData(0, 0, w, h);
  const bd = baseData.data;
  const od = overData.data;
  const alpha = Math.max(0, Math.min(1, opts.weight));

  for (let i = 0; i < bd.length; i += 4) {
    if (od[i + 3] < 8) continue;
    for (let c = 0; c < 3; c++) {
      const b = bd[i + c] / 255;
      const o = od[i + c] / 255;
      let res = b;
      switch (opts.blendMode) {
        case "additive":
          res = Math.min(1, b + o * alpha);
          break;
        case "lighten":
          res = b * (1 - alpha) + Math.max(b, o) * alpha;
          break;
        case "darken":
          res = b * (1 - alpha) + Math.min(b, o) * alpha;
          break;
        case "screen": {
          const s = 1 - (1 - b) * (1 - o);
          res = b * (1 - alpha) + s * alpha;
          break;
        }
        default:
          res = b * (1 - alpha) + o * alpha;
          break;
      }
      bd[i + c] = Math.max(0, Math.min(255, Math.round(res * 255)));
    }
  }
  ctx.putImageData(baseData, 0, 0);
}

function buildExifCaptionParts(
  asset: MediaAsset,
  opts: {
    showCamera: boolean;
    showLens: boolean;
    showParams: boolean;
    showDate: boolean;
    customText: string;
  },
) {
  const camera = opts.showCamera
    ? (asset.exif.cameraModel || "SONY ALPHA").trim()
    : "";
  const lens = opts.showLens ? (asset.exif.lensModel || "").trim() : "";
  const params = opts.showParams
    ? [
        asset.exif.focalLength,
        asset.exif.aperture,
        asset.exif.shutterSpeed,
        asset.exif.iso ? `ISO ${asset.exif.iso}` : null,
      ]
        .filter(Boolean)
        .join("  ·  ")
    : "";
  const dateStr = opts.showDate && asset.dateGroup ? asset.dateGroup : "";
  const custom = opts.customText.trim();
  return { camera, lens, params, dateStr, custom };
}

function drawExifFrameCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  asset: MediaAsset,
  opts: {
    style: FrameStyle;
    padding: FramePadding;
    showCamera: boolean;
    showLens: boolean;
    showParams: boolean;
    showDate: boolean;
    customText: string;
    maxLongEdge: number;
  },
) {
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;
  const scale = Math.min(1, opts.maxLongEdge / Math.max(srcW, srcH));
  const photoW = Math.max(1, Math.round(srcW * scale));
  const photoH = Math.max(1, Math.round(srcH * scale));
  const shortSide = Math.min(photoW, photoH);

  const padMult =
    opts.padding === "compact" ? 0.042 : opts.padding === "wide" ? 0.085 : 0.06;
  const sidePad = Math.max(18, Math.round(shortSide * padMult));
  const topPad = sidePad;
  const bottomPad =
    opts.style === "polaroid"
      ? Math.max(Math.round(shortSide * 0.2), Math.round(sidePad * 2.9))
      : Math.max(Math.round(shortSide * 0.145), Math.round(sidePad * 2.2));

  const totalW = photoW + sidePad * 2;
  const totalH = photoH + topPad + bottomPad;

  canvas.width = totalW;
  canvas.height = totalH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const isDark =
    opts.style === "darkroomBlack" || opts.style === "blurBackdrop";

  // 1. Background fill
  if (opts.style === "blurBackdrop") {
    ctx.save();
    ctx.fillStyle = "#0e1015";
    ctx.fillRect(0, 0, totalW, totalH);
    const blurPx = Math.max(16, Math.round(shortSide * 0.045));
    ctx.filter = `blur(${blurPx}px) brightness(0.45) saturate(1.18)`;
    const bgScale = Math.max(totalW / srcW, totalH / srcH) * 1.16;
    const bw = srcW * bgScale;
    const bh = srcH * bgScale;
    ctx.drawImage(img, (totalW - bw) / 2, (totalH - bh) / 2, bw, bh);
    ctx.restore();
    // Subtle dark gradient at bottom so text is always crisp
    const grad = ctx.createLinearGradient(0, totalH - bottomPad * 1.3, 0, totalH);
    grad.addColorStop(0, "rgba(10,12,18,0)");
    grad.addColorStop(1, "rgba(10,12,18,0.58)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, totalH - bottomPad * 1.3, totalW, bottomPad * 1.3);
  } else if (opts.style === "darkroomBlack") {
    ctx.fillStyle = "#111318";
    ctx.fillRect(0, 0, totalW, totalH);
  } else {
    ctx.fillStyle = opts.style === "polaroid" ? "#f9f8f4" : "#ffffff";
    ctx.fillRect(0, 0, totalW, totalH);
  }

  // 2. Photo placement + subtle elevation
  ctx.save();
  if (opts.style === "blurBackdrop") {
    const r = Math.max(6, Math.round(shortSide * 0.014));
    ctx.shadowColor = "rgba(0,0,0,0.55)";
    ctx.shadowBlur = Math.round(shortSide * 0.045);
    ctx.shadowOffsetY = Math.round(shortSide * 0.015);
    ctx.fillStyle = "#000";
    roundRectPath(ctx, sidePad, topPad, photoW, photoH, r);
    ctx.fill();
    ctx.shadowColor = "transparent";
    roundRectPath(ctx, sidePad, topPad, photoW, photoH, r);
    ctx.clip();
    ctx.drawImage(img, sidePad, topPad, photoW, photoH);
  } else {
    ctx.drawImage(img, sidePad, topPad, photoW, photoH);
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.07)";
    ctx.lineWidth = Math.max(1, Math.round(shortSide * 0.0014));
    ctx.strokeRect(sidePad, topPad, photoW, photoH);
  }
  ctx.restore();

  // 3. Typography footer
  const { camera, lens, params, dateStr, custom } = buildExifCaptionParts(
    asset,
    opts,
  );
  const footerTop = topPad + photoH;
  const footerMidY = footerTop + bottomPad * 0.5;
  const primarySize = Math.max(12, Math.round(shortSide * 0.028));
  const secondarySize = Math.max(10, Math.round(shortSide * 0.02));
  const monoFont = `"JetBrains Mono", "Cascadia Mono", Consolas, monospace`;
  const sansFont = `"Segoe UI Variable Text", "Inter", "Noto Sans SC", "Microsoft YaHei UI", sans-serif`;

  const primaryColor = isDark ? "#f4f4f0" : "#18181b";
  const secondaryColor = isDark
    ? "rgba(228,230,238,0.68)"
    : "rgba(39,39,42,0.62)";
  const accentColor = isDark ? "#fbbf24" : "#d97706";

  ctx.textBaseline = "middle";

  if (opts.style === "polaroid") {
    // Centered editorial Polaroid layout
    ctx.textAlign = "center";
    const cx = totalW * 0.5;
    const line1 = custom || camera || asset.stem;
    const line2 = [lens, params].filter(Boolean).join("   |   ");
    const line3 = custom && camera ? `${camera}${dateStr ? `  ·  ${dateStr}` : ""}` : dateStr;

    const hasLine2 = Boolean(line2);
    const hasLine3 = Boolean(line3);
    const offset = hasLine2 && hasLine3 ? primarySize * 0.95 : hasLine2 ? primarySize * 0.55 : 0;

    ctx.fillStyle = primaryColor;
    ctx.font = `600 ${primarySize}px ${sansFont}`;
    ctx.fillText(line1, cx, footerMidY - offset);

    if (hasLine2) {
      ctx.fillStyle = secondaryColor;
      ctx.font = `500 ${secondarySize}px ${monoFont}`;
      ctx.fillText(line2, cx, footerMidY + (hasLine3 ? 0 : primarySize * 0.65));
    }
    if (hasLine3) {
      ctx.fillStyle = secondaryColor;
      ctx.font = `400 ${Math.round(secondarySize * 0.92)}px ${sansFont}`;
      ctx.fillText(line3, cx, footerMidY + primarySize * 0.98);
    }
  } else {
    // Left-right split Leica / Gallery exhibition footer
    const leftX = sidePad;
    const rightX = totalW - sidePad;

    // Left block: Camera + Lens / Custom
    ctx.textAlign = "left";
    const leftTop = camera || custom || asset.stem;
    const leftSub = custom && camera ? custom : lens;

    ctx.fillStyle = primaryColor;
    ctx.font = `700 ${primarySize}px ${sansFont}`;
    ctx.fillText(
      leftTop,
      leftX,
      leftSub ? footerMidY - secondarySize * 0.65 : footerMidY,
    );

    if (leftSub) {
      ctx.fillStyle = secondaryColor;
      ctx.font = `400 ${secondarySize}px ${sansFont}`;
      ctx.fillText(leftSub, leftX, footerMidY + primarySize * 0.58);
    }

    // Right block: Exposure params + Date + Accent bar
    if (params || dateStr) {
      ctx.textAlign = "right";
      if (params) {
        ctx.fillStyle = primaryColor;
        ctx.font = `600 ${Math.round(primarySize * 0.88)}px ${monoFont}`;
        ctx.fillText(
          params,
          rightX,
          dateStr ? footerMidY - secondarySize * 0.62 : footerMidY,
        );
      }
      if (dateStr) {
        ctx.fillStyle = secondaryColor;
        ctx.font = `400 ${Math.round(secondarySize * 0.95)}px ${monoFont}`;
        ctx.fillText(
          dateStr,
          rightX,
          params ? footerMidY + primarySize * 0.58 : footerMidY,
        );
      }

      // Subtle vertical accent divider before right text
      const paramW = params ? ctx.measureText(params).width : 0;
      const dateW = dateStr ? ctx.measureText(dateStr).width : 0;
      const divX = rightX - Math.max(paramW, dateW) - Math.round(shortSide * 0.022);
      if (divX > leftX + photoW * 0.36) {
        ctx.fillStyle = accentColor;
        const barH = Math.round(primarySize * 1.45);
        ctx.fillRect(
          divX,
          footerMidY - barH * 0.5,
          Math.max(2, Math.round(shortSide * 0.0028)),
          barH,
        );
      }
    }
  }
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export const CreativeStudioModal: React.FC = () => {
  const store = usePhotoStore();
  const [tool, setTool] = useState<CreativeTool>("doubleExposure");
  const [orderedIds, setOrderedIds] = useState<string[]>([]);
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  const [frameAssetId, setFrameAssetId] = useState<string | null>(null);

  // Double Exposure controls
  const [deBlend, setDeBlend] = useState<DoubleExposureBlend>("average");
  const [deWeight, setDeWeight] = useState(0.5);
  const [deOffset, setDeOffset] = useState({ x: 0, y: 0 });
  const [deScale, setDeScale] = useState(1.0);
  const [deFlipX, setDeFlipX] = useState(false);

  // Stack / HDR / Focus controls
  const [stackMode, setStackMode] = useState<StackMode>("mean");
  const [autoAlign, setAutoAlign] = useState(true);
  const [hdrStrength, setHdrStrength] = useState(1.0);
  const [focusSharpness, setFocusSharpness] = useState(1.2);

  // EXIF Frame controls
  const [frameStyle, setFrameStyle] = useState<FrameStyle>("galleryWhite");
  const [framePadding, setFramePadding] = useState<FramePadding>("standard");
  const [showCamera, setShowCamera] = useState(true);
  const [showLens, setShowLens] = useState(true);
  const [showParams, setShowParams] = useState(true);
  const [showDate, setShowDate] = useState(true);
  const [customCaption, setCustomCaption] = useState("");

  // Output controls
  const [outputDirOverride, setOutputDirOverride] = useState<string>("");
  const [jpegQuality, setJpegQuality] = useState(94);
  const [maxLongEdge, setMaxLongEdge] = useState<number | null>(null);

  // Preview & rendering state
  const [showOriginal, setShowOriginal] = useState(false);
  const [rustPreviewUrl, setRustPreviewUrl] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<{
    elapsedMs: number;
    maxShift: number;
    width: number;
    height: number;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<CreativeSaveResult | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedImgMapRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const [imgLoadTick, setImgLoadTick] = useState(0);
  const previewSeqRef = useRef(0);
  const dragOverlayRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  // Lookup map of all available assets
  const assetMap = useMemo(() => {
    const map = new Map<string, MediaAsset>();
    for (const a of store.assets) map.set(a.id, a);
    for (const a of store.creativeAssets) map.set(a.id, a);
    return map;
  }, [store.assets, store.creativeAssets]);

  // Initialize state whenever modal opens
  useEffect(() => {
    if (!store.creativeModalOpen) return;
    setTool(store.creativeInitialTool);
    setOrderedIds(store.creativeAssetIds);
    setExcludedIds(new Set());
    setFrameAssetId(store.creativeAssetIds[0] ?? null);
    setDeOffset({ x: 0, y: 0 });
    setDeScale(1.0);
    setDeFlipX(false);
    setLastSaved(null);
    setPreviewError(null);
    setRustPreviewUrl(null);
    setPreviewMeta(null);
    setShowOriginal(false);
  }, [
    store.creativeModalOpen,
    store.creativeInitialTool,
    store.creativeAssetIds,
  ]);

  const activeAssets = useMemo(
    () =>
      orderedIds
        .filter((id) => !excludedIds.has(id))
        .map((id) => assetMap.get(id))
        .filter((a): a is MediaAsset => Boolean(a)),
    [orderedIds, excludedIds, assetMap],
  );

  const frameAsset = useMemo(
    () =>
      (frameAssetId ? assetMap.get(frameAssetId) : null) ??
      activeAssets[0] ??
      null,
    [frameAssetId, assetMap, activeAssets],
  );

  // Load preview HTMLImageElements for client-side 60fps canvas tools (Double Exposure & EXIF Frame)
  useEffect(() => {
    if (!store.creativeModalOpen) return;
    const needed: string[] = [];
    if (tool === "doubleExposure") {
      if (activeAssets[0]) needed.push(activeAssets[0].id);
      if (activeAssets[1]) needed.push(activeAssets[1].id);
    } else if (tool === "exifFrame" && frameAsset) {
      needed.push(frameAsset.id);
    }
    let cancelled = false;
    for (const id of needed) {
      if (loadedImgMapRef.current.has(id)) continue;
      void loadHtmlImage(mediaUrl("preview", id))
        .then((im) => {
          if (cancelled) return;
          loadedImgMapRef.current.set(id, im);
          setImgLoadTick((t) => t + 1);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [store.creativeModalOpen, tool, activeAssets, frameAsset]);

  // Draw live 60fps canvas for Double Exposure
  useEffect(() => {
    if (!store.creativeModalOpen || tool !== "doubleExposure") return;
    const canvas = canvasRef.current;
    const baseA = activeAssets[0];
    const overA = activeAssets[1];
    if (!canvas || !baseA || !overA) return;
    const baseImg = loadedImgMapRef.current.get(baseA.id);
    const overImg = loadedImgMapRef.current.get(overA.id);
    if (!baseImg || !overImg) return;
    drawDoubleExposureCanvas(canvas, baseImg, overImg, {
      blendMode: deBlend,
      weight: deWeight,
      offsetX: deOffset.x,
      offsetY: deOffset.y,
      scale: deScale,
      flipX: deFlipX,
      showBaseOnly: showOriginal,
    });
  }, [
    store.creativeModalOpen,
    tool,
    activeAssets,
    deBlend,
    deWeight,
    deOffset,
    deScale,
    deFlipX,
    showOriginal,
    imgLoadTick,
  ]);

  // Draw live 60fps canvas for EXIF Frame
  useEffect(() => {
    if (!store.creativeModalOpen || tool !== "exifFrame") return;
    const canvas = canvasRef.current;
    if (!canvas || !frameAsset) return;
    const img = loadedImgMapRef.current.get(frameAsset.id);
    if (!img) return;
    if (showOriginal) {
      const ratio = Math.min(1, 1100 / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
      canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
      return;
    }
    drawExifFrameCanvas(canvas, img, frameAsset, {
      style: frameStyle,
      padding: framePadding,
      showCamera,
      showLens,
      showParams,
      showDate,
      customText: customCaption,
      maxLongEdge: 1200,
    });
  }, [
    store.creativeModalOpen,
    tool,
    frameAsset,
    frameStyle,
    framePadding,
    showCamera,
    showLens,
    showParams,
    showDate,
    customCaption,
    showOriginal,
    imgLoadTick,
  ]);

  // Trigger fast Rust preview for Stack / HDR / Focus Stack
  useEffect(() => {
    if (!store.creativeModalOpen) return;
    if (tool !== "stack" && tool !== "hdr" && tool !== "focusStack") return;
    if (activeAssets.length < 2) {
      setRustPreviewUrl(null);
      setPreviewMeta(null);
      return;
    }

    const seq = ++previewSeqRef.current;
    setPreviewLoading(true);
    setPreviewError(null);

    const timer = window.setTimeout(() => {
      void api
        .previewCreative({
          tool,
          assetIds: activeAssets.map((a) => a.id),
          sourceRoot: store.rootPath ?? "",
          blendMode: tool === "stack" ? stackMode : "",
          autoAlign,
          strength: tool === "hdr" ? hdrStrength : focusSharpness,
        })
        .then((res) => {
          if (seq !== previewSeqRef.current) return;
          setRustPreviewUrl(res.dataUrl);
          const maxShift = res.alignedShifts.reduce(
            (m, [dx, dy]) => Math.max(m, Math.abs(dx), Math.abs(dy)),
            0,
          );
          setPreviewMeta({
            elapsedMs: res.elapsedMs,
            maxShift,
            width: res.width,
            height: res.height,
          });
          setPreviewLoading(false);
        })
        .catch((err) => {
          if (seq !== previewSeqRef.current) return;
          setPreviewError(String(err));
          setPreviewLoading(false);
        });
    }, 160);

    return () => window.clearTimeout(timer);
  }, [
    store.creativeModalOpen,
    tool,
    activeAssets,
    stackMode,
    autoAlign,
    hdrStrength,
    focusSharpness,
    store.rootPath,
  ]);

  if (!store.creativeModalOpen) return null;

  const activeToolMeta = TOOLS.find((t) => t.id === tool)!;
  const enoughPhotos =
    tool === "exifFrame"
      ? Boolean(frameAsset)
      : activeAssets.length >= activeToolMeta.minPhotos;
  const effectiveOutputDir =
    outputDirOverride.trim() ||
    store.settings.creativeOutputDir.trim() ||
    store.creativeOutputDirResolved ||
    "默认本地创意目录";

  const handleCanvasDragStart = (e: React.MouseEvent) => {
    if (tool !== "doubleExposure" || !enoughPhotos) return;
    e.preventDefault();
    dragOverlayRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: deOffset.x,
      origY: deOffset.y,
    };
    const rect = canvasRef.current?.getBoundingClientRect();
    const cw = rect?.width || 600;
    const ch = rect?.height || 400;

    const onMove = (ev: MouseEvent) => {
      if (!dragOverlayRef.current) return;
      const nx = Math.max(
        -0.5,
        Math.min(
          0.5,
          dragOverlayRef.current.origX + (ev.clientX - dragOverlayRef.current.startX) / cw,
        ),
      );
      const ny = Math.max(
        -0.5,
        Math.min(
          0.5,
          dragOverlayRef.current.origY + (ev.clientY - dragOverlayRef.current.startY) / ch,
        ),
      );
      setDeOffset({ x: nx, y: ny });
    };
    const onUp = () => {
      dragOverlayRef.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleCanvasWheel = (e: React.WheelEvent) => {
    if (tool !== "doubleExposure" || !enoughPhotos) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.05 : 1 / 1.05;
    setDeScale((s) => Math.max(0.5, Math.min(2.0, Number((s * factor).toFixed(3)))));
  };

  const swapFirstTwo = () => {
    if (orderedIds.length < 2) return;
    const next = [...orderedIds];
    const tmp = next[0];
    next[0] = next[1];
    next[1] = tmp;
    setOrderedIds(next);
  };

  const toggleExclude = (id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        if (orderedIds.length - next.size <= 1) return prev;
        next.add(id);
      }
      return next;
    });
  };

  const pickOutputDir = async () => {
    const dir = await api.pickFolderDialog("选择本次及默认创意合成保存目录");
    if (dir) {
      setOutputDirOverride(dir);
      await store.updateSettings({ creativeOutputDir: dir });
      await store.refreshCreativeOutputDir();
      store.pushToast("已更新创意合成保存目录", "success");
    }
  };

  const handleSave = async (copyToClipboard: boolean) => {
    if (!enoughPhotos || saving) return;
    setSaving(true);
    setLastSaved(null);
    try {
      let res: CreativeSaveResult;
      if (tool === "exifFrame" && frameAsset) {
        // Render crisp full-res EXIF Frame on an offscreen canvas using full-resolution source
        const fullImg = await loadHtmlImage(mediaUrl("full", frameAsset.id)).catch(
          () => loadHtmlImage(mediaUrl("preview", frameAsset.id)),
        );
        const off = document.createElement("canvas");
        const edgeLimit = maxLongEdge ?? 5400;
        drawExifFrameCanvas(off, fullImg, frameAsset, {
          style: frameStyle,
          padding: framePadding,
          showCamera,
          showLens,
          showParams,
          showDate,
          customText: customCaption,
          maxLongEdge: edgeLimit,
        });
        const dataUrl = off.toDataURL("image/jpeg", jpegQuality / 100);
        res = await api.saveRenderedCreativeJpeg({
          jpegBase64: dataUrl,
          primaryAssetId: frameAsset.id,
          modeKey: "exifFrame",
          sourceRoot: store.rootPath ?? "",
          sourceStems: [frameAsset.stem],
          outputDirOverride: outputDirOverride.trim() || null,
          copyToClipboard,
        });
      } else {
        res = await api.renderAndSaveCreative(
          {
            tool: tool as "doubleExposure" | "stack" | "hdr" | "focusStack",
            assetIds:
              tool === "doubleExposure"
                ? activeAssets.slice(0, 2).map((a) => a.id)
                : activeAssets.map((a) => a.id),
            sourceRoot: store.rootPath ?? "",
            blendMode:
              tool === "doubleExposure"
                ? deBlend
                : tool === "stack"
                  ? stackMode
                  : "",
            weight: deWeight,
            offsetX: deOffset.x,
            offsetY: deOffset.y,
            scale: deScale,
            flipX: deFlipX,
            autoAlign,
            strength: tool === "hdr" ? hdrStrength : focusSharpness,
            jpegQuality,
            maxLongEdge,
            outputDirOverride: outputDirOverride.trim() || null,
          },
          copyToClipboard,
        );
      }

      store.registerCreativeAsset(res.asset);
      setLastSaved(res);
      store.pushToast(
        res.copiedToClipboard
          ? `已保存合成作品并复制 JPG（${res.elapsedMs}ms），可直接 Ctrl+V 发图`
          : `已保存合成作品并加入「✦ 合成」分类（${res.elapsedMs}ms）`,
        "success",
      );
    } catch (err) {
      store.pushToast(`生成失败: ${String(err)}`, "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="pv-backdrop-in fixed inset-0 z-50 bg-black/78 backdrop-blur-md flex items-center justify-center p-4">
      <div className="pv-modal-in w-full max-w-6xl h-[86vh] rounded-2xl bg-[var(--pv-panel)] border border-white/[0.1] shadow-2xl flex flex-col overflow-hidden">
        {/* Header + 5 Creative Tools Tabs */}
        <div className="h-13 shrink-0 px-4 bg-[var(--pv-topbar)] border-b border-white/[0.07] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-7 h-7 rounded-lg bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-400">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-semibold text-zinc-100 leading-tight">
                创意工坊
              </div>
              <div className="text-[10px] text-zinc-500 tabular-nums">
                已载入 {orderedIds.length} 张素材
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 bg-white/[0.03] p-1 rounded-full border border-white/[0.06] overflow-x-auto no-scrollbar">
            {TOOLS.map((t) => {
              const Icon = t.icon;
              const active = tool === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTool(t.id);
                    setLastSaved(null);
                    setShowOriginal(false);
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition ${
                    active
                      ? "bg-amber-500 text-zinc-950 font-semibold shadow-sm"
                      : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05]"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => store.closeCreativeStudio()}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] transition shrink-0"
            title="关闭 (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main Workspace: Preview Stage + Right Controls */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left: Live Stage + Filmstrip */}
          <div className="flex-1 min-w-0 flex flex-col bg-[var(--pv-stage)] overflow-hidden">
            {/* Stage Canvas Area */}
            <div className="flex-1 min-h-0 relative flex items-center justify-center p-5 overflow-hidden darkroom-canvas">
              {!enoughPhotos ? (
                <div className="text-center max-w-sm space-y-2">
                  <div className="text-sm font-medium text-zinc-200">
                    「{activeToolMeta.label}」至少需要 {activeToolMeta.minPhotos} 张照片
                  </div>
                  <div className="text-xs text-zinc-500 leading-relaxed">
                    当前仅选中了 {activeAssets.length} 张照片。请先关闭工坊，在画廊中框选或按住 Ctrl 多选 {activeToolMeta.minPhotos} 张及以上照片再进入（或切换到「EXIF 相框」处理当前单张）。
                  </div>
                  <button
                    type="button"
                    onClick={() => setTool("exifFrame")}
                    className="mt-2 px-3.5 py-1.5 rounded-full bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-400/35 text-xs font-medium transition"
                  >
                    先给这张加 EXIF 相框
                  </button>
                </div>
              ) : tool === "doubleExposure" || tool === "exifFrame" ? (
                <canvas
                  ref={canvasRef}
                  onMouseDown={handleCanvasDragStart}
                  onWheel={handleCanvasWheel}
                  className={`max-w-full max-h-full object-contain rounded-lg shadow-2xl ${
                    tool === "doubleExposure"
                      ? "cursor-grab active:cursor-grabbing"
                      : ""
                  }`}
                />
              ) : (
                <div className="relative w-full h-full flex items-center justify-center">
                  {previewError ? (
                    <div className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 px-4 py-2.5 rounded-xl">
                      预览生成失败：{previewError}
                    </div>
                  ) : showOriginal && activeAssets[0] ? (
                    <img
                      src={mediaUrl("preview", activeAssets[0].id)}
                      alt="原始首图"
                      draggable={false}
                      className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
                    />
                  ) : rustPreviewUrl ? (
                    <img
                      src={rustPreviewUrl}
                      alt="合成预览"
                      draggable={false}
                      className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-zinc-400 text-xs">
                      <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
                      <span>正在用多核引擎计算预览…</span>
                    </div>
                  )}

                  {previewLoading && rustPreviewUrl && (
                    <div className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/75 border border-white/[0.12] text-[11px] text-zinc-200 flex items-center gap-1.5 backdrop-blur-md">
                      <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                      更新预览中…
                    </div>
                  )}
                </div>
              )}

              {/* Floating Top-Left Hint / Telemetry Pill */}
              {enoughPhotos && (
                <div className="absolute top-3 left-3 flex items-center gap-2">
                  {tool === "doubleExposure" && (
                    <span className="px-2.5 py-1 rounded-full bg-black/65 border border-white/[0.1] text-[10.5px] text-zinc-300 backdrop-blur-md">
                      拖拽画布移动副图 · 滚轮缩放副图
                    </span>
                  )}
                  {(tool === "stack" || tool === "hdr" || tool === "focusStack") &&
                    previewMeta && (
                      <span className="px-2.5 py-1 rounded-full bg-black/65 border border-white/[0.1] text-[10.5px] text-zinc-300 tabular-nums backdrop-blur-md">
                        预览 {previewMeta.elapsedMs}ms
                        {autoAlign
                          ? previewMeta.maxShift > 0
                            ? ` · 自动微对齐（最大 ${previewMeta.maxShift}px）`
                            : " · 机位已对齐"
                          : ""}
                      </span>
                    )}
                  {showOriginal && (
                    <span className="px-2.5 py-1 rounded-full bg-amber-500 text-zinc-950 text-[10.5px] font-bold">
                      对比原图 (Before)
                    </span>
                  )}
                </div>
              )}

              {/* Hold-to-Compare Before/After button */}
              {enoughPhotos && (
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

            {/* Bottom Source Strip */}
            <div className="h-20 shrink-0 px-4 bg-[#111319] border-t border-white/[0.06] flex items-center gap-2 overflow-x-auto no-scrollbar">
              <div className="text-[10.5px] text-zinc-500 shrink-0 mr-1">
                {tool === "doubleExposure"
                  ? "底图 / 副图"
                  : tool === "exifFrame"
                    ? "点击切换照片"
                    : `参与合成 (${activeAssets.length}/${orderedIds.length})`}
              </div>
              {orderedIds.map((id, idx) => {
                const a = assetMap.get(id);
                if (!a) return null;
                const excluded = excludedIds.has(id);
                const isFrameCurrent = tool === "exifFrame" && frameAsset?.id === id;
                const isDeBase = tool === "doubleExposure" && activeAssets[0]?.id === id;
                const isDeOver = tool === "doubleExposure" && activeAssets[1]?.id === id;

                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      if (tool === "exifFrame") {
                        setFrameAssetId(id);
                      } else if (tool === "doubleExposure") {
                        if (idx > 1) {
                          // Bring clicked image into slot 1 (overlay)
                          const next = [...orderedIds];
                          next.splice(idx, 1);
                          next.splice(1, 0, id);
                          setOrderedIds(next);
                        }
                      } else {
                        toggleExclude(id);
                      }
                    }}
                    title={
                      tool === "exifFrame"
                        ? `切换到 ${a.stem}`
                        : tool === "doubleExposure"
                          ? `${a.stem}（点击设为副图）`
                          : excluded
                            ? `点击重新加入 ${a.stem}`
                            : `点击排除 ${a.stem}`
                    }
                    className={`relative h-14 aspect-[3/2] rounded-lg overflow-hidden border shrink-0 transition ${
                      isFrameCurrent || isDeBase || isDeOver
                        ? "border-amber-400 ring-1 ring-amber-400/40"
                        : excluded
                          ? "border-white/[0.05] opacity-35 grayscale"
                          : "border-white/[0.1] hover:border-white/[0.3]"
                    }`}
                  >
                    <img
                      src={mediaUrl("thumb", a.id)}
                      alt={a.stem}
                      draggable={false}
                      className="w-full h-full object-cover"
                    />
                    {isDeBase && (
                      <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-amber-500 text-zinc-950 text-[8.5px] font-bold">
                        底图
                      </span>
                    )}
                    {isDeOver && (
                      <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-sky-400 text-zinc-950 text-[8.5px] font-bold">
                        副图
                      </span>
                    )}
                    {tool !== "doubleExposure" && tool !== "exifFrame" && !excluded && (
                      <span className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 text-zinc-950 flex items-center justify-center">
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Mode Parameters + Output Footer */}
          <aside className="w-80 shrink-0 bg-[var(--pv-panel)] border-l border-white/[0.07] flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              {/* Double Exposure Controls */}
              {tool === "doubleExposure" && (
                <>
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-zinc-400">
                      混合模式（佳能/尼康机内同款）
                    </div>
                    <div className="space-y-1.5">
                      {DOUBLE_EXPOSURE_MODES.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setDeBlend(m.id)}
                          className={`w-full text-left px-3 py-2 rounded-xl border transition ${
                            deBlend === m.id
                              ? "bg-amber-500/12 border-amber-400/60"
                              : "bg-white/[0.025] border-white/[0.06] hover:border-white/[0.16]"
                          }`}
                        >
                          <div className="font-semibold text-zinc-100">
                            {m.label}
                          </div>
                          <div className="text-[10.5px] text-zinc-400 mt-0.5">
                            {m.hint}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3 space-y-3">
                    <div>
                      <div className="flex justify-between text-[11px] mb-1.5">
                        <span className="text-zinc-300">副图混合权重</span>
                        <span className="text-amber-300 font-semibold tabular-nums">
                          {Math.round(deWeight * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.05}
                        max={1}
                        step={0.01}
                        value={deWeight}
                        onChange={(e) => setDeWeight(Number(e.target.value))}
                        className="pro-slider w-full"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-[11px] mb-1.5">
                        <span className="text-zinc-300">副图缩放</span>
                        <span className="text-amber-300 font-semibold tabular-nums">
                          {Math.round(deScale * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={2.0}
                        step={0.01}
                        value={deScale}
                        onChange={(e) => setDeScale(Number(e.target.value))}
                        className="pro-slider w-full"
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={swapFirstTwo}
                        className="flex items-center justify-center gap-1 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-200 text-[11px] transition"
                        title="交换底图和副图"
                      >
                        <ArrowLeftRight className="w-3 h-3 text-amber-400" />
                        对调
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeFlipX((v) => !v)}
                        className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] transition ${
                          deFlipX
                            ? "bg-amber-500/20 text-amber-300 border border-amber-400/40"
                            : "bg-white/[0.05] hover:bg-white/[0.1] text-zinc-200"
                        }`}
                      >
                        <FlipHorizontal2 className="w-3 h-3" />
                        翻转
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeOffset({ x: 0, y: 0 });
                          setDeScale(1.0);
                          setDeFlipX(false);
                        }}
                        className="flex items-center justify-center gap-1 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 text-[11px] transition"
                      >
                        <RotateCcw className="w-3 h-3" />
                        复位
                      </button>
                    </div>
                  </div>
                </>
              )}

              {/* Multi-Frame Stack Controls */}
              {tool === "stack" && (
                <>
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-zinc-400">
                      堆栈合成模式
                    </div>
                    <div className="space-y-1.5">
                      {STACK_MODES.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setStackMode(m.id)}
                          className={`w-full text-left px-3 py-2.5 rounded-xl border transition ${
                            stackMode === m.id
                              ? "bg-amber-500/12 border-amber-400/60"
                              : "bg-white/[0.025] border-white/[0.06] hover:border-white/[0.16]"
                          }`}
                        >
                          <div className="font-semibold text-zinc-100">
                            {m.label}
                          </div>
                          <div className="text-[10.5px] text-zinc-400 mt-0.5 leading-relaxed">
                            {m.hint}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
                    <div>
                      <div className="font-medium text-zinc-100">
                        手持自动微对齐
                      </div>
                      <div className="text-[10.5px] text-zinc-500 mt-0.5">
                        补偿手持连拍轻微抖动并自动裁黑边（脚架拍摄可关闭）
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={autoAlign}
                      onChange={(e) => setAutoAlign(e.target.checked)}
                      className="accent-amber-500 w-4 h-4 shrink-0"
                    />
                  </label>
                </>
              )}

              {/* EXIF Frame Controls */}
              {tool === "exifFrame" && (
                <>
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-zinc-400">
                      相框模板
                    </div>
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
                          <div className="font-semibold text-zinc-100">
                            {st.label}
                          </div>
                          <div className="text-[10.5px] text-zinc-400 mt-0.5">
                            {st.hint}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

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
                                ? "bg-amber-500 text-zinc-950 font-semibold"
                                : "text-zinc-400 hover:text-zinc-100"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 text-[11px] text-zinc-300">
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
                </>
              )}

              {/* HDR Exposure Fusion Controls */}
              {tool === "hdr" && (
                <>
                  <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3.5 space-y-3">
                    <div>
                      <div className="font-semibold text-zinc-100">
                        Mertens 多尺度曝光融合
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">
                        自动按像素曝光适中度、局部对比度与饱和度加权融合，通过 5 层拉普拉斯金字塔自然保留亮部云层与暗部细节，告别塑料感 HDR。
                      </p>
                    </div>

                    <div>
                      <div className="flex justify-between text-[11px] mb-1.5">
                        <span className="text-zinc-300">局部对比与立体感</span>
                        <span className="text-amber-300 font-semibold tabular-nums">
                          {Math.round(hdrStrength * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={1.6}
                        step={0.05}
                        value={hdrStrength}
                        onChange={(e) => setHdrStrength(Number(e.target.value))}
                        className="pro-slider w-full"
                      />
                    </div>
                  </div>

                  <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
                    <div>
                      <div className="font-medium text-zinc-100">
                        手持自动微对齐
                      </div>
                      <div className="text-[10.5px] text-zinc-500 mt-0.5">
                        手持包围曝光推荐开启，消除微抖重影
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={autoAlign}
                      onChange={(e) => setAutoAlign(e.target.checked)}
                      className="accent-amber-500 w-4 h-4 shrink-0"
                    />
                  </label>
                </>
              )}

              {/* Focus Stacking Controls */}
              {tool === "focusStack" && (
                <>
                  <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3.5 space-y-3">
                    <div>
                      <div className="font-semibold text-zinc-100">
                        微距多焦平面景深合成
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">
                        提取每张照片的 Nayar 改进拉普拉斯锐度图，经多尺度金字塔把前景到背景最锐利的焦平面自然拼接成全景深照片。
                      </p>
                    </div>

                    <div>
                      <div className="flex justify-between text-[11px] mb-1.5">
                        <span className="text-zinc-300">焦点抠锐强度</span>
                        <span className="text-amber-300 font-semibold tabular-nums">
                          {focusSharpness.toFixed(1)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.6}
                        max={2.2}
                        step={0.1}
                        value={focusSharpness}
                        onChange={(e) =>
                          setFocusSharpness(Number(e.target.value))
                        }
                        className="pro-slider w-full"
                      />
                    </div>
                  </div>

                  <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
                    <div>
                      <div className="font-medium text-zinc-100">
                        自动微对齐
                      </div>
                      <div className="text-[10.5px] text-zinc-500 mt-0.5">
                        适合手持微距连拍；三脚架固定机位可关闭
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={autoAlign}
                      onChange={(e) => setAutoAlign(e.target.checked)}
                      className="accent-amber-500 w-4 h-4 shrink-0"
                    />
                  </label>
                </>
              )}

              {/* Output Resolution & Quality */}
              <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-zinc-400">输出尺寸</span>
                  <div className="inline-flex bg-[#0b0d12] p-0.5 rounded-lg border border-white/[0.08]">
                    {[
                      { v: null, l: "原尺寸" },
                      { v: 4000, l: "4000px" },
                      { v: 2560, l: "2560px" },
                    ].map((opt) => (
                      <button
                        key={opt.l}
                        type="button"
                        onClick={() => setMaxLongEdge(opt.v)}
                        className={`px-2 py-0.5 rounded-md text-[10px] transition ${
                          maxLongEdge === opt.v
                            ? "bg-white/[0.14] text-zinc-100 font-medium"
                            : "text-zinc-500 hover:text-zinc-200"
                        }`}
                      >
                        {opt.l}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-400">JPEG 画质</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={82}
                      max={100}
                      step={1}
                      value={jpegQuality}
                      onChange={(e) => setJpegQuality(Number(e.target.value))}
                      className="pro-slider w-24"
                    />
                    <span className="text-[11px] text-amber-300 font-semibold tabular-nums w-8 text-right">
                      {jpegQuality}%
                    </span>
                  </div>
                </div>
              </div>

              {/* Saved Result Quick Actions */}
              {lastSaved && (
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/35 p-3 space-y-2">
                  <div className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5" />
                    已生成并加入「✦ 合成」分类
                  </div>
                  <div className="text-[10px] text-zinc-400 truncate font-mono" title={lastSaved.outputPath}>
                    {lastSaved.outputPath}
                  </div>
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        store.setFormatFilter("creative");
                        store.selectAsset(lastSaved.asset.id, "single", "enter");
                        store.closeCreativeStudio();
                      }}
                      className="flex-1 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-[11px] transition"
                    >
                      去「合成」查看
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void api.revealInExplorer(lastSaved.outputPath)
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 text-[11px] flex items-center gap-1 transition"
                      title="在资源管理器中定位"
                    >
                      <FolderSearch className="w-3.5 h-3.5" />
                      定位
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Pinned Output Directory & Save Buttons */}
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
                  disabled={!enoughPhotos || saving}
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
                  disabled={!enoughPhotos || saving}
                  onClick={() => void handleSave(true)}
                  className="py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-amber-500/20 transition"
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
