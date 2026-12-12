import React, { useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Camera,
  Check,
  ClipboardCopy,
  Download,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Loader2,
  Plus,
  RotateCcw,
  Undo2,
  Redo2,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import * as api from "../lib/api";
import {
  CANVAS_BG_SWATCHES,
  DEFAULT_STUDIO_STATE,
  FALLBACK_CAMERA_CATALOG,
  STUDIO_ASPECT_PRESETS,
  STUDIO_EXIF_WIDGETS,
  STUDIO_TEMPLATES,
  resolveCanvasDimensions,
  resolveStudioCamera,
  formatStudioExifParts,
  restoreStudioState,
  orientedAspectLabel,
  panStudioPhoto,
  type StudioPhotoBox,
} from "../lib/cameraStudioLayout";
import { renderCameraStudioCanvas } from "../lib/drawCameraStudio";
import {
  getBundledCameraBody,
  loadStudioCameraBody,
  type StudioCameraBody,
} from "../lib/studioCameraBody";
import { usePhotoStore } from "../store/usePhotoStore";
import { useStudioHistory } from "../hooks/useStudioHistory";
import { StudioPhotoPicker } from "./StudioPhotoPicker";
import { CameraPhotoCalibratorModal } from "./CameraPhotoCalibratorModal";
import {
  type CameraMatchResult,
  type CameraModelSpec,
  type ExifFrameFormat,
  type ExifFrameSaveResult,
  type MediaAsset,
  type StudioCanvasState,
  type StudioDraft,
  type StudioTemplateId,
} from "../types/media";

type LeftTab = "templates" | "cameras" | "widgets" | "drafts";

const OUTPUT_FORMATS: { id: ExifFrameFormat; label: string }[] = [
  { id: "jpg", label: "JPG" },
  { id: "png", label: "PNG" },
  { id: "webp", label: "WebP" },
];

const EXPORT_LONG_EDGES = [
  { value: 2048, label: "2K (2048px)" },
  { value: 3200, label: "3K (3200px)" },
  { value: 4096, label: "4K (4096px)" },
];

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("加载照片失败"));
    img.src = src;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  format: ExifFrameFormat,
  quality: number,
): Promise<Blob> {
  const mime =
    format === "png"
      ? "image/png"
      : format === "webp"
        ? "image/webp"
        : "image/jpeg";
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("画布编码失败"));
      },
      mime,
      format === "png" ? undefined : Math.max(0.5, Math.min(1, quality / 100)),
    );
  });
}

function confidenceLabel(confidence: string): string {
  switch (confidence) {
    case "exact":
      return "EXIF 精确匹配";
    case "series":
      return "同系列推荐";
    case "brand":
      return "同品牌推荐";
    default:
      return "未识别机型";
  }
}

function TemplateMiniPreview({ id, active }: { id: StudioTemplateId; active: boolean }) {
  const stroke = active ? "#F59E0B" : "rgba(255,255,255,0.28)";
  const camFill = active ? "rgba(245,158,11,0.38)" : "rgba(255,255,255,0.16)";
  const photoFill = active ? "rgba(245,158,11,0.18)" : "rgba(255,255,255,0.08)";

  return (
    <svg viewBox="0 0 84 64" className="w-full h-16 rounded-lg bg-[#0d0f14] border border-white/[0.06]">
      {id === "mirror_top" && (
        <>
          <rect x="26" y="7" width="32" height="16" rx="3" fill={camFill} stroke={stroke} strokeWidth="1" />
          <rect x="14" y="29" width="56" height="29" rx="2.5" fill={photoFill} stroke={stroke} strokeWidth="1" />
        </>
      )}
      {id === "mirror_bottom" && (
        <>
          <rect x="14" y="6" width="56" height="29" rx="2.5" fill={photoFill} stroke={stroke} strokeWidth="1" />
          <rect x="26" y="41" width="32" height="16" rx="3" fill={camFill} stroke={stroke} strokeWidth="1" />
        </>
      )}
      {id === "gallery_footnote" && (
        <>
          <rect x="9" y="6" width="66" height="39" rx="2.5" fill={photoFill} stroke={stroke} strokeWidth="1" />
          <rect x="10" y="50" width="18" height="5" rx="1.5" fill={camFill} />
          <rect x="34" y="50" width="18" height="5" rx="1.5" fill={photoFill} />
          <rect x="57" y="48" width="17" height="10" rx="2" fill={camFill} stroke={stroke} strokeWidth="0.9" />
        </>
      )}
      {id === "side_profile" && (
        <>
          <rect x="7" y="7" width="46" height="50" rx="2.5" fill={photoFill} stroke={stroke} strokeWidth="1" />
          <rect x="58" y="18" width="19" height="14" rx="2.5" fill={camFill} stroke={stroke} strokeWidth="0.9" />
          <rect x="59" y="38" width="17" height="4" rx="1" fill={photoFill} />
          <rect x="59" y="46" width="17" height="4" rx="1" fill={photoFill} />
        </>
      )}
      {id === "editorial_spread" && (
        <>
          <rect x="4" y="4" width="48" height="56" rx="1" fill={photoFill} stroke={stroke} strokeWidth="1" />
          <rect x="57" y="18" width="21" height="15" rx="2.5" fill={camFill} stroke={stroke} strokeWidth="0.9" />
          <rect x="59" y="39" width="17" height="3.5" rx="1" fill={photoFill} />
          <rect x="59" y="46" width="13" height="3.5" rx="1" fill={photoFill} />
        </>
      )}
      {id === "daily_journal" && (
        <>
          <rect x="12" y="6" width="18" height="5" rx="1" fill={camFill} />
          <rect x="12" y="15" width="60" height="30" rx="2.5" fill={photoFill} stroke={stroke} strokeWidth="1" />
          <rect x="12" y="49" width="18" height="10" rx="2" fill={camFill} stroke={stroke} strokeWidth="0.9" />
          <rect x="35" y="50" width="37" height="4" rx="1" fill={photoFill} />
          <rect x="35" y="56" width="26" height="3" rx="1" fill={camFill} />
        </>
      )}
    </svg>
  );
}

