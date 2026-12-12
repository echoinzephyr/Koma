import type {
  CameraMatchResult,
  CameraModelSpec,
  MediaAsset,
  ScreenQuad,
  StudioAspectPreset,
  StudioCanvasState,
  StudioExifWidgetId,
  StudioOrientation,
  StudioTemplateId,
} from "../types/media";

export interface StudioTemplateMeta {
  id: StudioTemplateId;
  name: string;
  subtitle: string;
  defaultOrientation: StudioOrientation;
  defaultAspect: StudioAspectPreset;
}

export const STUDIO_TEMPLATES: StudioTemplateMeta[] = [
  {
    id: "mirror_top",
    name: "镜中景",
    subtitle: "机身实景屏幕居上 / 全幅作品承底",
    defaultOrientation: "portrait",
    defaultAspect: "3:4",
  },
  {
    id: "gallery_footnote",
    name: "光影注脚",
    subtitle: "画廊留白主图 / 品牌字标与双行参数",
    defaultOrientation: "landscape",
    defaultAspect: "4:3",
  },
  {
    id: "mirror_bottom",
    name: "倒置镜中景",
    subtitle: "大图视觉优先 / 机身与参数落款居中",
    defaultOrientation: "portrait",
    defaultAspect: "3:4",
  },
  {
    id: "side_profile",
    name: "侧影",
    subtitle: "非对称双栏编排 / 机身与参数侧边陈列",
    defaultOrientation: "landscape",
    defaultAspect: "16:9",
  },
  {
    id: "editorial_spread",
    name: "光的对页",
    subtitle: "画册对页构图 / 满幅影像与留白页眉",
    defaultOrientation: "landscape",
    defaultAspect: "4:3",
  },
  {
    id: "daily_journal",
    name: "一日手记",
    subtitle: "摄影手记卡片 / 日期印章与画面色卡",
    defaultOrientation: "portrait",
    defaultAspect: "4:5",
  },
];

export interface StudioWidgetMeta {
  id: StudioExifWidgetId;
  name: string;
  category: "all" | "time" | "params" | "palette";
  hint: string;
}

export const STUDIO_EXIF_WIDGETS: StudioWidgetMeta[] = [
  {
    id: "none",
    name: "无附加组件",
    category: "all",
    hint: "保持模板原生纯净排版",
  },
  {
    id: "time_big",
    name: "纯时间大字",
    category: "time",
    hint: "粗体拍摄时刻数字视觉焦点",
  },
  {
    id: "editorial_date",
    name: "居中编辑日期",
    category: "time",
    hint: "英文月份与日期画报式排版",
  },
  {
    id: "vertical_date",
    name: "竖排时间签",
    category: "time",
    hint: "侧边细线竖排年月日印记",
  },
  {
    id: "retro_stamp",
    name: "复古电子日期章",
    category: "time",
    hint: "胶片机背琥珀色数字日期章",
  },
  {
    id: "param_stack",
    name: "双行参数矩阵",
    category: "params",
    hint: "焦段 / 光圈 / 快门 / ISO 整齐对齐",
  },
  {
    id: "color_palette",
    name: "画面五色卡",
    category: "palette",
    hint: "自动提取画面 5 个主色调色块",
  },
];

export interface CanvasBgSwatch {
  id: string;
  name: string;
  hex: string;
}

export const CANVAS_BG_SWATCHES: CanvasBgSwatch[] = [
  { id: "paper-white", name: "画廊暖白", hex: "#F7F6F2" },
  { id: "pure-white", name: "纯白", hex: "#FFFFFF" },
  { id: "ivory-linen", name: "宣纸米白", hex: "#F0EAE0" },
  { id: "mist-gray", name: "雾灰纸面", hex: "#E6E4DF" },
  { id: "darkroom-ink", name: "暗房炭黑", hex: "#141519" },
  { id: "obsidian", name: "胶片纯黑", hex: "#0A0B0E" },
  { id: "slate-blue", name: "暗青灰", hex: "#1B222C" },
  { id: "espresso", name: "深棕暗调", hex: "#231D19" },
];

export const STUDIO_ASPECT_PRESETS: { id: StudioAspectPreset; label: string }[] =
  [
    { id: "3:4", label: "3:4" },
    { id: "4:5", label: "4:5" },
    { id: "2:3", label: "2:3" },
    { id: "1:1", label: "1:1" },
    { id: "16:9", label: "16:9" },
    { id: "auto", label: "自适应" },
  ];

