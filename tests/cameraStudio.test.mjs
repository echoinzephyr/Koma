import assert from "node:assert/strict";
import test from "node:test";
import {
  computeCoverCropRect,
  computeQuadBounds,
  DEFAULT_STUDIO_STATE,
  deriveInkPalette,
  FALLBACK_CAMERA_CATALOG,
  fitStudioPhoto,
  formatStudioExifParts,
  orientedAspectLabel,
  panStudioPhoto,
  resolveCanvasDimensions,
  resolveStudioCamera,
  restoreStudioState,
  splitTitleAccent,
  STUDIO_TEMPLATES,
} from "../src/lib/cameraStudioLayout.ts";
import { getBundledCameraBody, loadStudioCameraBody } from "../src/lib/studioCameraBody.ts";

test("only an exact match or an explicit camera can render a body", () => {
  const [sony, lumix] = FALLBACK_CAMERA_CATALOG;
  const match = { matched: sony, confidence: "exact" };
  const resolve = (state, result) => resolveStudioCamera(state, result, FALLBACK_CAMERA_CATALOG);
  assert.equal(resolve(DEFAULT_STUDIO_STATE, match), sony);
  for (const confidence of ["fallback", "brand", "series"]) {
    assert.equal(resolve(DEFAULT_STUDIO_STATE, { ...match, confidence }), null);
  }
  const legacy = restoreStudioState(JSON.stringify({
    ...DEFAULT_STUDIO_STATE, cameraId: lumix.id, colorwayId: "silver",
  }));
  assert.equal(resolve(legacy, match), lumix);
  assert.equal(legacy.colorwayId, "silver");
  assert.equal(resolve(legacy, null), lumix);
  assert.equal(resolve({ ...legacy, cameraId: "removed" }, match), null);
  assert.throws(() => restoreStudioState("{}"));
});

test("studio leaves missing, invalid and filesystem dates blank", () => {
  for (const asset of [null, { dateGroup: "2026-12-12" }, { capturedAt: "2026-02-29" },
    { capturedAt: "2025-04-25T02:35:45", exif: { hasOriginalTime: false } }]) {
    const parts = formatStudioExifParts(asset);
    for (const field of ["dateIso", "dateSlash", "dateRetro", "monthShort", "dayTwoDigit", "yearFourDigit", "timeHm"]) {
      assert.equal(parts[field], "");
    }
  }
  const leap = formatStudioExifParts({ capturedAt: "2024-02-29" });
  assert.equal(leap.dateIso, "2024-02-29");
  assert.equal(leap.timeHm, "");
});

test("aspect labels follow the canvas including legacy landscape presets", () => {
  assert.equal(orientedAspectLabel("4:3", "portrait"), "3:4");
  assert.equal(orientedAspectLabel("3:4", "landscape"), "4:3");
  assert.equal(orientedAspectLabel("16:9", "portrait"), "9:16");
});

test("contain keeps the whole photo centered; panning follows flips and clamps at edges", () => {
  const box = { x: 10, y: 20, w: 600, h: 600 };
  assert.deepEqual(fitStudioPhoto(box, 4000, 6000), { x: 110, y: 20, w: 400, h: 600 });
  assert.deepEqual(panStudioPhoto(DEFAULT_STUDIO_STATE, box, 4000, 6000, 50, 75),
    { photoOffsetX: 0, photoOffsetY: -0.5 });
  assert.equal(panStudioPhoto({ ...DEFAULT_STUDIO_STATE, photoFlipV: true }, box,
    4000, 6000, 0, 750).photoOffsetY, 1);
  assert.equal(panStudioPhoto({ ...DEFAULT_STUDIO_STATE, photoFlipH: true }, box,
    6000, 4000, -750, 0).photoOffsetX, -1);
});

test("resolveCanvasDimensions respects portrait, landscape, and 1:1 presets", () => {
  const portrait = resolveCanvasDimensions("3:4", "portrait", 6000, 4000, 1600);
  assert.equal(portrait.height, 1600);
  assert.equal(portrait.width, 1200);

  const landscape = resolveCanvasDimensions("3:4", "landscape", 6000, 4000, 1600);
  assert.equal(landscape.width, 1600);
  assert.equal(landscape.height, 1200);

  const square = resolveCanvasDimensions("1:1", "portrait", 6000, 4000, 2048);
  assert.equal(square.width, 2048);
  assert.equal(square.height, 2048);
});

