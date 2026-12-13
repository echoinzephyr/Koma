import assert from "node:assert/strict";
import test from "node:test";
import { orientedAspectLabel, STUDIO_ASPECT_PRESETS } from "../src/lib/cameraStudioLayout.ts";
import { cameraMatches } from "../src/lib/studioCameraBody.ts";

test("aspect labels follow the canvas including legacy landscape presets", () => {
  assert.equal(orientedAspectLabel("4:3", "portrait"), "3:4");
  assert.equal(orientedAspectLabel("3:4", "landscape"), "4:3");
  assert.equal(orientedAspectLabel("16:9", "portrait"), "9:16");
});

test("camera search accepts Sony model symbols, spaces and EXIF codes", () => {
  const camera = {
    displayName: "SONY α7 V", brand: "SONY", series: "Alpha 7",
    exifAliases: ["ILCE-7M5", "A7M5"],
  };
  for (const q of ["a7v", "α7 V", "SONY A7", "ilce 7m5", "Alpha7"]) {
    assert.ok(cameraMatches(camera, q), q);
  }
  assert.equal(cameraMatches(camera, "α7R V"), false);
});

test("all aspect controls have labels in both orientations", () => {
  for (const preset of STUDIO_ASPECT_PRESETS) {
    for (const orientation of ["portrait", "landscape"])
      assert.ok(orientedAspectLabel(preset.id, orientation));
  }
});
