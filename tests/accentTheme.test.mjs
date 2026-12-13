import test from "node:test";
import assert from "node:assert/strict";
import {
  ACCENT_PRESETS,
  buildAccentPalette,
  normalizeHexColor,
  relativeLuminance,
  resolveAccentBaseHex,
} from "../src/lib/accentTheme.ts";

test("normalizeHexColor handles 3-digit, 6-digit, bare, and invalid inputs", () => {
  assert.equal(normalizeHexColor("#38bdf8"), "#38BDF8");
  assert.equal(normalizeHexColor("ff5a26"), "#FF5A26");
  assert.equal(normalizeHexColor("#0af"), "#00AAFF");
  assert.equal(normalizeHexColor("  fff  "), "#FFFFFF");
  assert.equal(normalizeHexColor("not-a-color"), null);
  assert.equal(normalizeHexColor("#12345"), null);
});

test("all curated presets pick high-contrast foreground colors", () => {
  const expectedLight = new Set(["signal", "amber", "lime", "nikon", "cyan", "violet", "silver"]);
  for (const preset of ACCENT_PRESETS) {
    const palette = buildAccentPalette(preset.hex);
    const expectDarkText = expectedLight.has(preset.id);
    assert.equal(
      palette.fg,
      expectDarkText ? "#09090b" : "#fafafa",
      `preset ${preset.id} (${preset.hex}) expected ${expectDarkText ? "dark" : "light"} fg`,
    );
  }
});

test("ultra-dark custom accents stay readable on darkroom backgrounds", () => {
  const palette = buildAccentPalette("#0A1633");
  assert.equal(palette.fg, "#fafafa");
  // scale300 (used for text-amber-300 on dark cards) must be bright enough to read cleanly
  assert.ok(
    relativeLuminance(palette.scale300) > 0.35,
    `expected legible scale300, got ${palette.scale300}`,
  );
  // scale500 must not collapse to pitch black
  assert.ok(
    relativeLuminance(palette.scale500) > 0.08,
    `expected visible scale500, got ${palette.scale500}`,
  );
});

test("resolveAccentBaseHex resolves presets, custom, system, and fallbacks", () => {
  assert.equal(resolveAccentBaseHex("rose"), "#F43F5E");
  assert.equal(resolveAccentBaseHex("custom", "#12ab34"), "#12AB34");
  assert.equal(resolveAccentBaseHex("system", null, "#0078d4"), "#0078D4");
  assert.equal(resolveAccentBaseHex("system", null, null), "#F59E0B");
});
