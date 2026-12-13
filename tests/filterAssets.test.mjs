import test from "node:test";
import assert from "node:assert/strict";
import { selectFilteredAssets } from "../src/store/filterAssets.ts";

test("grid, loupe and frame index share one ordered snapshot until filters or assets change", () => {
  const assets = [
    { stem: "B", capturedAt: "2026-07-05", flag: "picked", rating: 5 },
    { stem: "A", capturedAt: "2026-07-04", flag: "none", rating: 0 },
  ];
  const state = {
    assets,
    formatFilter: "all",
    flagFilter: "all",
    colorLabelFilter: "all",
    minRating: 0,
    selectedDate: null,
    lensFilter: null,
    editedOnly: false,
    searchQuery: "",
    sortMode: "nameAsc",
  };
  const rows = selectFilteredAssets(state);
  assert.equal(rows[0], assets[1]);
  assert.equal(selectFilteredAssets({ ...state, activeAssetId: "B" }), rows);
  assert.deepEqual(selectFilteredAssets({ ...state, flagFilter: "picked" }), [
    assets[0],
  ]);
  assert.deepEqual(
    selectFilteredAssets({ ...state, sortMode: "timeDesc" }),
    assets,
  );
  assert.deepEqual(selectFilteredAssets({ ...state, assets: [assets[1]] }), [
    assets[1],
  ]);
});
