import type { ColorLabel, EditRecipe, PickFlag } from "../types/media";

export interface AssetSnapshot {
  id: string;
  flag: PickFlag;
  rating: number;
  colorLabel: ColorLabel;
  editRecipe: EditRecipe | null;
}

export interface HistoryEntry {
  kind: "flag" | "rating" | "colorLabel" | "recipe";
  label: string;
  before: AssetSnapshot[];
  after: AssetSnapshot[];
}

export interface UndoState {
  past: HistoryEntry[];
  future: HistoryEntry[];
}

export const MAX_UNDO_HISTORY = 60;

export function createUndoState(): UndoState {
  return { past: [], future: [] };
}

export function pushHistoryEntry(state: UndoState, entry: HistoryEntry): UndoState {
  if (entry.before.length === 0) return state;
  const nextPast = [...state.past, entry];
  if (nextPast.length > MAX_UNDO_HISTORY) {
    nextPast.splice(0, nextPast.length - MAX_UNDO_HISTORY);
  }
  return {
    past: nextPast,
    future: [],
  };
}

export function popUndo(
  state: UndoState,
): { entry: HistoryEntry | null; nextState: UndoState } {
  if (state.past.length === 0) {
    return { entry: null, nextState: state };
  }
  const entry = state.past[state.past.length - 1];
  return {
    entry,
    nextState: {
      past: state.past.slice(0, -1),
      future: [entry, ...state.future].slice(0, MAX_UNDO_HISTORY),
    },
  };
}

export function popRedo(
  state: UndoState,
): { entry: HistoryEntry | null; nextState: UndoState } {
  if (state.future.length === 0) {
    return { entry: null, nextState: state };
  }
  const entry = state.future[0];
  return {
    entry,
    nextState: {
      past: [...state.past, entry].slice(-MAX_UNDO_HISTORY),
      future: state.future.slice(1),
    },
  };
}
