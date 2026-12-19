import test from "node:test";
import assert from "node:assert/strict";
import { initial, flags, snapshot, scopes, files, pages } from "./model.mjs";

test("3 selected and 18 picked stay independent, including the simulated file list", () => {
  const picked = Array.from({ length: 18 }, (_, i) => i);
  const selection = [0, 5, 12];
  const [primary, secondary] = scopes(selection, picked);
  assert.equal(primary.label, "导出选中 3 张");
  assert.equal(secondary.label, "导出入选 18 张");
  assert.deepEqual(primary.ids, selection);
  assert.deepEqual(secondary.ids, picked);
  assert.deepEqual(scopes([], picked), [secondary]);
  assert.equal(files(primary.ids, 1).length, 6);
  assert.equal(files(secondary.ids, 2).length, 18);
  assert.ok(files(secondary.ids, 0).every((name) => name.endsWith(".JPG")));
});

test("a saved album keeps its cover and order even after the directory changes", () => {
  const { drafts } = initial();
  let d = flags(drafts[1], [6, 2, 8], "pick");
  assert.deepEqual(flags(d, [2, 8], "pick"), d);
  const album = snapshot(d);
  d = flags(d, [6], "reject");
  d = flags(d, [2], "");
  assert.deepEqual(d.ids, [8]);
  assert.equal(d.cover, 8);
  assert.equal(album.cover, 6);
  assert.deepEqual(album.ids, [6, 2, 8]);
  assert.equal(drafts[0].ids.length, 6);
});
test("a photo is printed once across the entire book, including short final spreads", () => {
  for (let n = 0; n <= 12; n++) {
    const ids = Array.from({ length: n }, (_, i) => i);
    const draft = flags(initial().drafts[1], ids, "pick");
    for (const annual of [true, false]) {
      const printed = pages(draft, annual);
      assert.deepEqual(printed.flat(), ids);
      assert.ok(printed.every((row) => row.length > 0));
    }
  }
});