test("formatStudioExifParts never emits middle-dot U+00B7 separators", () => {
  const formatted = formatStudioExifParts({
    id: "a1",
    fingerprint: "fp",
    stem: "DSC01000",
    folder: "D:\\Photos",
    kind: "pairedRawJpg",
    rawSizeBytes: 0,
    jpgSizeBytes: 0,
    totalSizeBytes: 0,
    capturedAt: "2026-08-19 17:42:08",
    dateGroup: "2026-08-19",
    exif: {
      cameraModel: "LUMIX S5",
      lensModel: "LUMIX S 20-60mm F3.5-5.6",
      focalLength: "44mm",
      aperture: "f/4.5",
      shutterSpeed: "1/160",
      iso: 100,
      orientation: 1,
    },
    flag: "none",
    rating: 0,
    exportedBefore: false,
  });

  assert.equal(formatted.focalValue, "44");
  assert.equal(formatted.apertureValue, "4.5");
  assert.equal(formatted.shutterValue, "1/160");
  assert.equal(formatted.isoValue, "100");
  assert.equal(formatted.dateIso, "2026-08-19");
  assert.equal(formatted.timeHm, "17:42");
  assert.equal(formatted.inlineParams.includes("\u00B7"), false);
  assert.equal(formatted.dateSlash.includes("\u00B7"), false);
  assert.ok(formatted.inlineParams.includes("44mm"));
  assert.ok(formatted.inlineParams.includes("ISO 100"));
});

test("splitTitleAccent highlights Hasselblad X and Sony alpha tokens accurately", () => {
  const hasselblad = splitTitleAccent("HASSELBLAD 907X 50C", "X");
  assert.deepEqual(hasselblad, [
    { text: "HASSELBLAD 907", accent: false },
    { text: "X", accent: true },
    { text: " 50C", accent: false },
  ]);

  const plain = splitTitleAccent("LUMIX S5", null);
  assert.deepEqual(plain, [{ text: "LUMIX S5", accent: false }]);
});

test("deriveInkPalette adapts contrast automatically for light paper vs darkroom canvas", () => {
  const paper = deriveInkPalette("#F7F6F2");
  assert.equal(paper.lightSurface, true);

  const dark = deriveInkPalette("#141519");
  assert.equal(dark.lightSurface, false);
});

test("computeCoverCropRect and computeQuadBounds keep geometry bounded", () => {
  const crop = computeCoverCropRect(6000, 4000, 800, 800, 1.5, 0.5, -0.5);
  assert.ok(crop.sx >= 0 && crop.sy >= 0);
  assert.ok(crop.sx + crop.sw <= 6000.01);
  assert.ok(crop.sy + crop.sh <= 4000.01);

  const bounds = computeQuadBounds([
    [0.24, 0.44],
    [0.76, 0.44],
    [0.85, 0.86],
    [0.15, 0.86],
  ]);
  assert.ok(bounds.width > 0.6 && bounds.height > 0.4);
  assert.ok(STUDIO_TEMPLATES.length >= 6);
});

const a6700 = {
  id: "sony-a6700",
  aspectRatio: 1.78,
  screenQuad: [[0.1, 0.25], [0.65, 0.25], [0.65, 0.88], [0.1, 0.88]],
};

test("α6700 loads its bundled body directly and uses the calibrated LCD geometry", async () => {
  const bundled = getBundledCameraBody(a6700.id);
  const image = { naturalWidth: 1600, naturalHeight: 1051 };
  const body = await loadStudioCameraBody(
    a6700,
    () => assert.fail("A built-in body does not use the local photo API"),
    async (src) => {
      assert.equal(src, bundled.src);
      return image;
    },
  );
  assert.equal(body.kind, "bundled");
  assert.equal(body.image, image);
  assert.equal(body.aspectRatio, image.naturalWidth / image.naturalHeight);
  assert.deepEqual(body.screenQuad, bundled.screenQuad);
});

test("an α6700 override takes priority, with bundled and illustration fallbacks", async () => {
  const camera = { ...a6700, customImagePath: "override-sony-a6700.png" };
  const readPhoto = async (id) => {
    assert.equal(id, camera.id);
    return new Blob(["local camera photo"]);
  };
  const local = await loadStudioCameraBody(camera, readPhoto, async (src) => {
    assert.match(src, /^blob:/);
    return {};
  });
  assert.equal(local.kind, "local");
  assert.deepEqual(local.screenQuad, camera.screenQuad);

  const bundled = await loadStudioCameraBody(camera, readPhoto, async (src) => {
    if (src.startsWith("blob:")) throw new Error("Corrupt local file");
    return {};
  });
  assert.equal(bundled.kind, "bundled");
  assert.equal(await loadStudioCameraBody(camera, readPhoto, async () => {
    throw new Error("Image missing");
  }), null);
});