export const DEFAULT_STUDIO_STATE: StudioCanvasState = {
  templateId: "mirror_top",
  orientation: "portrait",
  aspectPreset: "3:4",
  canvasBg: "#F7F6F2",
  paperGrain: 18,
  cameraId: "sony-a7m4",
  colorwayId: "black",
  cameraScale: 1,
  showCameraBody: true,
  showLcdHud: true,
  showLcdGlass: true,
  showCameraTitle: true,
  showExifLine: true,
  customTitle: "",
  customSubtitle: "",
  exifWidget: "none",
  photoRadius: 8,
  photoPadding: 1,
  photoShadow: 28,
  photoFlipH: false,
  photoFlipV: false,
  photoZoom: 1,
  photoOffsetX: 0,
  photoOffsetY: 0,
};

export function orientedAspectLabel(preset: StudioAspectPreset, orientation: StudioOrientation) {
  if (preset === "auto") return "自适应";
  const [a, b] = preset.split(":").map(Number);
  return (a > b) === (orientation === "landscape") ? preset : `${b}:${a}`;
}

// A suggestion is not evidence of what camera took the picture.
export function resolveStudioCamera(
  state: StudioCanvasState,
  match: CameraMatchResult | null,
  cameras: CameraModelSpec[],
) {
  if (state.manualCamera) return cameras.find(c => c.id === state.cameraId) ?? null;
  if (match?.confidence !== "exact") return null;
  return cameras.find(c => c.id === match.matched.id) ?? match.matched;
}

export function restoreStudioState(json: string): StudioCanvasState {
  const saved = JSON.parse(json) as Partial<StudioCanvasState>;
  if (!STUDIO_TEMPLATES.some(t => t.id === saved.templateId) || typeof saved.cameraId !== "string") {
    throw new Error("无法识别草稿");
  }
  // Legacy drafts only saved the camera ID. Preserve it on restore.
  return { ...DEFAULT_STUDIO_STATE, ...saved, manualCamera: Boolean(saved.cameraId) };
}

export interface StudioDimensions {
  width: number;
  height: number;
}

export function resolveCanvasDimensions(
  aspectPreset: StudioAspectPreset,
  orientation: StudioOrientation,
  photoW: number,
  photoH: number,
  longEdge = 1600,
): StudioDimensions {
  const safeLong = Math.max(480, Math.min(4800, Math.round(longEdge)));
  let ratioW = 3;
  let ratioH = 4;

  switch (aspectPreset) {
    case "3:4":
      ratioW = 3;
      ratioH = 4;
      break;
    case "4:5":
      ratioW = 4;
      ratioH = 5;
      break;
    case "2:3":
      ratioW = 2;
      ratioH = 3;
      break;
    case "1:1":
      return { width: safeLong, height: safeLong };
    case "4:3":
      ratioW = 4;
      ratioH = 3;
      break;
    case "16:9":
      ratioW = 16;
      ratioH = 9;
      break;
    case "auto": {
      const safeW = Math.max(1, photoW);
      const safeH = Math.max(1, photoH);
      if (orientation === "landscape") {
        const aspect = Math.max(1.08, Math.min(1.65, (safeW / safeH) * 0.92));
        ratioW = aspect;
        ratioH = 1;
      } else {
        const aspect = Math.max(0.62, Math.min(0.86, (safeW / safeH) * 0.72));
        ratioW = aspect;
        ratioH = 1;
      }
      break;
    }
  }

  if (aspectPreset !== "auto") {
    const big = Math.max(ratioW, ratioH);
    const small = Math.min(ratioW, ratioH);
    if (orientation === "landscape") {
      ratioW = big;
      ratioH = small;
    } else {
      ratioW = small;
      ratioH = big;
    }
  }

  if (ratioW >= ratioH) {
    return {
      width: safeLong,
      height: Math.max(320, Math.round((safeLong * ratioH) / ratioW)),
    };
  }
  return {
    width: Math.max(320, Math.round((safeLong * ratioW) / ratioH)),
    height: safeLong,
  };
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  return [247, 246, 242];
}

export function isLightColor(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum >= 0.54;
}

export interface StudioInkPalette {
  lightSurface: boolean;
  primary: string;
  secondary: string;
  muted: string;
  hairline: string;
  chipBg: string;
}

export function deriveInkPalette(bgHex: string): StudioInkPalette {
  const light = isLightColor(bgHex);
  if (light) {
    return {
      lightSurface: true,
      primary: "#18191D",
      secondary: "#525660",
      muted: "#848995",
      hairline: "rgba(24, 25, 29, 0.12)",
      chipBg: "rgba(24, 25, 29, 0.06)",
    };
  }
  return {
    lightSurface: false,
    primary: "#F4F5F8",
    secondary: "#B7BCC8",
    muted: "#7E8494",
    hairline: "rgba(255, 255, 255, 0.14)",
    chipBg: "rgba(255, 255, 255, 0.08)",
  };
}

