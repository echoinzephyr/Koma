import type {
  CameraColorway,
  CameraModelSpec,
  MediaAsset,
  ScreenQuad,
  StudioCanvasState,
} from "../types/media";
import {
  computeCoverCropRect,
  fitStudioPhoto,
  type StudioPhotoBox,
  deriveInkPalette,
  formatStudioExifParts,
  splitTitleAccent,
  type FormattedStudioExif,
  type StudioInkPalette,
} from "./cameraStudioLayout";
import { drawProceduralCameraHardware } from "./drawCameraHardware";
import type { StudioCameraBody } from "./studioCameraBody";

export interface RenderCameraStudioOptions {
  canvas: HTMLCanvasElement;
  onPhotoBox?: (box: StudioPhotoBox) => void;
  width: number;
  height: number;
  photo: HTMLImageElement | HTMLCanvasElement;
  asset: MediaAsset | null;
  camera: CameraModelSpec;
  cameraBody?: StudioCameraBody | null;
  paletteColors: string[];
  state: StudioCanvasState;
}

const FONT_SANS =
  '"Inter", "Noto Sans SC", "HarmonyOS Sans SC", "Segoe UI", system-ui, sans-serif';
const FONT_DISPLAY =
  '"SF Pro Display", "Inter", "Noto Sans SC", "Segoe UI", system-ui, sans-serif';
const FONT_MONO =
  '"JetBrains Mono", "Cascadia Mono", "Consolas", monospace';

let cachedGrainCanvas: HTMLCanvasElement | null = null;

function getGrainPatternCanvas(): HTMLCanvasElement {
  if (cachedGrainCanvas) return cachedGrainCanvas;
  const size = 160;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  if (g) {
    const imgData = g.createImageData(size, size);
    const data = imgData.data;
    let seed = 133791;
    for (let i = 0; i < data.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const v = (seed >>> 24) & 255;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 28;
    }
    g.putImageData(imgData, 0, 0);
  }
  cachedGrainCanvas = c;
  return c;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function getSourceDims(
  img: HTMLImageElement | HTMLCanvasElement,
): { w: number; h: number } {
  if (img instanceof HTMLImageElement) {
    return {
      w: Math.max(1, img.naturalWidth || img.width || 1),
      h: Math.max(1, img.naturalHeight || img.height || 1),
    };
  }
  return { w: Math.max(1, img.width || 1), h: Math.max(1, img.height || 1) };
}

function prepareOrientedPhotoCanvas(
  photo: HTMLImageElement | HTMLCanvasElement,
  dstW: number,
  dstH: number,
  flipH: boolean,
  flipV: boolean,
  zoom: number,
  offsetX: number,
  offsetY: number,
): HTMLCanvasElement {
  const { w: srcW, h: srcH } = getSourceDims(photo);
  const crop = computeCoverCropRect(
    srcW,
    srcH,
    dstW,
    dstH,
    zoom,
    offsetX,
    offsetY,
  );
  const outW = Math.max(64, Math.min(1800, Math.round(dstW)));
  const outH = Math.max(64, Math.min(1800, Math.round(dstH)));
  const c = document.createElement("canvas");
  c.width = outW;
  c.height = outH;
  const g = c.getContext("2d");
  if (!g) return c;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.save();
  g.translate(flipH ? outW : 0, flipV ? outH : 0);
  g.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  g.drawImage(photo, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH);
  g.restore();
  return c;
}

function drawCroppedPhotoInRect(
  ctx: CanvasRenderingContext2D,
  photo: HTMLImageElement | HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  shadowStrength: number,
  flipH: boolean,
  flipV: boolean,
  zoom: number,
  offsetX: number,
  offsetY: number,
  lightSurface: boolean,
) {
  if (w <= 2 || h <= 2) return;
  const { w: srcW, h: srcH } = getSourceDims(photo);
  const crop = computeCoverCropRect(srcW, srcH, w, h, zoom, offsetX, offsetY);

  if (shadowStrength > 0) {
    ctx.save();
    const alpha = (shadowStrength / 100) * (lightSurface ? 0.24 : 0.45);
    ctx.shadowColor = `rgba(0, 0, 0, ${alpha.toFixed(3)})`;
    ctx.shadowBlur = Math.max(8, Math.min(w, h) * 0.06 * (shadowStrength / 40));
    ctx.shadowOffsetY = Math.max(3, Math.min(w, h) * 0.018 * (shadowStrength / 40));
    ctx.fillStyle = lightSurface ? "#FFFFFF" : "#111216";
    drawRoundedRectPath(ctx, x, y, w, h, radius);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  drawRoundedRectPath(ctx, x, y, w, h, radius);
  ctx.clip();
  ctx.translate(x + (flipH ? w : 0), y + (flipV ? h : 0));
  ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(photo, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h);
  ctx.restore();

  // Hairline rim for crisp separation
  ctx.save();
  drawRoundedRectPath(ctx, x, y, w, h, radius);
  ctx.strokeStyle = lightSurface
    ? "rgba(0, 0, 0, 0.06)"
    : "rgba(255, 255, 255, 0.08)";
  ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.0014);
  ctx.stroke();
  ctx.restore();
}

function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  img: HTMLCanvasElement,
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number,
  sx2: number,
  sy2: number,
  dx0: number,
  dy0: number,
  dx1: number,
  dy1: number,
  dx2: number,
  dy2: number,
) {
  const denom = sx0 * (sy2 - sy1) - sx1 * sy2 + sx2 * sy1 + (sx1 - sx2) * sy0;
  if (Math.abs(denom) < 1e-6) return;

  const m11 =
    -(sy0 * (dx2 - dx1) - sy1 * dx2 + sy2 * dx1 + (sy1 - sy2) * dx0) / denom;
  const m12 =
    (sy1 * dy2 + sy0 * (dy1 - dy2) - sy2 * dy1 + (sy2 - sy1) * dy0) / denom;
  const m21 =
    (sx0 * (dx2 - dx1) - sx1 * dx2 + sx2 * dx1 + (sx1 - sx2) * dx0) / denom;
  const m22 =
    -(sx1 * dy2 + sx0 * (dy1 - dy2) - sx2 * dy1 + (sx2 - sx1) * dy0) / denom;
  const dx =
    (sx0 * (sy2 * dx1 - sy1 * dx2) +
      sy0 * (sx1 * dx2 - sx2 * dx1) +
      (sx2 * sy1 - sx1 * sy2) * dx0) /
    denom;
  const dy =
    (sx0 * (sy2 * dy1 - sy1 * dy2) +
      sy0 * (sx1 * dy2 - sx2 * dy1) +
      (sx2 * sy1 - sx1 * sy2) * dy0) /
    denom;

  // Slightly expand clip triangle outward by 0.6px from centroid to avoid subpixel seams
  const cx = (dx0 + dx1 + dx2) / 3;
  const cy = (dy0 + dy1 + dy2) / 3;
  const expand = (px: number, py: number): [number, number] => {
    const vx = px - cx;
    const vy = py - cy;
    const len = Math.hypot(vx, vy) || 1;
    return [px + (vx / len) * 0.65, py + (vy / len) * 0.65];
  };
  const [ex0, ey0] = expand(dx0, dy0);
  const [ex1, ey1] = expand(dx1, dy1);
  const [ex2, ey2] = expand(dx2, dy2);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ex0, ey0);
  ctx.lineTo(ex1, ey1);
  ctx.lineTo(ex2, ey2);
  ctx.closePath();
  ctx.clip();
  ctx.transform(m11, m12, m21, m22, dx, dy);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

