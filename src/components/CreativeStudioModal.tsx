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
  STUDIO_ASPECT_PRESETS,
  STUDIO_EXIF_WIDGETS,
  orientedAspectLabel,
} from "../lib/cameraStudioLayout";
import { cameraMatches } from "../lib/studioCameraBody";
import { StudioCameraThumbnail } from "./StudioCameraThumbnail";
import { mediaUrl } from "../types/media";
import { useNativeStudio } from "../hooks/useNativeStudio";
import { selectFilteredAssets, usePhotoStore } from "../store/usePhotoStore";

import { StudioPhotoPicker } from "./StudioPhotoPicker";
import { CameraPhotoCalibratorModal } from "./CameraPhotoCalibratorModal";
import {
  type CameraModelSpec,
  type ExifFrameFormat,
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

function TemplateMiniPreview({
  src,
  layout,
  active,
}: {
  src?: string;
  layout: import("../lib/cameraStudioLayout").StudioTemplateMeta["thumbnail"];
  active: boolean;
}) {
  return (
    <svg
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      className="w-full h-16 p-1.5 bg-[var(--pv-input)] border border-white/[0.06]"
    >
      {src && layout.photo && <image href={src} x={layout.photo.x} y={layout.photo.y}
        width={layout.photo.w} height={layout.photo.h} preserveAspectRatio="xMidYMid slice" />}
      {[layout.photo, layout.camera].map(
        (rect, i) =>
          rect && (
            <rect
              key={i}
              x={rect.x}
              y={rect.y}
              width={rect.w}
              height={rect.h}
              rx={0}
              fill={active ? "var(--oa-ink)" : "#ddd"}
              fillOpacity={i ? 0.3 : 0.12}
              stroke={active ? "var(--oa-ink)" : "#777"}
              strokeWidth={5}
            />
          ),
      )}
    </svg>
  );
}

export const CreativeStudioModal: React.FC = () => {
  const store = usePhotoStore();
  const isOpen = store.creativeStudioOpen;

  const photoAssets = useMemo(() => store.assets.filter((a) => a.kind !== "video"), [store.assets]);

  const [photoPickerOpen, setPhotoPickerOpen] = useState(false);
  const [leftTab, setLeftTab] = useState<LeftTab>("templates");

  const [brandFilter, setBrandFilter] = useState<string>("ALL");
  const [cameraSearch, setCameraSearch] = useState("");
  const [seriesFilter, setSeriesFilter] = useState("");
  const [widgetFilter, setWidgetFilter] = useState<"all" | "time" | "params" | "palette">("all");
  const [drafts, setDrafts] = useState<StudioDraft[]>([]);

  const [includeSourceMetadata, setIncludeSourceMetadata] = useState(false);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [zoomMode, setZoomMode] = useState<"fit" | number>("fit");

  const [outputFormat, setOutputFormat] = useState<ExifFrameFormat>("jpg");
  const [exportLongEdge, setExportLongEdge] = useState<number>(3200);
  const [jpegQuality, setJpegQuality] = useState<number>(94);
  const [outputDirOverride, setOutputDirOverride] = useState<string>("");
  const [calibratorOpen, setCalibratorOpen] = useState(false);
  const [calibratorTarget, setCalibratorTarget] = useState<CameraModelSpec | null>(null);

  const [importingPack, setImportingPack] = useState(false);

  const initial = store.creativeStudioAssetId ?? photoAssets[0]?.id;
  const ids = useMemo(() => {
    if (!isOpen) return [];
    const selected = new Set(store.selectedIds);
    if (initial) selected.add(initial);
    const ordered = selectFilteredAssets(store).filter(
      (a) => a.kind !== "video" && selected.delete(a.id),
    );
    return [...ordered, ...photoAssets.filter((a) => selected.has(a.id))].map((a) => a.id);
  }, [photoAssets, store.selectedIds, initial, isOpen]);
  const native = useNativeStudio(
    isOpen,
    initial,
    ids,
    exportLongEdge,
    !calibratorOpen,
    store.pushToast,
  );
  const {
    view,
    studio,
    cameras,
    setCameras,
    frame,
    job,
    saving,
    update: updateStudio,
    templates: STUDIO_TEMPLATES,
    error: sourceError,
  } = native;
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const currentAsset = photoAssets.find((a) => a.id === view?.active) ?? null;
  const matchResult = frame?.matchResult;
  const paletteColors = matchResult?.paletteColors ?? [];
  const sourceImg = frame?.url;
  const confirmedCamera = frame?.camera;
  const activeCamera = confirmedCamera ?? matchResult?.matched ?? cameras[0];
  const bundledBody = frame?.credit;
  const cameraName =
    confirmedCamera?.displayName ??
    matchResult?.rawExifModel ??
    currentAsset?.exif.cameraModel ??
    "";
  const matchLabel =
    studio?.manualCamera && confirmedCamera
      ? "手动指定"
      : confidenceLabel(matchResult?.confidence ?? "fallback");
  const previewDims = frame?.layout ?? { width: 900, height: 1200 };
  const exportDims = { width: frame?.exportDims[0], height: frame?.exportDims[1] };
  const loadingSource = !sourceError && !sourceImg;
  const canExport = !!frame && !sourceError && !saving && view?.revision === frame.revision;
  const lastSaved = job?.results.find((r) => r.id === view?.active && r.saved)?.saved;
  const omitted = new Set(excluded);
  const checked = view?.ids.filter((id) => !omitted.has(id)) ?? [];
  const byId = useMemo(
    () => new Map((isOpen ? photoAssets : []).map((a) => [a.id, a])),
    [isOpen, photoAssets],
  );
  const resultsById = new Map(job?.results.map((row) => [row.id, row]));

  const sessionIds = new Set(view?.ids);
  const failed = job?.results.filter((r) => r.error && sessionIds.has(r.id)).map((r) => r.id) ?? [];
  const pending = job?.remaining.filter((id) => sessionIds.has(id)) ?? [];
  const brands = useMemo(() => {
    const set = new Set<string>();
    for (const c of cameras) set.add(c.brand);
    return ["ALL", ...Array.from(set)];
  }, [cameras]);

  const series = useMemo(() => [...new Set(cameras
    .filter((c) => c.brand === brandFilter)
    .map((c) => c.series))], [cameras, brandFilter]);
  const filteredCameras = useMemo(() => cameras.filter((c) =>
    (brandFilter === "ALL" || c.brand === brandFilter) &&
    (!series.includes(seriesFilter) || c.series === seriesFilter) &&
    cameraMatches(c, cameraSearch)
  ), [cameras, brandFilter, cameraSearch, series, seriesFilter]);

  // Initialize modal on open
  useEffect(() => {
    if (!isOpen) return;
    setPhotoPickerOpen(false);
    setExcluded([]);
    setIncludeSourceMetadata(false);
    setZoomMode("fit");
    const fmt = store.settings.frameDefaultFormat;
    setOutputFormat(fmt === "png" || fmt === "webp" ? fmt : "jpg");
    setJpegQuality(store.settings.frameDefaultQuality ?? 94);

    let cancelled = false;
    void api
      .studioListDrafts()
      .then((list) => {
        if (!cancelled) setDrafts(list);
      })
      .catch(() => {
        if (!cancelled) store.pushToast("草稿列表加载失败", "warn");
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, store.creativeStudioAssetId]);

  if (!isOpen) return null;
  if (!view || !studio || !activeCamera)
    return (
      <div className="fixed inset-0 z-50 bg-zinc-950/90 grid place-items-center text-zinc-200">
        <div className="flex gap-4 text-sm">
          {sourceError || (!initial ?"请选择一张照片" :"正在打开创意工坊…")}
          {sourceError && <button onClick={native.retry}>重试</button>}
          <button onClick={() => store.closeCreativeStudio()}>关闭</button>
        </div>
      </div>
    );
  const resetCrop = () => updateStudio({ photoZoom: 1, photoOffsetX: 0, photoOffsetY: 0 });
  const canPan = !!sourceImg && studio.photoFit !== "contain";
  const canvasPoint = (e: React.PointerEvent<HTMLImageElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    return {
      x: (e.clientX - bounds.left) / bounds.width,
      y: (e.clientY - bounds.top) / bounds.height,
    };
  };
  const applyTemplate = (id: StudioTemplateId) => native.send({ op: "template", id });
  const handleRematchCamera = () => updateStudio({ manualCamera: false }, true);
  const handleSaveDraft = async () => {
    try {
      const saved = await native.saveDraft();
      setDrafts((list) => [saved, ...list].slice(0, 50));
      store.pushToast("已保存草稿", "success");
    } catch (e) {
      store.pushToast(String(e), "error");
    }
  };
  const handleLoadDraft = (draft: StudioDraft) => {
    native.send({ op: "draft", id: draft.id });
    setZoomMode("fit");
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
    updateStudio({}, true);
  };

  const handleClearCameraOverride = async (cameraId: string) => {
    try {
      const restored = await api.studioClearCameraPhoto(cameraId);
      setCameras((prev) => prev.map((c) => (c.id === restored.id ? restored : c)));
      updateStudio({}, true);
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
        updateStudio({}, true);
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
      setCameras(remaining);
      updateStudio(confirmedCamera?.id === cameraId ? { manualCamera: false } : {}, true);
      store.pushToast("已移除自定义机身", "neutral");
    } catch (err) {
      store.pushToast(`删除机身失败: ${String(err)}`, "error");
    }
  };

  const handleExport = (copyToClipboard: boolean, ids = [view.active]) =>
    native.startExport({
      ids,
      copyToClipboard,
      edge: exportLongEdge,
      outputFormat,
      quality: jpegQuality,
      outputDirOverride,
      includeSourceMetadata,
    });
  const resolvedOutputDir =
    outputDirOverride.trim() || store.frameOutputDirResolved || "系统图片目录 / Koma Studio";

  return (
    <div className="oa-studio pv-backdrop-in fixed inset-0 z-50 bg-[var(--pv-input)] flex flex-col text-zinc-100 select-none">
      {/* Top Studio Toolbar */}
      <header className="h-12 shrink-0 px-4 border-b border-white/[0.08] bg-[var(--pv-panel)] flex items-center justify-between gap-3">
        {/* Left: Title + Auto-Matched Camera Badge + Switch Photo */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2 px-2.5 py-1 bg-amber-500/15 border border-amber-400/30 text-amber-300">
            <Sparkles className="w-3.5 h-3.5" />
            <span className="oa-studio-title">创意工坊</span>
          </div>

          <div className="relative">
            <button
              type="button"
              disabled={saving}
              onClick={() => setPhotoPickerOpen((v) => !v)}
              className="flex items-center gap-1.5 px-2.5 py-1 bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 transition"
            >
              <ImageIcon className="w-3.5 h-3.5 text-amber-400" />
              <span className="max-w-[140px] truncate">{currentAsset?.stem ??"选择照片"}</span>
              <span className="text-[10px] text-zinc-500">更换</span>
            </button>

            {photoPickerOpen && (
              <StudioPhotoPicker
                photos={photoAssets}
                activeId={currentAsset?.id}
                onSelect={(id) => {
                  if (id !== currentAsset?.id) {
                    native.send({ op: "select", id });
                  }
                  setPhotoPickerOpen(false);
                }}
              />
            )}
          </div>

          {sourceImg && (
            <button
              type="button"
              onClick={() => (confirmedCamera ? handleRematchCamera() : setLeftTab("cameras"))}
              title={confirmedCamera ? "按当前照片 EXIF 重新匹配" : "打开机身库手动选择"}
              className={`hidden lg:flex items-center gap-1.5 px-2.5 py-1 border text-[11px] ${
                confirmedCamera
                  ? "bg-emerald-500/12 border-emerald-400/30 text-emerald-300"
                  : "bg-amber-500/10 border-amber-400/30 text-amber-300"
              }`}
            >
              <Wand2 className="w-3 h-3" />
              <span className="truncate max-w-44">
                {matchLabel}{""}
                {confirmedCamera
                  ? cameraName
                  : matchResult && ["series", "brand"].includes(matchResult.confidence)
                    ? activeCamera.displayName
                    : "· 选择机身"}
              </span>
            </button>
          )}
        </div>

        {/* Center: Orientation + Zoom Controls */}
        <div className="flex items-center gap-2">
          <div className="flex items-center bg-white/[0.04] p-0.5 border border-white/[0.07]">
            <button
              type="button"
              onClick={() => updateStudio({ orientation: "landscape" })}
              className={`px-2.5 py-1 text-[11px] font-medium transition ${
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
              className={`px-2.5 py-1 text-[11px] font-medium transition ${
                studio.orientation === "portrait"
                  ? "bg-white/[0.14] text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              竖版
            </button>
          </div>

          <div className="hidden md:flex items-center gap-1 bg-white/[0.04] px-1.5 py-0.5 border border-white/[0.07] text-[11px] text-zinc-300 tabular-nums">
            <button
              type="button"
              onClick={() => setZoomMode((z) => (z === "fit" ? 75 : Math.max(40, z - 15)))}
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
              onClick={() => setZoomMode((z) => (z === "fit" ? 115 : Math.min(180, z + 15)))}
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
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 transition"
          >
            <Save className="w-3.5 h-3.5 text-zinc-400" />
            保存草稿
          </button>

          <button
            type="button"
            disabled={!canExport}
            onClick={() => void handleExport(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs text-zinc-100 disabled:opacity-50 transition"
          >
            <ClipboardCopy className="w-3.5 h-3.5 text-amber-300" />
            复制成图
          </button>

          <button
            type="button"
            disabled={!canExport}
            onClick={() => void handleExport(false)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-[#111216] font-semibold text-xs disabled:opacity-50 transition"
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
            className="ml-1 p-1.5 text-zinc-400 hover:text-white hover:bg-white/[0.08] transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main 3-Column Workstation */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Navigation Rail + Resource Drawer */}
        <aside className="oa-catalog w-[300px] shrink-0 border-r border-white/[0.08] bg-[var(--pv-panel)] flex min-h-0">
          {/* Vertical Icon Rail */}
          <div className="w-14 shrink-0 border-r border-white/[0.06] py-2.5 flex flex-col items-center gap-1.5 bg-[var(--pv-input)]">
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
                  className={`w-11 py-2 flex flex-col items-center justify-center gap-1 transition ${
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
            {leftTab ==="templates" && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-200">智能相机排版模板</span>
                  <span className="text-[10px] text-zinc-500">{STUDIO_TEMPLATES.length} 套</span>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {STUDIO_TEMPLATES.map((t,i) => {
                    const active = studio.templateId === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => applyTemplate(t.id)}
                        className={`text-left p-2.5 border transition space-y-2 ${
                          active
                            ? "bg-amber-500/10 border-amber-400/60"
                            : "bg-white/[0.02] border-white/[0.06] hover:bg-white/[0.05]"
                        }`}
                      >
                        <TemplateMiniPreview src={currentAsset?mediaUrl("thumb",currentAsset.id):undefined} layout={t.thumbnail} active={active} />
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-zinc-100">0{i+1}　{t.name}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400">
                              {t.defaultAspect}
                            </span>
                          </div>
                          <p className="text-[10px] text-zinc-400 mt-0.5">{t.subtitle}</p>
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
                  <span className="text-xs font-semibold text-zinc-200">相机机身素材库</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={importingPack}
                      onClick={() => void handleImportCameraPack()}
                      title="选择文件夹批量导入并自动抠图升级全部内置机型"
                      className="flex items-center gap-1 px-1.5 py-1 bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-[10px] font-medium text-zinc-200 transition disabled:opacity-50"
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
                      className="flex items-center gap-1 px-1.5 py-1 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-[10px] font-medium text-amber-300 transition"
                    >
                      <Plus className="w-3 h-3" />
                      新增
                    </button>
                  </div>
                </div>

                {/* Search Input */}
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white/[0.04] border border-white/[0.08]">
                  <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  <input
                    type="text"
                    value={cameraSearch}
                    onChange={(e) => setCameraSearch(e.target.value)}
                    placeholder="搜索机型或 EXIF 型号"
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
                        onClick={() => {
                          setBrandFilter(brand);
                          setSeriesFilter("");
                        }}
                        className={`px-2 py-0.5 text-[10px] font-medium transition ${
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

                {series.length > 1 && (
                  <select
                    aria-label="筛选机身系列"
                    value={series.includes(seriesFilter) ? seriesFilter : ""}
                    onChange={(event) => setSeriesFilter(event.target.value)}
                    className="w-full border border-white/10 bg-[var(--pv-input)] p-1.5 text-xs text-zinc-200"
                  >
                    <option value="">全部系列</option>
                    {series.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                )}
                {!filteredCameras.length && <p className="text-xs text-zinc-400">没有匹配的机型</p>}
                {/* Camera List */}
                <div className="space-y-1.5">
                  {filteredCameras.map((cam) => {
                    const active = cam.id === confirmedCamera?.id;
                    const finish = active && studio.manualCamera
                      ? studio.colorwayId
                      : cam.colorways[0]?.id ?? "black";
                    const isMatched =
                      matchResult?.matched.id === cam.id && matchResult.confidence !== "fallback";
                    return (
                      <div
                        key={cam.id}
                        role="button"
                        tabIndex={0}
                        onClick={() =>
                          updateStudio({
                            cameraId: cam.id,
                            colorwayId: finish,
                          })
                        }
                        onKeyDown={(e) => {
                          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                            e.preventDefault();
                            updateStudio({
                              cameraId: cam.id,
                              colorwayId: finish,
                            });
                          }
                        }}
                        className={`p-2.5 border transition cursor-pointer ${
                          active
                            ? "bg-amber-500/12 border-amber-400/60"
                            : "bg-white/[0.02] border-white/[0.06] hover:bg-white/[0.05]"
                        }`}
                      >
                        <StudioCameraThumbnail camera={cam} finish={finish} />
                        <div className="flex items-center justify-between gap-1">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-zinc-100">
                              {cam.displayName}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {isMatched && (
                              <span className="text-[9px] font-semibold px-1.5 py-0.5 bg-emerald-500/20 text-emerald-300">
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

                        {!cam.customImagePath && cam.colorways.length > 1 && (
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
                  <span className="text-xs font-semibold text-zinc-200">模块化 EXIF 组件</span>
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
                      className={`px-2 py-0.5 text-[10px] font-medium transition ${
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
                    (w) => widgetFilter === "all" || w.category === widgetFilter || w.id === "none",
                  ).map((w) => {
                    const active = studio.exifWidget === w.id;
                    const missingTime =
                      w.category === "time" && !currentAsset?.exif.hasOriginalTime;
                    return (
                      <button
                        key={w.id}
                        type="button"
                        disabled={missingTime}
                        onClick={() => updateStudio({ exifWidget: w.id })}
                        className={`w-full text-left p-2.5 border transition ${
                          active
                            ? "bg-amber-500/12 border-amber-400/60"
                            : "bg-white/[0.02] border-white/[0.06] hover:bg-white/[0.05]"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-zinc-100">{w.name}</span>
                          {active && <Check className="w-3.5 h-3.5 text-amber-400" />}
                        </div>
                        <p className="text-[10px] text-zinc-400 mt-0.5">
                          {missingTime ?"原片缺少拍摄时间，成图将隐藏此项" : w.hint}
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
                  <span className="text-xs font-semibold text-zinc-200">创意草稿箱</span>
                  <span className="text-[10px] text-zinc-500">{drafts.length} 份</span>
                </div>
                {drafts.length === 0 ? (
                  <div className="py-10 text-center space-y-2 text-zinc-500">
                    <FolderOpen className="w-7 h-7 mx-auto opacity-40" />
                    <p className="text-xs">暂无已保存草稿</p>
                    <p className="text-[10px]">点击右上角「保存草稿」即可随时留存排版方案</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {drafts.map((d) => (
                      <div
                        key={d.id}
                        className="p-2.5 bg-white/[0.03] border border-white/[0.07] space-y-2"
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
                          className="w-full py-1 bg-white/[0.06] hover:bg-amber-500/20 hover:text-amber-300 text-[11px] font-medium transition"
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
        <main className="flex-1 min-w-0 flex flex-col bg-[var(--pv-stage)] relative overflow-hidden">
          <div className="oa-dark flex-1 min-h-0 overflow-auto flex items-center justify-center p-6">
            {loadingSource && !sourceImg ? (
              <div className="flex flex-col items-center gap-3 text-zinc-400">
                <Loader2 className="w-7 h-7 animate-spin text-amber-400" />
                <span className="text-xs">正在生成预览并识别相机…</span>
              </div>
            ) : sourceError ? (
              <div className="text-center space-y-2 text-rose-300 max-w-md">
                <p className="text-sm font-medium">照片载入失败</p>
                <p className="text-xs opacity-80">{sourceError}</p>
                <button className="text-xs underline" onClick={native.retry}>
                  重新加载
                </button>
              </div>
            ) : (
              <div className="relative flex items-center justify-center">
                <img
                  ref={native.imageRef}
                  data-surface-ready={frame?.surfaceReady ? "true" : "false"}
                  data-adapter={frame?.adapter}
                  data-asset={frame?.active}
                  onLoad={native.loaded}
                  onError={native.imageError}
                  data-studio-photo
                  data-revision={frame?.revision}
                  src={sourceImg}
                  alt="原生作品预览"
                  draggable={false}
                  onPointerDown={(e) => {
                    const box = frame?.layout.photo;
                    if (!box || !canPan || e.button !== 0 || !e.isPrimary) return;
                    const { x, y } = canvasPoint(e);
                    const px = x * previewDims.width,
                      py = y * previewDims.height;
                    if (px < box.x || px > box.x + box.w || py < box.y || py > box.y + box.h)
                      return;
                    drag.current = { id: e.pointerId, x, y };
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    const from = drag.current;
                    if (!from || from.id !== e.pointerId || !canPan) return;
                    const { x, y } = canvasPoint(e);
                    native.pan(x - from.x, y - from.y);
                  }}
                  onLostPointerCapture={() => {
                    drag.current = null;
                  }}
                  onDoubleClick={() => {
                    if (canPan) resetCrop();
                  }}
                  title={canPan ? "拖动主照片调整构图，双击复位" : "完整显示主照片"}
                  style={
                    zoomMode === "fit"
                      ? {
                          maxWidth: "calc(100vw - 660px)",
                          maxHeight: "calc(100vh - 235px)",
                          width: "auto",
                          height: "auto",
                        }
                      : {
                          width: `${Math.round((previewDims.width * zoomMode) / 100)}px`,
                          height: `${Math.round((previewDims.height * zoomMode) / 100)}px`,
                        }
                  }
                  className={`shadow-[0_24px_80px_rgba(0,0,0,0.65)] ring-1 ring-white/[0.08] ${canPan ? "touch-none cursor-grab active:cursor-grabbing" : ""}`}
                />
                {loadingSource && (
                  <div className="absolute top-3 right-3 px-2.5 py-1 bg-black/75 border border-white/10 text-[11px] text-amber-300 flex items-center gap-1.5">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    切换照片中
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="shrink-0 border-t border-white/10 bg-[var(--pv-panel)] text-[11px] text-zinc-300">
            <div className="flex items-center gap-2 px-3 py-1.5">
              <button
                className={native.proof ? "text-amber-300" : "text-zinc-400"}
                aria-pressed={native.proof}
                onClick={() => native.setProof(!native.proof)}
              >
                {native.proof ? "返回快速预览" : "精确校样"}
              </button>
              <span className="flex-1 truncate text-amber-300" title={frame?.warnings.join(" ·")}>
                {frame?.warnings.join(" · ")}
              </span>
              {saving ? (
                <>
                  <span>
                    {job?.results.length ?? 0} / {job?.total ?? "…"} · 导出中
                  </span>
                  <button onClick={native.cancel} className="text-rose-300">
                    取消导出
                  </button>
                </>
              ) : (
                <>
                  {job?.done && (
                    <span
                      title={job.results
                        .map((r) => r.id + " " + (r.error ?? r.saved?.outputPath))
                        .join("\n")}
                    >
                      {job.cancelled ? "已取消 · " : ""}已保存{" "}
                      {job.results.filter((r) => r.saved).length}/{job.total}
                    </span>
                  )}
                  {failed.length + pending.length > 0 && (
                    <button
                      title="使用当前构图和导出设置，跳过已保存的照片"
                      onClick={() => handleExport(false, [...failed, ...pending])}
                      className="text-rose-300"
                    >
                      {pending.length ?"继续未完成项" : "重试失败项"} (
                      {failed.length + pending.length})
                    </button>
                  )}
                  {view.ids.length > 1 && (
                    <>
                      <button
                        onClick={() =>
                          setExcluded(checked.length === view.ids.length ? [...view.ids] : [])
                        }
                      >
                        {checked.length === view.ids.length ? "取消全选" : "全选"}
                      </button>
                      <button
                        disabled={!checked.length}
                        title="将当前样式应用到勾选照片，保留各自的构图和机身"
                        onClick={() => native.send({ op: "sync", ids: checked })}
                      >
                        同步样式
                      </button>
                      <button
                        disabled={!checked.length}
                        className="text-amber-300 disabled:opacity-40"
                        onClick={() => handleExport(false, checked)}
                      >
                        批量导出 ({checked.length})
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
            {view.ids.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto px-3 pb-2">
                {view.ids.map((id) => {
                  const name = byId.get(id)?.stem ?? id;
                  const row = resultsById.get(id);
                  return (
                    <div
                      key={id}
                      className={
                        "flex shrink-0 gap-1.5 items-center border p-1 " +
                        (id === view.active
                          ? "bg-amber-500/10 border-amber-300/70"
                          : "border-white/10")
                      }
                    >
                      <input
                        type="checkbox"
                        className="accent-amber-400"
                        aria-label={"勾选" + name}
                        checked={!omitted.has(id)}
                        onChange={(e) =>
                          setExcluded(
                            e.target.checked ? excluded.filter((i) => i !== id) : [...excluded, id],
                          )
                        }
                      />
                      <button
                        className="flex items-center gap-1.5"
                        title={row?.error ?? name}
                        onClick={() => native.send({ op: "select", id })}
                      >
                        <img
                          className="h-8 w-10 object-cover rounded"
                          loading="lazy"
                          src={mediaUrl("thumb", id)}
                          alt=""
                        />
                        <span className="truncate max-w-20">{name}</span>
                        {row?.error ? (
                          <span className="text-rose-300">失败</span>
                        ) : row?.saved ? (
                          <Check size={12} className="text-emerald-300" />
                        ) : null}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          {/* Bottom Floating Quick Toggle Bar */}
          <div className="h-11 shrink-0 px-4 border-t border-white/[0.06] bg-[var(--pv-input)] flex items-center justify-between gap-3">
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
                if (
                  !confirmedCamera &&
                  (key === "showCameraBody" || key === "showLcdHud" || key === "showLcdGlass")
                )
                  return null;
                const on = studio[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => updateStudio({ [key]: !on })}
                    className={`px-2.5 py-1 text-[11px] font-medium border transition ${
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
              {matchResult && <span className="hidden xl:inline text-zinc-500">{matchLabel}</span>}
              {lastSaved && (
                <button
                  type="button"
                  onClick={() => void api.revealInExplorer(lastSaved.outputPath)}
                  className="flex items-center gap-1 px-2 py-0.5 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition"
                >
                  <FolderSearch className="w-3 h-3" />
                  打开成图位置
                </button>
              )}
              <button
                type="button"
                title="撤销 (Ctrl+Z)"
                disabled={!view.canUndo}
                className="disabled:opacity-30 hover:text-white"
                onClick={native.undo}
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                title="重做 (Ctrl+Shift+Z)"
                disabled={!view.canRedo}
                className="disabled:opacity-30 hover:text-white"
                onClick={native.redo}
              >
                <Redo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => native.send({ op: "reset" })}
                title="重置排版参数"
                className="p-1.5 hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-100 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </main>

        {/* Right Properties Inspector */}
        <aside className="oa-instruments w-[290px] shrink-0 border-l border-white/[0.08] bg-[var(--pv-panel)] overflow-y-auto p-3.5 space-y-4">
          {/* Camera Colorway & Scale */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-zinc-300">机身外观与比例</span>
              <span className="text-[10px] text-zinc-500 truncate max-w-[130px]">
                {cameraName || "未指定机身"}
              </span>
            </div>

            {!confirmedCamera ? (
              <button
                type="button"
                className="text-amber-300 text-xs"
                onClick={() => setLeftTab("cameras")}
              >
                未精确匹配，点击选择机身
              </button>
            ) : (
              <>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setCalibratorTarget(activeCamera);
                      setCalibratorOpen(true);
                    }}
                    className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2.5 bg-amber-500/14 hover:bg-amber-500/24 border border-amber-400/35 text-[11px] font-medium text-amber-200 transition"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {frame?.photographic ?"更换 / 校准实机图" :"绑定实机背面图"}
                  </button>
                  {!activeCamera.isCustom && Boolean(activeCamera.customImagePath) && (
                    <button
                      type="button"
                      onClick={() => void handleClearCameraOverride(activeCamera.id)}
                      title="恢复默认机身"
                      aria-label="恢复默认机身"
                      className="p-1.5 bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {bundledBody && frame?.bundled && (
                  <details className="text-[11px] text-zinc-400">
                    <summary className="cursor-pointer">内置实机图来源</summary>
                    <div className="mt-1.5 space-y-1">
                      <p>{bundledBody.author} · Wikimedia Commons</p>
                      <p>已去除背景、裁切并标定屏幕开窗。</p>
                      <div className="flex gap-3">
                        {[
                          ["原始照片", bundledBody.sourceUrl],
                          [bundledBody.license, bundledBody.licenseUrl],
                        ].map(([label, url]) => (
                          <button
                            key={url}
                            type="button"
                            className="text-amber-200 underline underline-offset-2"
                            onClick={() =>
                              void openUrl(url).catch(() => {
                                store.pushToast("无法打开素材来源链接", "warn");
                              })
                            }
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </details>
                )}

                {(!frame?.photographic || frame.bundled) && activeCamera.colorways.length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    {activeCamera.colorways.map((cw) => {
                      const active =
                        (studio.manualCamera
                          ? studio.colorwayId
                          : activeCamera.colorways[0]?.id) === cw.id;
                      return (
                        <button
                          key={cw.id}
                          type="button"
                          onClick={() =>
                            updateStudio({ cameraId: activeCamera.id, colorwayId: cw.id })
                          }
                          className={`flex items-center gap-1.5 px-2 py-1 border text-[11px] transition ${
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
                    <span className="tabular-nums">{Math.round(studio.cameraScale * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.7}
                    max={1.35}
                    step={0.05}
                    value={studio.cameraScale}
                    onChange={(e) => updateStudio({ cameraScale: Number(e.target.value) })}
                    className="w-full accent-amber-400"
                  />
                </label>
              </>
            )}
          </section>

          <div className="h-px bg-white/[0.07]" />

          {/* Canvas Aspect, Background & Paper Grain */}
          <section className="space-y-2.5">
            <span className="text-[11px] font-semibold text-zinc-300">画布比例与纸面质感</span>

            <div className="grid grid-cols-4 gap-1">
              {STUDIO_ASPECT_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => updateStudio({ aspectPreset: p.id })}
                  className={`py-1 text-[11px] font-medium border transition ${
                    orientedAspectLabel(studio.aspectPreset, studio.orientation) ===
                    orientedAspectLabel(p.id, studio.orientation)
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
                <span className="font-mono text-[10px] uppercase">{studio.canvasBg}</span>
              </div>
              <div className="grid grid-cols-8 gap-1.5">
                {CANVAS_BG_SWATCHES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    title={s.name}
                    onClick={() => updateStudio({ canvasBg: s.hex })}
                    className={`h-6 border transition ${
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
                <span className="text-[10px] text-zinc-500 shrink-0">画面取色</span>
                {paletteColors.slice(0, 5).map((hex, i) => (
                  <button
                    key={`${hex}-${i}`}
                    type="button"
                    title={`使用画面提取色 ${hex}`}
                    onClick={() => updateStudio({ canvasBg: hex })}
                    className="w-5 h-5 border border-white/25 hover:scale-110 transition"
                    style={{ backgroundColor: hex }}
                  />
                ))}
                <label
                  title="自定义画布颜色"
                  className="ml-auto w-5 h-5 border border-white/30 overflow-hidden cursor-pointer"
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
                onChange={(e) => updateStudio({ paperGrain: Number(e.target.value) })}
                className="w-full accent-amber-400"
              />
            </label>
          </section>

          <div className="h-px bg-white/[0.07]" />

          {/* Photo Framing & Flip */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-zinc-300">照片构图与阴影</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => updateStudio({ photoFlipH: !studio.photoFlipH })}
                  title="水平翻转"
                  className={`p-1 border transition ${
                    studio.photoFlipH
                      ? "bg-amber-500/20 border-amber-400/50 text-amber-300"
                      : "bg-white/[0.04] border-white/[0.07] text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateStudio({ photoFlipV: !studio.photoFlipV })}
                  title="垂直翻转"
                  className={`p-1 border transition ${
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
              {(["cover","contain"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={(studio.photoFit ?? "cover") === mode}
                  className="flex-1 py-1.5 bg-white/5 aria-pressed:bg-amber-500/15 aria-pressed:text-amber-300"
                  onClick={() =>
                    updateStudio({ photoFit: mode, photoZoom: 1, photoOffsetX: 0, photoOffsetY: 0 })
                  }
                >
                  {mode === "cover" ? "填充画框" : "完整显示"}
                </button>
              ))}
              <button
                type="button"
                onClick={resetCrop}
                className="px-1.5 text-zinc-400 hover:text-white"
              >
                复位
              </button>
            </div>
            <p className="text-[10px] text-zinc-400">
              {studio.photoFit ==="contain"
                ? "主图完整显示，机身屏幕仍按比例填充"
                : "拖动主图调整构图，双击恢复居中"}
            </p>

            {studio.templateId !== "editorial_spread" && (
              <>
                <label className="block space-y-1">
                  <div className="flex justify-between text-[11px] text-zinc-400">
                    <span>画面留白边距</span>
                    <span className="tabular-nums">{Math.round(studio.photoPadding * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={1.5}
                    step={0.05}
                    value={studio.photoPadding}
                    onChange={(e) => updateStudio({ photoPadding: Number(e.target.value) })}
                    className="w-full accent-amber-400"
                  />
                </label>

                {studio.photoFit !== "contain" && (
                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px] text-zinc-400">
                      <span>照片圆角</span>
                      <span className="tabular-nums">{studio.photoRadius}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={50}
                      value={studio.photoRadius}
                      onChange={(e) => updateStudio({ photoRadius: Number(e.target.value) })}
                      className="w-full accent-amber-400"
                    />
                  </label>
                )}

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
                    onChange={(e) => updateStudio({ photoShadow: Number(e.target.value) })}
                    className="w-full accent-amber-400"
                  />
                </label>
              </>
            )}

            {studio.photoFit !== "contain" && (
              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-zinc-400">
                  <span>取景缩放</span>
                  <span className="tabular-nums">{studio.photoZoom.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={2.4}
                  step={0.05}
                  value={studio.photoZoom}
                  onChange={(e) => updateStudio({ photoZoom: Number(e.target.value) })}
                  className="w-full accent-amber-400"
                />
              </label>
            )}
          </section>

          <div className="h-px bg-white/[0.07]" />

          {/* Custom Text Overrides */}
          <section className="space-y-2">
            <span className="text-[11px] font-semibold text-zinc-300">标题与注脚覆盖</span>
            <input
              type="text"
              value={studio.customTitle}
              onChange={(e) => updateStudio({ customTitle: e.target.value })}
              placeholder={`默认标题: ${cameraName || "自定义标题"}`}
              className="w-full px-2.5 py-1.5 bg-white/[0.04] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/60"
            />
            <input
              type="text"
              value={studio.customSubtitle}
              onChange={(e) => updateStudio({ customSubtitle: e.target.value })}
              placeholder="自定义副标题或拍摄地点"
              className="w-full px-2.5 py-1.5 bg-white/[0.04] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/60"
            />
          </section>

          <div className="h-px bg-white/[0.07]" />

          {/* Export Output Options */}
          <section className="space-y-2.5 pb-4">
            <span className="text-[11px] font-semibold text-zinc-300">高清导出规格</span>

            <div className="grid grid-cols-3 gap-1">
              {OUTPUT_FORMATS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setOutputFormat(f.id)}
                  className={`py-1 text-[11px] font-medium border transition ${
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
                  className={`py-1 text-[10px] font-medium border transition ${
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
                <input
                  type="range"
                  min={50}
                  max={100}
                  value={jpegQuality}
                  onChange={(e) => setJpegQuality(Number(e.target.value))}
                  className="w-full accent-amber-400"
                />
              </label>
            )}
            {outputFormat === "jpg" && (
              <label className="flex gap-2 items-start text-[11px] text-zinc-300">
                <input
                  className="accent-amber-400"
                  type="checkbox"
                  checked={includeSourceMetadata}
                  onChange={(e) => setIncludeSourceMetadata(e.target.checked)}
                />
                <span>
                  复制原始元数据（可能包含 GPS）
                  <br />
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
                className="px-2.5 py-1.5 bg-white/[0.03] border border-white/[0.06] text-[10px] text-zinc-400 truncate"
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

        onClose={() => setCalibratorOpen(false)}
        onSaved={handleCameraPhotoSaved}
        onNotify={(msg, tone) => store.pushToast(msg, tone)}
      />
    </div>
  );
};
