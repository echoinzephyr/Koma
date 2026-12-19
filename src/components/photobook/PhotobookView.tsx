import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { useI18n } from "../../i18n/useI18n";
import * as api from "../../lib/api";
import { isLightSurfaceTone, resolveEffectiveSurfaceTone } from "../../lib/surfaceTheme";
import { selectFilteredAssets, usePhotoStore } from "../../store/usePhotoStore";
import {
  mediaUrl,
  type AlbumItemMeta,
  type MediaAsset,
  type PhotobookPaperTone,
  type PhotobookStyle,
} from "../../types/media";
import { PickMark } from "../Archive";
import { AnnualLayout } from "./AnnualLayout";
import { HardcoverLayout } from "./HardcoverLayout";
import { PageTurnLayer } from "./PageTurnLayer";
import {
  buildMultiPagePdfFromJpegs,
  canvasToBytes,
  renderHardcoverToCanvas,
  renderSpreadToCanvas,
} from "./photobookExport";
import {
  extractClothColorFromUrl,
  normalizeCoverLayout,
  normalizePhotobookStyle,
  pad2,
  paginatePhotobook,
  parseChaptersMap,
  resolvePaperTone,
} from "./photobookLayout";
import { PhotobookSidebar } from "./PhotobookSidebar";
import { SpreadLayout } from "./SpreadLayout";
import "./photobook.css";

function defaultFolderTitle(rootPath: string | null, isEn: boolean): string {
  if (!rootPath) return isEn ? "Untitled Album" : "未命名影集";
  const parts = rootPath.split(/[\\/]/).filter(Boolean);
  return parts.pop() || (isEn ? "Untitled Album" : "未命名影集");
}

