import test from "node:test";
import assert from "node:assert/strict";
import {
  selectedAssets,
  previewPhoto,
  selectionSummary,
} from "../src/lib/gallerySelection.ts";

const base = {
  kind: "jpgOnly",
  exif: { cameraModel: "ILCE-6700", lensModel: "35mm" },
  totalSizeBytes: 100,
  capturedAt: "2026-12-05T10:30:00",
};
const a = { ...base, id: "a", rating: 4, flag: "picked" };
const b = {
  ...base, id: "b", flag: "rejected", editRecipe: { exposure: 1 },
  capturedAt: "2026-12-05T09:00:00",
};
const video = { id: "v", kind: "video", exif: {}, totalSizeBytes: 950 };

test("audit follows selection order and ignores missing assets", () => {
  const assets = [a, b, video];
  assert.deepEqual(selectedAssets(assets, ["b", "gone", "a"]), [b, a]);
  assert.deepEqual(selectedAssets(assets, ["gone"]), []);
  assert.deepEqual(selectedAssets(assets, ["v"]), [video]);
  assert.deepEqual(selectedAssets(assets, []), []);
});

test("adjustment previews the active selected photo or the last selected still", () => {
  assert.equal(previewPhoto([a, b, video], "a"), a);
  assert.equal(previewPhoto([a, b, video], "v"), b);
  assert.equal(previewPhoto([b, a], "gone"), a);
  assert.equal(previewPhoto([video], "v"), undefined);
});

test("summary counts selected assets once and uses the dated range", () => {
  assert.deepEqual(selectionSummary([a, video, b]), {
    videos: 1, photos: 2, bytes: 1150,
    picked: 1, rejected: 1, rated: 1, edited: 1,
    start: b.capturedAt, end: a.capturedAt,
    cameras: new Set(["ILCE-6700"]), lenses: new Set(["35mm"]),
  });
});
