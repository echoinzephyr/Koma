import test from "node:test";
import assert from "node:assert/strict";
import { fileIndex, fileName, sourcePaths } from "../src/lib/galleryFiles.ts";

test("paired photos and video sidecars keep distinct paths, once per file", () => {
  const photo = {
    folder: "C:\\DCIM",
    rawPath: "C:\\DCIM\\DSC1.ARW",
    jpgPath: "C:\\DCIM\\DSC1.JPG",
  };
  const clip = {
    folder: "D:/海边",
    videoPath: "D:/海边/C001.MP4",
    sidecarXml: "D:/海边/C001M01.XML",
  };
  const index = fileIndex([photo, clip, photo]);
  assert.equal(index.conflicts.size, 0);
  assert.deepEqual([...index.paths].map(fileName), [
    "DSC1.ARW",
    "DSC1.JPG",
    "C001.MP4",
    "C001M01.XML",
  ]);
  assert.deepEqual([...index.folders.values()], [photo, clip]);
  assert.deepEqual(sourcePaths({ hifPath: "C:/DCIM/DSC2.HIF" }), [
    "C:/DCIM/DSC2.HIF",
  ]);
});

test("same filenames across folders are grouped in gallery order without assuming identical content", () => {
  const a = { folder: "a", jpgPath: "a/帧.JPG" };
  const b = { folder: "b", jpgPath: "b\\帧.jpg" };
  const c = { folder: "c", jpgPath: "c/帧.Jpg" };
  const raw = { folder: "a", rawPath: "a/帧.ARW" };
  const index = fileIndex([c, a, raw, b]);
  assert.deepEqual(index.conflicts.get("帧.jpg"), [c, a, b]);
  assert.equal(index.folders.get("a"), a);
  assert.equal(fileIndex([raw, b]).conflicts.size, 0);
  assert.equal(fileIndex([]).paths.size, 0);
});
