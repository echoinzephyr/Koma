import type { AccentTheme, FocusPeakingColor } from "../types/media";

export interface AccentPreset {
  id: Exclude<AccentTheme, "system" | "custom">;
  name: string;
  sub: string;
  hex: string;
}

export const ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: "signal", name: "信号绿", sub: "光学档案", hex: "#B8D936" },
  { id: "amber", name: "琥珀橙", sub: "经典暗房暖金", hex: "#F59E0B" },
  { id: "lime", name: "青柠绿", sub: "Koma 标志荧光", hex: "#D5ED65" },
  { id: "sony", name: "索尼橙", sub: "Alpha 卡口橙红", hex: "#FF5A26" },
  { id: "nikon", name: "尼康黄", sub: "经典尼康黄标", hex: "#F5D83C" },
  { id: "cyan", name: "冰川青", sub: "监视器冷青", hex: "#38BDF8" },
  { id: "cobalt", name: "胶片蓝", sub: "暗房钴蓝", hex: "#3B82F6" },
  { id: "rose", name: "徕卡红", sub: "经典红标洋红", hex: "#F43F5E" },
  { id: "violet", name: "暮光紫", sub: "蓝调时刻紫", hex: "#A78BFA" },
  { id: "silver", name: "银盐灰", sub: "零色偏校色", hex: "#E2E8F0" },
] as const;

export interface FocusPeakingOption {
  id: FocusPeakingColor;
  name: string;
  hex: string;
  rgb01: [number, number, number];
}

export const FOCUS_PEAKING_OPTIONS: readonly FocusPeakingOption[] = [
  { id: "lime", name: "荧光绿", hex: "#D5ED65", rgb01: [0.835, 0.929, 0.396] },
  { id: "red", name: "徕卡红", hex: "#FF3B5C", rgb01: [1.0, 0.231, 0.361] },
  { id: "cyan", name: "监视青", hex: "#38BDF8", rgb01: [0.22, 0.741, 0.973] },
  { id: "yellow", name: "高亮黄", hex: "#FACC15", rgb01: [0.98, 0.8, 0.082] },
] as const;

export function getFocusPeakingOption(color?: FocusPeakingColor | string | null): FocusPeakingOption {
  return (
    FOCUS_PEAKING_OPTIONS.find((opt) => opt.id === color) ?? FOCUS_PEAKING_OPTIONS[0]
  );
}

export interface AccentPalette {
  baseHex: string;
  scale200: string;
  scale300: string;
  scale400: string;
  scale500: string;
  scale600: string;
  orange400: string;
  fg: "#09090b" | "#fafafa";
  fgMuted: string;
  isLight: boolean;
}

