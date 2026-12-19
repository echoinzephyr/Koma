import type {
  AlbumItemMeta,
  MediaAsset,
  PhotobookStyle,
} from "../../types/media";
import { mediaUrl } from "../../types/media";
export { buildMultiPagePdfFromJpegs, type PdfPageInput } from "./photobookPdf";
import {
  formatImpressionMeta,
  formatPhotobookExif,
  formatPlateCaption,
  getAssetOrientation,
  pad2,
  parseCapturedParts,
  resolveSpreadHeading,
  type PhotobookSpread,
} from "./photobookLayout";

function loadImg(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function drawFittedImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  mode: "cover" | "contain",
  focalX = 50,
  focalY = 50,
) {
  const sw = img.naturalWidth;
  const sh = img.naturalHeight;
  if (sw <= 0 || sh <= 0) return;

  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();

  const imgRatio = sw / sh;
  const boxRatio = dw / dh;

  if (mode === "contain") {
    let rw = dw;
    let rh = dh;
    if (imgRatio > boxRatio) {
      rh = dw / imgRatio;
    } else {
      rw = dh * imgRatio;
    }
    const rx = dx + (dw - rw) / 2;
    const ry = dy + (dh - rh) / 2;
    ctx.drawImage(img, rx, ry, rw, rh);
  } else {
    let rw = dw;
    let rh = dh;
    if (imgRatio > boxRatio) {
      rw = dh * imgRatio;
    } else {
      rh = dw / imgRatio;
    }
    const rx = dx + (dw - rw) * (focalX / 100);
    const ry = dy + (dh - rh) * (focalY / 100);
    ctx.drawImage(img, rx, ry, rw, rh);
  }
  ctx.restore();
}

export interface RenderSpreadOptions {
  albumTitle: string;
  albumSubtitle: string;
  volumeIndex: number;
  spread: PhotobookSpread;
  orderedAll: MediaAsset[];
  itemMetas: Record<string, AlbumItemMeta>;
  chapters: Record<string, string>;
  style: PhotobookStyle;
  paperTone: "warm" | "bright" | "dark";
  isEn: boolean;
  width?: number;
  height?: number;
}

const PAPER_PALETTE = {
  warm: { bg: "#faf9f4", ink: "#191c1a", muted: "#5a5c54", rule: "#c7c6bc" },
  bright: { bg: "#fcfcf8", ink: "#161917", muted: "#585b53", rule: "#d2d1c8" },
  dark: { bg: "#1a1c1b", ink: "#eeede5", muted: "#9ea299", rule: "#343734" },
} as const;

/**
 * Renders a single Photobook spread (Style A Spread or Style C Annual) onto an offscreen
 * high-resolution Canvas suitable for PNG / JPG / PDF export.
 */
