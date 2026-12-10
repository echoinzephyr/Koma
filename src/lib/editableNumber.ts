export interface ParseEditableNumberOptions {
  min: number;
  max: number;
  step?: number;
  displayScale?: number;
  decimals?: number;
}

export function inferDecimals(step: number, displayScale = 1): number {
  const scaled = Math.abs(step * displayScale);
  if (!Number.isFinite(scaled) || scaled <= 0) return 0;
  const s = scaled.toString();
  if (s.includes("e-")) {
    const exp = Number(s.split("e-")[1]);
    return Number.isFinite(exp) ? Math.min(6, exp) : 0;
  }
  const dot = s.indexOf(".");
  return dot === -1 ? 0 : Math.min(6, s.length - dot - 1);
}

/**
 * Parses a user-typed numeric string (tolerating unit suffixes like `%`, `px`, `EV`, `°`,
 * Chinese full-width digits/minus/dot, and whitespace), scales back from display units,
 * clamps to `[min, max]`, and rounds cleanly to avoid IEEE-754 float artifacts.
 * Returns `null` if the string does not contain a valid finite number.
 */
export function parseAndClampEditableNumber(
  raw: string,
  options: ParseEditableNumberOptions,
): number | null {
  const { min, max, step, displayScale = 1, decimals } = options;
  const normalized = raw
    .trim()
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[－—–]/g, "-")
    .replace(/＋/g, "+")
    .replace(/。|．/g, ".")
    .replace(/,/g, "")
    .replace(/(px|ev|%|％|°|度)$/i, "")
    .trim();

  if (!normalized || !/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(normalized)) {
    return null;
  }

  const parsedDisplay = Number(normalized);
  if (!Number.isFinite(parsedDisplay)) {
    return null;
  }

  const scale = displayScale > 0 ? displayScale : 1;
  let value = parsedDisplay / scale;
  value = Math.max(min, Math.min(max, value));

  const effectiveDecimals =
    decimals !== undefined
      ? decimals
      : step !== undefined
        ? inferDecimals(step, 1)
        : inferDecimals(1 / scale, 1);

  if (step !== undefined && step > 0 && effectiveDecimals === 0 && scale === 1) {
    value = Math.round(value / step) * step;
    value = Math.max(min, Math.min(max, value));
  }

  const storedDecimals = Math.max(
    effectiveDecimals,
    scale > 1 ? Math.ceil(Math.log10(scale)) + effectiveDecimals : effectiveDecimals,
  );
  const factor = Math.pow(10, Math.min(6, storedDecimals));
  const rounded = Math.round(value * factor) / factor;
  // Normalize -0 to 0
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function formatEditableNumber(
  value: number,
  options: {
    displayScale?: number;
    decimals?: number;
    suffix?: string;
    showSign?: boolean;
  } = {},
): string {
  const { displayScale = 1, decimals = 0, suffix = "", showSign = false } = options;
  const scaled = value * displayScale;
  const clean = Math.abs(scaled) < 1e-9 ? 0 : scaled;
  const fixed = clean.toFixed(decimals);
  const prefix = showSign && clean > 0 ? "+" : "";
  return `${prefix}${fixed}${suffix}`;
}
