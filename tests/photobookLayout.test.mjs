import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  formatPhotobookExif,
  getAssetOrientation,
  isBurstSequence,
  paginatePhotobook,
  resolvePaperTone,
  resolveSpreadHeading,
} from "../src/components/photobook/photobookLayout.ts";
import { buildMultiPagePdfFromJpegs } from "../src/components/photobook/photobookPdf.ts";

function fakeAsset(overrides = {}) {
  return {
    id: overrides.id ?? "a1",
    fingerprint: overrides.fingerprint ?? "fp1",
    stem: overrides.stem ?? "DSC01001",
    folder: "D:/Photos",
    kind: overrides.kind ?? "pairedRawJpg",
    rawSizeBytes: 20_000_000,
    jpgSizeBytes: 5_000_000,
    totalSizeBytes: 25_000_000,
    capturedAt: overrides.capturedAt ?? "2026-07-05T18:42:06",
    dateGroup: overrides.dateGroup ?? "2026-07-05",
    exif: {
      cameraModel: "ILCE-7M4",
      focalLength: "35mm",
      aperture: "f/2.8",
      shutterSpeed: "1/500s",
      iso: 200,
      width: 6000,
      height: 4000,
      orientation: 1,
      ...(overrides.exif ?? {}),
    },
    flag: "picked",
    rating: 0,
    exportedBefore: false,
    offline: false,
  };
}

test("paginatePhotobook places cover first, filters videos, and groups spread vs annual cuts", () => {
  const assets = [
    fakeAsset({ id: "1", fingerprint: "fp1", stem: "DSC0001" }),
    fakeAsset({ id: "2", fingerprint: "fp2", stem: "DSC0002" }),
    fakeAsset({ id: "3", fingerprint: "fp3", stem: "DSC0003" }),
    fakeAsset({ id: "4", fingerprint: "fp4", stem: "DSC0004" }),
    fakeAsset({ id: "5", fingerprint: "fp5", stem: "DSC0005" }),
    fakeAsset({ id: "v1", fingerprint: "fpv", stem: "C0001", kind: "video" }),
  ];

  const spreadRes = paginatePhotobook(assets, "spread", "fp4");
  assert.equal(spreadRes.ordered.length, 5);
  assert.equal(spreadRes.ordered[0].fingerprint, "fp4");
  assert.equal(spreadRes.spreads.length, 2);
  assert.equal(spreadRes.spreads[0].assets.length, 3);
  assert.equal(spreadRes.spreads[1].assets.length, 2);

  const annualRes = paginatePhotobook(assets, "annual", "fp4");
  assert.equal(annualRes.spreads.length, 2);
  assert.equal(annualRes.spreads[0].assets.length, 4);
  assert.equal(annualRes.spreads[0].cutIndex, 0);
  assert.equal(annualRes.spreads[1].assets.length, 1);
  assert.equal(annualRes.spreads[1].cutIndex, 1);
});

test("isBurstSequence detects rapid consecutive captures and ignores wide gaps", () => {
  const burst = [
    fakeAsset({ id: "1", capturedAt: "2026-07-05T18:42:06" }),
    fakeAsset({ id: "2", capturedAt: "2026-07-05T18:42:07" }),
  ];
  const spaced = [
    fakeAsset({ id: "1", capturedAt: "2026-07-05T18:42:06" }),
    fakeAsset({ id: "2", capturedAt: "2026-07-05T18:45:10" }),
  ];
  assert.equal(isBurstSequence(burst), true);
  assert.equal(isBurstSequence(spaced), false);
});

test("getAssetOrientation respects EXIF 90-degree rotation flags", () => {
  const landscape = fakeAsset({ exif: { width: 6000, height: 4000, orientation: 1 } });
  const rotatedPortrait = fakeAsset({ exif: { width: 6000, height: 4000, orientation: 6 } });
  assert.equal(getAssetOrientation(landscape).isPortrait, false);
  assert.equal(getAssetOrientation(rotatedPortrait).isPortrait, true);
});

test("formatPhotobookExif never emits zeroed placeholder EXIF and falls back cleanly", () => {
  const rich = fakeAsset();
  assert.match(formatPhotobookExif(rich), /35mm/);
  assert.match(formatPhotobookExif(rich), /ƒ\/2\.8/);

  const bare = fakeAsset({
    exif: {
      focalLength: "0mm",
      aperture: "f/0.0",
      shutterSpeed: "1/0s",
      iso: 0,
      width: 1920,
      height: 1080,
      orientation: 1,
    },
  });
  assert.equal(formatPhotobookExif(bare), "1920 × 1080");
});

test("resolveSpreadHeading uses real dates or custom chapters without raw filenames", () => {
  const hero = fakeAsset({ stem: "DSC09999", capturedAt: "2026-07-05T18:42:06" });
  const coverHead = resolveSpreadHeading({
    albumTitle: "海边午后",
    albumSubtitle: "青岛",
    hero,
    spreadIndex: 0,
    chapters: {},
    isEn: false,
  });
  assert.equal(coverHead.title, "海边午后");
  assert.match(coverHead.eyebrow, /青岛/);

  const ch2Default = resolveSpreadHeading({
    albumTitle: "海边午后",
    albumSubtitle: "青岛",
    hero,
    spreadIndex: 1,
    chapters: {},
    isEn: false,
  });
  assert.equal(ch2Default.title, "07.05");

  const ch2Custom = resolveSpreadHeading({
    albumTitle: "海边午后",
    albumSubtitle: "青岛",
    hero,
    spreadIndex: 1,
    chapters: { "1": "栈桥日落" },
    isEn: false,
  });
  assert.equal(ch2Custom.title, "栈桥日落");
});

test("resolvePaperTone follows darkroom when set to follow", () => {
  assert.equal(resolvePaperTone("follow", true), "dark");
  assert.equal(resolvePaperTone("follow", false), "warm");
  assert.equal(resolvePaperTone("bright", true), "bright");
});

test("buildMultiPagePdfFromJpegs emits structurally valid PDF 1.4 bytes", () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const pdf = buildMultiPagePdfFromJpegs([
    { width: 1800, height: 1200, jpegBytes: fakeJpeg },
    { width: 1800, height: 1160, jpegBytes: fakeJpeg },
  ]);
  const text = new TextDecoder("latin1").decode(pdf);
  assert.ok(text.startsWith("%PDF-1.4\n"));
  assert.ok(text.includes("/Count 2"));
  assert.ok(text.includes("/Filter /DCTDecode"));
  assert.ok(text.includes("xref\n"));
  assert.ok(text.trimEnd().endsWith("%%EOF"));
});

test("photobook UI source files contain zero forbidden U+00B7 middle dots", () => {
  const dir = path.resolve("src/components/photobook");
  for (const name of fs.readdirSync(dir)) {
    const content = fs.readFileSync(path.join(dir, name), "utf8");
    assert.equal(
      content.includes("\u00b7"),
      false,
      `${name} should not contain U+00B7 middle dot`,
    );
  }
});