export interface FormattedStudioExif {
  focalValue: string;
  focalUnit: string;
  apertureValue: string;
  apertureUnit: string;
  shutterValue: string;
  shutterUnit: string;
  isoValue: string;
  isoUnit: string;
  lensLine: string;
  /** Compact spaced telemetry string with zero middle-dots (U+00B7). */
  inlineParams: string;
  paramTokens: string[];
  dateIso: string;
  dateSlash: string;
  dateRetro: string;
  monthShort: string;
  dayTwoDigit: string;
  yearFourDigit: string;
  timeHm: string;
}

const MONTH_NAMES = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
];

export function formatStudioExifParts(
  asset: MediaAsset | null | undefined,
): FormattedStudioExif {
  const exif = asset?.exif;
  const rawFocal = (exif?.focalLength ?? "").trim();
  const focalNum = rawFocal.replace(/mm$/i, "").trim();
  const rawAp = (exif?.aperture ?? "").trim();
  const apNum = rawAp.replace(/^f\/?/i, "").trim();
  const rawShutter = (exif?.shutterSpeed ?? "").trim();
  const shutterNum = rawShutter.replace(/s$/i, "").trim();
  const isoStr = exif?.iso ? String(exif.iso) : "";

  const tokens: string[] = [];
  if (focalNum) tokens.push(`${focalNum}mm`);
  if (apNum) tokens.push(`f/${apNum}`);
  if (shutterNum) tokens.push(`${shutterNum}s`);
  if (isoStr) tokens.push(`ISO ${isoStr}`);

  const captured = exif?.hasOriginalTime === false ? "" : (asset?.capturedAt ?? "").trim();
  let year = "";
  let monthIdx = 0;
  let day = "";
  let timeHm = "";

  const dtMatch = captured.match(
    /^(\d{4})[-/:](\d{1,2})[-/:](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?)?$/,
  );
  if (dtMatch && Number(dtMatch[2]) >= 1 && Number(dtMatch[2]) <= 12 &&
      Number(dtMatch[3]) >= 1 && Number(dtMatch[3]) <= new Date(Date.UTC(+dtMatch[1], +dtMatch[2], 0)).getUTCDate()) {
    year = dtMatch[1];
    monthIdx = Math.max(0, Math.min(11, parseInt(dtMatch[2], 10) - 1));
    day = dtMatch[3].padStart(2, "0");
    if (dtMatch[4] && dtMatch[5] && +dtMatch[4] < 24 && +dtMatch[5] < 60) {
      timeHm = `${dtMatch[4].padStart(2, "0")}:${dtMatch[5]}`;
    }
  }

  const mm = String(monthIdx + 1).padStart(2, "0");
  const yy = year.slice(-2);

  return {
    focalValue: focalNum || "--",
    focalUnit: "mm",
    apertureValue: apNum || "--",
    apertureUnit: "f",
    shutterValue: shutterNum || "--",
    shutterUnit: "s",
    isoValue: isoStr || "--",
    isoUnit: "ISO",
    lensLine: (exif?.lensModel ?? "").trim(),
    inlineParams: tokens.join("   "),
    paramTokens: tokens,
    dateIso: year ? `${year}-${mm}-${day}` : "",
    dateSlash: year ? `${year} / ${mm} / ${day}` : "",
    dateRetro: year ? `'${yy} ${mm} ${day}` : "",
    monthShort: year ? MONTH_NAMES[monthIdx] : "",
    dayTwoDigit: day,
    yearFourDigit: year,
    timeHm,
  };
}

export interface TitleSegment {
  text: string;
  accent: boolean;
}

export function splitTitleAccent(
  displayName: string,
  accentToken?: string | null,
): TitleSegment[] {
  const clean = displayName.trim();
  if (!clean) return [];
  const token = accentToken?.trim();
  if (!token) return [{ text: clean, accent: false }];

  const idx = clean.indexOf(token);
  if (idx < 0) return [{ text: clean, accent: false }];

  const segments: TitleSegment[] = [];
  if (idx > 0) {
    segments.push({ text: clean.slice(0, idx), accent: false });
  }
  segments.push({ text: clean.slice(idx, idx + token.length), accent: true });
  if (idx + token.length < clean.length) {
    segments.push({ text: clean.slice(idx + token.length), accent: false });
  }
  return segments;
}

