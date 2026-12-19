import { useEffect } from "react";
import { usePhotoStore } from "../store/usePhotoStore";

/**
 * Global photographer keyboard engine (capture phase + physical `e.code` support).
 * Works reliably on Windows even when Chinese IME is active or focus is on buttons/sliders.
 */
export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target) {
        const isTextInput =
          (target.tagName === "INPUT" &&
            !["range", "checkbox", "radio", "button"].includes(
              (target as HTMLInputElement).type
            )) ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable;
        if (isTextInput) {
          return;
        }
      }

      const st = usePhotoStore.getState();
      const code = e.code;

      // The gallery popover handles Escape before the underlying selection.
      if (e.key === "Escape" && document.getElementById("oa-tools-panel")) return;

      // Close modals / exit loupe / clear selection on Escape
      if (e.key === "Escape" || code === "Escape") {
        if (st.shortcutsModalOpen) {
          e.preventDefault();
          st.setShortcutsModalOpen(false);
          return;
        }
        if (st.settingsModalOpen) {
          e.preventDefault();
          st.setSettingsModalOpen(false);
          return;
        }
        if (st.exportModalOpen) {
          e.preventDefault();
          st.setExportModalOpen(false);
          return;
        }
        if (st.ejectBusyState) {
          e.preventDefault();
          st.dismissEjectBusy();
          return;
        }
        if (st.frameModalOpen) {
          e.preventDefault();
          st.closeExifFrame();
          return;
        }
        if (st.creativeStudioOpen) {
          e.preventDefault();
          st.closeCreativeStudio();
          return;
        }
        if (st.viewMode === "photobook") {
          // Let PhotobookView handle Escape first (fullscreen / popovers / hardcover close)
          return;
        }
        if (st.viewMode !== "grid") {
          e.preventDefault();
          st.setViewMode("grid");
          return;
        }
        if (document.getElementById("gallery-actions")) return;
        if (st.galleryPanel !== "bar") {
          e.preventDefault();
          st.toggleGalleryPanel("bar");
          return;
        }
        if (st.selectedIds.length > 0) {
          e.preventDefault();
          st.clearSelection();
          return;
        }
        if (st.multiSelectMode) {
          e.preventDefault();
          st.setMultiSelectMode(false);
          return;
        }
        return;
      }

      if (
        st.exportModalOpen ||
        st.settingsModalOpen ||
        st.frameModalOpen ||
        st.creativeStudioOpen ||
        st.ejectBusyState
      )
        return;

      // ? Shortcut cheat sheet
      if (e.key === "?" || (e.shiftKey && code === "Slash")) {
        e.preventDefault();
        st.setShortcutsModalOpen(!st.shortcutsModalOpen);
        return;
      }

      if (st.shortcutsModalOpen) return;

      // Suppress native browser shortcuts (F5, Alt+Left/Right)
      if (
        e.key === "F5" ||
        code === "F5" ||
        (e.altKey && (code === "ArrowLeft" || code === "ArrowRight"))
      ) {
        e.preventDefault();
        return;
      }

      // Ctrl shortcuts
      if (e.ctrlKey || e.metaKey) {
        if (
          code === "KeyR" ||
          code === "KeyP" ||
          code === "KeyS" ||
          code === "KeyF" ||
          code === "KeyU"
        ) {
          e.preventDefault();
          return;
        }
        if (code === "KeyZ" && !e.shiftKey) {
          e.preventDefault();
          void st.undo();
          return;
        }
        if ((code === "KeyZ" && e.shiftKey) || code === "KeyY") {
          e.preventDefault();
          void st.redo();
          return;
        }
        if (code === "KeyE") {
          e.preventDefault();
          if (st.assets.length > 0) st.setExportModalOpen(true);
          return;
        }
        if (code === "KeyA") {
          e.preventDefault();
          st.selectAllFiltered();
          return;
        }
        if (code === "KeyO") {
          e.preventDefault();
          void st.browseAndOpenFolder();
          return;
        }
        if (e.shiftKey && code === "KeyC") {
          e.preventDefault();
          st.copyActiveRecipe();
          return;
        }
        if (!e.shiftKey && code === "KeyC") {
          e.preventDefault();
          void st.copySelectionToOsClipboard();
          return;
        }
        if (e.shiftKey && code === "KeyV") {
          e.preventDefault();
          void st.pasteRecipeToSelection();
          return;
        }
        return;
      }

      if (st.assets.length === 0) return;

      // Shift+B toggles Photobook view from any workspace view
      if (e.shiftKey && !e.altKey && code === "KeyB") {
        e.preventDefault();
        st.setViewMode(st.viewMode === "photobook" ? "grid" : "photobook");
        return;
      }

      // When inside Photobook view, let PhotobookView own navigation, 1/2/3 binding keys, and F fullscreen
      if (st.viewMode === "photobook") {
        if (!e.shiftKey && !e.altKey && code === "KeyG") {
          e.preventDefault();
          st.setViewMode("grid");
        }
        return;
      }

      if (target?.matches('input[type="range"]') && code.startsWith("Arrow")) return;

      // Blur any focused button/slider when using arrow/navigation keys
      if (
        target &&
        (target.tagName === "BUTTON" || target.tagName === "INPUT") &&
        (code === "ArrowLeft" ||
          code === "ArrowRight" ||
          code === "ArrowUp" ||
          code === "ArrowDown" ||
          code === "PageUp" ||
          code === "PageDown" ||
          code === "Space")
      ) {
        target.blur();
      }

      // Physical key code + logical e.key matching (supports main arrows, numpad arrows, AND Chinese IME!)
      if (
        code === "ArrowRight" ||
        e.key === "ArrowRight" ||
        code === "PageDown" ||
        e.key === "PageDown" ||
        code === "KeyJ"
      ) {
        e.preventDefault();
        e.stopPropagation();
        st.navigate(1);
        return;
      }
      if (
        code === "ArrowLeft" ||
        e.key === "ArrowLeft" ||
        code === "PageUp" ||
        e.key === "PageUp" ||
        code === "KeyK"
      ) {
        e.preventDefault();
        e.stopPropagation();
        st.navigate(-1);
        return;
      }
      if (code === "ArrowDown" || e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        st.navigate(st.viewMode === "grid" ? st.gridCols : 1);
        return;
      }
      if (code === "ArrowUp" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        st.navigate(st.viewMode === "grid" ? -st.gridCols : -1);
        return;
      }

      if (st.viewMode === "grid" && !e.altKey && !e.shiftKey) {
        const panels = { KeyI: "float", KeyE: "edit", KeyD: "row", KeyB: "side", Tab: "side" } as const;
        if (code in panels) {
          e.preventDefault();
          if (!e.repeat) st.toggleGalleryPanel(panels[code as keyof typeof panels]);
          return;
        }
      }

      switch (code) {
        case "Home":
          e.preventDefault();
          st.navigate(-100000, st.viewMode === "grid" ? "home" : "keyboard");
          return;
        case "End":
          e.preventDefault();
          st.navigate(100000);
          return;
        case "KeyP":
          e.preventDefault();
          void st.flagTargetAssets("picked");
          return;
        case "KeyX":
          e.preventDefault();
          void st.flagTargetAssets("rejected");
          return;
        case "KeyU":
          e.preventDefault();
          void st.flagTargetAssets("none");
          return;
        case "Digit0":
        case "Numpad0":
          e.preventDefault();
          void st.rateTargetAssets(0);
          return;
        case "Digit1":
        case "Numpad1":
          e.preventDefault();
          void st.rateTargetAssets(1);
          return;
        case "Digit2":
        case "Numpad2":
          e.preventDefault();
          void st.rateTargetAssets(2);
          return;
        case "Digit3":
        case "Numpad3":
          e.preventDefault();
          void st.rateTargetAssets(3);
          return;
        case "Digit4":
        case "Numpad4":
          e.preventDefault();
          void st.rateTargetAssets(4);
          return;
        case "Digit5":
        case "Numpad5":
          e.preventDefault();
          void st.rateTargetAssets(5);
          return;
        case "Digit6":
          e.preventDefault();
          void st.colorLabelTargetAssets("red");
          return;
        case "Digit7":
          e.preventDefault();
          void st.colorLabelTargetAssets("yellow");
          return;
        case "Digit8":
          e.preventDefault();
          void st.colorLabelTargetAssets("green");
          return;
        case "Digit9":
          e.preventDefault();
          void st.colorLabelTargetAssets(e.shiftKey ? "purple" : "blue");
          return;
        case "Delete":
          e.preventDefault();
          void st.trashTargetAssets();
          return;
        case "Space":
        case "Enter":
          e.preventDefault();
          st.setViewMode(st.viewMode === "grid" ? "loupe" : "grid");
          return;
        case "KeyG":
          e.preventDefault();
          st.setViewMode("grid");
          return;
        case "KeyC":
          e.preventDefault();
          if (st.viewMode === "compare") {
            st.setViewMode("grid");
          } else {
            st.openCompareWithSelection();
          }
          return;
        case "KeyZ":
          e.preventDefault();
          if (st.viewMode === "grid") {
            st.setViewMode("loupe");
            window.setTimeout(() => usePhotoStore.getState().triggerZoomToggle(), 60);
          } else {
            st.triggerZoomToggle();
          }
          return;
        case "KeyE":
          e.preventDefault();
          if (st.rightPanelOpen && st.rightPanelTab === "edit") {
            st.setRightPanelOpen(false);
          } else if (
            !st.activeAssetId ||
            (st.viewMode === "grid" && st.selectedIds.length === 0)
          ) {
            st.pushToast("请先点击选中一张照片再进行轻量调整", "warn");
          } else {
            st.setRightPanelTab("edit");
            if (st.viewMode === "grid") st.setViewMode("loupe");
          }
          return;
        case "KeyI":
          e.preventDefault();
          if (st.rightPanelOpen && st.rightPanelTab === "exif") {
            st.setRightPanelOpen(false);
          } else {
            st.setRightPanelTab("exif");
          }
          return;
        case "BracketLeft":
          e.preventDefault();
          void st.rotateActive(-90);
          return;
        case "BracketRight":
          e.preventDefault();
          void st.rotateActive(90);
          return;
        case "Tab":
          e.preventDefault();
          st.toggleFocusMode();
          return;
        case "Backslash":
          e.preventDefault();
          if (!st.showBeforeAfter) st.setShowBeforeAfter(true);
          return;
        case "KeyA":
          e.preventDefault();
          if (st.viewMode === "loupe" || st.viewMode === "compare") {
            st.toggleFocusPeaking();
            const on = usePhotoStore.getState().focusPeaking;
            st.pushToast(on ? "已开启峰值对焦 (A)" : "已关闭峰值对焦");
          }
          return;
        case "KeyH":
          e.preventDefault();
          if (st.viewMode === "loupe" || st.viewMode === "compare") {
            st.toggleShowClipping();
            const on = usePhotoStore.getState().showClipping;
            st.pushToast(on ? "已开启高光/暗部溢出提示 (H)" : "已关闭溢出提示");
          }
          return;
        case "KeyF":
          e.preventDefault();
          st.setFlagFilter(
            st.flagFilter === "all"
              ? "picked"
              : st.flagFilter === "picked"
                ? "hideRejected"
                : "all"
          );
          return;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Backslash" || e.key === "\\") {
        usePhotoStore.getState().setShowBeforeAfter(false);
      }
    };

    // Capture phase ensures ArrowLeft/ArrowRight NEVER get swallowed by child elements
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
    };
  }, []);
}
