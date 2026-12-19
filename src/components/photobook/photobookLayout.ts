import type {
  AlbumItemMeta,
  AlbumSummary,
  MediaAsset,
  PhotobookPaperTone,
  PhotobookStyle,
} from "../../types/media";

export interface PhotobookSpread {
  index: number;
  assets: MediaAsset[];
  isSequence: boolean;
  cutIndex: 0 | 1 | 2 | 3;
}

export interface ClothSwatch {
  id: string;
  zh: string;
  en: string;
  color: string | null;
}

export const CLOTH_SWATCHES: readonly ClothSwatch[] = [
  { id: "auto", zh: "自动取色", en: "Auto", color: null },
  { id: "chestnut", zh: "栗棕亚麻", en: "Chestnut", color: "#5c4738" },
  { id: "pine", zh: "深松青", en: "Pine", color: "#3b473e" },
  { id: "burgundy", zh: "酒红布面", en: "Burgundy", color: "#573335" },
  { id: "slate", zh: "石板蓝", en: "Slate", color: "#364352" },
  { id: "charcoal", zh: "炭黑织布", en: "Charcoal", color: "#2d302f" },
];

const ROMAN = [
  "I",
  "II",
  "III",
  "IV",
  "V",
  "VI",
  "VII",
  "VIII",
  "IX",
  "X",
  "XI",
  "XII",
];

export function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, "0");
}

export function romanChapter(index: number): string {
  return ROMAN[index] ?? pad2(index + 1);
}

/**
 * Returns the orientation-adjusted aspect ratio & portrait flag for a MediaAsset.
 */
export function getAssetOrientation(asset: MediaAsset): {
  isPortrait: boolean;
  aspectRatio: number;
} {
  let w = asset.exif?.width ?? 0;
  let h = asset.exif?.height ?? 0;
  const orient = asset.exif?.orientation ?? 1;
  if (orient >= 5 && orient <= 8) {
    const tmp = w;
    w = h;
    h = tmp;
  }
  if (w > 0 && h > 0) {
    return {
      isPortrait: h > w * 1.02,
      aspectRatio: w / h,
    };
  }
  return { isPortrait: false, aspectRatio: 1.5 };
}

/**
 * Parse ISO-ish capturedAt string (e.g. "2026-07-05T18:42:06" or "2026:07:05 18:42:06")
 * into structured date/time parts without timezone drift.
 */
