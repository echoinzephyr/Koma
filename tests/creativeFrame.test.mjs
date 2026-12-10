import assert from "node:assert/strict";
import test from "node:test";
import { layoutCreativeFrame } from "../src/lib/creativeFrame.ts";

test("native dimensions preserve every photo pixel under the frame", () => {
  const frame = layoutCreativeFrame(9504, 6336, "galleryWhite", "standard", Infinity);
  assert.equal(frame.photoW, 9504);
  assert.equal(frame.photoH, 6336);
  assert.ok(frame.totalW > frame.photoW && frame.totalH > frame.photoH);
});

test("export presets bound the finished frame in portrait and landscape", () => {
  for (const [width, height] of [[9600, 6400], [6400, 9600]]) {
    for (const edge of [2560, 4000]) {
      const frame = layoutCreativeFrame(width, height, "polaroid", "wide", edge);
      assert.equal(Math.max(frame.totalW, frame.totalH), edge);
      assert.ok(Math.abs(frame.photoW * height - frame.photoH * width) <= Math.max(width, height));
    }
  }
});