export interface CropRectPx {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export function computeCoverCropRect(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  zoom = 1,
  offsetX = 0,
  offsetY = 0,
): CropRectPx {
  const safeSrcW = Math.max(1, srcW);
  const safeSrcH = Math.max(1, srcH);
  const safeDstRatio = Math.max(0.05, dstW / Math.max(1, dstH));
  const srcRatio = safeSrcW / safeSrcH;
  const clampedZoom = Math.max(1, Math.min(3, zoom));

  let baseW = safeSrcW;
  let baseH = safeSrcH;
  if (srcRatio > safeDstRatio) {
    baseW = safeSrcH * safeDstRatio;
  } else {
    baseH = safeSrcW / safeDstRatio;
  }

  const sw = baseW / clampedZoom;
  const sh = baseH / clampedZoom;
  const maxShiftX = Math.max(0, (safeSrcW - sw) / 2);
  const maxShiftY = Math.max(0, (safeSrcH - sh) / 2);
  const clampedOx = Math.max(-1, Math.min(1, offsetX));
  const clampedOy = Math.max(-1, Math.min(1, offsetY));

  const sx = (safeSrcW - sw) / 2 + clampedOx * maxShiftX;
  const sy = (safeSrcH - sh) / 2 + clampedOy * maxShiftY;
  return { sx, sy, sw, sh };
}

export interface StudioPhotoBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function fitStudioPhoto(box: StudioPhotoBox, srcW: number, srcH: number): StudioPhotoBox {
  const scale = Math.min(box.w / srcW, box.h / srcH);
  const w = srcW * scale;
  const h = srcH * scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

// Convert canvas movement to the normalized source offsets used by the cropper.
export function panStudioPhoto(
  state: StudioCanvasState, box: StudioPhotoBox, srcW: number, srcH: number,
  dx: number, dy: number,
) {
  const { sw, sh } = computeCoverCropRect(srcW, srcH, box.w, box.h, state.photoZoom);
  const shift = (start: number, delta: number, extent: number, flip: boolean) =>
    extent <= 0.001 ? 0 : Math.max(-1, Math.min(1, start + (flip ? delta : -delta) / extent));
  return {
    photoOffsetX: shift(state.photoOffsetX, dx, (srcW - sw) * box.w / (2 * sw), state.photoFlipH),
    photoOffsetY: shift(state.photoOffsetY, dy, (srcH - sh) * box.h / (2 * sh), state.photoFlipV),
  };
}

export function computeQuadBounds(quad: ScreenQuad): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of quad) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(0.001, maxX - minX),
    height: Math.max(0.001, maxY - minY),
  };
}

export const FALLBACK_CAMERA_CATALOG: CameraModelSpec[] = [
  {
    id: "sony-a7m4",
    brand: "SONY",
    series: "Alpha 7",
    displayName: "SONY α7 IV",
    accentToken: "α",
    accentTokenHex: "#E85D2A",
    exifAliases: ["ILCE-7M4", "A7M4", "A7 IV"],
    bodyStyle: "evf_slr",
    colorways: [
      {
        id: "black",
        name: "曜石黑",
        bodyHex: "#1E2025",
        topPlateHex: "#272A30",
        gripHex: "#15161A",
        accentHex: "#E85D2A",
      },
    ],
    aspectRatio: 1.48,
    screenQuad: [
      [0.14, 0.34],
      [0.71, 0.34],
      [0.71, 0.87],
      [0.14, 0.87],
    ],
    isCustom: false,
  },
  {
    id: "lumix-s5",
    brand: "LUMIX",
    series: "S Series",
    displayName: "LUMIX S5",
    accentToken: "S",
    accentTokenHex: "#D94032",
    exifAliases: ["DC-S5", "LUMIX S5"],
    bodyStyle: "evf_slr",
    colorways: [
      {
        id: "black",
        name: "曜石黑",
        bodyHex: "#1D1E22",
        topPlateHex: "#25272C",
        gripHex: "#141518",
        accentHex: "#D94032",
      },
    ],
    aspectRatio: 1.46,
    screenQuad: [
      [0.14, 0.34],
      [0.71, 0.34],
      [0.71, 0.87],
      [0.14, 0.87],
    ],
    isCustom: false,
  },
  {
    id: "hasselblad-907x-50c",
    brand: "HASSELBLAD",
    series: "907X",
    displayName: "HASSELBLAD 907X 50C",
    accentToken: "X",
    accentTokenHex: "#FF5A26",
    exifAliases: ["907X", "CFV 50C", "907X & CFV 50C"],
    bodyStyle: "waist_level",
    colorways: [
      {
        id: "chrome-black",
        name: "银边黑荔枝纹",
        bodyHex: "#1B1C20",
        topPlateHex: "#D4D7DC",
        gripHex: "#131417",
        accentHex: "#FF5A26",
      },
    ],
    aspectRatio: 1.24,
    screenQuad: [
      [0.24, 0.44],
      [0.76, 0.44],
      [0.85, 0.86],
      [0.15, 0.86],
    ],
    isCustom: false,
  },
];
