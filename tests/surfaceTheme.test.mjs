import test from "node:test";
import assert from "node:assert/strict";
import {
  SYSTEM_DARK_SURFACE,
  SYSTEM_LIGHT_SURFACE,
  isLightSurfaceTone,
  resolveEffectiveSurfaceTone,
} from "../src/lib/surfaceTheme.ts";

test("system surface tone resolves to paper in light mode and graphite in dark mode", () => {
  assert.equal(resolveEffectiveSurfaceTone("system", false), SYSTEM_LIGHT_SURFACE);
  assert.equal(resolveEffectiveSurfaceTone("system", true), SYSTEM_DARK_SURFACE);
  assert.equal(resolveEffectiveSurfaceTone("system", false), "paper");
  assert.equal(resolveEffectiveSurfaceTone("system", true), "graphite");
});

test("explicit surface tones ignore OS dark preference and fall back cleanly", () => {
  for (const tone of ["paper", "graphite", "studio", "midnight", "oled", "light"]) {
    assert.equal(resolveEffectiveSurfaceTone(tone, false), tone);
    assert.equal(resolveEffectiveSurfaceTone(tone, true), tone);
  }
  assert.equal(resolveEffectiveSurfaceTone("unknown", true), "paper");
  assert.equal(resolveEffectiveSurfaceTone(undefined, true), "paper");
});

test("isLightSurfaceTone accurately distinguishes light vs darkroom surfaces", () => {
  assert.equal(isLightSurfaceTone("paper"), true);
  assert.equal(isLightSurfaceTone("light"), true);
  assert.equal(isLightSurfaceTone("graphite"), false);
  assert.equal(isLightSurfaceTone("studio"), false);
  assert.equal(isLightSurfaceTone("midnight"), false);
  assert.equal(isLightSurfaceTone("oled"), false);
});
