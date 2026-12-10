import test from "node:test";
import assert from "node:assert/strict";
import { computeBurstGroups } from "../src/components/grid/burstGrouping.ts";

function makeAsset(id, capturedAt, cameraModel = "ILCE-7M4", kind = "pairedRawJpg") {
  return {
    id,
    fingerprint: `fp_${id}`,
    stem: id,
    folder: "E:/DCIM",
    kind,
    rawSizeBytes: 1000,
    jpgSizeBytes: 500,
    totalSizeBytes: 1500,
    capturedAt,
    dateGroup: capturedAt.slice(0, 10),
    exif: { cameraModel, orientation: 1 },
    flag: "none",
    rating: 0,
    exportedBefore: false,
  };
}

test("computeBurstGroups stacks rapid consecutive photos from the same camera", () => {
  const assets = [
    makeAsset("a1", "2026-12-06T10:00:00.000"),
    makeAsset("a2", "2026-12-06T10:00:00.400"),
    makeAsset("a3", "2026-12-06T10:00:01.100"),
    makeAsset("a4", "2026-12-06T10:00:08.000"),
    makeAsset("v1", "2026-12-06T10:00:08.300", "ILCE-7M4", "video"),
  ];
  const groups = computeBurstGroups(assets, 1500);
  assert.equal(groups.size, 1);
  const first = groups.get("a1");
  assert.deepEqual(first?.memberIds, ["a1", "a2", "a3"]);
  assert.equal(first?.count, 3);
});