export async function renderSpreadToCanvas(
  opts: RenderSpreadOptions,
): Promise<HTMLCanvasElement> {
  const W = opts.width ?? 2200;
  const H = opts.height ?? 1420;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const pal = PAPER_PALETTE[opts.paperTone];

  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, W, H);

  const [hero, ...rest] = opts.spread.assets;
  if (!hero) return canvas;

  const imgs = await Promise.all(
    opts.spread.assets.map((a) => loadImg(mediaUrl("preview", a.id))),
  );

  const heading = resolveSpreadHeading({
    albumTitle: opts.albumTitle,
    albumSubtitle: opts.albumSubtitle,
    hero,
    spreadIndex: opts.spread.index,
    chapters: opts.chapters,
    isEn: opts.isEn,
  });

  if (opts.style === "annual") {
    // Annual magazine layout
    const padX = Math.round(W * 0.045);
    const padY = Math.round(H * 0.052);
    const headY = padY + 34;

    ctx.fillStyle = pal.ink;
    ctx.font = `italic bold ${Math.round(W * 0.024)}px "Times New Roman", Georgia, serif`;
    const mastBrand = (opts.albumSubtitle.trim() || "Koma").slice(0, 18);
    ctx.fillText(mastBrand, padX, headY);
    const bw = ctx.measureText(mastBrand).width;
    ctx.fillStyle = "#c94527";
    ctx.fillText(".", padX + bw + 2, headY);

    ctx.fillStyle = pal.muted;
    ctx.font = `${Math.round(W * 0.01)}px Consolas, monospace`;
    const cap = parseCapturedParts(hero);
    ctx.fillText(
      `PHOTOGRAPHIC ANNUAL   /   ${cap.year}`,
      padX + bw + 44,
      headY - 4,
    );
    const volText = `VOL. ${pad2(opts.volumeIndex)}`;
    ctx.fillText(volText, W - padX - ctx.measureText(volText).width, headY - 4);

    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(padX, headY + 18);
    ctx.lineTo(W - padX, headY + 18);
    ctx.stroke();

    const bodyTop = headY + 46;
    const footY = H - padY - 12;
    const bodyH = footY - 42 - bodyTop;
    const legendW = Math.round((W - padX * 2) * 0.19);
    const photoX = padX + legendW + 24;
    const photoW = W - padX - photoX;

    // Legend column
    ctx.fillStyle = pal.ink;
    ctx.font = `${Math.round(W * 0.08)}px "Times New Roman", Georgia, serif`;
    ctx.fillText(cap.month, padX, bodyTop + Math.round(W * 0.072));
    ctx.fillText(cap.day, padX, bodyTop + Math.round(W * 0.145));
    const dw = ctx.measureText(cap.day).width;
    ctx.fillStyle = "#c94527";
    ctx.fillText(".", padX + dw + 4, bodyTop + Math.round(W * 0.145));

    ctx.fillStyle = pal.ink;
    ctx.font = `600 ${Math.round(W * 0.02)}px "Noto Serif SC", "Microsoft YaHei", serif`;
    ctx.fillText(heading.title.slice(0, 14), padX, bodyTop + Math.round(W * 0.2));

    ctx.fillStyle = pal.muted;
    ctx.font = `${Math.round(W * 0.01)}px Consolas, monospace`;
    ctx.fillText(
      opts.spread.index === 0
        ? `${pad2(opts.orderedAll.length)} FRAMES`
        : heading.eyebrow,
      padX,
      bodyTop + Math.round(W * 0.228),
    );
    ctx.fillText(hero.stem, padX, bodyTop + bodyH - 26);
    if (cap.time) {
      ctx.fillText(cap.time.slice(0, 8), padX, bodyTop + bodyH - 4);
    }

    // Editorial photos
    const gap = 22;
    const heroMeta = opts.itemMetas[hero.fingerprint];
    if (rest.length === 0) {
      if (imgs[0]) {
        drawFittedImage(
          ctx,
          imgs[0],
          photoX,
          bodyTop,
          photoW,
          bodyH,
          heroMeta?.fitMode === "contain" ? "contain" : "cover",
          heroMeta?.focalX ?? 50,
          heroMeta?.focalY ?? 50,
        );
      }
    } else {
      const mainH = Math.round(bodyH * 0.66);
      const subH = bodyH - mainH - gap;
      if (imgs[0]) {
        drawFittedImage(
          ctx,
          imgs[0],
          photoX,
          bodyTop,
          photoW,
          mainH,
          heroMeta?.fitMode === "contain" ? "contain" : "cover",
          heroMeta?.focalX ?? 50,
          heroMeta?.focalY ?? 50,
        );
      }
      const subW = (photoW - gap * (rest.length - 1)) / rest.length;
      rest.forEach((asset, idx) => {
        const img = imgs[idx + 1];
        const m = opts.itemMetas[asset.fingerprint];
        if (img) {
          drawFittedImage(
            ctx,
            img,
            photoX + idx * (subW + gap),
            bodyTop + mainH + gap,
            subW,
            subH,
            m?.fitMode === "contain" ? "contain" : "cover",
            m?.focalX ?? 50,
            m?.focalY ?? 50,
          );
        }
      });
    }

    // Footer
    ctx.strokeStyle = pal.rule;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(padX, footY - 26);
    ctx.lineTo(W - padX, footY - 26);
    ctx.stroke();

    ctx.fillStyle = pal.muted;
    ctx.font = `${Math.round(W * 0.01)}px Consolas, monospace`;
    ctx.fillText(
      `${opts.isEn ? "Koma" : "拾帧"}   /   ${opts.albumTitle}`,
      padX,
      footY,
    );
    ctx.fillText(formatPhotobookExif(hero), padX + Math.round(W * 0.25), footY);
    const pg = pad2(opts.spread.index + 1);
    const pgW = ctx.measureText(pg).width;
    ctx.fillStyle = pal.ink;
    ctx.fillText(pg, W - padX - pgW, footY);
    ctx.fillStyle = "#bedf38";
    ctx.fillRect(W - padX - pgW, footY + 6, pgW, 5);

    return canvas;
  }

  // Spread A (open book spread)
  const halfW = W / 2;
  const heroMeta = opts.itemMetas[hero.fingerprint];
  const { isPortrait } = getAssetOrientation(hero);
  const heroFit =
    heroMeta?.fitMode === "contain" || heroMeta?.fitMode === "cover"
      ? heroMeta.fitMode
      : isPortrait
        ? "contain"
        : "cover";

  if (imgs[0]) {
    if (heroFit === "contain") {
      const mX = Math.round(halfW * 0.1);
      const mY = Math.round(H * 0.08);
      drawFittedImage(
        ctx,
        imgs[0],
        mX,
        mY,
        halfW - mX * 2,
        H - mY * 2,
        "contain",
      );
    } else {
      drawFittedImage(
        ctx,
        imgs[0],
        0,
        0,
        halfW,
        H,
        "cover",
        heroMeta?.focalX ?? 50,
        heroMeta?.focalY ?? 50,
      );
    }
  }

  // Subtle center gutter shadow
  const gutter = ctx.createLinearGradient(halfW - 46, 0, halfW + 46, 0);
  gutter.addColorStop(0, "rgba(0,0,0,0)");
  gutter.addColorStop(0.46, "rgba(0,0,0,0.16)");
  gutter.addColorStop(0.5, "rgba(0,0,0,0.22)");
  gutter.addColorStop(0.58, "rgba(0,0,0,0.06)");
  gutter.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = gutter;
  ctx.fillRect(halfW - 46, 0, 92, H);

  // Left folio label
  ctx.fillStyle = heroFit === "cover" ? "rgba(255,255,255,0.88)" : pal.muted;
  ctx.font = `${Math.round(W * 0.01)}px Consolas, monospace`;
  ctx.fillText(
    `${pad2(opts.spread.index * 2 + 1)}  —  ${hero.stem}`,
    Math.round(halfW * 0.06),
    H - Math.round(H * 0.045),
  );

  // Right page (recto)
  const rPadX = Math.round(halfW * 0.11);
  const rPadY = Math.round(H * 0.075);
  const rx = halfW + rPadX;
  const rw = halfW - rPadX * 2;

  ctx.fillStyle = pal.muted;
  ctx.font = `${Math.round(W * 0.01)}px Consolas, monospace`;
  ctx.fillText("KOMA", rx, rPadY + 18);
  const volLabel = `VOL. ${pad2(opts.volumeIndex)}`;
  ctx.fillText(volLabel, rx + rw - ctx.measureText(volLabel).width, rPadY + 18);

  // Eyebrow + big heading
  const titleBaseY = Math.round(H * 0.25);
  ctx.fillStyle = pal.muted;
  ctx.font = `${Math.round(W * 0.0095)}px Consolas, monospace`;
  ctx.fillText(heading.eyebrow, rx, titleBaseY - 46);

  ctx.fillStyle = pal.ink;
  const titleFontSize =
    heading.title.length > 10 ? Math.round(W * 0.028) : Math.round(W * 0.036);
  ctx.font = `600 ${titleFontSize}px "Noto Serif SC", "Times New Roman", serif`;
  ctx.fillText(heading.title, rx, titleBaseY);
  const tw = ctx.measureText(heading.title).width;
  ctx.fillStyle = "#c94527";
  ctx.fillText(".", rx + tw + 4, titleBaseY);

  if (opts.spread.isSequence) {
    ctx.fillStyle = pal.muted;
    ctx.font = `${Math.round(W * 0.0095)}px Consolas, monospace`;
    ctx.fillText(
      opts.isEn ? "BURST   /   SEQUENCE" : "连续摄影   /   SEQUENCE",
      rx,
      titleBaseY + 42,
    );
  }

  // Secondary inset plates or colophon
  const platesTop = titleBaseY + (opts.spread.isSequence ? 68 : 54);
  const platesH = Math.round(H * 0.36);
  if (rest.length > 0) {
    const gap = 26;
    const colW = (rw - gap * (rest.length - 1)) / rest.length;
    rest.forEach((asset, idx) => {
      const img = imgs[idx + 1];
      const meta = opts.itemMetas[asset.fingerprint];
      const x = rx + idx * (colW + gap);
      if (img) {
        drawFittedImage(
          ctx,
          img,
          x,
          platesTop,
          colW,
          platesH,
          meta?.fitMode === "contain" ? "contain" : "cover",
          meta?.focalX ?? 50,
          meta?.focalY ?? 50,
        );
      }
      ctx.fillStyle = pal.muted;
      ctx.font = `${Math.round(W * 0.009)}px Consolas, "Microsoft YaHei", monospace`;
      const posIdx = opts.orderedAll.findIndex((a) => a.id === asset.id);
      ctx.fillText(
        formatPlateCaption(
          asset,
          posIdx >= 0 ? posIdx : opts.spread.index * 3 + idx + 1,
          meta,
          opts.spread.isSequence,
        ).slice(0, 32),
        x,
        platesTop + platesH + 30,
      );
    });
  } else {
    ctx.fillStyle = pal.muted;
    ctx.font = `${Math.round(W * 0.011)}px Consolas, monospace`;
    ctx.fillText(formatPhotobookExif(hero), rx, platesTop + 36);
  }

  // Bottom impression bar
  const impY = H - rPadY;
  ctx.strokeStyle = pal.rule;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(rx, impY - 32);
  ctx.lineTo(rx + rw, impY - 32);
  ctx.stroke();

  ctx.fillStyle = pal.muted;
  ctx.font = `${Math.round(W * 0.0095)}px Consolas, monospace`;
  ctx.fillText(formatImpressionMeta(hero), rx, impY);

  const pageNum = pad2(opts.spread.index * 2 + 2);
  ctx.fillStyle = pal.ink;
  ctx.font = `italic ${Math.round(W * 0.013)}px "Times New Roman", serif`;
  ctx.fillText(pageNum, rx + rw - ctx.measureText(pageNum).width, impY);

  return canvas;
}