/**
 * Renders a photo into an arbitrary 4-corner quadrilateral [TL, TR, BR, BL]
 * using a subdivided bilinear mesh for smooth perspective warping (e.g. Hasselblad 907X tilted LCD).
 */
export function drawImageInPerspectiveQuad(
  ctx: CanvasRenderingContext2D,
  photo: HTMLImageElement | HTMLCanvasElement,
  quadPx: [[number, number], [number, number], [number, number], [number, number]],
  flipH: boolean,
  flipV: boolean,
  zoom: number,
  offsetX: number,
  offsetY: number,
  showGlassSheen: boolean,
  showLcdHud: boolean,
  exif: FormattedStudioExif,
  renderScale = 1,
) {
  const [tl, tr, br, bl] = quadPx;
  const topW = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]);
  const botW = Math.hypot(br[0] - bl[0], br[1] - bl[1]);
  const leftH = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]);
  const rightH = Math.hypot(br[0] - tr[0], br[1] - tr[1]);
  const avgW = Math.max(40, (topW + botW) / 2);
  const avgH = Math.max(30, (leftH + rightH) / 2);

  const srcCanvas = prepareOrientedPhotoCanvas(
    photo,
    avgW * 1.4,
    avgH * 1.4,
    flipH,
    flipV,
    zoom,
    offsetX,
    offsetY,
  );
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;

  // Clip cleanly to the exact screen quad
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(tl[0], tl[1]);
  ctx.lineTo(tr[0], tr[1]);
  ctx.lineTo(br[0], br[1]);
  ctx.lineTo(bl[0], bl[1]);
  ctx.closePath();
  ctx.clip();

  // Fill dark LCD backing first
  ctx.fillStyle = "#08090C";
  ctx.fillRect(
    Math.min(tl[0], tr[0], br[0], bl[0]) - 2,
    Math.min(tl[1], tr[1], br[1], bl[1]) - 2,
    Math.max(tl[0], tr[0], br[0], bl[0]) - Math.min(tl[0], tr[0], br[0], bl[0]) + 4,
    Math.max(tl[1], tr[1], br[1], bl[1]) - Math.min(tl[1], tr[1], br[1], bl[1]) + 4,
  );

  // Detect if essentially axis-aligned rectangle (fast path) vs perspective quad
  const isFlatRect =
    Math.abs(tl[1] - tr[1]) < 1 &&
    Math.abs(bl[1] - br[1]) < 1 &&
    Math.abs(tl[0] - bl[0]) < 1 &&
    Math.abs(tr[0] - br[0]) < 1;

  if (isFlatRect) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(srcCanvas, tl[0], tl[1], tr[0] - tl[0], bl[1] - tl[1]);
  } else {
    const steps = 10;
    const lerpPt = (u: number, v: number): [number, number] => {
      const topX = tl[0] + (tr[0] - tl[0]) * u;
      const topY = tl[1] + (tr[1] - tl[1]) * u;
      const botX = bl[0] + (br[0] - bl[0]) * u;
      const botY = bl[1] + (br[1] - bl[1]) * u;
      return [topX + (botX - topX) * v, topY + (botY - topY) * v];
    };

    for (let gy = 0; gy < steps; gy++) {
      const v0 = gy / steps;
      const v1 = (gy + 1) / steps;
      for (let gx = 0; gx < steps; gx++) {
        const u0 = gx / steps;
        const u1 = (gx + 1) / steps;
        const p00 = lerpPt(u0, v0);
        const p10 = lerpPt(u1, v0);
        const p11 = lerpPt(u1, v1);
        const p01 = lerpPt(u0, v1);
        const sx0 = u0 * sw;
        const sx1 = u1 * sw;
        const sy0 = v0 * sh;
        const sy1 = v1 * sh;

        drawTexturedTriangle(
          ctx,
          srcCanvas,
          sx0,
          sy0,
          sx1,
          sy0,
          sx1,
          sy1,
          p00[0],
          p00[1],
          p10[0],
          p10[1],
          p11[0],
          p11[1],
        );
        drawTexturedTriangle(
          ctx,
          srcCanvas,
          sx0,
          sy0,
          sx1,
          sy1,
          sx0,
          sy1,
          p00[0],
          p00[1],
          p11[0],
          p11[1],
          p01[0],
          p01[1],
        );
      }
    }
  }

  // Minimalist live-view viewfinder HUD inside LCD
  if (showLcdHud && avgW >= 78 * renderScale) {
    const hudH = Math.max(12 * renderScale, avgH * 0.14);
    const hudGrad = ctx.createLinearGradient(
      0,
      Math.max(bl[1], br[1]) - hudH * 1.5,
      0,
      Math.max(bl[1], br[1]),
    );
    hudGrad.addColorStop(0, "rgba(0,0,0,0)");
    hudGrad.addColorStop(1, "rgba(0,0,0,0.62)");
    ctx.fillStyle = hudGrad;
    ctx.fillRect(
      Math.min(tl[0], bl[0]),
      Math.max(bl[1], br[1]) - hudH * 1.6,
      Math.max(tr[0], br[0]) - Math.min(tl[0], bl[0]),
      hudH * 1.8,
    );

    // Subtle center focus bracket
    const midX = (tl[0] + tr[0] + br[0] + bl[0]) / 4;
    const midY = (tl[1] + tr[1] + br[1] + bl[1]) / 4;
    const bSize = Math.max(5, Math.min(avgW, avgH) * 0.085);
    const arm = bSize * 0.38;
    ctx.strokeStyle = "rgba(110, 231, 183, 0.78)";
    ctx.lineWidth = Math.max(1, avgW * 0.006);
    ctx.beginPath();
    // top-left corner
    ctx.moveTo(midX - bSize, midY - bSize + arm);
    ctx.lineTo(midX - bSize, midY - bSize);
    ctx.lineTo(midX - bSize + arm, midY - bSize);
    // top-right corner
    ctx.moveTo(midX + bSize - arm, midY - bSize);
    ctx.lineTo(midX + bSize, midY - bSize);
    ctx.lineTo(midX + bSize, midY - bSize + arm);
    // bottom-right corner
    ctx.moveTo(midX + bSize, midY + bSize - arm);
    ctx.lineTo(midX + bSize, midY + bSize);
    ctx.lineTo(midX + bSize - arm, midY + bSize);
    // bottom-left corner
    ctx.moveTo(midX - bSize + arm, midY + bSize);
    ctx.lineTo(midX - bSize, midY + bSize);
    ctx.lineTo(midX - bSize, midY + bSize - arm);
    ctx.stroke();

    // Bottom HUD telemetry text
    const hudFont = Math.max(6.5 * renderScale, Math.min(13 * renderScale, avgH * 0.078));
    ctx.font = `600 ${hudFont.toFixed(1)}px ${FONT_MONO}`;
    ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    const hudY = (bl[1] + br[1]) / 2 - hudFont * 0.38;
    const hudText = [
      exif.shutterValue !== "--" ? `${exif.shutterValue}s` : "",
      exif.apertureValue !== "--" ? `F${exif.apertureValue}` : "",
      exif.isoValue !== "--" ? `ISO ${exif.isoValue}` : "",
    ]
      .filter(Boolean)
      .join("   ");
    if (hudText) {
      ctx.fillText(hudText, (bl[0] + br[0]) / 2, hudY);
    }
  }

  // Subtle recessed inner vignette + diagonal anti-reflective glass sheen
  if (showGlassSheen) {
    const sheen = ctx.createLinearGradient(tl[0], tl[1], br[0], br[1]);
    sheen.addColorStop(0, "rgba(255, 255, 255, 0.14)");
    sheen.addColorStop(0.28, "rgba(255, 255, 255, 0.03)");
    sheen.addColorStop(0.52, "rgba(255, 255, 255, 0)");
    sheen.addColorStop(1, "rgba(0, 0, 0, 0.12)");
    ctx.fillStyle = sheen;
    ctx.fillRect(
      Math.min(tl[0], bl[0]) - 2,
      Math.min(tl[1], tr[1]) - 2,
      Math.max(tr[0], br[0]) - Math.min(tl[0], bl[0]) + 4,
      Math.max(bl[1], br[1]) - Math.min(tl[1], tr[1]) + 4,
    );
  }

  // Inner dark recessed border shadow
  ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
  ctx.lineWidth = Math.max(1.5, avgW * 0.012);
  ctx.beginPath();
  ctx.moveTo(tl[0], tl[1]);
  ctx.lineTo(tr[0], tr[1]);
  ctx.lineTo(br[0], br[1]);
  ctx.lineTo(bl[0], bl[1]);
  ctx.closePath();
  ctx.stroke();

  ctx.restore();
}