export function parseCapturedParts(asset: MediaAsset): {
  year: string;
  month: string;
  day: string;
  dateDot: string;
  time: string;
  epochMs: number | null;
} {
  const raw = (asset.capturedAt || asset.dateGroup || "").trim();
  const match = raw.match(
    /(\d{4})[-:/](\d{1,2})[-:/](\d{1,2})(?:[T\s](\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?/,
  );
  if (match) {
    const year = match[1];
    const month = match[2].padStart(2, "0");
    const day = match[3].padStart(2, "0");
    const time = match[4] ?? "";
    const iso = `${year}-${month}-${day}T${time || "00:00:00"}`;
    const ts = Date.parse(iso);
    return {
      year,
      month,
      day,
      dateDot: `${year}.${month}.${day}`,
      time,
      epochMs: Number.isFinite(ts) ? ts : null,
    };
  }
  const dg = (asset.dateGroup || "").match(/(\d{4})-(\d{2})-(\d{2})/);
  if (dg) {
    return {
      year: dg[1],
      month: dg[2],
      day: dg[3],
      dateDot: `${dg[1]}.${dg[2]}.${dg[3]}`,
      time: "",
      epochMs: null,
    };
  }
  return {
    year: String(new Date().getFullYear()),
    month: "01",
    day: "01",
    dateDot: "",
    time: "",
    epochMs: null,
  };
}

/**
 * Detects whether a group of photos represents a rapid burst sequence
 * (at least 2 adjacent photos taken within 2.5 seconds on the same camera/folder).
 */
export function isBurstSequence(assets: MediaAsset[]): boolean {
  if (assets.length < 2) return false;
  let burstLinks = 0;
  for (let i = 1; i < assets.length; i++) {
    const prev = assets[i - 1];
    const curr = assets[i];
    const pTime = parseCapturedParts(prev).epochMs;
    const cTime = parseCapturedParts(curr).epochMs;
    if (pTime == null || cTime == null) continue;
    const delta = Math.abs(cTime - pTime);
    const sameCamera =
      !prev.exif?.cameraModel ||
      !curr.exif?.cameraModel ||
      prev.exif.cameraModel === curr.exif.cameraModel;
    if (sameCamera && delta <= 2500) {
      burstLinks += 1;
    }
  }
  return burstLinks >= 1;
}

/**
 * Clean, zero-fake EXIF line (never emits "0mm f/0.0 1/0s").
 */
export function formatPhotobookExif(asset: MediaAsset): string {
  const parts: string[] = [];
  const fl = asset.exif?.focalLength?.trim();
  if (fl && !/^0+(\.0+)?\s*mm$/i.test(fl)) {
    parts.push(fl);
  }
  const ap = asset.exif?.aperture?.trim();
  if (ap && !/^[fƒ]\/?0+(\.0+)?$/i.test(ap)) {
    parts.push(ap.replace(/^f\//i, "ƒ/"));
  }
  const sh = asset.exif?.shutterSpeed?.trim();
  if (sh && sh !== "0s" && sh !== "1/0s") {
    parts.push(sh);
  }
  if (asset.exif?.iso && asset.exif.iso > 0) {
    parts.push(`ISO ${asset.exif.iso}`);
  }
  if (parts.length > 0) {
    return parts.join("   ");
  }
  if (asset.exif?.width && asset.exif?.height) {
    return `${asset.exif.width} × ${asset.exif.height}`;
  }
  return asset.stem;
}

/**
 * Builds the short exposure/focal suffix for the bottom impression bar of Spread A.
 */
export function formatImpressionMeta(asset: MediaAsset): string {
  const captured = parseCapturedParts(asset);
  const items: string[] = [];
  if (captured.dateDot) items.push(captured.dateDot);
  if (captured.time) items.push(captured.time.slice(0, 8));
  const fl = asset.exif?.focalLength?.trim();
  if (fl && !/^0+(\.0+)?\s*mm$/i.test(fl)) {
    items.push(fl);
  } else if (asset.exif?.width && asset.exif?.height) {
    items.push(`${asset.exif.width}×${asset.exif.height}`);
  }
  return items.join("  /  ");
}

/**
 * Formats a plate caption underneath secondary inset photos.
 */
export function formatPlateCaption(
  asset: MediaAsset,
  positionInBook: number,
  meta: AlbumItemMeta | undefined,
  isSequence: boolean,
): string {
  const fig = `Fig. ${pad2(positionInBook + 1)}`;
  const custom = meta?.caption?.trim();
  if (custom) {
    return `${fig}   ${custom}`;
  }
  if (isSequence) {
    const t = parseCapturedParts(asset).time;
    if (t) return `${fig}   ${t}`;
  }
  const fl = asset.exif?.focalLength?.trim();
  const ap = asset.exif?.aperture?.trim();
  const shortExif = [
    fl && !/^0+(\.0+)?\s*mm$/i.test(fl) ? fl : "",
    ap && !/^[fƒ]\/?0+(\.0+)?$/i.test(ap) ? ap.replace(/^f\//i, "ƒ/") : "",
  ]
    .filter(Boolean)
    .join("  ");
  return shortExif ? `${fig}   ${shortExif}` : `${fig}   ${asset.stem}`;
}

export function parseChaptersMap(raw?: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string" && v.trim()) {
          clean[k] = v.trim();
        }
      }
      return clean;
    }
  } catch {
    // ignore malformed JSON
  }
  return {};
}

export function resolveSpreadHeading(params: {
  albumTitle: string;
  albumSubtitle: string;
  hero: MediaAsset;
  spreadIndex: number;
  chapters: Record<string, string>;
  isEn: boolean;
}): { eyebrow: string; title: string } {
  const { albumTitle, albumSubtitle, hero, spreadIndex, chapters, isEn } = params;
  const captured = parseCapturedParts(hero);
  const customChapter = chapters[String(spreadIndex)]?.trim();

  if (spreadIndex === 0) {
    const subClean = albumSubtitle.trim();
    const fallbackLabel =
      subClean ||
      hero.exif?.cameraModel?.trim() ||
      (isEn ? "OPTICAL ARCHIVE" : "拾帧归档");
    const eyebrow = `${fallbackLabel.toUpperCase()}   /   ${captured.year}`;
    return {
      eyebrow,
      title: albumTitle.trim() || (isEn ? "Untitled Album" : "未命名影集"),
    };
  }

  const eyebrow = `CHAPTER   ${romanChapter(spreadIndex)}`;
  if (customChapter) {
    return { eyebrow, title: customChapter };
  }
  const dateTitle = captured.dateDot
    ? `${captured.month}.${captured.day}`
    : `${isEn ? "Plate" : "选帧"} ${pad2(spreadIndex + 1)}`;
  return { eyebrow, title: dateTitle };
}

/**
 * Paginates real assets into spreads while placing the cover photo first
 * and respecting video filtering.
 */
export function paginatePhotobook(
  rawAssets: MediaAsset[],
  style: PhotobookStyle,
  coverFingerprint?: string | null,
  includeVideos = false,
): { ordered: MediaAsset[]; spreads: PhotobookSpread[] } {
  const usable = includeVideos
    ? rawAssets
    : rawAssets.filter((a) => a.kind !== "video");
  if (usable.length === 0) {
    return { ordered: [], spreads: [] };
  }

  let ordered = [...usable];
  if (coverFingerprint) {
    const idx = ordered.findIndex((a) => a.fingerprint === coverFingerprint);
    if (idx > 0) {
      const [cover] = ordered.splice(idx, 1);
      ordered = [cover, ...ordered];
    }
  }

  const spreads: PhotobookSpread[] = [];
  if (style === "annual") {
    const pattern: readonly number[] = [4, 2, 1, 5];
    let cursor = 0;
    while (cursor < ordered.length) {
      const cutIndex = (spreads.length % 4) as 0 | 1 | 2 | 3;
      const take = pattern[cutIndex];
      const slice = ordered.slice(cursor, cursor + take);
      spreads.push({
        index: spreads.length,
        assets: slice,
        isSequence: isBurstSequence(slice),
        cutIndex,
      });
      cursor += take;
    }
  } else {
    let cursor = 0;
    while (cursor < ordered.length) {
      const slice = ordered.slice(cursor, cursor + 3);
      spreads.push({
        index: spreads.length,
        assets: slice,
        isSequence: isBurstSequence(slice),
        cutIndex: (spreads.length % 4) as 0 | 1 | 2 | 3,
      });
      cursor += 3;
    }
  }

  return { ordered, spreads };
}

export function resolvePaperTone(
  pref: PhotobookPaperTone | string | undefined,
  appIsDark: boolean,
): "warm" | "bright" | "dark" {
  if (pref === "bright" || pref === "dark" || pref === "warm") {
    return pref;
  }
  if (pref === "follow") {
    return appIsDark ? "dark" : "warm";
  }
  return "warm";
}

export function normalizePhotobookStyle(
  raw?: string | null,
): PhotobookStyle {
  if (raw === "hardcover" || raw === "annual" || raw === "spread") {
    return raw;
  }
  return "spread";
}

export function normalizeCoverLayout(
  raw: number | undefined,
  itemCount: number,
): 1 | 2 | 4 {
  const desired = raw === 4 ? 4 : raw === 2 ? 2 : 1;
  if (desired <= itemCount) return desired;
  if (itemCount >= 2) return 2;
  return 1;
}

export function formatAlbumVolumeSubtitle(
  album: Pick<AlbumSummary, "subtitle" | "serialCode" | "itemCount">,
  isEn: boolean,
): string {
  const count = isEn ? `${album.itemCount} frames` : `${album.itemCount} 张`;
  return album.subtitle.trim()
    ? `${album.subtitle.trim()}   /   ${count}`
    : `${album.serialCode || "VOL"}   /   ${count}`;
}

/**
 * Extracts a calm, low-saturation linen cloth color from a cover image.
 * Safe against CORS/decode issues, falling back to warm chestnut linen.
 */
const clothColorCache = new Map<string, string>();

export function extractClothColorFromUrl(src: string): Promise<string> {
  const fallback = "#564538";
  if (!src) return Promise.resolve(fallback);
  const cached = clothColorCache.get(src);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(fallback);
          return;
        }
        ctx.drawImage(img, 0, 0, 16, 16);
        const data = ctx.getImageData(0, 0, 16, 16).data;
        const avg = [0, 0, 0];
        for (let i = 0; i < data.length; i += 4) {
          avg[0] += data[i] / 256;
          avg[1] += data[i + 1] / 256;
          avg[2] += data[i + 2] / 256;
        }
        const lo = Math.min(...avg);
        const hi = Math.max(...avg);
        const rgb = avg.map((v) =>
          Math.round(52 + (46 * (v - lo)) / Math.max(55, hi - lo)),
        );
        const color = `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]})`;
        clothColorCache.set(src, color);
        resolve(color);
      } catch {
        resolve(fallback);
      }
    };
    img.onerror = () => resolve(fallback);
    img.src = src;
  });
}
