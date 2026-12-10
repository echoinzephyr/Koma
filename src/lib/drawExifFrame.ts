import type { MediaAsset } from "../types/media";
import { layoutCreativeFrame, type FrameStyle, type FramePadding } from "./creativeFrame";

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

export function drawExifFrameCanvas(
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
    inset?: number;
    captionScale?: number;
    captionOffset?: number;
    referenceSize?: [number, number];
    previewLongEdge?: number;
  },
) {
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;
  const [referenceW, referenceH] = opts.referenceSize ?? [srcW, srcH];
  const dimensions = layoutCreativeFrame(referenceW, referenceH, opts.style, opts.padding, opts.maxLongEdge, opts.inset);
  const { photoW, photoH, shortSide, sidePad, topPad, bottomPad, totalW, totalH } = dimensions;

  const previewScale = Math.min(1, (opts.previewLongEdge ?? Infinity) / Math.max(totalW, totalH));
  canvas.width = Math.max(1, Math.round(totalW * previewScale));
  canvas.height = Math.max(1, Math.round(totalH * previewScale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(canvas.width / totalW, canvas.height / totalH);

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
  const footerMidY = footerTop + bottomPad * (0.5 + (opts.captionOffset ?? 0));
  const primarySize = Math.max(1, shortSide * 0.028 * (opts.captionScale ?? 1));
  const secondarySize = Math.max(1, shortSide * 0.02 * (opts.captionScale ?? 1));
  const monoFont = `"JetBrains Mono", "Cascadia Mono", Consolas, monospace`;
  const sansFont = `"Segoe UI Variable Text", "Inter", "Noto Sans SC", "Microsoft YaHei UI", sans-serif`;

  const primaryColor = isDark ? "#f4f4f0" : "#18181b";
  const secondaryColor = isDark
    ? "rgba(228,230,238,0.68)"
    : "rgba(39,39,42,0.62)";
  const accentColor = isDark ? "#fbbf24" : "#d97706";

  ctx.textBaseline = "middle";
  let textOverflow = false;
  const drawText = (text: string, x: number, y: number, maxWidth = photoW) => {
    const metrics = ctx.measureText(text);
    textOverflow ||= metrics.width > maxWidth
      || y - metrics.actualBoundingBoxAscent < footerTop
      || y + metrics.actualBoundingBoxDescent > totalH;
    ctx.fillText(text, x, y, maxWidth);
  };
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, footerTop, totalW, bottomPad);
  ctx.clip();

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
    drawText(line1, cx, footerMidY - offset);

    if (hasLine2) {
      ctx.fillStyle = secondaryColor;
      ctx.font = `500 ${secondarySize}px ${monoFont}`;
      drawText(line2, cx, footerMidY + (hasLine3 ? 0 : primarySize * 0.65));
    }
    if (hasLine3) {
      ctx.fillStyle = secondaryColor;
      ctx.font = `400 ${Math.round(secondarySize * 0.92)}px ${sansFont}`;
      drawText(line3, cx, footerMidY + primarySize * 0.98);
    }
  } else {
    // Left-right split Leica / Gallery exhibition footer
    const leftX = sidePad;
    const rightX = totalW - sidePad;
    const leftWidth = params || dateStr ? photoW * 0.53 : photoW;
    const rightWidth = photoW * 0.42;

    // Left block: Camera + Lens / Custom
    ctx.textAlign = "left";
    const leftTop = camera || custom || asset.stem;
    const leftSub = custom && camera ? custom : lens;

    ctx.fillStyle = primaryColor;
    ctx.font = `700 ${primarySize}px ${sansFont}`;
    drawText(
      leftTop,
      leftX,
      leftSub ? footerMidY - secondarySize * 0.65 : footerMidY,
      leftWidth,
    );

    if (leftSub) {
      ctx.fillStyle = secondaryColor;
      ctx.font = `400 ${secondarySize}px ${sansFont}`;
      drawText(leftSub, leftX, footerMidY + primarySize * 0.58, leftWidth);
    }

    // Right block: Exposure params + Date + Accent bar
    if (params || dateStr) {
      ctx.textAlign = "right";
      if (params) {
        ctx.fillStyle = primaryColor;
        ctx.font = `600 ${Math.round(primarySize * 0.88)}px ${monoFont}`;
        drawText(
          params,
          rightX,
          dateStr ? footerMidY - secondarySize * 0.62 : footerMidY,
          rightWidth,
        );
      }
      if (dateStr) {
        ctx.fillStyle = secondaryColor;
        ctx.font = `400 ${Math.round(secondarySize * 0.95)}px ${monoFont}`;
        drawText(
          dateStr,
          rightX,
          params ? footerMidY + primarySize * 0.58 : footerMidY,
          rightWidth,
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
  ctx.restore();
  return { width: totalW, height: totalH, textOverflow };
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

