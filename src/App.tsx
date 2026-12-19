import { useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { FolderOpen, Loader2 } from "lucide-react";
import { AlbumPickerModal } from "./components/AlbumPickerModal";
import { CompareView } from "./components/CompareView";
import { CreativeStudioModal } from "./components/CreativeStudioModal";
import { invoke } from "@tauri-apps/api/core";
import { EjectBusyModal } from "./components/EjectBusyModal";
import { ExifFrameModal } from "./components/ExifFrameModal";
import { ExportModal } from "./components/ExportModal";
import { FilterStrip } from "./components/FilterStrip";
import { LoupeView } from "./components/LoupeView";
import { GalleryWorkspace } from "./components/GalleryWorkspace";
import { PhotobookView } from "./components/photobook/PhotobookView";
import { RightInspector } from "./components/RightInspector";
import { SettingsModal } from "./components/SettingsModal";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { TitleBar } from "./components/TitleBar";
import type { HistogramData } from "./components/NativePhoto";
import { WelcomeView } from "./components/WelcomeView";
import * as api from "./lib/api";
import { normalizeUiLanguage, translate } from "./i18n";
import { useShortcuts } from "./hooks/useShortcuts";
import { usePhotoStore } from "./store/usePhotoStore";

export default function App() {
  const store = usePhotoStore();
  const [histogram, setHistogram] = useState<HistogramData | null>(null);
  const [cropMode, setCropMode] = useState(false);
  const [externalDragOver, setExternalDragOver] = useState(false);

  useShortcuts();

  useEffect(() => setHistogram(null), [store.activeAssetId]);

  useEffect(() => {
    void store.init();
  }, []);

  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window) || !store.updatesInitialized) return;
    const check = () => {
      const current = usePhotoStore.getState();
      if (current.settings.autoCheckUpdates) void current.checkForUpdates(true);
    };
    const timer = window.setTimeout(check, 5000);
    const interval = window.setInterval(check, 12 * 60 * 60 * 1000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [store.updatesInitialized]);

  // Automatically rescan active local folder when external files are added, deleted, or renamed
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let debounceTimer: number | null = null;
    void api
      .onFolderChanged((changedRoot) => {
        const st = usePhotoStore.getState();
        if (!st.rootPath || st.scanning) return;
        if (st.rootPath.toLowerCase() !== changedRoot.toLowerCase()) return;
        if (debounceTimer !== null) window.clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(() => {
          const latest = usePhotoStore.getState();
          if (latest.rootPath && !latest.scanning) {
            latest.pushToast(
              translate(
                normalizeUiLanguage(latest.settings.uiLanguage),
                "toast.folderChanged",
              ),
            );
            void latest.openFolder(latest.rootPath);
          }
        }, 600);
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!store.settings.mcpGalleryEnabled) return;
    const publishSelection = () => {
      const current = usePhotoStore.getState();
      void invoke("set_mcp_gallery_selection", { root: current.rootPath, ids: current.selectedIds }).catch(() => {});
    };
    publishSelection();
    return usePhotoStore.subscribe((next, previous) => {
      if (next.rootPath !== previous.rootPath || next.selectedIds !== previous.selectedIds) publishSelection();
    });
  }, [store.settings.mcpGalleryEnabled]);

  // Re-sync Windows system accent color & light/dark theme whenever OS theme changes or window regains focus
  useEffect(() => {
    const onFocus = () => {
      const st = usePhotoStore.getState();
      if (st.settings.accentTheme === "system") {
        void st.refreshSystemAccentColor();
      }
      if (st.settings.surfaceTone === "system") {
        void st.refreshSystemTheme();
      }
    };
    window.addEventListener("focus", onFocus);

    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    const onMediaChange = (e: MediaQueryListEvent) => {
      usePhotoStore.getState().setSystemPrefersDark(e.matches);
    };
    media?.addEventListener("change", onMediaChange);

    let unlistenTheme: (() => void) | null = null;
    if ("__TAURI_INTERNALS__" in window) {
      void getCurrentWindow()
        .onThemeChanged(({ payload }) => {
          usePhotoStore.getState().setSystemPrefersDark(payload === "dark");
        })
        .then((fn) => {
          unlistenTheme = fn;
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener("focus", onFocus);
      media?.removeEventListener("change", onMediaChange);
      unlistenTheme?.();
    };
  }, []);

  // Completely disable default WebView2/Edge browser context menu outside text inputs
  useEffect(() => {
    const suppressBrowserContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener("contextmenu", suppressBrowserContextMenu);
    return () =>
      window.removeEventListener("contextmenu", suppressBrowserContextMenu);
  }, []);

  // Reset crop mode whenever switching view or photo
  useEffect(() => {
    setCropMode(false);
  }, [store.activeAssetId, store.viewMode]);

  // Drag-and-drop a folder onto the window to open it immediately
  // Ignore self-drops triggered during internal drag-out and ignore single image files
  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }
    let unlisten: (() => void) | null = null;
    const isSingleMediaFile = (path: string) =>
      /\.(arw|cr2|cr3|nef|nrw|raf|orf|rw2|dng|pef|srw|3fr|jpg|jpeg|png|gif|avif|jxl|tif|tiff|webp|hif|heif|heic|mp4|mov|mkv|webm|mts|m2ts|xml|xmp)$/i.test(
        path,
      );

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const st = usePhotoStore.getState();
        if (event.payload.type === "enter") {
          if (st.internalDragActive) return;
          if (event.payload.paths.length > 0) {
            setExternalDragOver(true);
          }
          return;
        }
        if (event.payload.type === "leave") {
          setExternalDragOver(false);
          return;
        }
        if (event.payload.type === "drop") {
          setExternalDragOver(false);
          if (event.payload.paths.length === 0 || st.internalDragActive) return;
          const first = event.payload.paths[0];
          if (isSingleMediaFile(first)) {
            const sep = Math.max(first.lastIndexOf("\\"), first.lastIndexOf("/"));
            if (sep > 0) {
              const parentDir = first.slice(0, sep);
              const fileName = first.slice(sep + 1);
              const dot = fileName.lastIndexOf(".");
              const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
              void st.openFolder(parentDir).then(() => {
                const latest = usePhotoStore.getState();
                const match = latest.assets.find(
                  (a) => a.stem.toLowerCase() === stem.toLowerCase(),
                );
                if (match) {
                  latest.setSelectedIds([match.id], match.id);
                  latest.setViewMode("loupe");
                }
              });
            }
            return;
          }
          void st.openFolder(first);
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  const hasFolder = store.rootPath !== null;

  return (
    <div className="oa-app h-screen w-screen flex flex-col bg-[var(--pv-bg)] text-[var(--pv-text)] overflow-hidden select-none border border-white/[0.08]">
      <TitleBar />
      <FilterStrip />

      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        <main className="flex-1 flex min-w-0 min-h-0 overflow-hidden relative">
          <div
            key={!hasFolder ? "welcome" : store.viewMode}
            className="pv-view-in flex-1 flex min-w-0 min-h-0 overflow-hidden"
          >
            {!hasFolder ? (
              <WelcomeView isDragOver={externalDragOver} />
            ) : store.viewMode === "grid" ? (
              <GalleryWorkspace />
            ) : store.viewMode === "loupe" ? (
              <LoupeView cropMode={cropMode} onHistogram={setHistogram} />
            ) : store.viewMode === "photobook" ? (
              <PhotobookView />
            ) : (
              <CompareView />
            )}
          </div>

          {/* External folder drag-over indicator when browsing an active folder */}
          {hasFolder && externalDragOver && (
            <div className="oa-dark pv-backdrop-in pointer-events-none absolute inset-3 z-40 border-2 border-dashed border-amber-400/80 bg-[#0f1118]/80 backdrop-blur-md flex flex-col items-center justify-center gap-2.5 shadow-2xl">
              <div className="w-12 h-12 bg-amber-500/15 border border-amber-400/40 flex items-center justify-center text-amber-300">
                <FolderOpen className="w-6 h-6" />
              </div>
              <div className="text-sm font-semibold text-zinc-100">
                松开鼠标以打开照片或目录
              </div>
              <div className="text-xs text-zinc-400">
                自动扫描并合并 RAW + JPG / HIF
              </div>
            </div>
          )}

          {/* Scanning overlay */}
          {store.scanning && (
            <div className="oa-dark pv-backdrop-in absolute inset-0 z-30 bg-black/70 backdrop-blur-md flex flex-col items-center justify-center gap-3">
              <Loader2 className="w-7 h-7 text-amber-400 animate-spin" />
              <div className="text-xs font-medium text-zinc-200">
                正在并发扫描并自动合并 RAW + JPG...
              </div>
            </div>
          )}
        </main>

        {hasFolder && (store.viewMode === "loupe" || store.viewMode === "compare") && (
          <RightInspector
            histogram={histogram}
            cropMode={cropMode}
            setCropMode={setCropMode}
          />
        )}
      </div>

      {/* Modals */}
      <AlbumPickerModal />
      <EjectBusyModal />
      <ExifFrameModal />
      <CreativeStudioModal />
      <ExportModal />
      <SettingsModal />
      <ShortcutsModal />

      {/* Top-centered Floating Toasts — NEVER covers bottom Filmstrip or grid corner pills */}
      <div className="oa-toast-stack fixed top-14 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-1.5 pointer-events-none">
        {store.toasts.map((t) => (
          <div
            key={t.id}
            className={`oa-dark pv-toast-in px-3.5 py-1.5 text-xs font-medium border ${
              t.tone === "success"
                ? "bg-emerald-950/92 border-emerald-500/40 text-emerald-200"
                : t.tone === "warn"
                  ? "bg-amber-950/92 border-amber-500/40 text-amber-200"
                  : t.tone === "error"
                    ? "bg-rose-950/92 border-rose-500/40 text-rose-200"
                    : "bg-[#171a24]/95 border-white/[0.13] text-zinc-100"
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}