export function normalizeHexColor(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const expanded = cleaned
      .split("")
      .map((c) => c + c)
      .join("")
      .toUpperCase();
    return `#${expanded}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  return null;
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360;
  const sn = Math.max(0, Math.min(1, s));
  const ln = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

function hslHex(h: number, s: number, l: number): string {
  const [r, g, b] = hslToRgb(h, s, l);
  return rgbToHex(r, g, b);
}

function ensureMinLuminance(h: number, s: number, startL: number, minLum: number): string {
  let l = startL;
  let hex = hslHex(h, s, l);
  for (let i = 0; i < 14 && relativeLuminance(hex) < minLum && l < 0.95; i += 1) {
    l = Math.min(0.95, l + 0.035);
    hex = hslHex(h, s, l);
  }
  return hex;
}

/** WCAG 2.1 relative luminance in [0, 1]. */
export function relativeLuminance(hex: string): number {
  const norm = normalizeHexColor(hex) ?? "#F59E0B";
  const [r, g, b] = hexToRgb(norm).map((ch) => {
    const s = ch / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getContrastingForeground(hex: string): {
  fg: "#09090b" | "#fafafa";
  fgMuted: string;
  isLight: boolean;
} {
  const isLight = relativeLuminance(hex) > 0.32;
  return isLight
    ? { fg: "#09090b", fgMuted: "rgba(9, 9, 11, 0.76)", isLight: true }
    : { fg: "#fafafa", fgMuted: "rgba(250, 250, 250, 0.84)", isLight: false };
}

/**
 * Generates a full darkroom-safe 5-stop accent ramp + WCAG auto-contrast foreground
 * from any base HEX color.
 */
export function buildAccentPalette(rawHex: string): AccentPalette {
  const baseHex = normalizeHexColor(rawHex) ?? "#F59E0B";

  // Keep exact signature ramps for Amber & Lime for seamless continuity
  if (baseHex === "#F59E0B") {
    return {
      baseHex,
      scale200: "#FDE68A",
      scale300: "#FCD34D",
      scale400: "#FBBF24",
      scale500: "#F59E0B",
      scale600: "#D97706",
      orange400: "#FB923C",
      ...getContrastingForeground("#F59E0B"),
    };
  }
  if (baseHex === "#D5ED65") {
    return {
      baseHex,
      scale200: "#ECF7B5",
      scale300: "#DFF38A",
      scale400: "#D5ED65",
      scale500: "#C6E247",
      scale600: "#A8C727",
      orange400: "#D5ED65",
      ...getContrastingForeground("#C6E247"),
    };
  }

  const [r, g, b] = hexToRgb(baseHex);
  const [h, s, l] = rgbToHsl(r, g, b);

  // Guard ultra-dark custom colors so solid buttons never vanish on darkroom panels
  const l500 = Math.max(0.38, Math.min(0.88, l));
  const candidate500 = l === l500 ? baseHex : hslHex(h, s, l500);
  const scale500 = ensureMinLuminance(h, s, l500, 0.095);
  const [, , effL500] = rgbToHsl(...hexToRgb(scale500));
  const scale400 = ensureMinLuminance(
    h,
    Math.min(1, s * 1.03),
    Math.min(0.92, Math.max(effL500 + 0.08, 0.56)),
    0.16,
  );
  // Text on dark surfaces (--color-amber-300 / 200) must stay perceptually legible even for deep blues
  const scale300 = ensureMinLuminance(
    h,
    Math.min(0.95, s * 0.96),
    Math.max(0.68, Math.min(0.93, effL500 + 0.16)),
    0.4,
  );
  const scale200 = ensureMinLuminance(
    h,
    Math.min(0.92, s * 0.88),
    Math.max(0.82, Math.min(0.96, effL500 + 0.26)),
    0.58,
  );
  const scale600 = hslHex(h, Math.min(1, s * 1.04), Math.max(0.26, effL500 - 0.1));
  void candidate500;

  return {
    baseHex,
    scale200,
    scale300,
    scale400,
    scale500,
    scale600,
    orange400: scale400,
    ...getContrastingForeground(scale500),
  };
}

export function resolveAccentBaseHex(
  theme: AccentTheme | string,
  customHex?: string | null,
  systemHex?: string | null,
): string {
  if (theme === "custom") {
    return normalizeHexColor(customHex) ?? "#38BDF8";
  }
  if (theme === "system") {
    return normalizeHexColor(systemHex) ?? "#F59E0B";
  }
  const preset = ACCENT_PRESETS.find((p) => p.id === theme);
  return preset ? preset.hex : "#F59E0B";
}

export function applyAccentPaletteToDocument(
  theme: AccentTheme | string,
  customHex?: string | null,
  systemHex?: string | null,
): AccentPalette {
  const baseHex = resolveAccentBaseHex(theme, customHex, systemHex);
  const palette = buildAccentPalette(baseHex);
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.dataset.accent = theme;
    root.style.setProperty("--pv-accent", theme === "signal" ? baseHex : palette.scale500);
    root.style.setProperty("--color-amber-200", palette.scale200);
    root.style.setProperty("--color-amber-300", palette.scale300);
    root.style.setProperty("--color-amber-400", palette.scale400);
    root.style.setProperty("--color-amber-500", palette.scale500);
    root.style.setProperty("--color-amber-600", palette.scale600);
    root.style.setProperty("--color-orange-400", palette.orange400);
    root.style.setProperty("--pv-accent-fg", palette.fg);
    root.style.setProperty("--pv-accent-fg-muted", palette.fgMuted);
  }
  return palette;
}
