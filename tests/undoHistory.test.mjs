import test from "node:test";
import assert from "node:assert/strict";
import {
  createUndoState,
  popRedo,
  popUndo,
  pushHistoryEntry,
} from "../src/store/undoHistory.ts";

test("undo and redo stack roundtrips entries and clears redo branch on new edits", () => {
  let state = createUndoState();
  state = pushHistoryEntry(state, {
    kind: "flag",
    label: "Pick",
    before: [{ id: "a1", flag: "none", rating: 0, colorLabel: "none", editRecipe: null }],
    after: [{ id: "a1", flag: "picked", rating: 0, colorLabel: "none", editRecipe: null }],
  });
  state = pushHistoryEntry(state, {
    kind: "rating",
    label: "Rate 5",
    before: [{ id: "a1", flag: "picked", rating: 0, colorLabel: "none", editRecipe: null }],
    after: [{ id: "a1", flag: "picked", rating: 5, colorLabel: "none", editRecipe: null }],
  });

  const u1 = popUndo(state);
  assert.equal(u1.entry?.label, "Rate 5");
  assert.equal(u1.nextState.past.length, 1);
  assert.equal(u1.nextState.future.length, 1);

  const r1 = popRedo(u1.nextState);
  assert.equal(r1.entry?.label, "Rate 5");
  assert.equal(r1.nextState.past.length, 2);
  assert.equal(r1.nextState.future.length, 0);

  // Pushing a new action after undo clears future branch
  const u2 = popUndo(r1.nextState);
  const branched = pushHistoryEntry(u2.nextState, {
    kind: "colorLabel",
    label: "Red",
    before: [{ id: "a1", flag: "picked", rating: 0, colorLabel: "none", editRecipe: null }],
    after: [{ id: "a1", flag: "picked", rating: 0, colorLabel: "red", editRecipe: null }],
  });
  assert.equal(branched.future.length, 0);
  assert.equal(branched.past.length, 2);
});