function getActiveColorway(
  camera: CameraModelSpec,
  colorwayId: string,
): CameraColorway {
  return (
    camera.colorways.find((c) => c.id === colorwayId) ??
    camera.colorways[0] ?? {
      id: "black",
      name: "黑",
      bodyHex: "#1E2025",
      topPlateHex: "#2A2D34",
      gripHex: "#141519",
      accentHex: "#E85D2A",
    }
  );
}

function mapNormalizedQuadToBox(
  quad: ScreenQuad,
  x: number,
  y: number,
  w: number,
  h: number,
): [[number, number], [number, number], [number, number], [number, number]] {
  return [
    [x + quad[0][0] * w, y + quad[0][1] * h],
    [x + quad[1][0] * w, y + quad[1][1] * h],
    [x + quad[2][0] * w, y + quad[2][1] * h],
    [x + quad[3][0] * w, y + quad[3][1] * h],
  ];
}

export function drawCameraWithLiveScreen(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  camera: CameraModelSpec,
  colorwayId: string,
  photo: HTMLImageElement | HTMLCanvasElement,
  cameraBody: StudioCameraBody | null | undefined,
  state: StudioCanvasState,
  exif: FormattedStudioExif,
) {
  const quadPx = mapNormalizedQuadToBox(
    cameraBody?.screenQuad ?? camera.screenQuad,
    x,
    y,
    w,
    h,
  );

  // Keep hardware detail thresholds on the same 3200px design grid at all sizes.
  const scale = Math.max(ctx.canvas.width, ctx.canvas.height) / 3200;
  if (!cameraBody) {
    const colorway = getActiveColorway(camera, colorwayId);
    const designQuad = mapNormalizedQuadToBox(
      camera.screenQuad, x / scale, y / scale, w / scale, h / scale,
    );
    ctx.save();
    ctx.scale(scale, scale);
    drawProceduralCameraHardware(ctx, x / scale, y / scale, w / scale, h / scale, camera, colorway, designQuad);
    ctx.restore();
  } else if (cameraBody.kind === "local") {
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.22)";
    ctx.shadowBlur = Math.max(8, w * 0.06);
    ctx.shadowOffsetY = Math.max(4, h * 0.03);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(cameraBody.image, x, y, w, h);
    ctx.restore();
  }

  drawImageInPerspectiveQuad(
    ctx,
    photo,
    quadPx,
    state.photoFlipH,
    state.photoFlipV,
    state.photoZoom,
    state.photoOffsetX,
    state.photoOffsetY,
    state.showLcdGlass,
    state.showLcdHud,
    exif,
    scale,
  );

  // A bundled body has an LCD opening. Draw it last so the eyecup can cover the LCD.
  if (cameraBody?.kind === "bundled") {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(cameraBody.image, x, y, w, h);
    ctx.restore();
  }
}

