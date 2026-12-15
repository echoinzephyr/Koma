import type { SurfaceTone } from "../types/media";

export type ResolvedSurfaceTone = Exclude<SurfaceTone, "system">;

export const SYSTEM_LIGHT_SURFACE: ResolvedSurfaceTone = "paper";
export const SYSTEM_DARK_SURFACE: ResolvedSurfaceTone = "graphite";

const KNOWN_EXPLICIT_SURFACES = new Set<string>([
  "paper",
  "graphite",
  "studio",
  "midnight",
  "oled",
  "light",
]);

export function detectBrowserPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolveEffectiveSurfaceTone(
  tone: SurfaceTone | string | undefined | null,
  systemPrefersDark: boolean,
): ResolvedSurfaceTone {
  if (tone === "system") {
    return systemPrefersDark ? SYSTEM_DARK_SURFACE : SYSTEM_LIGHT_SURFACE;
  }
  if (typeof tone === "string" && KNOWN_EXPLICIT_SURFACES.has(tone)) {
    return tone as ResolvedSurfaceTone;
  }
  return SYSTEM_LIGHT_SURFACE;
}

export function isLightSurfaceTone(tone: ResolvedSurfaceTone): boolean {
  return tone === "paper" || tone === "light";
}

export function applySurfaceToneToDocument(
  tone: SurfaceTone | string | undefined | null,
  systemPrefersDark: boolean,
): ResolvedSurfaceTone {
  const resolved = resolveEffectiveSurfaceTone(tone, systemPrefersDark);
  if (typeof document !== "undefined") {
    document.documentElement.dataset.surface = resolved;
    document.documentElement.dataset.surfaceMode =
      tone === "system" ? "system" : resolved;
  }
  return resolved;
}