export interface RenderHardcoverOptions {
  albumTitle: string;
  albumSubtitle: string;
  volumeIndex: number;
  assets: MediaAsset[];
  coverLayout: 1 | 2 | 4;
  clothColor: string;
  itemMetas: Record<string, AlbumItemMeta>;
  width?: number;
  height?: number;
}

/**
 * Renders the cloth-bound hardcover front board (Style B) onto a crisp Canvas.
 */
export async function renderHardcoverToCanvas(
  opts: RenderHardcoverOptions,
): Promise<HTMLCanvasElement> {
  const W = opts.width ?? 2000;
  const H = opts.height ?? 1440;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = opts.clothColor || "#564538";
  ctx.fillRect(0, 0, W, H);

  // Subtle linen weave texture
  ctx.fillStyle = "rgba(255,255,255,0.035)";
  for (let y = 0; y < H; y += 6) {
    ctx.fillRect(0, y, W, 1);
  }
  ctx.fillStyle = "rgba(0,0,0,0.05)";
  for (let x = 0; x < W; x += 6) {
    ctx.fillRect(x, 0, 1, H);
  }

  // Spine binding crease on left edge
  const spineW = Math.round(W * 0.062);
  const crease = ctx.createLinearGradient(0, 0, spineW + 24, 0);
  crease.addColorStop(0, "rgba(0,0,0,0.28)");
  crease.addColorStop(0.65, "rgba(255,255,255,0.08)");
  crease.addColorStop(0.8, "rgba(0,0,0,0.25)");
  crease.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = crease;
  ctx.fillRect(0, 0, spineW + 24, H);

  const padL = spineW + Math.round(W * 0.06);
  const padR = Math.round(W * 0.06);
  const padT = Math.round(H * 0.065);
  const padB = Math.round(H * 0.075);
  const innerW = W - padL - padR;

  // Gold foil top row
  ctx.fillStyle = "#e6d8bd";
  ctx.font = `${Math.round(W * 0.014)}px Consolas, monospace`;
  const foil = `KOMA   /   NO. ${pad2(opts.volumeIndex)}`;
  ctx.fillText(foil, padL + innerW - ctx.measureText(foil).width, padT + 20);

  // Inset photo mosaic (1 / 2 / 4)
  const mosaicTop = padT + Math.round(H * 0.055);
  const mosaicH = Math.round(H * 0.64);
  const picked = opts.assets.slice(0, opts.coverLayout);
  const imgs = await Promise.all(
    picked.map((a) => loadImg(mediaUrl("preview", a.id))),
  );

  const gap = 14;
  if (opts.coverLayout === 1) {
    if (imgs[0]) {
      const m = opts.itemMetas[picked[0].fingerprint];
      drawFittedImage(
        ctx,
        imgs[0],
        padL,
        mosaicTop,
        innerW,
        mosaicH,
        "cover",
        m?.focalX ?? 50,
        m?.focalY ?? 50,
      );
    }
  } else if (opts.coverLayout === 2) {
    const cw = (innerW - gap) / 2;
    imgs.forEach((img, idx) => {
      if (!img) return;
      const m = opts.itemMetas[picked[idx].fingerprint];
      drawFittedImage(
        ctx,
        img,
        padL + idx * (cw + gap),
        mosaicTop,
        cw,
        mosaicH,
        "cover",
        m?.focalX ?? 50,
        m?.focalY ?? 50,
      );
    });
  } else {
    const cw = (innerW - gap) / 2;
    const ch = (mosaicH - gap) / 2;
    imgs.forEach((img, idx) => {
      if (!img) return;
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const m = opts.itemMetas[picked[idx].fingerprint];
      drawFittedImage(
        ctx,
        img,
        padL + col * (cw + gap),
        mosaicTop + row * (ch + gap),
        cw,
        ch,
        "cover",
        m?.focalX ?? 50,
        m?.focalY ?? 50,
      );
    });
  }

  // Embossed bottom title & metadata
  const botY = H - padB;
  ctx.fillStyle = "#efe5d1";
  ctx.font = `600 ${Math.round(W * 0.042)}px "Noto Serif SC", "Times New Roman", serif`;
  ctx.fillText(opts.albumTitle || "Koma", padL, botY);

  const first = opts.assets[0];
  const dateStr = first ? parseCapturedParts(first).dateDot : "";
  const subLine = [opts.albumSubtitle.trim().toUpperCase(), dateStr]
    .filter(Boolean)
    .join("   ");
  const countLine = `${pad2(opts.assets.length)}   PHOTOGRAPHS`;

  ctx.fillStyle = "rgba(239, 229, 209, 0.8)";
  ctx.font = `${Math.round(W * 0.013)}px Consolas, monospace`;
  if (subLine) {
    ctx.fillText(
      subLine,
      padL + innerW - ctx.measureText(subLine).width,
      botY - 34,
    );
  }
  ctx.fillText(
    countLine,
    padL + innerW - ctx.measureText(countLine).width,
    botY - 4,
  );

  return canvas;
}

export function canvasToBytes(
  canvas: HTMLCanvasElement,
  mime: "image/png" | "image/jpeg",
  quality = 0.93,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Canvas 图像编码失败"));
          return;
        }
        blob
          .arrayBuffer()
          .then((buf) => resolve(new Uint8Array(buf)))
          .catch(reject);
      },
      mime,
      quality,
    );
  });
}