function drawAccentTitle(
  ctx: CanvasRenderingContext2D,
  text: string,
  accentToken: string | null | undefined,
  accentHex: string | null | undefined,
  x: number,
  y: number,
  fontSize: number,
  align: "center" | "left" | "right",
  ink: StudioInkPalette,
) {
  const segments = splitTitleAccent(text, accentToken);
  if (segments.length === 0) return;

  ctx.save();
  ctx.font = `700 ${fontSize.toFixed(1)}px ${FONT_DISPLAY}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  const widths = segments.map((seg) => ctx.measureText(seg.text).width);
  const totalW = widths.reduce((a, b) => a + b, 0);

  let cursorX = x;
  if (align === "center") cursorX = x - totalW / 2;
  else if (align === "right") cursorX = x - totalW;

  for (let i = 0; i < segments.length; i++) {
    ctx.fillStyle = segments[i].accent
      ? accentHex || "#FF5A26"
      : ink.primary;
    ctx.fillText(segments[i].text, cursorX, y);
    cursorX += widths[i];
  }
  ctx.restore();
}

function drawExifWidget(
  ctx: CanvasRenderingContext2D,
  widgetId: StudioCanvasState["exifWidget"],
  x: number,
  y: number,
  maxW: number,
  scaleUnit: number,
  exif: FormattedStudioExif,
  paletteColors: string[],
  ink: StudioInkPalette,
  align: "left" | "center" | "right" = "right",
) {
  if (widgetId === "none") return;

  ctx.save();
  if (widgetId === "time_big") {
    const fSize = Math.max(18, scaleUnit * 0.044);
    ctx.font = `800 ${fSize.toFixed(1)}px ${FONT_DISPLAY}`;
    ctx.fillStyle = ink.primary;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.fillText(exif.timeHm, x, y);
  } else if (widgetId === "editorial_date") {
    const topSize = Math.max(10, scaleUnit * 0.013);
    const mainSize = Math.max(15, scaleUnit * 0.023);
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.font = `600 ${topSize.toFixed(1)}px ${FONT_MONO}`;
    ctx.fillStyle = ink.muted;
    ctx.fillText(`${exif.monthShort} ${exif.yearFourDigit}`, x, y - mainSize * 0.65);
    ctx.font = `700 ${mainSize.toFixed(1)}px ${FONT_DISPLAY}`;
    ctx.fillStyle = ink.primary;
    ctx.fillText(exif.dateSlash, x, y + topSize * 0.55);
  } else if (widgetId === "vertical_date") {
    const fSize = Math.max(10, scaleUnit * 0.013);
    ctx.translate(x, y);
    ctx.rotate(-Math.PI / 2);
    ctx.font = `600 ${fSize.toFixed(1)}px ${FONT_MONO}`;
    ctx.fillStyle = ink.secondary;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${exif.dateIso}   ${exif.timeHm}`, 0, 0);
  } else if (widgetId === "retro_stamp") {
    const fSize = Math.max(13, scaleUnit * 0.022);
    ctx.font = `700 ${fSize.toFixed(1)}px ${FONT_MONO}`;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(255, 118, 28, 0.55)";
    ctx.shadowBlur = fSize * 0.55;
    ctx.fillStyle = "#FF842B";
    ctx.fillText(exif.dateRetro, x, y);
  } else if (widgetId === "param_stack") {
    const colW = Math.min(maxW / 4, scaleUnit * 0.088);
    const totalW = colW * 4;
    const startX =
      align === "center" ? x - totalW / 2 : align === "right" ? x - totalW : x;
    const items = [
      [exif.focalValue, exif.focalUnit],
      [exif.apertureValue, exif.apertureUnit],
      [exif.shutterValue, exif.shutterUnit],
      [exif.isoValue, exif.isoUnit],
    ];
    const valSize = Math.max(12, scaleUnit * 0.019);
    const unitSize = Math.max(9.5, scaleUnit * 0.012);
    for (let i = 0; i < items.length; i++) {
      const cx = startX + i * colW + colW / 2;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `700 ${valSize.toFixed(1)}px ${FONT_DISPLAY}`;
      ctx.fillStyle = ink.primary;
      ctx.fillText(items[i][0], cx, y - unitSize * 0.65);
      ctx.font = `500 ${unitSize.toFixed(1)}px ${FONT_MONO}`;
      ctx.fillStyle = ink.muted;
      ctx.fillText(items[i][1], cx, y + valSize * 0.62);
    }
  } else if (widgetId === "color_palette") {
    const colors =
      paletteColors.length >= 5
        ? paletteColors.slice(0, 5)
        : ["#2D3A4B", "#5B6D7E", "#A68A64", "#D8C3A5", "#ECE8E1"];
    const sw = Math.max(14, scaleUnit * 0.025);
    const gap = Math.max(5, sw * 0.32);
    const totalW = colors.length * sw + (colors.length - 1) * gap;
    const startX =
      align === "center" ? x - totalW / 2 : align === "right" ? x - totalW : x;
    for (let i = 0; i < colors.length; i++) {
      const sx = startX + i * (sw + gap);
      drawRoundedRectPath(ctx, sx, y - sw / 2, sw, sw, sw * 0.25);
      ctx.fillStyle = colors[i];
      ctx.fill();
      ctx.strokeStyle = ink.hairline;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawCanvasBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  bgHex: string,
  paperGrain: number,
) {
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, w, h);

  if (paperGrain > 0) {
    ctx.save();
    const patternCanvas = getGrainPatternCanvas();
    const pattern = ctx.createPattern(patternCanvas, "repeat");
    if (pattern) {
      ctx.globalAlpha = Math.min(0.65, (paperGrain / 100) * 0.55);
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  }
}

export function renderCameraStudioCanvas(opts: RenderCameraStudioOptions): void {
  const {
    canvas,
    width,
    height,
    photo,
    asset,
    camera,
    cameraBody,
    paletteColors,
    state,
  } = opts;

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const ink = deriveInkPalette(state.canvasBg);
  const exif = formatStudioExifParts(asset);
  const shortSide = Math.min(width, height);
  const titleText = state.customTitle.trim() || camera.displayName;
  const subText =
    state.customSubtitle.trim() || exif.lensLine || exif.dateSlash;
  const padScale = Math.max(0.45, Math.min(1.6, state.photoPadding));
  const photoRadius = Math.round((state.photoRadius / 100) * shortSide * 0.08);
  const camRatio = Math.max(
    0.75,
    Math.min(2.1, cameraBody?.aspectRatio ?? (camera.aspectRatio || 1.46)),
  );

  const drawMainPhoto = (x: number, y: number, w: number, h: number, radius: number, shadow: number) => {
    const src = getSourceDims(photo);
    const fit = state.photoFit === "contain";
    const box = fit ? fitStudioPhoto({ x, y, w, h }, src.w, src.h) : { x, y, w, h };
    opts.onPhotoBox?.(box);
    drawCroppedPhotoInRect(
      ctx, photo, box.x, box.y, box.w, box.h,
      fit ? 0 : radius, shadow, state.photoFlipH, state.photoFlipV,
      fit ? 1 : state.photoZoom, fit ? 0 : state.photoOffsetX, fit ? 0 : state.photoOffsetY,
      ink.lightSurface,
    );
  };

  const drawMirrorSubtitle = (x: number, y: number, maxWidth: number) => {
    if (!state.customSubtitle.trim() || !state.showCameraTitle) return;
    ctx.save();
    ctx.font = `500 ${shortSide * 0.016}px ${FONT_SANS}`;
    ctx.fillStyle = ink.secondary;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(state.customSubtitle.trim(), x, y, maxWidth);
    ctx.restore();
  };

  drawCanvasBackground(ctx, width, height, state.canvasBg, state.paperGrain);

  if (state.templateId === "mirror_top" || state.templateId === "mirror_bottom") {
    const isTop = state.templateId === "mirror_top";
    const marginX = shortSide * 0.068 * padScale;
    const marginY = shortSide * 0.056 * padScale;
    const isLandscape = width > height * 1.08;

    if (!isLandscape) {
      // Classic Lumfolio 3:4 / 4:5 vertical "镜中景" or "倒置镜中景"
      const cameraZoneH = height * 0.35;
      const photoZoneH = height - cameraZoneH - marginY * 2.1;
      const cameraZoneY = isTop ? marginY : marginY + photoZoneH + marginY * 0.55;
      const photoZoneY = isTop ? marginY + cameraZoneH + marginY * 0.35 : marginY;

      // 1. Main Photo
      drawMainPhoto(marginX, photoZoneY, width - marginX * 2, photoZoneH, photoRadius, state.photoShadow);

      // 2. Title + Rear Camera Body + EXIF Line
      const titleY = cameraZoneY + cameraZoneH * (state.customSubtitle.trim() ? 0.068 : 0.1);
      if (state.showCameraTitle) {
        drawAccentTitle(
          ctx,
          titleText,
          camera.accentToken,
          camera.accentTokenHex,
          width / 2,
          titleY,
          Math.max(16, shortSide * 0.036),
          "center",
          ink,
        );
      }

      drawMirrorSubtitle(width / 2, cameraZoneY + cameraZoneH * 0.15, width - 2 * marginX);
      if (state.showCameraBody) {
        const maxCamH = cameraZoneH * 0.62 * state.cameraScale;
        const maxCamW = (width - marginX * 2) * 0.54 * state.cameraScale;
        let camW = maxCamH * camRatio;
        let camH = maxCamH;
        if (camW > maxCamW) {
          camW = maxCamW;
          camH = camW / camRatio;
        }
        const camX = (width - camW) / 2;
        const camY = cameraZoneY + cameraZoneH * 0.52 - camH / 2;
        drawCameraWithLiveScreen(
          ctx,
          camX,
          camY,
          camW,
          camH,
          camera,
          state.colorwayId,
          photo,
          cameraBody,
          state,
          exif,
        );
      }

      if (state.showExifLine && exif.inlineParams) {
        ctx.save();
        ctx.font = `500 ${Math.max(11, shortSide * 0.0175).toFixed(1)}px ${FONT_MONO}`;
        ctx.fillStyle = ink.secondary;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(
          exif.inlineParams,
          width / 2,
          cameraZoneY + cameraZoneH * 0.92,
        );
        ctx.restore();
      }

      if (state.exifWidget !== "none") {
        drawExifWidget(
          ctx,
          state.exifWidget,
          width - marginX,
          isTop ? photoZoneY + photoZoneH - shortSide * 0.045 : titleY,
          width * 0.42,
          shortSide,
          exif,
          paletteColors,
          ink,
          "right",
        );
      }
    } else {
      // Landscape Mirror Layout: Left or Right Showcase column + Wide Main Photo
      const panelW = width * 0.34;
      const photoW = width - panelW - marginX * 2.5;
      const photoH = height - marginY * 2;
      const panelX = isTop ? marginX : width - marginX - panelW;
      const photoX = isTop ? panelX + panelW + marginX * 0.6 : marginX;

      drawMainPhoto(photoX, marginY, photoW, photoH, photoRadius, state.photoShadow);

      const centerX = panelX + panelW / 2;
      if (state.showCameraTitle) {
        drawAccentTitle(
          ctx,
          titleText,
          camera.accentToken,
          camera.accentTokenHex,
          centerX,
          height * 0.2,
          Math.max(16, shortSide * 0.038),
          "center",
          ink,
        );
      }

      drawMirrorSubtitle(centerX, height * 0.25, panelW);
      if (state.showCameraBody) {
        const maxCamW = panelW * 0.86 * state.cameraScale;
        const maxCamH = height * 0.38 * state.cameraScale;
        let camW = maxCamW;
        let camH = camW / camRatio;
        if (camH > maxCamH) {
          camH = maxCamH;
          camW = camH * camRatio;
        }
        drawCameraWithLiveScreen(
          ctx,
          centerX - camW / 2,
          height * 0.48 - camH / 2,
          camW,
          camH,
          camera,
          state.colorwayId,
          photo,
          cameraBody,
          state,
          exif,
        );
      }

      if (state.showExifLine && exif.inlineParams) {
        ctx.save();
        ctx.font = `500 ${Math.max(11, shortSide * 0.018).toFixed(1)}px ${FONT_MONO}`;
        ctx.fillStyle = ink.secondary;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(exif.inlineParams, centerX, height * 0.76);
        ctx.restore();
      }

      if (state.exifWidget !== "none") {
        drawExifWidget(
          ctx,
          state.exifWidget,
          centerX,
          height * 0.86,
          panelW * 0.9,
          shortSide,
          exif,
          paletteColors,
          ink,
          "center",
        );
      }
    }
    return;
  }

  if (state.templateId === "gallery_footnote") {
    // Matches Lumfolio _03 / _04: Generous Gallery Frame + Brand Left + Stacked 2-row EXIF Center + Mini Camera Right
    const marginX = shortSide * 0.056 * padScale;
    const marginTop = shortSide * 0.054 * padScale;
    const footerH = Math.max(height * 0.165, shortSide * 0.175);
    const photoW = width - marginX * 2;
    const photoH = height - marginTop - footerH - shortSide * 0.024;

    drawMainPhoto(marginX, marginTop, photoW, photoH, photoRadius, state.photoShadow);

    const footerTop = marginTop + photoH + shortSide * 0.02;
    const footerMidY = footerTop + footerH * 0.5;

    // Left: Bold Brand Wordmark + Model sublabel
    if (state.showCameraTitle) {
      const brandSize = Math.max(18, shortSide * 0.04);
      drawAccentTitle(
        ctx,
        state.customTitle.trim() || camera.brand,
        camera.accentToken,
        camera.accentTokenHex,
        marginX,
        footerMidY - brandSize * 0.22,
        brandSize,
        "left",
        ink,
      );
      ctx.save();
      ctx.font = `500 ${Math.max(10, shortSide * 0.015).toFixed(1)}px ${FONT_SANS}`;
      ctx.fillStyle = ink.muted;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(
        state.customSubtitle.trim() || camera.displayName,
        marginX,
        footerMidY + brandSize * 0.45,
      );
      ctx.restore();
    }

    // Center: 2-row stacked EXIF telemetry (44 mm / 4.5 f / 1/160 s / 100 ISO)
    if (state.showExifLine) {
      drawExifWidget(
        ctx,
        "param_stack",
        width * 0.52,
        footerMidY,
        photoW * 0.42,
        shortSide,
        exif,
        paletteColors,
        ink,
        "center",
      );
    }

    // Right: Miniature rear camera body with live LCD
    if (state.showCameraBody) {
      const maxCamH = footerH * 0.72 * state.cameraScale;
      const maxCamW = photoW * 0.24 * state.cameraScale;
      let camW = maxCamH * camRatio;
      let camH = maxCamH;
      if (camW > maxCamW) {
        camW = maxCamW;
        camH = camW / camRatio;
      }
      drawCameraWithLiveScreen(
        ctx,
        width - marginX - camW,
        footerMidY - camH / 2,
        camW,
        camH,
        camera,
        state.colorwayId,
        photo,
        cameraBody,
        state,
        exif,
      );
    }

    if (state.exifWidget !== "none" && state.exifWidget !== "param_stack") {
      drawExifWidget(
        ctx,
        state.exifWidget,
        width - marginX - shortSide * 0.025,
        marginTop + shortSide * 0.045,
        photoW * 0.4,
        shortSide,
        exif,
        paletteColors,
        ink,
        "right",
      );
    }
    return;
  }

  if (state.templateId === "side_profile") {
    // Asymmetric editorial sidebar + large photo
    const margin = shortSide * 0.055 * padScale;
    const sideW = Math.max(width * 0.28, shortSide * 0.34);
    const photoW = width - sideW - margin * 2.5;
    const photoH = height - margin * 2;

    drawMainPhoto(margin, margin, photoW, photoH, photoRadius, state.photoShadow);

    const sx = margin + photoW + margin * 0.65;
    const cx = sx + sideW / 2;

    // Hairline divider
    ctx.strokeStyle = ink.hairline;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(sx - margin * 0.32, margin);
    ctx.lineTo(sx - margin * 0.32, height - margin);
    ctx.stroke();

    if (state.showCameraTitle) {
      drawAccentTitle(
        ctx,
        titleText,
        camera.accentToken,
        camera.accentTokenHex,
        cx,
        margin + shortSide * 0.05,
        Math.max(15, shortSide * 0.03),
        "center",
        ink,
      );
      ctx.save();
      ctx.font = `500 ${Math.max(10, shortSide * 0.014).toFixed(1)}px ${FONT_SANS}`;
      ctx.fillStyle = ink.muted;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(subText, cx, margin + shortSide * 0.092);
      ctx.restore();
    }

    if (state.showCameraBody) {
      const maxCamW = sideW * 0.88 * state.cameraScale;
      const maxCamH = height * 0.34 * state.cameraScale;
      let camW = maxCamW;
      let camH = camW / camRatio;
      if (camH > maxCamH) {
        camH = maxCamH;
        camW = camH * camRatio;
      }
      drawCameraWithLiveScreen(
        ctx,
        cx - camW / 2,
        height * 0.47 - camH / 2,
        camW,
        camH,
        camera,
        state.colorwayId,
        photo,
        cameraBody,
        state,
        exif,
      );
    }

    if (state.showExifLine) {
      drawExifWidget(
        ctx,
        "param_stack",
        cx,
        height * 0.76,
        sideW * 0.96,
        shortSide * 0.92,
        exif,
        paletteColors,
        ink,
        "center",
      );
    }

    drawExifWidget(
      ctx,
      state.exifWidget !== "none" ? state.exifWidget : "color_palette",
      cx,
      height - margin - shortSide * 0.04,
      sideW * 0.9,
      shortSide,
      exif,
      paletteColors,
      ink,
      "center",
    );
    return;
  }

  if (state.templateId === "editorial_spread") {
    // Magazine spread: Left full-bleed photograph + right matte studio sheet
    const splitX = Math.round(width * 0.62);
    const rightW = width - splitX;
    const rightCenterX = splitX + rightW / 2;

    drawMainPhoto(0, 0, splitX, height, 0, 0);

    // Subtle book fold shadow
    const foldGrad = ctx.createLinearGradient(splitX - 16, 0, splitX + 18, 0);
    foldGrad.addColorStop(0, "rgba(0,0,0,0)");
    foldGrad.addColorStop(0.5, "rgba(0,0,0,0.16)");
    foldGrad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = foldGrad;
    ctx.fillRect(splitX - 16, 0, 34, height);

    if (state.showCameraTitle) {
      drawAccentTitle(
        ctx,
        titleText,
        camera.accentToken,
        camera.accentTokenHex,
        rightCenterX,
        height * 0.16,
        Math.max(16, shortSide * 0.032),
        "center",
        ink,
      );
    }

    if (state.showCameraBody) {
      const maxCamW = rightW * 0.76 * state.cameraScale;
      const maxCamH = height * 0.34 * state.cameraScale;
      let camW = maxCamW;
      let camH = camW / camRatio;
      if (camH > maxCamH) {
        camH = maxCamH;
        camW = camH * camRatio;
      }
      drawCameraWithLiveScreen(
        ctx,
        rightCenterX - camW / 2,
        height * 0.45 - camH / 2,
        camW,
        camH,
        camera,
        state.colorwayId,
        photo,
        cameraBody,
        state,
        exif,
      );
    }

    if ((state.showExifLine && exif.inlineParams) || state.customSubtitle.trim()) {
      ctx.save();
      ctx.font = `500 ${Math.max(11, shortSide * 0.016).toFixed(1)}px ${FONT_MONO}`;
      ctx.fillStyle = ink.secondary;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (state.showExifLine) ctx.fillText(exif.inlineParams, rightCenterX, height * 0.72, rightW * 0.9);
      if (subText) {
        ctx.font = `400 ${Math.max(10, shortSide * 0.014).toFixed(1)}px ${FONT_SANS}`;
        ctx.fillStyle = ink.muted;
        ctx.fillText(subText, rightCenterX, height * 0.775, rightW * 0.9);
      }
      ctx.restore();
    }

    drawExifWidget(
      ctx,
      state.exifWidget !== "none" ? state.exifWidget : "color_palette",
      rightCenterX,
      height * 0.87,
      rightW * 0.82,
      shortSide,
      exif,
      paletteColors,
      ink,
      "center",
    );
    return;
  }

  // Default / "daily_journal" (一日手记)
  const marginX = shortSide * 0.068 * padScale;
  const headerH = height * 0.125;
  const footerH = height * 0.22;
  const photoY = headerH + shortSide * 0.025;
  const photoH = height - photoY - footerH - shortSide * 0.03;

  // Top header: Editorial date left + camera brand right
  ctx.save();
  const dateSize = Math.max(16, shortSide * 0.032);
  ctx.font = `800 ${dateSize.toFixed(1)}px ${FONT_DISPLAY}`;
  ctx.fillStyle = ink.primary;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(`${exif.monthShort} ${exif.dayTwoDigit}`, marginX, headerH * 0.48);

  ctx.font = `500 ${Math.max(10, shortSide * 0.015).toFixed(1)}px ${FONT_MONO}`;
  ctx.fillStyle = ink.muted;
  ctx.fillText(
    `${exif.yearFourDigit}   ${exif.timeHm}`,
    marginX,
    headerH * 0.48 + dateSize * 0.72,
  );
  ctx.restore();

  if (state.showCameraTitle) {
    drawAccentTitle(
      ctx,
      titleText,
      camera.accentToken,
      camera.accentTokenHex,
      width - marginX,
      headerH * 0.52,
      Math.max(14, shortSide * 0.024),
      "right",
      ink,
    );
  }

  // Hairline rule under header
  ctx.strokeStyle = ink.hairline;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(marginX, headerH);
  ctx.lineTo(width - marginX, headerH);
  ctx.stroke();

  // Main photo
  drawMainPhoto(marginX, photoY, width - marginX * 2, photoH, photoRadius, state.photoShadow);

  // Bottom journal band: mini camera left + EXIF & color palette right
  const footY = photoY + photoH + shortSide * 0.03;
  const footMidY = footY + footerH * 0.44;
  let rightBlockLeft = marginX;

  if (state.showCameraBody) {
    const maxCamH = footerH * 0.72 * state.cameraScale;
    const maxCamW = (width - marginX * 2) * 0.34 * state.cameraScale;
    let camW = maxCamH * camRatio;
    let camH = maxCamH;
    if (camW > maxCamW) {
      camW = maxCamW;
      camH = camW / camRatio;
    }
    drawCameraWithLiveScreen(
      ctx,
      marginX,
      footMidY - camH / 2,
      camW,
      camH,
      camera,
      state.colorwayId,
      photo,
      cameraBody,
      state,
      exif,
    );
    rightBlockLeft = marginX + camW + shortSide * 0.038;
  }

  if ((state.showExifLine && exif.inlineParams) || state.customSubtitle.trim()) {
    ctx.save();
    ctx.font = `600 ${Math.max(11, shortSide * 0.017).toFixed(1)}px ${FONT_MONO}`;
    ctx.fillStyle = ink.primary;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const available = width - marginX - rightBlockLeft;
    if (state.showExifLine) ctx.fillText(exif.inlineParams, rightBlockLeft, footMidY - shortSide * 0.025, available);
    ctx.font = `400 ${Math.max(10, shortSide * 0.0145).toFixed(1)}px ${FONT_SANS}`;
    ctx.fillStyle = ink.muted;
    ctx.fillText(subText, rightBlockLeft, footMidY + shortSide * 0.008, available);
    ctx.restore();
  }

  drawExifWidget(
    ctx,
    state.exifWidget !== "none" ? state.exifWidget : "color_palette",
    rightBlockLeft,
    footMidY + shortSide * 0.048,
    width - marginX - rightBlockLeft,
    shortSide,
    exif,
    paletteColors,
    ink,
    "left",
  );
}