export const PhotobookView: React.FC = () => {
  const store = usePhotoStore();
  const { isEn } = useI18n();
  const activeAlbum = store.activeAlbum;
  const reducedMotion = store.settings.enableAnimations === false;

  const effectiveSurface = resolveEffectiveSurfaceTone(
    store.settings.surfaceTone,
    store.systemPrefersDark,
  );
  const appIsDark = !isLightSurfaceTone(effectiveSurface);

  // Sidebar mode & collapse
  const [sidebarMode, setSidebarMode] = useState<"library" | "edit">(
    activeAlbum ? "library" : "edit",
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [jumperOpen, setJumperOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportingLabel, setExportingLabel] = useState<string | null>(null);

  // Draft state when browsing a regular folder (not yet saved as album)
  const [draftTitle, setDraftTitle] = useState(
    activeAlbum?.title ?? defaultFolderTitle(store.rootPath, isEn),
  );
  const [draftSubtitle, setDraftSubtitle] = useState(
    activeAlbum?.subtitle ?? String(new Date().getFullYear()),
  );
  const [draftOrder, setDraftOrder] = useState<string[]>([]);
  const [draftCoverFp, setDraftCoverFp] = useState<string | null>(null);
  const [draftChapters, setDraftChapters] = useState<Record<string, string>>({});
  const [draftItemMetas, setDraftItemMetas] = useState<
    Record<string, AlbumItemMeta>
  >({});
  const [useAllFilteredInDraft, setUseAllFilteredInDraft] = useState(false);

  // Book binding & presentation state
  const [style, setStyle] = useState<PhotobookStyle>(() =>
    normalizePhotobookStyle(
      activeAlbum?.bookStyle ?? store.settings.photobookDefaultStyle,
    ),
  );
  const [coverLayout, setCoverLayout] = useState<1 | 2 | 4>(
    normalizeCoverLayout(activeAlbum?.coverLayout, 4),
  );
  const [paperPref, setPaperPref] = useState<PhotobookPaperTone>(
    (activeAlbum?.paperTone as PhotobookPaperTone) ||
      store.settings.photobookPaperTone ||
      "warm",
  );
  const [clothColor, setClothColor] = useState<string | null>(
    activeAlbum?.clothColor ?? null,
  );
  const [hardcoverOpen, setHardcoverOpen] = useState(false);
  const [spreadIndex, setSpreadIndex] = useState(0);

  // Sync local state whenever activeAlbum or rootPath switches
  useEffect(() => {
    setSpreadIndex(0);
    setHardcoverOpen(false);
    setJumperOpen(false);
    setExportOpen(false);
    if (activeAlbum) {
      setDraftTitle(activeAlbum.title);
      setDraftSubtitle(activeAlbum.subtitle);
      setStyle(
        normalizePhotobookStyle(
          activeAlbum.bookStyle ?? store.settings.photobookDefaultStyle,
        ),
      );
      setCoverLayout(
        normalizeCoverLayout(activeAlbum.coverLayout, activeAlbum.itemCount),
      );
      setPaperPref(
        (activeAlbum.paperTone as PhotobookPaperTone) ||
          store.settings.photobookPaperTone ||
          "warm",
      );
      setClothColor(activeAlbum.clothColor ?? null);
    } else {
      setDraftTitle(defaultFolderTitle(store.rootPath, isEn));
      setDraftSubtitle(String(new Date().getFullYear()));
      setDraftOrder([]);
      setDraftCoverFp(null);
      setDraftChapters({});
      setDraftItemMetas({});
      setUseAllFilteredInDraft(false);
      setStyle(normalizePhotobookStyle(store.settings.photobookDefaultStyle));
      setCoverLayout(1);
      setPaperPref(store.settings.photobookPaperTone || "warm");
      setClothColor(null);
      setSidebarMode("edit");
    }
  }, [activeAlbum?.id, store.rootPath]);

  // Resolve source photos for the photobook
  const filteredAssets = useMemo(
    () => selectFilteredAssets(store),
    [
      store.assets,
      store.formatFilter,
      store.flagFilter,
      store.colorLabelFilter,
      store.minRating,
      store.selectedDate,
      store.lensFilter,
      store.editedOnly,
      store.searchQuery,
      store.sortMode,
    ],
  );

  const rawBookAssets = useMemo(() => {
    if (activeAlbum) {
      return store.assets;
    }
    const picked = store.assets.filter((a) => a.flag === "picked");
    const base =
      picked.length > 0 && !useAllFilteredInDraft ? picked : filteredAssets;
    if (draftOrder.length === 0) return base;
    const byFp = new Map(base.map((a) => [a.fingerprint, a]));
    const ordered: MediaAsset[] = [];
    for (const fp of draftOrder) {
      const hit = byFp.get(fp);
      if (hit) {
        ordered.push(hit);
        byFp.delete(fp);
      }
    }
    for (const rest of byFp.values()) ordered.push(rest);
    return ordered;
  }, [activeAlbum, store.assets, filteredAssets, draftOrder, useAllFilteredInDraft]);

  const effectiveCoverFp = activeAlbum
    ? (activeAlbum.coverFingerprint ?? rawBookAssets[0]?.fingerprint ?? null)
    : (draftCoverFp ?? rawBookAssets[0]?.fingerprint ?? null);

  const { ordered: orderedAssets, spreads } = useMemo(
    () => paginatePhotobook(rawBookAssets, style, effectiveCoverFp, false),
    [rawBookAssets, style, effectiveCoverFp],
  );

  const safeSpreadIndex = Math.max(0, Math.min(spreadIndex, Math.max(0, spreads.length - 1)));
  const currentSpread = spreads[safeSpreadIndex] ?? null;

  const effectivePaperTone = resolvePaperTone(paperPref, appIsDark);
  const chaptersMap = useMemo(
    () =>
      activeAlbum ? parseChaptersMap(activeAlbum.chaptersJson) : draftChapters,
    [activeAlbum, draftChapters],
  );
  const itemMetas = activeAlbum ? store.activeAlbumItemMetas : draftItemMetas;

  const activeAlbumIdx = activeAlbum
    ? store.albums.findIndex((a) => a.id === activeAlbum.id)
    : -1;
  const volumeNumber =
    activeAlbumIdx >= 0 ? activeAlbumIdx + 1 : store.albums.length + 1;

  const isHardcoverClosed = style === "hardcover" && !hardcoverOpen;

  // Prefetch preview images for current + adjacent spreads
  useEffect(() => {
    const ids: string[] = [];
    for (const delta of [0, 1, -1]) {
      const sp = spreads[safeSpreadIndex + delta];
      if (!sp) continue;
      for (const asset of sp.assets) {
        if (!asset.offline) ids.push(asset.id);
      }
    }
    if (ids.length > 0) {
      api.prefetchAssets(ids.slice(0, 10), "preview");
    }
  }, [safeSpreadIndex, spreads]);

  // 3D curved page-turn transition state for Spread A / opened Hardcover B
  const renderSpreadNode = useCallback(
    (sp: (typeof spreads)[number] | null) => {
      if (!sp) return null;
      return (
        <SpreadLayout
          albumTitle={draftTitle}
          albumSubtitle={draftSubtitle}
          volumeNumber={volumeNumber}
          spread={sp}
          orderedAll={orderedAssets}
          itemMetas={itemMetas}
          chapters={chaptersMap}
          isEn={isEn}
          canEdit
          onUpdateChapter={(idx, text) => {
            const next = { ...chaptersMap };
            if (text) next[String(idx)] = text;
            else delete next[String(idx)];
            if (activeAlbum) {
              void store.saveActiveAlbumPhotobookPrefs({
                chaptersJson: JSON.stringify(next),
              });
            } else {
              setDraftChapters(next);
            }
          }}
          onUpdateItemMeta={(fp, patch) => {
            if (activeAlbum) {
              void store.updateActiveAlbumItemMeta(fp, patch);
            } else {
              setDraftItemMetas((prev) => {
                const cur = prev[fp] ?? {};
                return {
                  ...prev,
                  [fp]: {
                    caption: patch.clearCaption
                      ? null
                      : patch.caption !== undefined
                        ? patch.caption
                        : cur.caption,
                    focalX:
                      patch.focalX !== undefined ? patch.focalX : cur.focalX,
                    focalY:
                      patch.focalY !== undefined ? patch.focalY : cur.focalY,
                    fitMode:
                      patch.fitMode !== undefined ? patch.fitMode : cur.fitMode,
                  },
                };
              });
            }
          }}
          onOpenLoupe={(assetId) => {
            store.setSelectedIds([assetId], assetId);
            store.setViewMode("loupe");
          }}
        />
      );
    },
    [
      draftTitle,
      draftSubtitle,
      volumeNumber,
      orderedAssets,
      itemMetas,
      chaptersMap,
      isEn,
      activeAlbum,
      store,
    ],
  );

  const currentSpreadNode = useMemo(
    () => renderSpreadNode(currentSpread),
    [renderSpreadNode, currentSpread],
  );

  const prevSpreadRef = useRef<{
    index: number;
    node: React.ReactNode;
    key: string;
  }>({
    index: safeSpreadIndex,
    node: currentSpreadNode,
    key: `${activeAlbum?.id ?? "draft"}-${style}`,
  });
  const [turnAnim, setTurnAnim] = useState<{
    forward: boolean;
    oldNode: React.ReactNode;
    seq: number;
  } | null>(null);

  useLayoutEffect(() => {
    const scopeKey = `${activeAlbum?.id ?? "draft"}-${style}`;
    const prev = prevSpreadRef.current;
    const isBookSpread = style === "spread" || (style === "hardcover" && hardcoverOpen);
    if (
      isBookSpread &&
      !reducedMotion &&
      prev.key === scopeKey &&
      prev.index !== safeSpreadIndex &&
      prev.node &&
      currentSpreadNode
    ) {
      setTurnAnim({
        forward: safeSpreadIndex > prev.index,
        oldNode: prev.node,
        seq: Date.now(),
      });
    } else if (prev.key !== scopeKey) {
      setTurnAnim(null);
    }
    prevSpreadRef.current = {
      index: safeSpreadIndex,
      node: currentSpreadNode,
      key: scopeKey,
    };
  }, [safeSpreadIndex, style, hardcoverOpen, activeAlbum?.id, reducedMotion, currentSpreadNode]);

  useEffect(() => {
    if (!turnAnim) return;
    const timer = window.setTimeout(() => setTurnAnim(null), 620);
    return () => window.clearTimeout(timer);
  }, [turnAnim]);

  // Handlers
  const stepPage = useCallback(
    (delta: number) => {
      if (isHardcoverClosed) {
        if (delta > 0) setHardcoverOpen(true);
        return;
      }
      setSpreadIndex((cur) =>
        Math.max(0, Math.min(cur + delta, Math.max(0, spreads.length - 1))),
      );
    },
    [isHardcoverClosed, spreads.length],
  );

  const cycleAlbum = useCallback(
    (delta: number) => {
      if (store.albums.length <= 1 || activeAlbumIdx < 0) return;
      const nextIdx =
        (activeAlbumIdx + delta + store.albums.length) % store.albums.length;
      const target = store.albums[nextIdx];
      if (target) {
        void store.openAlbum(target.id, "photobook");
      }
    },
    [store, activeAlbumIdx],
  );

  const handleStyleChange = useCallback(
    (nextStyle: PhotobookStyle) => {
      if (nextStyle === style) return;
      const anchorId = currentSpread?.assets[0]?.id;
      setStyle(nextStyle);
      setHardcoverOpen(false);
      if (anchorId) {
        const { spreads: nextSpreads } = paginatePhotobook(
          rawBookAssets,
          nextStyle,
          effectiveCoverFp,
          false,
        );
        const found = nextSpreads.findIndex((sp) =>
          sp.assets.some((a) => a.id === anchorId),
        );
        setSpreadIndex(Math.max(0, found));
      } else {
        setSpreadIndex(0);
      }
      if (activeAlbum) {
        void store.saveActiveAlbumPhotobookPrefs({ bookStyle: nextStyle });
      }
    },
    [style, currentSpread, rawBookAssets, effectiveCoverFp, activeAlbum, store],
  );

  const handleCoverLayoutChange = (n: 1 | 2 | 4) => {
    setCoverLayout(n);
    if (activeAlbum) {
      void store.saveActiveAlbumPhotobookPrefs({ coverLayout: n });
    }
  };

  const handleClothColorChange = (color: string | null) => {
    setClothColor(color);
    if (activeAlbum) {
      void store.saveActiveAlbumPhotobookPrefs(
        color ? { clothColor: color } : { clearClothColor: true },
      );
    }
  };

  const handlePaperToneChange = (tone: PhotobookPaperTone) => {
    setPaperPref(tone);
    if (activeAlbum) {
      void store.saveActiveAlbumPhotobookPrefs({ paperTone: tone });
    }
  };

  const handleCommitMeta = () => {
    if (!activeAlbum) return;
    const cleanTitle = draftTitle.trim();
    if (!cleanTitle) {
      setDraftTitle(activeAlbum.title);
      return;
    }
    if (
      cleanTitle !== activeAlbum.title ||
      draftSubtitle.trim() !== activeAlbum.subtitle
    ) {
      void store.updateAlbumMeta(
        activeAlbum.id,
        cleanTitle,
        draftSubtitle.trim(),
      );
    }
  };

  const handleReorder = (fromIdx: number, toIdx: number) => {
    if (
      fromIdx === toIdx ||
      fromIdx < 0 ||
      toIdx < 0 ||
      fromIdx >= orderedAssets.length ||
      toIdx >= orderedAssets.length
    ) {
      return;
    }
    const fps = orderedAssets.map((a) => a.fingerprint);
    const [moved] = fps.splice(fromIdx, 1);
    fps.splice(toIdx, 0, moved);
    if (activeAlbum) {
      void store.reorderActiveAlbumItems(fps);
      if (toIdx === 0 || fromIdx === 0) {
        const firstAsset = orderedAssets.find((a) => a.fingerprint === fps[0]);
        if (firstAsset) {
          void store.setActiveAlbumCover(firstAsset.id);
        }
      }
    } else {
      setDraftOrder(fps);
      if (toIdx === 0 || fromIdx === 0) {
        setDraftCoverFp(fps[0] ?? null);
      }
    }
  };

  const handleSetCover = (asset: MediaAsset) => {
    const fps = [
      asset.fingerprint,
      ...orderedAssets
        .filter((a) => a.fingerprint !== asset.fingerprint)
        .map((a) => a.fingerprint),
    ];
    if (activeAlbum) {
      void store.reorderActiveAlbumItems(fps);
      void store.setActiveAlbumCover(asset.id);
    } else {
      setDraftOrder(fps);
      setDraftCoverFp(asset.fingerprint);
    }
    setSpreadIndex(0);
  };

  const handleRemoveAsset = (asset: MediaAsset) => {
    if (activeAlbum) {
      void store.removeAssetsFromActiveAlbum([asset.id]);
    } else {
      void store.flagTargetAssets("none", [asset.id]);
    }
  };

  const handleSaveAsAlbum = async () => {
    const cleanTitle = draftTitle.trim();
    if (!cleanTitle || orderedAssets.length === 0) return;
    const created = await store.createAlbumFromAssets(
      cleanTitle,
      draftSubtitle.trim(),
      orderedAssets.map((a) => a.id),
    );
    if (created) {
      await api.saveAlbumPhotobookPrefs(created.id, {
        bookStyle: style,
        coverLayout,
        paperTone: paperPref,
        clothColor: clothColor ?? undefined,
        chaptersJson:
          Object.keys(draftChapters).length > 0
            ? JSON.stringify(draftChapters)
            : undefined,
      });
      await store.openAlbum(created.id, "photobook");
    }
  };

  // Keyboard shortcuts scoped to Photobook view
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        store.settingsModalOpen ||
        store.exportModalOpen ||
        store.shortcutsModalOpen ||
        store.albumPickerOpen
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "escape") {
        if (jumperOpen) setJumperOpen(false);
        else if (exportOpen) setExportOpen(false);
        else if (fullscreen) setFullscreen(false);
        else if (style === "hardcover" && hardcoverOpen) setHardcoverOpen(false);
        return;
      }
      if (k === "arrowright") {
        e.preventDefault();
        stepPage(1);
      } else if (k === "arrowleft") {
        e.preventDefault();
        stepPage(-1);
      } else if (k === "1") {
        handleStyleChange("spread");
      } else if (k === "2") {
        handleStyleChange("hardcover");
      } else if (k === "3") {
        handleStyleChange("annual");
      } else if (k === "f") {
        e.preventDefault();
        setFullscreen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    store.settingsModalOpen,
    store.exportModalOpen,
    store.shortcutsModalOpen,
    store.albumPickerOpen,
    jumperOpen,
    exportOpen,
    fullscreen,
    style,
    hardcoverOpen,
    stepPage,
    handleStyleChange,
  ]);

  // Pointer swipe / click page edge on stage
  const dragXRef = useRef<number | null>(null);
  const wheelLockRef = useRef(0);

  const handleStageWheel = (e: React.WheelEvent) => {
    if (jumperOpen || exportOpen) return;
    const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(raw) < 18) return;
    const now = performance.now();
    if (now - wheelLockRef.current < 260) return;
    wheelLockRef.current = now;
    if (isHardcoverClosed && activeAlbum && store.albums.length > 1) {
      cycleAlbum(raw > 0 ? 1 : -1);
    } else {
      stepPage(raw > 0 ? 1 : -1);
    }
  };

  // Export actions
  const safeFileSlug = (draftTitle.trim() || "Koma-Photobook").replace(
    /[\\/:*?"<>|]/g,
    "_",
  );

  const handleExportCurrentSpread = async () => {
    if (!currentSpread) return;
    setExportOpen(false);
    const defaultName = `${safeFileSlug}_p${pad2(safeSpreadIndex + 1)}.png`;
    const dst = await api.pickPhotobookSaveFileDialog(
      isEn ? "Export Current Spread PNG" : "导出当前跨页高清 PNG",
      defaultName,
      "PNG Image",
      ["png"],
    );
    if (!dst) return;
    setExportingLabel(isEn ? "Rendering spread…" : "正在渲染跨页…");
    try {
      const canvas = await renderSpreadToCanvas({
        albumTitle: draftTitle,
        albumSubtitle: draftSubtitle,
        volumeIndex: volumeNumber,
        spread: currentSpread,
        orderedAll: orderedAssets,
        itemMetas,
        chapters: chaptersMap,
        style: style === "annual" ? "annual" : "spread",
        paperTone: effectivePaperTone,
        isEn,
      });
      const bytes = await canvasToBytes(canvas, "image/png");
      await api.savePhotobookExportFile(dst, bytes);
      store.pushToast(
        isEn ? "Exported spread PNG" : "已导出当前跨页高清 PNG",
        "success",
      );
    } catch (err) {
      store.pushToast(
        isEn ? `Export failed: ${String(err)}` : `导出失败: ${String(err)}`,
        "error",
      );
    } finally {
      setExportingLabel(null);
    }
  };

  const handleExportHardcover = async () => {
    if (orderedAssets.length === 0) return;
    setExportOpen(false);
    const defaultName = `${safeFileSlug}_cover.png`;
    const dst = await api.pickPhotobookSaveFileDialog(
      isEn ? "Export Hardcover PNG" : "导出精装封面高清 PNG",
      defaultName,
      "PNG Image",
      ["png"],
    );
    if (!dst) return;
    setExportingLabel(isEn ? "Rendering cover…" : "正在渲染精装封面…");
    try {
      const effectiveCloth =
        clothColor ||
        (await extractClothColorFromUrl(
          mediaUrl("preview", orderedAssets[0].id),
        ));
      const canvas = await renderHardcoverToCanvas({
        albumTitle: draftTitle,
        albumSubtitle: draftSubtitle,
        volumeIndex: volumeNumber,
        assets: orderedAssets,
        coverLayout: normalizeCoverLayout(coverLayout, orderedAssets.length),
        clothColor: effectiveCloth,
        itemMetas,
      });
      const bytes = await canvasToBytes(canvas, "image/png");
      await api.savePhotobookExportFile(dst, bytes);
      store.pushToast(
        isEn ? "Exported hardcover PNG" : "已导出精装封面高清 PNG",
        "success",
      );
    } catch (err) {
      store.pushToast(
        isEn ? `Export failed: ${String(err)}` : `导出失败: ${String(err)}`,
        "error",
      );
    } finally {
      setExportingLabel(null);
    }
  };

  const handleExportFullPdf = async () => {
    if (spreads.length === 0) return;
    setExportOpen(false);
    const dst = await api.pickPhotobookSaveFileDialog(
      isEn ? "Export Full Photobook PDF" : "导出整本画册 PDF",
      `${safeFileSlug}.pdf`,
      "PDF Document",
      ["pdf"],
    );
    if (!dst) return;
    try {
      const pages: { width: number; height: number; jpegBytes: Uint8Array }[] = [];
      // Cover page first
      setExportingLabel(
        isEn ? "Rendering cover…" : "正在渲染封面页…",
      );
      const effectiveCloth =
        clothColor ||
        (await extractClothColorFromUrl(
          mediaUrl("preview", orderedAssets[0].id),
        ));
      const coverCanvas = await renderHardcoverToCanvas({
        albumTitle: draftTitle,
        albumSubtitle: draftSubtitle,
        volumeIndex: volumeNumber,
        assets: orderedAssets,
        coverLayout: normalizeCoverLayout(coverLayout, orderedAssets.length),
        clothColor: effectiveCloth,
        itemMetas,
        width: 1800,
        height: 1200,
      });
      pages.push({
        width: coverCanvas.width,
        height: coverCanvas.height,
        jpegBytes: await canvasToBytes(coverCanvas, "image/jpeg", 0.92),
      });

      for (let i = 0; i < spreads.length; i++) {
        setExportingLabel(
          isEn
            ? `Rendering PDF ${i + 1} / ${spreads.length}…`
            : `正在生成 PDF 第 ${i + 1} / ${spreads.length} 跨页…`,
        );
        const canvas = await renderSpreadToCanvas({
          albumTitle: draftTitle,
          albumSubtitle: draftSubtitle,
          volumeIndex: volumeNumber,
          spread: spreads[i],
          orderedAll: orderedAssets,
          itemMetas,
          chapters: chaptersMap,
          style: style === "annual" ? "annual" : "spread",
          paperTone: effectivePaperTone,
          isEn,
          width: 1800,
          height: 1160,
        });
        pages.push({
          width: canvas.width,
          height: canvas.height,
          jpegBytes: await canvasToBytes(canvas, "image/jpeg", 0.91),
        });
      }

      const pdfBytes = buildMultiPagePdfFromJpegs(pages);
      await api.savePhotobookExportFile(dst, pdfBytes);
      store.pushToast(
        isEn
          ? `Exported ${pages.length}-page photobook PDF`
          : `已导出整本画册 PDF（共 ${pages.length} 页）`,
        "success",
      );
    } catch (err) {
      store.pushToast(
        isEn ? `PDF export failed: ${String(err)}` : `PDF 导出失败: ${String(err)}`,
        "error",
      );
    } finally {
      setExportingLabel(null);
    }
  };

  const handleExportBatchJpgs = async () => {
    if (spreads.length === 0) return;
    setExportOpen(false);
    const dir = await api.pickFolderDialog(
      isEn ? "Select folder for photobook pages" : "选择整本逐页图片保存目录",
    );
    if (!dir) return;
    try {
      const files: { fileName: string; bytes: Uint8Array }[] = [];
      for (let i = 0; i < spreads.length; i++) {
        setExportingLabel(
          isEn
            ? `Rendering page ${i + 1} / ${spreads.length}…`
            : `正在渲染第 ${i + 1} / ${spreads.length} 跨页…`,
        );
        const canvas = await renderSpreadToCanvas({
          albumTitle: draftTitle,
          albumSubtitle: draftSubtitle,
          volumeIndex: volumeNumber,
          spread: spreads[i],
          orderedAll: orderedAssets,
          itemMetas,
          chapters: chaptersMap,
          style: style === "annual" ? "annual" : "spread",
          paperTone: effectivePaperTone,
          isEn,
          width: 2200,
          height: 1420,
        });
        files.push({
          fileName: `${safeFileSlug}_${pad2(i + 1)}.jpg`,
          bytes: await canvasToBytes(canvas, "image/jpeg", 0.93),
        });
      }
      await api.savePhotobookExportBatch(dir, files);
      store.pushToast(
        isEn
          ? `Exported ${files.length} photobook spreads`
          : `已批量导出 ${files.length} 张跨页高清图`,
        "success",
      );
    } catch (err) {
      store.pushToast(
        isEn ? `Batch export failed: ${String(err)}` : `批量导出失败: ${String(err)}`,
        "error",
      );
    } finally {
      setExportingLabel(null);
    }
  };

  const companionAlbums = useMemo(
    () =>
      store.albums.filter((a) => !activeAlbum || a.id !== activeAlbum.id),
    [store.albums, activeAlbum],
  );

  return (
    <div
      className={"pb-root" + (fullscreen ? " is-fullscreen" : "")}
      data-paper={effectivePaperTone}
    >
      <div
        className={"pb-desk" + (sidebarCollapsed ? " is-collapsed" : "")}
      >
        <PhotobookSidebar
          mode={sidebarMode}
          setMode={setSidebarMode}
          albums={store.albums}
          activeAlbum={activeAlbum}
          draftTitle={draftTitle}
          draftSubtitle={draftSubtitle}
          onChangeTitle={setDraftTitle}
          onChangeSubtitle={setDraftSubtitle}
          onCommitMeta={handleCommitMeta}
          orderedAssets={orderedAssets}
          coverFingerprint={effectiveCoverFp}
          style={style}
          coverLayout={normalizeCoverLayout(coverLayout, orderedAssets.length)}
          onChangeCoverLayout={handleCoverLayoutChange}
          clothColor={clothColor}
          onChangeClothColor={handleClothColorChange}
          paperTone={effectivePaperTone}
          onChangePaperTone={handlePaperToneChange}
          onSelectAlbum={(id) => void store.openAlbum(id, "photobook")}
          onReorderAssets={handleReorder}
          onSetCover={handleSetCover}
          onRemoveAsset={handleRemoveAsset}
          onFocusAsset={(assetId) => {
            const idx = spreads.findIndex((sp) =>
              sp.assets.some((a) => a.id === assetId),
            );
            if (idx >= 0) {
              setSpreadIndex(idx);
              if (style === "hardcover") setHardcoverOpen(true);
            }
          }}
          onSaveAsAlbum={() => void handleSaveAsAlbum()}
          onDeleteActiveAlbum={() => {
            if (activeAlbum) void store.deleteAlbum(activeAlbum.id);
          }}
          onGoGallery={() => store.setViewMode("grid")}
          isEn={isEn}
        />

        <div
          className="pb-stage"
          onWheel={handleStageWheel}
          onClick={() => {
            if (jumperOpen) setJumperOpen(false);
            if (exportOpen) setExportOpen(false);
          }}
        >
          {!fullscreen && (
            <button
              type="button"
              className="pb-stage-collapse"
              title={
                sidebarCollapsed
                  ? isEn
                    ? "Show sidebar"
                    : "展开左侧影集栏"
                  : isEn
                    ? "Hide sidebar"
                    : "折叠左侧影集栏"
              }
              onClick={() => setSidebarCollapsed((v) => !v)}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen size={15} />
              ) : (
                <PanelLeftClose size={15} />
              )}
            </button>
          )}

          {orderedAssets.length === 0 ? (
            <div className="pb-empty">
              <PickMark className="w-12 h-10 opacity-75" />
              <h2>{isEn ? "No picked photos yet" : "尚无入选照片"}</h2>
              <div className="flex items-center gap-2.5 mt-1">
                {!activeAlbum && filteredAssets.length > 0 && (
                  <button
                    type="button"
                    className="pb-primary-btn px-4"
                    onClick={() => setUseAllFilteredInDraft(true)}
                  >
                    {isEn ? "Preview Current Folder" : "直接预览当前目录"}
                  </button>
                )}
                <button
                  type="button"
                  className="pb-ghost-btn px-4"
                  onClick={() => store.setViewMode("grid")}
                >
                  <span>{isEn ? "Go to Gallery" : "前往画廊"}</span>
                  <ArrowUpRight size={14} />
                </button>
              </div>
            </div>
          ) : isHardcoverClosed ? (
            <div
              onPointerDown={(e) => {
                if (e.button === 0) dragXRef.current = e.clientX;
              }}
              onPointerUp={(e) => {
                if (dragXRef.current == null) return;
                const dx = dragXRef.current - e.clientX;
                dragXRef.current = null;
                if (Math.abs(dx) > 42 && activeAlbum && store.albums.length > 1) {
                  cycleAlbum(dx > 0 ? 1 : -1);
                }
              }}
              className="w-full h-full flex items-center justify-center"
            >
              <HardcoverLayout
                albumTitle={draftTitle}
                albumSubtitle={draftSubtitle}
                volumeNumber={volumeNumber}
                assets={orderedAssets}
                coverLayout={normalizeCoverLayout(
                  coverLayout,
                  orderedAssets.length,
                )}
                clothColor={clothColor}
                itemMetas={itemMetas}
                companionAlbums={companionAlbums}
                isEn={isEn}
                onOpenBook={() => setHardcoverOpen(true)}
              />
            </div>
          ) : style === "annual" ? (
            <div
              className="w-full h-full flex items-center justify-center"
              onPointerDown={(e) => {
                if (e.button === 0) dragXRef.current = e.clientX;
              }}
              onPointerUp={(e) => {
                if (dragXRef.current == null) return;
                const dx = dragXRef.current - e.clientX;
                dragXRef.current = null;
                if (Math.abs(dx) > 40) {
                  stepPage(dx > 0 ? 1 : -1);
                }
              }}
            >
              {currentSpread && (
                <AnnualLayout
                  albumTitle={draftTitle}
                  albumSubtitle={draftSubtitle}
                  volumeNumber={volumeNumber}
                  spread={currentSpread}
                  totalCount={orderedAssets.length}
                  itemMetas={itemMetas}
                  chapters={chaptersMap}
                  isEn={isEn}
                  onOpenLoupe={(assetId) => {
                    store.setSelectedIds([assetId], assetId);
                    store.setViewMode("loupe");
                  }}
                />
              )}
            </div>
          ) : (
            <div
              className="pb-book-space"
              onPointerDown={(e) => {
                if (e.button === 0) dragXRef.current = e.clientX;
              }}
              onPointerUp={(e) => {
                if (dragXRef.current == null) return;
                const dx = dragXRef.current - e.clientX;
                dragXRef.current = null;
                if (Math.abs(dx) > 38) {
                  stepPage(dx > 0 ? 1 : -1);
                } else if (
                  !(e.target as HTMLElement).closest(
                    "button, input, figcaption, h1",
                  )
                ) {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const rel = (e.clientX - rect.left) / rect.width;
                  if (rel < 0.25) stepPage(-1);
                  else if (rel > 0.75) stepPage(1);
                }
              }}
            >
              <div className="pb-folio">
                {currentSpreadNode}
                {turnAnim && currentSpreadNode && (
                  <PageTurnLayer
                    key={turnAnim.seq}
                    forward={turnAnim.forward}
                    oldContent={turnAnim.oldNode}
                    newContent={currentSpreadNode}
                    reducedMotion={reducedMotion}
                  />
                )}
              </div>
            </div>
          )}

          {/* Hardcover B quick bar on stage */}
          {style === "hardcover" && orderedAssets.length > 0 && (
            <div
              className="pb-binding-actions"
              onClick={(e) => e.stopPropagation()}
            >
              {isHardcoverClosed && (
                <>
                  <span className="text-xs text-[var(--pb-muted)] px-1">
                    {isEn ? "Cover" : "封面"}
                  </span>
                  {([1, 2, 4] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      disabled={n > orderedAssets.length}
                      aria-pressed={
                        normalizeCoverLayout(coverLayout, orderedAssets.length) ===
                        n
                      }
                      onClick={() => handleCoverLayoutChange(n)}
                    >
                      {n === 1
                        ? isEn
                          ? "1"
                          : "单图"
                        : n === 2
                          ? isEn
                            ? "2"
                            : "双图"
                          : isEn
                            ? "4"
                            : "四图"}
                    </button>
                  ))}
                </>
              )}
              <button
                type="button"
                onClick={() => setHardcoverOpen((v) => !v)}
              >
                <BookOpen size={14} />
                {isHardcoverClosed
                  ? isEn
                    ? "Open Book"
                    : "翻开相簿"
                  : isEn
                    ? "Close Cover"
                    : "合上相簿"}
              </button>
              {isHardcoverClosed && activeAlbum && store.albums.length > 1 && (
                <>
                  <button
                    type="button"
                    title={isEn ? "Previous album" : "上一本"}
                    onClick={() => cycleAlbum(-1)}
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    title={isEn ? "Next album" : "下一本"}
                    onClick={() => cycleAlbum(1)}
                  >
                    <ChevronRight size={14} />
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom dark binding & pagination bar */}
      <footer className="pb-bar">
        <div className="pb-styles" role="group" aria-label={isEn ? "Binding style" : "相簿装帧"}>
          <span>{isEn ? "Binding" : "装帧"}</span>
          {(
            [
              ["spread", "A", isEn ? "Open Spread" : "摊开摄影集"],
              ["hardcover", "B", isEn ? "Hardcover" : "精装收藏"],
              ["annual", "C", isEn ? "Photo Annual" : "摄影年鉴"],
            ] as const
          ).map(([id, code, label], idx) => (
            <button
              key={id}
              type="button"
              aria-pressed={style === id}
              title={isEn ? `Key ${idx + 1}` : `数字键 ${idx + 1}`}
              onClick={() => handleStyleChange(id)}
            >
              <i>{code}</i>
              {label}
            </button>
          ))}
        </div>

        <div className="pb-bar-right">
          {/* Export popover */}
          <div className="pb-nav" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              disabled={orderedAssets.length === 0 || Boolean(exportingLabel)}
              onClick={() => {
                setJumperOpen(false);
                setExportOpen((v) => !v);
              }}
              title={isEn ? "Export photobook" : "导出画册或原片"}
              className="gap-1.5 px-2.5"
            >
              {exportingLabel ? (
                <>
                  <Loader2 size={14} className="animate-spin text-[var(--pb-signal)]" />
                  <span className="text-xs">{exportingLabel}</span>
                </>
              ) : (
                <>
                  <Download size={14} />
                  <span className="text-xs">{isEn ? "Export" : "导出画册"}</span>
                </>
              )}
            </button>
            {exportOpen && (
              <div className="pb-popover">
                <button
                  type="button"
                  disabled={!currentSpread}
                  onClick={() => void handleExportCurrentSpread()}
                >
                  <span>{isEn ? "Current Spread PNG" : "导出当前跨页 PNG"}</span>
                  <span className="text-[10px] font-mono opacity-60">2200px</span>
                </button>
                <button
                  type="button"
                  disabled={orderedAssets.length === 0}
                  onClick={() => void handleExportHardcover()}
                >
                  <span>{isEn ? "Hardcover PNG" : "导出精装封面 PNG"}</span>
                  <span className="text-[10px] font-mono opacity-60">2000px</span>
                </button>
                <button
                  type="button"
                  disabled={spreads.length === 0}
                  onClick={() => void handleExportFullPdf()}
                >
                  <span>{isEn ? "Full Book PDF" : "导出整本画册 PDF"}</span>
                  <span className="text-[10px] font-mono opacity-60">
                    {spreads.length + 1}P
                  </span>
                </button>
                <button
                  type="button"
                  disabled={spreads.length === 0}
                  onClick={() => void handleExportBatchJpgs()}
                >
                  <span>{isEn ? "All Spreads JPG" : "批量导出逐页 JPG"}</span>
                  <span className="text-[10px] font-mono opacity-60">
                    {spreads.length}P
                  </span>
                </button>
                <div className="my-1 border-t border-white/10" />
                <button
                  type="button"
                  onClick={() => {
                    setExportOpen(false);
                    store.setExportModalOpen(true);
                  }}
                >
                  <span>
                    {isEn ? "Export Original RAW / JPG" : "导出影集原片 (RAW / JPG)"}
                  </span>
                </button>
              </div>
            )}
          </div>

          <span className="pb-bar-divider" aria-hidden="true" />

          {/* Spread navigation + quick thumbnail jumper */}
          <div className="pb-nav" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              disabled={isHardcoverClosed || safeSpreadIndex <= 0}
              title={isEn ? "Previous spread" : "上一跨页"}
              onClick={() => stepPage(-1)}
            >
              <ArrowLeft size={15} />
            </button>
            <button
              type="button"
              className="pb-page-trigger"
              disabled={spreads.length === 0}
              title={isEn ? "Jump to spread" : "点击展开跨页目录"}
              onClick={() => {
                setExportOpen(false);
                setJumperOpen((v) => !v);
              }}
            >
              <span>{isHardcoverClosed || spreads.length === 0 ? "00" : pad2(safeSpreadIndex + 1)}</span>
              <small>/ {pad2(spreads.length)}</small>
            </button>
            <button
              type="button"
              disabled={
                spreads.length === 0 ||
                (!isHardcoverClosed && safeSpreadIndex >= spreads.length - 1)
              }
              title={isEn ? "Next spread" : "下一跨页"}
              onClick={() => stepPage(1)}
            >
              <ArrowRight size={15} />
            </button>

            {jumperOpen && spreads.length > 0 && (
              <div className="pb-popover pb-jumper">
                {spreads.map((sp) => (
                  <button
                    key={sp.index}
                    type="button"
                    className="pb-jumper-item"
                    aria-current={sp.index === safeSpreadIndex}
                    onClick={() => {
                      setSpreadIndex(sp.index);
                      if (style === "hardcover") setHardcoverOpen(true);
                      setJumperOpen(false);
                    }}
                  >
                    <img
                      src={mediaUrl("thumb", sp.assets[0].id)}
                      alt=""
                      draggable={false}
                    />
                    <span>
                      {pad2(sp.index + 1)} / {sp.assets.length}P
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <span className="pb-bar-divider" aria-hidden="true" />

          <button
            type="button"
            className="h-8 w-8 inline-flex items-center justify-center hover:bg-white/10"
            title={
              fullscreen
                ? isEn
                  ? "Exit focus mode (Esc)"
                  : "退出专注阅读 (Esc)"
                : isEn
                  ? "Focus reading mode (F)"
                  : "专注阅读 (F)"
            }
            onClick={() => setFullscreen((v) => !v)}
          >
            {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </footer>
    </div>
  );
};
