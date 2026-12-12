import assert from "node:assert/strict";
import test from "node:test";
import { orientedAspectLabel, STUDIO_ASPECT_PRESETS } from "../src/lib/cameraStudioLayout.ts";
import { getBundledCameraBody } from "../src/lib/studioCameraBody.ts";

test("aspect labels follow the canvas including legacy landscape presets", () => {
  assert.equal(orientedAspectLabel("4:3", "portrait"), "3:4");
  assert.equal(orientedAspectLabel("3:4", "landscape"), "4:3");
  assert.equal(orientedAspectLabel("16:9", "portrait"), "9:16");
});

test("the UI exposes attribution for the bundled photo", () => {
  const body = getBundledCameraBody("sony-a6700");
  assert.equal(body.author, "Tsungam");
  assert.equal(body.licenseUrl, "https://creativecommons.org/licenses/by-sa/4.0/");
  assert.match(body.sourceUrl, /wikimedia/);
  assert.equal(getBundledCameraBody("unknown"), undefined);
});

test("all aspect controls have labels in both orientations", () => {
  for (const preset of STUDIO_ASPECT_PRESETS) {
    for (const orientation of ["portrait", "landscape"])
      assert.ok(orientedAspectLabel(preset.id, orientation));
  }
});
