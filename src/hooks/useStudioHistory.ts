import { useCallback, useEffect, useRef, useState } from "react";
import type { StudioCanvasState } from "../types/media";
import { DEFAULT_STUDIO_STATE } from "../lib/cameraStudioLayout";

interface History {
  past: StudioCanvasState[];
  current: StudioCanvasState;
  future: StudioCanvasState[];
  group?: object;
}

function initial(current: StudioCanvasState): History {
  return { past: [], current, future: [] };
}

export function useStudioHistory(enabled: boolean) {
  const [history, setHistory] = useState(() => initial(DEFAULT_STUDIO_STATE));
  const gesture = useRef<object | undefined>(undefined);
  const reset = useCallback((value: StudioCanvasState) => {
    gesture.current = undefined;
    setHistory(initial(value));
  }, []);
  const update = useCallback((patch: Partial<StudioCanvasState>) => {
    const group = gesture.current;
    setHistory((h) => {
      const current = { ...h.current, ...(patch.cameraId ? { manualCamera: true } : {}), ...patch };
      const past = group && group === h.group ? h.past : [...h.past.slice(-99), h.current];
      return { past, current, future: [], group };
    });
  }, []);
  const undo = useCallback(
    () =>
      setHistory((h) =>
        h.past.length
          ? {
              past: h.past.slice(0, -1),
              current: h.past[h.past.length - 1],
              future: [h.current, ...h.future],
            }
          : h,
      ),
    [],
  );
  const redo = useCallback(
    () =>
      setHistory((h) =>
        h.future.length
          ? {
              past: [...h.past, h.current],
              current: h.future[0],
              future: h.future.slice(1),
            }
          : h,
      ),
    [],
  );

  useEffect(() => {
    if (!enabled) return;
    const keydown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.code !== "KeyZ") return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("input:not([type=range]), textarea, [contenteditable=true]")
      )
        return;
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    };
    const begin = (event: PointerEvent) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.matches("canvas, input[type=range]")
      ) {
        gesture.current = {};
      }
    };
    const end = () => {
      gesture.current = undefined;
    };
    window.addEventListener("keydown", keydown);
    window.addEventListener("pointerdown", begin, true);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
    return () => {
      end();
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("pointerdown", begin, true);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
    };
  }, [enabled, undo, redo]);

  return {
    studio: history.current,
    update,
    reset,
    undo,
    redo,
    canUndo: !!history.past.length,
    canRedo: !!history.future.length,
  };
}