export const CreativeStudioModal: React.FC = () => {
  const store = usePhotoStore();
  const isOpen = store.creativeStudioOpen;

  const photoAssets = useMemo(
    () => store.assets.filter((a) => a.kind !== "video"),
    [store.assets],
  );

  const [activeAssetId, setActiveAssetId] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [photoPickerOpen, setPhotoPickerOpen] = useState(false);
  const [leftTab, setLeftTab] = useState<LeftTab>("templates");

  const [cameras, setCameras] = useState<CameraModelSpec[]>(
    FALLBACK_CAMERA_CATALOG,
  );
  const [brandFilter, setBrandFilter] = useState<string>("ALL");
  const [cameraSearch, setCameraSearch] = useState("");
  const [widgetFilter, setWidgetFilter] = useState<
    "all" | "time" | "params" | "palette"
  >("all");
  const [drafts, setDrafts] = useState<StudioDraft[]>([]);

  const [matchResult, setMatchResult] = useState<CameraMatchResult | null>(
    null,
  );
  const [paletteColors, setPaletteColors] = useState<string[]>([]);

  const [source, setSource] = useState<{ id: string; image: HTMLImageElement } | null>(null);
  const [includeSourceMetadata, setIncludeSourceMetadata] = useState(false);
  const [sourceDims, setSourceDims] = useState<[number, number]>([1600, 1200]);
  const [loadingSource, setLoadingSource] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);

  const [loadedCameraBody, setLoadedCameraBody] = useState<{
    camera: CameraModelSpec;
    revision: number;
    body: StudioCameraBody | null;
  } | null>(null);
  const [zoomMode, setZoomMode] = useState<"fit" | number>("fit");

  const [outputFormat, setOutputFormat] = useState<ExifFrameFormat>("jpg");
  const [exportLongEdge, setExportLongEdge] = useState<number>(3200);
  const [jpegQuality, setJpegQuality] = useState<number>(94);
  const [outputDirOverride, setOutputDirOverride] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<ExifFrameSaveResult | null>(null);

  // Interactive camera photo calibrator & batch pack import state
  const [calibratorOpen, setCalibratorOpen] = useState(false);
  const [calibratorTarget, setCalibratorTarget] =
    useState<CameraModelSpec | null>(null);
  const [cameraImgRev, setCameraImgRev] = useState(0);
  const [importingPack, setImportingPack] = useState(false);

  const history = useStudioHistory(isOpen && !calibratorOpen && !saving);
  const { studio, update: updateStudio } = history;
  const photoBox = useRef<StudioPhotoBox | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; start: StudioCanvasState } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const saveAbortRef = useRef<AbortController | null>(null);

  const currentAsset: MediaAsset | null = useMemo(() => {
    if (activeAssetId) {
      const found = photoAssets.find((a) => a.id === activeAssetId);
      if (found) return found;
    }
    return photoAssets[0] ?? null;
  }, [activeAssetId, photoAssets]);

  const sourceImg = source && source.id === currentAsset?.id ? source.image : null;
  const captureTime = useMemo(() => formatStudioExifParts(currentAsset), [currentAsset]);
  const confirmedCamera = resolveStudioCamera(studio, matchResult, cameras);
  const activeCamera = confirmedCamera ?? matchResult?.matched ?? cameras[0] ?? FALLBACK_CAMERA_CATALOG[0];
  const cameraName = confirmedCamera?.displayName ??
    (matchResult?.rawExifModel || currentAsset?.exif.cameraModel || "").trim();
  const matchLabel = studio.manualCamera && confirmedCamera ? "手动指定" :
    confidenceLabel(matchResult?.confidence ?? "fallback");
  const renderState = useMemo(() => ({
    ...studio,
    cameraId: confirmedCamera?.id ?? "",
    colorwayId: studio.manualCamera ? studio.colorwayId : confirmedCamera?.colorways[0]?.id ?? "black",
    showCameraBody: Boolean(confirmedCamera) && studio.showCameraBody,
  }), [studio, confirmedCamera]);

  const brands = useMemo(() => {
    const set = new Set<string>();
    for (const c of cameras) set.add(c.brand);
    return ["ALL", ...Array.from(set)];
  }, [cameras]);

  const filteredCameras = useMemo(() => {
    const q = cameraSearch.trim().toLowerCase();
    return cameras.filter((c) => {
      if (brandFilter !== "ALL" && c.brand !== brandFilter) return false;
      if (!q) return true;
      return (
        c.displayName.toLowerCase().includes(q) ||
        c.brand.toLowerCase().includes(q) ||
        c.series.toLowerCase().includes(q) ||
        c.exifAliases.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [cameras, brandFilter, cameraSearch]);

  // Initialize modal on open
  useEffect(() => {
    if (!isOpen) return;
    setActiveAssetId(store.creativeStudioAssetId ?? photoAssets[0]?.id ?? null);
    setLastSaved(null);
    setPhotoPickerOpen(false);
    setIncludeSourceMetadata(false);
    history.reset({ ...studio, manualCamera: false, photoOffsetX: 0, photoOffsetY: 0 });
    setSource(null);
    setZoomMode("fit");
    const fmt = store.settings.frameDefaultFormat;
    setOutputFormat(fmt === "png" || fmt === "webp" ? fmt : "jpg");
    setJpegQuality(store.settings.frameDefaultQuality ?? 94);

    let cancelled = false;
    void api
      .studioListCameraModels()
      .then((list) => {
        if (!cancelled && list.length > 0) setCameras(list);
      })
      .catch(() => { if (!cancelled) store.pushToast("机身库加载失败，正在使用备用列表", "warn"); });
    void api
      .studioListDrafts()
      .then((list) => {
        if (!cancelled) setDrafts(list);
      })
      .catch(() => { if (!cancelled) store.pushToast("草稿列表加载失败", "warn"); });

    return () => {
      cancelled = true;
      saveAbortRef.current?.abort();
      saveAbortRef.current = null;
    };
  }, [isOpen, store.creativeStudioAssetId]);

  // Load edited photo preview + run smart EXIF camera auto-match when asset changes
  useEffect(() => {
    if (!isOpen || !currentAsset) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    setLoadingSource(true);
    setSource(null);
    setMatchResult(null);
    setPaletteColors([]);
    setSourceError(null);
    setLastSaved(null);

    void (async () => {
      try {
        const [{ size, image }, match] = await Promise.all([
          api.prepareExifFrameSource(currentAsset.id, false),
          api.studioMatchCamera(currentAsset.id).catch(() => null),
        ]);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(image);
        const img = await loadHtmlImage(objectUrl);
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        setSource({ id: currentAsset.id, image: img });
        setSourceDims([size[0] || img.naturalWidth, size[1] || img.naturalHeight]);

        if (match) {
          setMatchResult(match);
          if (match.paletteColors && match.paletteColors.length > 0) {
            setPaletteColors(match.paletteColors);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setSourceError(String(err));
        }
      } finally {
        if (!cancelled) setLoadingSource(false);
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [isOpen, currentAsset?.id, retry]);

  const bundledBody = getBundledCameraBody(activeCamera.id);
  const hasRealCameraPhoto = Boolean(
    confirmedCamera && (activeCamera.isCustom || activeCamera.customImagePath || bundledBody),
  );
  const currentCameraBody =
    loadedCameraBody?.camera === activeCamera &&
    loadedCameraBody.revision === cameraImgRev
      ? loadedCameraBody
      : null;
  const cameraBody = currentCameraBody?.body ?? null;
  const loadingCameraBody = hasRealCameraPhoto && !currentCameraBody;
  const renderCamera = useMemo(
    () =>
      !confirmedCamera
        ? { ...activeCamera, displayName: cameraName, brand: "", accentToken: null }
        : !cameraBody && bundledBody && activeCamera.customImagePath
        ? { ...activeCamera, ...bundledBody.illustration }
        : activeCamera,
    [activeCamera, bundledBody, cameraBody, cameraName, confirmedCamera],
  );
  const canExport = Boolean(sourceImg) && !sourceError && !loadingSource && !loadingCameraBody && !saving;

  useEffect(() => {
    if (!isOpen || !hasRealCameraPhoto) {
      setLoadedCameraBody(null);
      return;
    }
    let cancelled = false;
    void loadStudioCameraBody(
      activeCamera,
      api.studioReadCustomCameraImage,
      loadHtmlImage,
    ).then((body) => {
      if (!cancelled) {
        setLoadedCameraBody({ camera: activeCamera, revision: cameraImgRev, body });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeCamera, hasRealCameraPhoto, cameraImgRev]);

  const previewDims = useMemo(
    () =>
      resolveCanvasDimensions(
        studio.aspectPreset,
        studio.orientation,
        sourceDims[0],
        sourceDims[1],
        1200,
      ),
    [studio.aspectPreset, studio.orientation, sourceDims],
  );

  const exportDims = useMemo(
    () =>
      resolveCanvasDimensions(
        studio.aspectPreset,
        studio.orientation,
        sourceDims[0],
        sourceDims[1],
        exportLongEdge,
      ),
    [studio.aspectPreset, studio.orientation, sourceDims, exportLongEdge],
  );

  // Live canvas redraw
  useEffect(() => {
    if (!isOpen || !sourceImg || !canvasRef.current) return;
    renderCameraStudioCanvas({
      canvas: canvasRef.current,
      onPhotoBox: box => { photoBox.current = box; },
      width: previewDims.width,
      height: previewDims.height,
      photo: sourceImg,
      asset: currentAsset,
      camera: renderCamera,
      cameraBody,
      paletteColors,
      state: renderState,
    });
  }, [
    isOpen,
    sourceImg,
    currentAsset,
    renderCamera,
    cameraBody,
    paletteColors,
    renderState,
    previewDims,
  ]);

  useEffect(() => setLastSaved(null), [studio, outputFormat, includeSourceMetadata, exportLongEdge, jpegQuality]);

  if (!isOpen) return null;

  const resetCrop = () => updateStudio({ photoZoom: 1, photoOffsetX: 0, photoOffsetY: 0 });
  const canPan = !!sourceImg && studio.photoFit !== "contain";
  const canvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * previewDims.width / rect.width,
      y: (e.clientY - rect.top) * previewDims.height / rect.height,
    };
  };

  const applyTemplate = (templateId: StudioTemplateId) => {
    const meta = STUDIO_TEMPLATES.find((t) => t.id === templateId);
    updateStudio({
      templateId,
      orientation: meta?.defaultOrientation ?? studio.orientation,
      aspectPreset: meta?.defaultAspect ?? studio.aspectPreset,
    });
  };

  const handleRematchCamera = () => {
    updateStudio({ manualCamera: false });
    setRetry(v => v + 1);
  };

  const handleSaveDraft = async () => {
    if (!currentAsset || !canExport) return;
    const tmpl = STUDIO_TEMPLATES.find((t) => t.id === studio.templateId);
    const draft: StudioDraft = {
      id: `draft-${Date.now()}`,
      name: `${tmpl?.name ?? "创意作品"} ${cameraName || currentAsset.stem}`,
      assetId: currentAsset.id,
      templateId: studio.templateId,
      cameraId: renderState.cameraId,
      stateJson: JSON.stringify({ ...renderState, showCameraBody: studio.showCameraBody }),
      updatedAt: Math.floor(Date.now() / 1000),
    };
    try {
      const saved = await api.studioSaveDraft(draft);
      setDrafts((prev) => [saved, ...prev.filter((d) => d.id !== saved.id)]);
      store.pushToast("已保存到创意工坊草稿箱", "success");
    } catch (err) {
      store.pushToast(`保存草稿失败: ${String(err)}`, "error");
    }
  };

  const handleLoadDraft = (draft: StudioDraft) => {
    if (saving) return;
    try {
      if (!photoAssets.some(a => a.id === draft.assetId)) {
        store.pushToast("草稿原片不在当前目录，请先打开原片所在目录", "warn");
        return;
      }
      const restored = restoreStudioState(draft.stateJson);
      if (restored.cameraId && !cameras.some(c => c.id === restored.cameraId)) {
        store.pushToast("草稿使用的机身不可用，请先恢复机身素材", "warn");
        return;
      }
      history.reset(restored);
      setActiveAssetId(draft.assetId);
      setLastSaved(null);
      setPhotoPickerOpen(false);
      store.pushToast(`已载入草稿 ${draft.name}`, "success");
    } catch {
      store.pushToast("草稿数据已损坏，无法载入", "error");
    }
  };

  const handleDeleteDraft = async (draftId: string) => {
    try {
      await api.studioDeleteDraft(draftId);
      setDrafts((prev) => prev.filter((d) => d.id !== draftId));
      store.pushToast("已删除草稿", "neutral");
    } catch (err) {
      store.pushToast(`删除草稿失败: ${String(err)}`, "error");
    }
  };

  const handleCameraPhotoSaved = (updated: CameraModelSpec) => {
    setCameras((prev) => {
      const exists = prev.some((c) => c.id === updated.id);
      if (exists) {
        return prev.map((c) => (c.id === updated.id ? updated : c));
      }
      return [updated, ...prev];
    });
    updateStudio({
      cameraId: updated.id,
      colorwayId: updated.colorways[0]?.id ?? studio.colorwayId,
    });
    setCameraImgRev((r) => r + 1);
  };

  const handleClearCameraOverride = async (cameraId: string) => {
    try {
      const restored = await api.studioClearCameraPhoto(cameraId);
      setCameras((prev) =>
        prev.map((c) => (c.id === restored.id ? restored : c)),
      );
      setCameraImgRev((r) => r + 1);
      store.pushToast(`已恢复 ${restored.displayName} 的默认机身`, "neutral");
    } catch (err) {
      store.pushToast(`恢复失败: ${String(err)}`, "error");
    }
  };

  const handleImportCameraPack = async () => {
    const folder = await api.pickFolderDialog(
      "选择包含相机机背产品图的素材包目录（按机型名或 EXIF 别名自动匹配）",
    );
    if (!folder) return;
    setImportingPack(true);
    try {
      const res = await api.studioImportCameraPack(folder, true);
      if (res.updatedCameras.length > 0) {
        const updatedMap = new Map(res.updatedCameras.map((c) => [c.id, c]));
        setCameras((prev) => prev.map((c) => updatedMap.get(c.id) ?? c));
        setCameraImgRev((r) => r + 1);
      }
      store.pushToast(
        res.matchedCount > 0
          ? `素材包导入完成：成功升级 ${res.matchedCount} 款机型实机图${res.skippedCount > 0 ? `，跳过 ${res.skippedCount} 个未匹配文件` : ""}`
          : "目录中未找到与内置机型名称匹配的图片（如 ILCE-6700.jpg / lumix-s5.png）",
        res.matchedCount > 0 ? "success" : "warn",
      );
    } catch (err) {
      store.pushToast(`批量导入素材包失败: ${String(err)}`, "error");
    } finally {
      setImportingPack(false);
    }
  };

  const handleDeleteCustomCamera = async (cameraId: string) => {
    try {
      await api.studioDeleteCustomCamera(cameraId);
      const remaining = cameras.filter((c) => c.id !== cameraId);
      setCameras(remaining.length > 0 ? remaining : FALLBACK_CAMERA_CATALOG);
      if (confirmedCamera?.id === cameraId || matchResult?.matched.id === cameraId) {
        if (confirmedCamera?.id === cameraId) updateStudio({ manualCamera: false });
        setRetry(v => v + 1);
      }
      store.pushToast("已移除自定义机身", "neutral");
    } catch (err) {
      store.pushToast(`删除机身失败: ${String(err)}`, "error");
    }
  };

  const handleExport = async (copyToClipboard: boolean) => {
    if (!currentAsset || !canExport) return;
    setSaving(true);
    const controller = new AbortController();
    saveAbortRef.current = controller;
    let hiUrl: string | null = null;
    try {
      // Reload full-resolution edited photo for crisp print/share export
      const { image } = await api.prepareExifFrameSource(currentAsset.id, true);
      controller.signal.throwIfAborted();
      hiUrl = URL.createObjectURL(image);
      const hiImg = await loadHtmlImage(hiUrl);
      controller.signal.throwIfAborted();

      const offscreen = document.createElement("canvas");
      renderCameraStudioCanvas({
        canvas: offscreen,
        width: exportDims.width,
        height: exportDims.height,
        photo: hiImg,
        asset: currentAsset,
        camera: renderCamera,
        cameraBody,
        paletteColors,
        state: renderState,
      });

      const blob = await canvasToBlob(offscreen, outputFormat, jpegQuality);
      const result = await api.studioSaveExport(
        {
          assetId: currentAsset.id,
          templateId: studio.templateId,
          cameraId: renderState.cameraId,
          outputFormat,
          includeSourceMetadata: outputFormat === "jpg" && includeSourceMetadata,
          outputDirOverride: outputDirOverride.trim() || null,
          copyToClipboard,
        },
        blob,
        controller.signal,
      );

      if (controller.signal.aborted) return;
      setLastSaved(result);
      store.pushToast(
        copyToClipboard
          ? result.copiedToClipboard
            ? "已导出高清作品并复制到剪贴板"
            : `已保存作品，但复制剪贴板失败: ${result.clipboardError ?? "未知错误"}`
          : `高清作品已保存 (${result.elapsedMs} ms)`,
        result.clipboardError ? "warn" : "success",
      );
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        store.pushToast(`导出失败: ${String(err)}`, "error");
      }
    } finally {
      if (hiUrl) URL.revokeObjectURL(hiUrl);
      setSaving(false);
    }
  };

  const resolvedOutputDir =
    outputDirOverride.trim() || store.frameOutputDirResolved || "系统图片目录 / Koma Studio";

  return (
    <div className="pv-backdrop-in fixed inset-0 z-50 bg-[#0b0d12]/92 backdrop-blur-xl flex flex-col text-zinc-100 select-none">
      {/* Top Studio Toolbar */}
      <header className="h-12 shrink-0 px-4 border-b border-white/[0.08] bg-[#11131a]/95 flex items-center justify-between gap-3">
        {/* Left: Title + Auto-Matched Camera Badge + Switch Photo */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/30 text-amber-300">
            <Sparkles className="w-3.5 h-3.5" />
            <span className="text-xs font-semibold tracking-wide">创意工坊</span>
          </div>

          <div className="relative">
            <button
              type="button"
              disabled={saving}
              onClick={() => setPhotoPickerOpen((v) => !v)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 transition"
            >
              <ImageIcon className="w-3.5 h-3.5 text-amber-400" />
              <span className="max-w-[140px] truncate">
                {currentAsset?.stem ?? "选择照片"}
              </span>
              <span className="text-[10px] text-zinc-500">更换</span>
            </button>

            {photoPickerOpen && (
              <StudioPhotoPicker photos={photoAssets} activeId={currentAsset?.id} onSelect={id => {
                if (id !== currentAsset?.id) {
                  setActiveAssetId(id);
                  history.reset({ ...studio, manualCamera: false, photoOffsetX: 0, photoOffsetY: 0 });
                }
                setPhotoPickerOpen(false);
              }} />
            )}
          </div>

          {sourceImg && (
            <button type="button" onClick={() => confirmedCamera ? handleRematchCamera() : setLeftTab("cameras")}
              title={confirmedCamera ? "按当前照片 EXIF 重新匹配" : "打开机身库手动选择"}
              className={`hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] ${
                confirmedCamera ? "bg-emerald-500/12 border-emerald-400/30 text-emerald-300" :
                  "bg-amber-500/10 border-amber-400/30 text-amber-300"
              }`}>
              <Wand2 className="w-3 h-3" />
              <span className="truncate max-w-44">{matchLabel} {confirmedCamera ? cameraName :
                matchResult && ["series", "brand"].includes(matchResult.confidence) ? activeCamera.displayName : "· 选择机身"}</span>
            </button>
          )}
        </div>

        {/* Center: Orientation + Zoom Controls */}
        <div className="flex items-center gap-2">
          <div className="flex items-center bg-white/[0.04] p-0.5 rounded-lg border border-white/[0.07]">
            <button
              type="button"
              onClick={() => updateStudio({ orientation: "landscape" })}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition ${
                studio.orientation === "landscape"
                  ? "bg-white/[0.14] text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              横版
            </button>
            <button
              type="button"
              onClick={() => updateStudio({ orientation: "portrait" })}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition ${
                studio.orientation === "portrait"
                  ? "bg-white/[0.14] text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              竖版
            </button>
          </div>

          <div className="hidden md:flex items-center gap-1 bg-white/[0.04] px-1.5 py-0.5 rounded-lg border border-white/[0.07] text-[11px] text-zinc-300 tabular-nums">
            <button
              type="button"
              onClick={() =>
                setZoomMode((z) =>
                  z === "fit" ? 75 : Math.max(40, z - 15),
                )
              }
              className="p-1 rounded hover:bg-white/[0.08]"
              title="缩小画布"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setZoomMode("fit")}
              className="px-1.5 py-0.5 rounded hover:bg-white/[0.08] min-w-[46px] text-center"
              title="适配屏幕"
            >
              {zoomMode === "fit" ? "适配" : `${zoomMode}%`}
            </button>
            <button
              type="button"
              onClick={() =>
                setZoomMode((z) =>
                  z === "fit" ? 115 : Math.min(180, z + 15),
                )
              }
              className="p-1 rounded hover:bg-white/[0.08]"
              title="放大画布"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
          </div>

          <span className="hidden xl:inline text-[11px] text-zinc-500 tabular-nums">
            {exportDims.width} × {exportDims.height}
          </span>
        </div>

        {/* Right: Save Draft / Copy / Export / Close */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!canExport}
            onClick={() => void handleSaveDraft()}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 transition"
          >
            <Save className="w-3.5 h-3.5 text-zinc-400" />
            保存草稿
          </button>

          <button
            type="button"
            disabled={!canExport}
            onClick={() => void handleExport(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs text-zinc-100 disabled:opacity-50 transition"
          >
            <ClipboardCopy className="w-3.5 h-3.5 text-amber-300" />
            复制成图
          </button>

          <button
            type="button"
            disabled={!canExport}
            onClick={() => void handleExport(false)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#111216] font-semibold text-xs disabled:opacity-50 transition"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            高清导出
          </button>

          <button
            type="button"
            onClick={() => store.closeCreativeStudio()}
            title="退出创意工坊 (Esc)"
            className="ml-1 p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main 3-Column Workstation */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Navigation Rail + Resource Drawer */}
        <aside className="w-[300px] shrink-0 border-r border-white/[0.08] bg-[#12141c] flex min-h-0">
          {/* Vertical Icon Rail */}
          <div className="w-14 shrink-0 border-r border-white/[0.06] py-2.5 flex flex-col items-center gap-1.5 bg-[#0f1118]">
            {(
              [
                { id: "templates", label: "模板", Icon: LayoutGrid },
                { id: "cameras", label: "机身", Icon: Camera },
                { id: "widgets", label: "组件", Icon: Layers },
                { id: "drafts", label: "草稿", Icon: FolderOpen },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = leftTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLeftTab(id)}
                  className={`w-11 py-2 rounded-xl flex flex-col items-center justify-center gap-1 transition ${
                    active
                      ? "bg-amber-500/18 text-amber-300 border border-amber-400/35"
                      : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05] border border-transparent"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span className="text-[10px] font-medium">{label}</span>
                </button>
              );
            })}
          </div>

          {/* Left Drawer Body */}
          <div className="flex-1 min-w-0 overflow-y-auto p-3 space-y-3">
            {leftTab === "templates" && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-200">
                    智能相机排版模板
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    {STUDIO_TEMPLATES.length} 套
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {STUDIO_TEMPLATES.map((t) => {
                    const active = studio.templateId === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => applyTemplate(t.id)}
                        className={`text-left p-2.5 rounded-xl border transition space-y-2 ${
                          active
                            ? "bg-amber-500/10 border-amber-400/60"
                            : "bg-white/[0.02] border-white/[0.06] hover:bg-white/[0.05]"
                        }`}
                      >
                        <TemplateMiniPreview id={t.id} active={active} />
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-zinc-100">
                              {t.name}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400">
                              {t.defaultAspect}
                            </span>
                          </div>
                          <p className="text-[10px] text-zinc-400 mt-0.5">
                            {t.subtitle}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {leftTab === "cameras" && (
              <>
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold text-zinc-200">
                    相机机身素材库
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={importingPack}
                      onClick={() => void handleImportCameraPack()}
                      title="选择文件夹批量导入并自动抠图升级全部内置机型"
                      className="flex items-center gap-1 px-1.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-[10px] font-medium text-zinc-200 transition disabled:opacity-50"
                    >
                      {importingPack ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <FolderPlus className="w-3 h-3 text-amber-300" />
                      )}
                      素材包
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCalibratorTarget(null);
                        setCalibratorOpen(true);
                      }}
                      title="导入新机型产品图并自动去白底抠图"
                      className="flex items-center gap-1 px-1.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-[10px] font-medium text-amber-300 transition"
                    >
                      <Plus className="w-3 h-3" />
                      新增
                    </button>
                  </div>
                </div>

                {/* Search Input */}
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08]">
                  <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  <input
                    type="text"
                    value={cameraSearch}
                    onChange={(e) => setCameraSearch(e.target.value)}
                    placeholder="搜索型号如 S5 / X100VI / 907X"
                    className="bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none w-full"
                  />
                </div>

                {/* Brand Filter Pills */}
                <div className="flex flex-wrap gap-1">
                  {brands.map((brand) => {
                    const active = brandFilter === brand;
                    return (
                      <button
                        key={brand}
                        type="button"
                        onClick={() => setBrandFilter(brand)}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition ${
                          active
                            ? "bg-amber-500 text-[#111216]"
                            : "bg-white/[0.05] text-zinc-400 hover:text-zinc-100"
                        }`}
                      >
                        {brand === "ALL" ? "全部" : brand}
                      </button>
                    );
                  })}
                </div>

                {/* Camera List */}
                <div className="space-y-1.5">
                  {filteredCameras.map((cam) => {
                    const active = cam.id === confirmedCamera?.id;
                    const isMatched = matchResult?.matched.id === cam.id && matchResult.confidence !== "fallback";
                    return (
                      <div
                        key={cam.id}
                        role="button"
                        tabIndex={0}
                        onClick={() =>
                          updateStudio({
                            cameraId: cam.id,
                            colorwayId: cam.colorways[0]?.id ?? "black",
                          })
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            updateStudio({
                              cameraId: cam.id,
                              colorwayId: cam.colorways[0]?.id ?? "black",
                            });
                          }
                        }}
                        className={`p-2.5 rounded-xl border transition cursor-pointer ${
                          active
                            ? "bg-amber-500/12 border-amber-400/60"
                            : "bg-white/[0.02] border-white/[0.06] hover:bg-white/[0.05]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-zinc-100 truncate">
                              {cam.displayName}
                            </div>
                            <div className="text-[10px] text-zinc-500 mt-0.5">
                              {cam.series}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {(cam.customImagePath || getBundledCameraBody(cam.id)) && (
                              <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
                                实机图
                              </span>
                            )}
                            {isMatched && (
                              <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
                                推荐
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCalibratorTarget(cam);
                                setCalibratorOpen(true);
                              }}
                              title={`为 ${cam.displayName} 绑定或替换实机照片`}
                              className="p-1 rounded text-zinc-500 hover:text-amber-300 hover:bg-amber-500/12"
                            >
                              <Upload className="w-3 h-3" />
                            </button>
                            {!cam.isCustom && Boolean(cam.customImagePath) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleClearCameraOverride(cam.id);
                                }}
                                title="恢复默认机身"
                                aria-label="恢复默认机身"
                                className="p-1 rounded text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.08]"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            )}
                            {cam.isCustom && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleDeleteCustomCamera(cam.id);
                                }}
                                title="删除自定义机身"
                                className="p-1 rounded text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        {cam.colorways.length > 0 && (
                          <div className="mt-2 flex items-center gap-1.5">
                            {cam.colorways.slice(0, 6).map((cw) => (
                              <span
                                key={cw.id}
                                title={cw.name}
                                className="w-3.5 h-3.5 rounded-full border border-white/25"
                                style={{
                                  background: `linear-gradient(135deg, ${cw.topPlateHex} 45%, ${cw.bodyHex} 55%)`,
                                }}
                              />
                            ))}
                            <span className="text-[10px] text-zinc-500 ml-auto">
                              {cam.colorways.length} 配色
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {leftTab === "widgets" && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-200">
                    模块化 EXIF 组件
                  </span>
                </div>
                <div className="flex gap-1">
                  {(
                    [
                      { id: "all", label: "全部" },
                      { id: "time", label: "时间" },
                      { id: "params", label: "参数" },
                      { id: "palette", label: "色卡" },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setWidgetFilter(cat.id)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition ${
                        widgetFilter === cat.id
                          ? "bg-amber-500 text-[#111216]"
                          : "bg-white/[0.05] text-zinc-400 hover:text-zinc-100"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>

                <div className="space-y-1.5">
                  {STUDIO_EXIF_WIDGETS.filter(
                    (w) =>
                      widgetFilter === "all" ||
                      w.category === widgetFilter ||
                      w.id === "none",
                  ).map((w) => {
                    const active = studio.exifWidget === w.id;
                    const missingTime = w.category === "time" &&
                      !(w.id === "time_big" ? captureTime.timeHm : captureTime.dateIso);
                    return (
                      <button
                        key={w.id}
                        type="button"
                        disabled={missingTime}
                        onClick={() => updateStudio({ exifWidget: w.id })}
                        className={`w-full text-left p-2.5 rounded-xl border transition ${
                          active
                            ? "bg-amber-500/12 border-amber-400/60"
                            : "bg-white/[0.02] border-white/[0.06] hover:bg-white/[0.05]"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-zinc-100">
                            {w.name}
                          </span>
                          {active && (
                            <Check className="w-3.5 h-3.5 text-amber-400" />
                          )}
                        </div>
                        <p className="text-[10px] text-zinc-400 mt-0.5">
                          {missingTime ? "原片缺少拍摄时间，成图将隐藏此项" : w.hint}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {leftTab === "drafts" && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-200">
                    创意草稿箱
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    {drafts.length} 份
                  </span>
                </div>
                {drafts.length === 0 ? (
                  <div className="py-10 text-center space-y-2 text-zinc-500">
                    <FolderOpen className="w-7 h-7 mx-auto opacity-40" />
                    <p className="text-xs">暂无已保存草稿</p>
                    <p className="text-[10px]">
                      点击右上角「保存草稿」即可随时留存排版方案
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {drafts.map((d) => (
                      <div
                        key={d.id}
                        className="p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.07] space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-zinc-100 truncate">
                              {d.name}
                            </div>
                            <div className="text-[10px] text-zinc-500 mt-0.5">
                              {new Date(d.updatedAt * 1000).toLocaleString()}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDeleteDraft(d.id)}
                            className="p-1 rounded text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10"
                            title="删除草稿"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleLoadDraft(d)}
                          className="w-full py-1 rounded-lg bg-white/[0.06] hover:bg-amber-500/20 hover:text-amber-300 text-[11px] font-medium transition"
                        >
                          载入此草稿
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </aside>

        {/* Center Live Canvas Stage */}
        <main className="flex-1 min-w-0 flex flex-col bg-[#090b10] relative overflow-hidden">
          <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-6">
            {loadingSource && !sourceImg ? (
              <div className="flex flex-col items-center gap-3 text-zinc-400">
                <Loader2 className="w-7 h-7 animate-spin text-amber-400" />
                <span className="text-xs">正在加载高清原片并识别相机 EXIF...</span>
              </div>
            ) : sourceError ? (
              <div className="text-center space-y-2 text-rose-300 max-w-md">
                <p className="text-sm font-medium">照片载入失败</p>
                <p className="text-xs opacity-80">{sourceError}</p>
                <button className="text-xs underline" onClick={() => setRetry(v => v + 1)}>重新加载</button>
              </div>
            ) : (
              <div className="relative flex items-center justify-center">
                <canvas
                  ref={canvasRef}
                  onPointerDown={e => {
                    const box = photoBox.current;
                    if (!box || !canPan || e.button !== 0 || !e.isPrimary) return;
                    const { x, y } = canvasPoint(e);
                    if (x < box.x || x > box.x + box.w || y < box.y || y > box.y + box.h) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    drag.current = { id: e.pointerId, x, y, start: studio };
                  }}
                  onPointerMove={e => {
                    const from = drag.current;
                    if (!from || from.id !== e.pointerId || !photoBox.current || !sourceImg || !canPan) return;
                    const { x, y } = canvasPoint(e);
                    updateStudio(panStudioPhoto(from.start, photoBox.current, sourceImg.naturalWidth,
                      sourceImg.naturalHeight, x - from.x, y - from.y));
                  }}
                  onLostPointerCapture={() => { drag.current = null; }}
                  onDoubleClick={() => { if (canPan) resetCrop(); }}
                  title={canPan ? "拖动主照片调整构图，双击复位" : "完整显示主照片"}
                  style={
                    zoomMode === "fit"
                      ? {
                          maxWidth: "calc(100vw - 660px)",
                          maxHeight: "calc(100vh - 150px)",
                          width: "auto",
                          height: "auto",
                        }
                      : {
                          width: `${Math.round((previewDims.width * zoomMode) / 100)}px`,
                          height: `${Math.round((previewDims.height * zoomMode) / 100)}px`,
                        }
                  }
                  className={`rounded-lg shadow-[0_24px_80px_rgba(0,0,0,0.65)] ring-1 ring-white/[0.08] ${canPan ? "touch-none cursor-grab active:cursor-grabbing" : ""}`}
                />
                {loadingSource && (
                  <div className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/75 border border-white/10 text-[11px] text-amber-300 flex items-center gap-1.5">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    切换照片中
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bottom Floating Quick Toggle Bar */}
          <div className="h-11 shrink-0 px-4 border-t border-white/[0.06] bg-[#0f1118]/95 flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              {(
                [
                  { key: "showCameraBody", label: "机身" },
                  { key: "showCameraTitle", label: "机型标题" },
                  { key: "showExifLine", label: "拍摄参数" },
                  { key: "showLcdHud", label: "屏幕 HUD" },
                  { key: "showLcdGlass", label: "玻璃反光" },
                ] as const
              ).map(({ key, label }) => {
                if (!confirmedCamera && (key === "showCameraBody" || key === "showLcdHud" || key === "showLcdGlass")) return null;
                const on = studio[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => updateStudio({ [key]: !on })}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
                      on
                        ? "bg-amber-500/18 border-amber-400/40 text-amber-200"
                        : "bg-white/[0.03] border-white/[0.07] text-zinc-500 hover:text-zinc-200"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 text-[11px] text-zinc-400">
              {matchResult && (
                <span className="hidden xl:inline text-zinc-500">
                  {matchLabel}
                </span>
              )}
              {lastSaved && (
                <button
                  type="button"
                  onClick={() => void api.revealInExplorer(lastSaved.outputPath)}
                  className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition"
                >
                  <FolderSearch className="w-3 h-3" />
                  打开成图位置
                </button>
              )}
              <button type="button" title="撤销 (Ctrl+Z)" disabled={!history.canUndo}
                className="disabled:opacity-30 hover:text-white" onClick={history.undo}>
                <Undo2 className="w-4 h-4" />
              </button>
              <button type="button" title="重做 (Ctrl+Shift+Z)" disabled={!history.canRedo}
                className="disabled:opacity-30 hover:text-white" onClick={history.redo}>
                <Redo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => updateStudio({
                  ...DEFAULT_STUDIO_STATE,
                  photoFit: "cover",
                  manualCamera: studio.manualCamera,
                  cameraId: studio.cameraId,
                  colorwayId: studio.colorwayId,
                })}
                title="重置排版参数"
                className="p-1.5 rounded-md hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-100 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </main>

        {/* Right Properties Inspector */}
        <aside className="w-[290px] shrink-0 border-l border-white/[0.08] bg-[#12141c] overflow-y-auto p-3.5 space-y-4">
          {/* Camera Colorway & Scale */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-zinc-300">
                机身外观与比例
              </span>
              <span className="text-[10px] text-zinc-500 truncate max-w-[130px]">
                {cameraName || "未指定机身"}
              </span>
            </div>

            {!confirmedCamera ? (
              <button type="button" className="text-amber-300 text-xs" onClick={() => setLeftTab("cameras")}>
                未精确匹配，点击选择机身
              </button>
            ) : <>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setCalibratorTarget(activeCamera);
                  setCalibratorOpen(true);
                }}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-amber-500/14 hover:bg-amber-500/24 border border-amber-400/35 text-[11px] font-medium text-amber-200 transition"
              >
                <Upload className="w-3.5 h-3.5" />
                {hasRealCameraPhoto ? "更换 / 校准实机图" : "绑定实机背面图"}
              </button>
              {!activeCamera.isCustom && Boolean(activeCamera.customImagePath) && (
                <button
                  type="button"
                  onClick={() => void handleClearCameraOverride(activeCamera.id)}
                  title="恢复默认机身"
                  aria-label="恢复默认机身"
                  className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {bundledBody && cameraBody?.kind === "bundled" && (
              <details className="text-[11px] text-zinc-400">
                <summary className="cursor-pointer">内置实机图来源</summary>
                <div className="mt-1.5 space-y-1">
                  <p>{bundledBody.author} · Wikimedia Commons</p>
                  <p>已去除背景、裁切并标定屏幕开窗。</p>
                  <div className="flex gap-3">
                    {[
                      ["原始照片", bundledBody.sourceUrl],
                      ["CC BY-SA 4.0", bundledBody.licenseUrl],
                    ].map(([label, url]) => (
                      <button
                        key={url}
                        type="button"
                        className="text-amber-200 underline underline-offset-2"
                        onClick={() => void openUrl(url).catch(() => {
                          store.pushToast("无法打开素材来源链接", "warn");
                        })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </details>
            )}

            {!cameraBody && activeCamera.colorways.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {activeCamera.colorways.map((cw) => {
                  const active = renderState.colorwayId === cw.id;
                  return (
                    <button
                      key={cw.id}
                      type="button"
                      onClick={() => updateStudio({ cameraId: activeCamera.id, colorwayId: cw.id })}
                      className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] transition ${
                        active
                          ? "bg-amber-500/15 border-amber-400/60 text-amber-200"
                          : "bg-white/[0.03] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full border border-white/25 shrink-0"
                        style={{
                          background: `linear-gradient(135deg, ${cw.topPlateHex} 45%, ${cw.bodyHex} 55%)`,
                        }}
                      />
                      <span>{cw.name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>机身大小</span>
                <span className="tabular-nums">
                  {Math.round(studio.cameraScale * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.7}
                max={1.35}
                step={0.05}
                value={studio.cameraScale}
                onChange={(e) =>
                  updateStudio({ cameraScale: Number(e.target.value) })
                }
                className="w-full accent-amber-400"
              />
            </label>
            </>}
          </section>

          <div className="h-px bg-white/[0.07]" />

          {/* Canvas Aspect, Background & Paper Grain */}
          <section className="space-y-2.5">
            <span className="text-[11px] font-semibold text-zinc-300">
              画布比例与纸面质感
            </span>

            <div className="grid grid-cols-4 gap-1">
              {STUDIO_ASPECT_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => updateStudio({ aspectPreset: p.id })}
                  className={`py-1 rounded-lg text-[11px] font-medium border transition ${
                    orientedAspectLabel(studio.aspectPreset, studio.orientation) === orientedAspectLabel(p.id, studio.orientation)
                      ? "bg-amber-500/18 border-amber-400/50 text-amber-200"
                      : "bg-white/[0.03] border-white/[0.06] text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {orientedAspectLabel(p.id, studio.orientation)}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>画布底色</span>
                <span className="font-mono text-[10px] uppercase">
                  {studio.canvasBg}
                </span>
              </div>
              <div className="grid grid-cols-8 gap-1.5">
                {CANVAS_BG_SWATCHES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    title={s.name}
                    onClick={() => updateStudio({ canvasBg: s.hex })}
                    className={`h-6 rounded-md border transition ${
                      studio.canvasBg.toLowerCase() === s.hex.toLowerCase()
                        ? "border-amber-400 ring-2 ring-amber-400/40 scale-105"
                        : "border-white/20 hover:scale-105"
                    }`}
                    style={{ backgroundColor: s.hex }}
                  />
                ))}
              </div>
              {/* Extracted Photo Palette Quick Picks + Custom Color */}
              <div className="flex items-center gap-1.5 pt-1">
                <span className="text-[10px] text-zinc-500 shrink-0">
                  画面取色
                </span>
                {paletteColors.slice(0, 5).map((hex, i) => (
                  <button
                    key={`${hex}-${i}`}
                    type="button"
                    title={`使用画面提取色 ${hex}`}
                    onClick={() => updateStudio({ canvasBg: hex })}
                    className="w-5 h-5 rounded-full border border-white/25 hover:scale-110 transition"
                    style={{ backgroundColor: hex }}
                  />
                ))}
                <label
                  title="自定义画布颜色"
                  className="ml-auto w-5 h-5 rounded-full border border-white/30 overflow-hidden cursor-pointer"
                  style={{ backgroundColor: studio.canvasBg }}
                >
                  <input
                    type="color"
                    value={studio.canvasBg}
                    onChange={(e) => updateStudio({ canvasBg: e.target.value })}
                    className="opacity-0 w-full h-full cursor-pointer"
                  />
                </label>
              </div>
            </div>

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>纸张颗粒材质</span>
                <span className="tabular-nums">{studio.paperGrain}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={studio.paperGrain}
                onChange={(e) =>
                  updateStudio({ paperGrain: Number(e.target.value) })
                }
                className="w-full accent-amber-400"
              />
            </label>
          </section>

          <div className="h-px bg-white/[0.07]" />

          {/* Photo Framing & Flip */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-zinc-300">
                照片构图与阴影
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    updateStudio({ photoFlipH: !studio.photoFlipH })
                  }
                  title="水平翻转"
                  className={`p-1 rounded-md border transition ${
                    studio.photoFlipH
                      ? "bg-amber-500/20 border-amber-400/50 text-amber-300"
                      : "bg-white/[0.04] border-white/[0.07] text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateStudio({ photoFlipV: !studio.photoFlipV })
                  }
                  title="垂直翻转"
                  className={`p-1 rounded-md border transition ${
                    studio.photoFlipV
                      ? "bg-amber-500/20 border-amber-400/50 text-amber-300"
                      : "bg-white/[0.04] border-white/[0.07] text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  <FlipVertical2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1 text-[11px]">
              {(["cover", "contain"] as const).map(mode => (
                <button key={mode} type="button"
                  aria-pressed={(studio.photoFit ?? "cover") === mode}
                  className="flex-1 rounded-lg py-1.5 bg-white/5 aria-pressed:bg-amber-500/15 aria-pressed:text-amber-300"
                  onClick={() => updateStudio({ photoFit: mode, photoZoom: 1, photoOffsetX: 0, photoOffsetY: 0 })}>
                  {mode === "cover" ? "填充画框" : "完整显示"}
                </button>
              ))}
              <button type="button" onClick={resetCrop} className="px-1.5 text-zinc-400 hover:text-white">复位</button>
            </div>
            <p className="text-[10px] text-zinc-400">
              {studio.photoFit === "contain" ? "主图完整显示，机身屏幕仍按比例填充" : "拖动主图调整构图，双击恢复居中"}
            </p>

            {studio.templateId !== "editorial_spread" && <>
            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>画面留白边距</span>
                <span className="tabular-nums">
                  {Math.round(studio.photoPadding * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.5}
                max={1.5}
                step={0.05}
                value={studio.photoPadding}
                onChange={(e) =>
                  updateStudio({ photoPadding: Number(e.target.value) })
                }
                className="w-full accent-amber-400"
              />
            </label>

            {studio.photoFit !== "contain" && <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>照片圆角</span>
                <span className="tabular-nums">{studio.photoRadius}</span>
              </div>
              <input
                type="range"
                min={0}
                max={50}
                value={studio.photoRadius}
                onChange={(e) =>
                  updateStudio({ photoRadius: Number(e.target.value) })
                }
                className="w-full accent-amber-400"
              />
            </label>}

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>悬浮阴影</span>
                <span className="tabular-nums">{studio.photoShadow}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={studio.photoShadow}
                onChange={(e) =>
                  updateStudio({ photoShadow: Number(e.target.value) })
                }
                className="w-full accent-amber-400"
              />
            </label>
            </>}

            {studio.photoFit !== "contain" && <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>取景缩放</span>
                <span className="tabular-nums">
                  {studio.photoZoom.toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={2.4}
                step={0.05}
                value={studio.photoZoom}
                onChange={(e) =>
                  updateStudio({ photoZoom: Number(e.target.value) })
                }
                className="w-full accent-amber-400"
              />
            </label>}
          </section>

          <div className="h-px bg-white/[0.07]" />

          {/* Custom Text Overrides */}
          <section className="space-y-2">
            <span className="text-[11px] font-semibold text-zinc-300">
              标题与注脚覆盖
            </span>
            <input
              type="text"
              value={studio.customTitle}
              onChange={(e) => updateStudio({ customTitle: e.target.value })}
              placeholder={`默认标题: ${cameraName || "自定义标题"}`}
              className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/60"
            />
            <input
              type="text"
              value={studio.customSubtitle}
              onChange={(e) => updateStudio({ customSubtitle: e.target.value })}
              placeholder="自定义副标题或拍摄地点"
              className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/60"
            />
          </section>

          <div className="h-px bg-white/[0.07]" />

          {/* Export Output Options */}
          <section className="space-y-2.5 pb-4">
            <span className="text-[11px] font-semibold text-zinc-300">
              高清导出规格
            </span>

            <div className="grid grid-cols-3 gap-1">
              {OUTPUT_FORMATS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setOutputFormat(f.id)}
                  className={`py-1 rounded-lg text-[11px] font-medium border transition ${
                    outputFormat === f.id
                      ? "bg-amber-500/18 border-amber-400/50 text-amber-200"
                      : "bg-white/[0.03] border-white/[0.07] text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-1">
              {EXPORT_LONG_EDGES.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setExportLongEdge(opt.value)}
                  className={`py-1 rounded-lg text-[10px] font-medium border transition ${
                    exportLongEdge === opt.value
                      ? "bg-white/[0.14] border-white/25 text-white"
                      : "bg-white/[0.03] border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {opt.value}px
                </button>
              ))}
            </div>

            {outputFormat !== "png" && (
              <label className="block text-[11px] text-zinc-300">
                压缩质量 {jpegQuality}%
                <input type="range" min={50} max={100} value={jpegQuality}
                  onChange={e => setJpegQuality(Number(e.target.value))} className="w-full accent-amber-400" />
              </label>
            )}
            {outputFormat === "jpg" && (
              <label className="flex gap-2 items-start text-[11px] text-zinc-300">
                <input className="accent-amber-400" type="checkbox" checked={includeSourceMetadata}
                  onChange={e => setIncludeSourceMetadata(e.target.checked)} />
                <span>复制原始元数据（可能包含 GPS）<br />
                  <span className="text-zinc-400">不影响画面上的拍摄参数</span>
                </span>
              </label>
            )}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>保存目录</span>
                <button
                  type="button"
                  onClick={async () => {
                    const dir = await api.pickFolderDialog("选择创意工坊成图输出目录");
                    if (dir) setOutputDirOverride(dir);
                  }}
                  className="text-amber-300 hover:text-amber-200 text-[10px]"
                >
                  更改目录
                </button>
              </div>
              <div
                className="px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.06] text-[10px] text-zinc-400 truncate"
                title={resolvedOutputDir}
              >
                {resolvedOutputDir}
              </div>
            </div>
          </section>
        </aside>
      </div>

      {/* Interactive Visual 4-Corner Drag Calibrator & Auto-Cutout Modal */}
      <CameraPhotoCalibratorModal
        open={calibratorOpen}
        targetCamera={calibratorTarget}
        samplePhoto={sourceImg}
        sampleAsset={currentAsset}
        onClose={() => setCalibratorOpen(false)}
        onSaved={handleCameraPhotoSaved}
        onNotify={(msg, tone) => store.pushToast(msg, tone)}
      />
    </div>
  );
};
