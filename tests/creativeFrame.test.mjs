import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";

test("the studio, EXIF frames and inspection views only request finished previews", () => {
  for (const name of [
    "CreativeStudioModal",
    "CameraPhotoCalibratorModal",
    "ExifFrameModal",
    "NativePhoto",
  ]) {
    const file = fs.readFileSync(
      new URL("../src/components/" + name + ".tsx", import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(
      file,
      /getContext\(|toBlob\(|toDataURL\(|<canvas|prepareExifFrameSource|studioSaveExport/,
    );
  }
});
