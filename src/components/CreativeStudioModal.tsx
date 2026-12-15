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
import { pickText } from "../i18n";
import { useI18n } from "../i18n/useI18n";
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
  type StudioExifWidgetId,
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

const TEMPLATE_LABELS_EN: Record<StudioTemplateId, { name: string; subtitle: string }> = {
  mirror_top: {
    name: "Viewfinder Mirror",
    subtitle: "Camera live LCD on top / Full photo below",
  },
  gallery_footnote: {
    name: "Gallery Footnote",
    subtitle: "Minimal gallery frame / Brand wordmark & EXIF",
  },
  mirror_bottom: {
    name: "Inverted Mirror",
    subtitle: "Hero photo first / Camera & EXIF anchored below",
  },
  side_profile: {
    name: "Side Profile",
    subtitle: "Asymmetric split / Camera & EXIF on the side",
  },
  editorial_spread: {
    name: "Editorial Spread",
    subtitle: "Photobook spread / Full-bleed image & minimal header",
  },
  daily_journal: {
    name: "Daily Journal",
    subtitle: "Photo journal card / Date stamp & color palette",
  },
};

const WIDGET_LABELS_EN: Record<StudioExifWidgetId, { name: string; hint: string }> = {
  none: {
    name: "None",
    hint: "Keep the template's clean native layout",
  },
  time_big: {
    name: "Bold Timestamp",
    hint: "Oversized shoot time as visual focal point",
  },
  editorial_date: {
    name: "Editorial Date",
    hint: "Centered magazine-style month & date",
  },
  vertical_date: {
    name: "Vertical Date Tag",
    hint: "Thin vertical date mark along the edge",
  },
  retro_stamp: {
    name: "Retro Date Stamp",
    hint: "Film-camera amber digital quartz stamp",
  },
  param_stack: {
    name: "Parameter Matrix",
    hint: "Aligned focal length / aperture / shutter / ISO",
  },
  color_palette: {
    name: "5-Color Palette",
    hint: "Auto-extracted 5 dominant swatches from photo",
  },
};

const SWATCH_NAMES_EN: Record<string, string> = {
  "paper-white": "Gallery Warm White",
  "pure-white": "Pure White",
  "ivory-linen": "Ivory Linen",
  "mist-gray": "Mist Gray",
  "darkroom-ink": "Darkroom Charcoal",
  obsidian: "Film Obsidian",
  "slate-blue": "Slate Blue",
  espresso: "Dark Espresso",
};

function confidenceLabel(confidence: string, isEn: boolean): string {
  const lang = isEn ? "en" : "zh-CN";
  switch (confidence) {
    case "exact":
      return pickText(lang, "EXIF 精确匹配", "Exact EXIF Match");
    case "series":
      return pickText(lang, "同系列推荐", "Same Series Match");
    case "brand":
      return pickText(lang, "同品牌推荐", "Same Brand Match");
    default:
      return pickText(lang, "未识别机型", "Unrecognized Camera");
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
  const { isEn, l } = useI18n();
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
      ? l("手动指定", "Manual")
      : confidenceLabel(matchResult?.confidence ?? "fallback", isEn);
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
        if (!cancelled) store.pushToast(l("草稿列表加载失败", "Failed to load drafts"), "warn");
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
          {sourceError ||
            (!initial
              ? l("请选择一张照片", "Please select a photo")
              : l("正在打开创意工坊…", "Opening Creative Studio…"))}
          {sourceError && <button onClick={native.retry}>{l("重试", "Retry")}</button>}
          <button onClick={() => store.closeCreativeStudio()}>{l("关闭", "Close")}</button>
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
      store.pushToast(l("已保存草稿", "Draft saved"), "success");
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
      store.pushToast(l("已删除草稿", "Draft deleted"), "neutral");
    } catch (err) {
      store.pushToast(
        l(`删除草稿失败: ${String(err)}`, `Failed to delete draft: ${String(err)}`),
        "error",
      );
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
      store.pushToast(
        l(
          `已恢复 ${restored.displayName} 的默认机身`,
          `Restored default body for ${restored.displayName}`,
        ),
        "neutral",
      );
    } catch (err) {
      store.pushToast(l(`恢复失败: ${String(err)}`, `Restore failed: ${String(err)}`), "error");
    }
  };

  const handleImportCameraPack = async () => {
    const folder = await api.pickFolderDialog(
      l(
        "选择包含相机机背产品图的素材包目录（按机型名或 EXIF 别名自动匹配）",
        "Choose Camera Body Pack Folder (auto-matched by model name or EXIF alias)",
      ),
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
          ? l(
              `素材包导入完成：成功升级 ${res.matchedCount} 款机型实机图${res.skippedCount > 0 ? `，跳过 ${res.skippedCount} 个未匹配文件` : ""}`,
              `Pack imported: upgraded ${res.matchedCount} camera model(s)${res.skippedCount > 0 ? `, skipped ${res.skippedCount} unmatched file(s)` : ""}`,
            )
          : l(
              "目录中未找到与内置机型名称匹配的图片（如 ILCE-6700.jpg / lumix-s5.png）",
              "No images matching built-in camera names found in folder (e.g. ILCE-6700.jpg / lumix-s5.png)",
            ),
        res.matchedCount > 0 ? "success" : "warn",
      );
    } catch (err) {
      store.pushToast(
        l(`批量导入素材包失败: ${String(err)}`, `Failed to import camera pack: ${String(err)}`),
        "error",
      );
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
      store.pushToast(l("已移除自定义机身", "Custom camera removed"), "neutral");
    } catch (err) {
      store.pushToast(
        l(`删除机身失败: ${String(err)}`, `Failed to delete camera: ${String(err)}`),
        "error",
      );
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
    outputDirOverride.trim() ||
    store.frameOutputDirResolved ||
    l("系统图片目录 / Koma Studio", "Pictures / Koma Studio");

  return (
    <div className="oa-studio pv-backdrop-in fixed inset-0 z-50 bg-[var(--pv-input)] flex flex-col text-zinc-100 select-none">
      {/* Top Studio Toolbar */}
      <header className="h-12 shrink-0 px-4 border-b border-white/[0.08] bg-[var(--pv-panel)] flex items-center justify-between gap-3">
        {/* Left: Title + Auto-Matched Camera Badge + Switch Photo */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2 px-2.5 py-1 bg-amber-500/15 border border-amber-400/30 text-amber-300">
            <Sparkles className="w-3.5 h-3.5" />
            <span className="oa-studio-title">{l("创意工坊", "Creative Studio")}</span>
          </div>

          <div className="relative">
            <button
              type="button"
              disabled={saving}
              onClick={() => setPhotoPickerOpen((v) => !v)}
              className="flex items-center gap-1.5 px-2.5 py-1 bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 transition"
            >
              <ImageIcon className="w-3.5 h-3.5 text-amber-400" />
              <span className="max-w-[140px] truncate">
                {currentAsset?.stem ?? l("选择照片", "Choose Photo")}
              </span>
              <span className="text-[10px] text-zinc-500">{l("更换", "Change")}</span>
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
              title={
                confirmedCamera
                  ? l("按当前照片 EXIF 重新匹配", "Re-match from photo EXIF")
                  : l("打开机身库手动选择", "Open camera library to select manually")
              }
              className={`hidden lg:flex items-center gap-1.5 px-2.5 py-1 border text-[11px] ${
                confirmedCamera
                  ? "bg-emerald-500/12 border-emerald-400/30 text-emerald-300"
                  : "bg-amber-500/10 border-amber-400/30 text-amber-300"
              }`}
            >
              <Wand2 className="w-3 h-3" />
              <span className="truncate max-w-44">
                {matchLabel}{" "}
                {confirmedCamera
                  ? cameraName
                  : matchResult && ["series", "brand"].includes(matchResult.confidence)
                    ? activeCamera.displayName
                    : l("/ 选择机身", "/ Select Camera")}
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
              {l("横版", "Landscape")}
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
              {l("竖版", "Portrait")}
            </button>
          </div>

          <div className="hidden md:flex items-center gap-1 bg-white/[0.04] px-1.5 py-0.5 border border-white/[0.07] text-[11px] text-zinc-300 tabular-nums">
            <button
              type="button"
              onClick={() => setZoomMode((z) => (z === "fit" ? 75 : Math.max(40, z - 15)))}
              className="p-1 rounded hover:bg-white/[0.08]"
              title={l("缩小画布", "Zoom Out")}
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setZoomMode("fit")}
              className="px-1.5 py-0.5 rounded hover:bg-white/[0.08] min-w-[46px] text-center"
              title={l("适配屏幕", "Fit to Screen")}
            >
              {zoomMode === "fit" ? l("适配", "Fit") : `${zoomMode}%`}
            </button>
            <button
              type="button"
              onClick={() => setZoomMode((z) => (z === "fit" ? 115 : Math.min(180, z + 15)))}
              className="p-1 rounded hover:bg-white/[0.08]"
              title={l("放大画布", "Zoom In")}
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
            {l("保存草稿", "Save Draft")}
          </button>

          <button
            type="button"
            disabled={!canExport}
            onClick={() => void handleExport(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs text-zinc-100 disabled:opacity-50 transition"
          >
            <ClipboardCopy className="w-3.5 h-3.5 text-amber-300" />
            {l("复制成图", "Copy Image")}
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
            {l("高清导出", "HD Export")}
          </button>

          <button
            type="button"
            onClick={() => store.closeCreativeStudio()}
            title={l("退出创意工坊 (Esc)", "Exit Creative Studio (Esc)")}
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
                { id: "templates", label: l("模板", "Templates"), Icon: LayoutGrid },
                { id: "cameras", label: l("机身", "Cameras"), Icon: Camera },
                { id: "widgets", label: l("组件", "Widgets"), Icon: Layers },
                { id: "drafts", label: l("草稿", "Drafts"), Icon: FolderOpen },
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
            {leftTab === "templates" && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-200">
                    {l("智能相机排版模板", "Smart Studio Templates")}
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    {l(`${STUDIO_TEMPLATES.length} 套`, `${STUDIO_TEMPLATES.length}`)}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {STUDIO_TEMPLATES.map((t, i) => {
                    const active = studio.templateId === t.id;
                    const tplName = isEn ? (TEMPLATE_LABELS_EN[t.id]?.name ?? t.name) : t.name;
                    const tplSub = isEn
                      ? (TEMPLATE_LABELS_EN[t.id]?.subtitle ?? t.subtitle)
                      : t.subtitle;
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
                            <span className="text-xs font-semibold text-zinc-100">
                              {isEn ? `0${i + 1} ${tplName}` : `0${i + 1}　${tplName}`}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400">
                              {t.defaultAspect === "auto" ? l("自适应", "Auto") : t.defaultAspect}
                            </span>
                          </div>
                          <p className="text-[10px] text-zinc-400 mt-0.5">{tplSub}</p>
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
                    {l("相机机身素材库", "Camera Body Library")}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={importingPack}
                      onClick={() => void handleImportCameraPack()}
                      title={l(
                        "选择文件夹批量导入并自动抠图升级全部内置机型",
                        "Batch import a folder of rear photos to auto-cutout and upgrade built-in cameras",
                      )}
                      className="flex items-center gap-1 px-1.5 py-1 bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-[10px] font-medium text-zinc-200 transition disabled:opacity-50"
                    >
                      {importingPack ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <FolderPlus className="w-3 h-3 text-amber-300" />
                      )}
                      {l("素材包", "Pack")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCalibratorTarget(null);
                        setCalibratorOpen(true);
                      }}
                      title={l(
                        "导入新机型产品图并自动去白底抠图",
                        "Import a new camera photo with automatic background removal",
                      )}
                      className="flex items-center gap-1 px-1.5 py-1 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-[10px] font-medium text-amber-300 transition"
                    >
                      <Plus className="w-3 h-3" />
                      {l("新增", "Add")}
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
                    placeholder={l("搜索机型或 EXIF 型号", "Search camera or EXIF model")}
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
                        {brand === "ALL" ? l("全部", "All") : brand}
                      </button>
                    );
                  })}
                </div>

                {series.length > 1 && (
                  <select
                    aria-label={l("筛选机身系列", "Filter camera series")}
                    value={series.includes(seriesFilter) ? seriesFilter : ""}
                    onChange={(event) => setSeriesFilter(event.target.value)}
                    className="w-full border border-white/10 bg-[var(--pv-input)] p-1.5 text-xs text-zinc-200"
                  >
                    <option value="">{l("全部系列", "All Series")}</option>
                    {series.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                )}
                {!filteredCameras.length && (
                  <p className="text-xs text-zinc-400">{l("没有匹配的机型", "No matching cameras")}</p>
                )}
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
                                {l("推荐", "Match")}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCalibratorTarget(cam);
                                setCalibratorOpen(true);
                              }}
                              title={l(
                                `为 ${cam.displayName} 绑定或替换实机照片`,
                                `Attach or replace real photo for ${cam.displayName}`,
                              )}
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
                                title={l("恢复默认机身", "Restore default body")}
                                aria-label={l("恢复默认机身", "Restore default body")}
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
                                title={l("删除自定义机身", "Delete custom camera")}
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
                              {l(`${cam.colorways.length} 配色`, `${cam.colorways.length} finishes`)}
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
                    {l("模块化 EXIF 组件", "Modular EXIF Widgets")}
                  </span>
                </div>
                <div className="flex gap-1">
                  {(
                    [
                      { id: "all", label: l("全部", "All") },
                      { id: "time", label: l("时间", "Time") },
                      { id: "params", label: l("参数", "Params") },
                      { id: "palette", label: l("色卡", "Palette") },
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
                    const widgetName = isEn ? (WIDGET_LABELS_EN[w.id]?.name ?? w.name) : w.name;
                    const widgetHint = isEn ? (WIDGET_LABELS_EN[w.id]?.hint ?? w.hint) : w.hint;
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
                          <span className="text-xs font-semibold text-zinc-100">{widgetName}</span>
                          {active && <Check className="w-3.5 h-3.5 text-amber-400" />}
                        </div>
                        <p className="text-[10px] text-zinc-400 mt-0.5">
                          {missingTime
                            ? l(
                                "原片缺少拍摄时间，成图将隐藏此项",
                                "Photo lacks capture timestamp; hidden on export",
                              )
                            : widgetHint}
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
                    {l("创意草稿箱", "Saved Drafts")}
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    {l(`${drafts.length} 份`, `${drafts.length}`)}
                  </span>
                </div>
                {drafts.length === 0 ? (
                  <div className="py-10 text-center space-y-2 text-zinc-500">
                    <FolderOpen className="w-7 h-7 mx-auto opacity-40" />
                    <p className="text-xs">{l("暂无已保存草稿", "No saved drafts yet")}</p>
                    <p className="text-[10px]">
                      {l(
                        "点击右上角「保存草稿」即可随时留存排版方案",
                        "Click Save Draft in the top right to save your layout anytime",
                      )}
                    </p>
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
                            title={l("删除草稿", "Delete draft")}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleLoadDraft(d)}
                          className="w-full py-1 bg-white/[0.06] hover:bg-amber-500/20 hover:text-amber-300 text-[11px] font-medium transition"
                        >
                          {l("载入此草稿", "Load Draft")}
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
                <span className="text-xs">
                  {l("正在生成预览并识别相机…", "Generating preview and detecting camera…")}
                </span>
              </div>
            ) : sourceError ? (
              <div className="text-center space-y-2 text-rose-300 max-w-md">
                <p className="text-sm font-medium">{l("照片载入失败", "Failed to load photo")}</p>
                <p className="text-xs opacity-80">{sourceError}</p>
                <button className="text-xs underline" onClick={native.retry}>
                  {l("重新加载", "Reload")}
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
                  alt={l("原生作品预览", "Studio artwork preview")}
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
                  title={
                    canPan
                      ? l("拖动主照片调整构图，双击复位", "Drag photo to pan, double-click to reset")
                      : l("完整显示主照片", "Showing full photo")
                  }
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
                    {l("切换照片中", "Switching photo")}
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
                {native.proof ? l("返回快速预览", "Exit Soft Proof") : l("精确校样", "Exact Proof")}
              </button>
              <span className="flex-1 truncate text-amber-300" title={frame?.warnings.join(" / ")}>
                {frame?.warnings.join(" / ")}
              </span>
              {saving ? (
                <>
                  <span>
                    {job?.results.length ?? 0} / {job?.total ?? "…"} {l("导出中", "Exporting")}
                  </span>
                  <button onClick={native.cancel} className="text-rose-300">
                    {l("取消导出", "Cancel Export")}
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
                      {job.cancelled ? l("已取消 / ", "Cancelled / ") : ""}
                      {l("已保存", "Saved")} {job.results.filter((r) => r.saved).length}/{job.total}
                    </span>
                  )}
                  {failed.length + pending.length > 0 && (
                    <button
                      title={l(
                        "使用当前构图和导出设置，跳过已保存的照片",
                        "Use current framing and export settings, skipping already saved photos",
                      )}
                      onClick={() => handleExport(false, [...failed, ...pending])}
                      className="text-rose-300"
                    >
                      {pending.length
                        ? l("继续未完成项", "Resume Remaining")
                        : l("重试失败项", "Retry Failed")}{" "}
                      ({failed.length + pending.length})
                    </button>
                  )}
                  {view.ids.length > 1 && (
                    <>
                      <button
                        onClick={() =>
                          setExcluded(checked.length === view.ids.length ? [...view.ids] : [])
                        }
                      >
                        {checked.length === view.ids.length
                          ? l("取消全选", "Deselect All")
                          : l("全选", "Select All")}
                      </button>
                      <button
                        disabled={!checked.length}
                        title={l(
                          "将当前样式应用到勾选照片，保留各自的构图和机身",
                          "Apply current style to checked photos while keeping each photo's framing and camera",
                        )}
                        onClick={() => native.send({ op: "sync", ids: checked })}
                      >
                        {l("同步样式", "Sync Style")}
                      </button>
                      <button
                        disabled={!checked.length}
                        className="text-amber-300 disabled:opacity-40"
                        onClick={() => handleExport(false, checked)}
                      >
                        {l("批量导出", "Batch Export")} ({checked.length})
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
                        aria-label={l(`勾选 ${name}`, `Select ${name}`)}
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
                          <span className="text-rose-300">{l("失败", "Failed")}</span>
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
                  { key: "showCameraBody", label: l("机身", "Camera") },
                  { key: "showCameraTitle", label: l("机型标题", "Model Title") },
                  { key: "showExifLine", label: l("拍摄参数", "EXIF Line") },
                  { key: "showLcdHud", label: l("屏幕 HUD", "LCD HUD") },
                  { key: "showLcdGlass", label: l("玻璃反光", "LCD Glass") },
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
                  {l("打开成图位置", "Show Exported File")}
                </button>
              )}
              <button
                type="button"
                title={l("撤销 (Ctrl+Z)", "Undo (Ctrl+Z)")}
                disabled={!view.canUndo}
                className="disabled:opacity-30 hover:text-white"
                onClick={native.undo}
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                title={l("重做 (Ctrl+Shift+Z)", "Redo (Ctrl+Shift+Z)")}
                disabled={!view.canRedo}
                className="disabled:opacity-30 hover:text-white"
                onClick={native.redo}
              >
                <Redo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => native.send({ op: "reset" })}
                title={l("重置排版参数", "Reset Layout")}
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
              <span className="text-[11px] font-semibold text-zinc-300">
                {l("机身外观与比例", "Camera Body & Scale")}
              </span>
              <span className="text-[10px] text-zinc-500 truncate max-w-[130px]">
                {cameraName || l("未指定机身", "No Camera")}
              </span>
            </div>

            {!confirmedCamera ? (
              <button
                type="button"
                className="text-amber-300 text-xs"
                onClick={() => setLeftTab("cameras")}
              >
                {l("未精确匹配，点击选择机身", "No exact match — click to pick a camera")}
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
                    {frame?.photographic
                      ? l("更换 / 校准实机图", "Replace / Calibrate Photo")
                      : l("绑定实机背面图", "Attach Rear Photo")}
                  </button>
                  {!activeCamera.isCustom && Boolean(activeCamera.customImagePath) && (
                    <button
                      type="button"
                      onClick={() => void handleClearCameraOverride(activeCamera.id)}
                      title={l("恢复默认机身", "Restore default body")}
                      aria-label={l("恢复默认机身", "Restore default body")}
                      className="p-1.5 bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {bundledBody && frame?.bundled && (
                  <details className="text-[11px] text-zinc-400">
                    <summary className="cursor-pointer">
                      {l("内置实机图来源", "Bundled Body Photo Credit")}
                    </summary>
                    <div className="mt-1.5 space-y-1">
                      <p>{bundledBody.author} / Wikimedia Commons</p>
                      <p>
                        {l(
                          "已去除背景、裁切并标定屏幕开窗。",
                          "Background removed, cropped, and LCD window calibrated.",
                        )}
                      </p>
                      <div className="flex gap-3">
                        {[
                          [l("原始照片", "Original Photo"), bundledBody.sourceUrl],
                          [bundledBody.license, bundledBody.licenseUrl],
                        ].map(([label, url]) => (
                          <button
                            key={url}
                            type="button"
                            className="text-amber-200 underline underline-offset-2"
                            onClick={() =>
                              void openUrl(url).catch(() => {
                                store.pushToast(
                                  l("无法打开素材来源链接", "Unable to open credit link"),
                                  "warn",
                                );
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
                    <span>{l("机身大小", "Camera Scale")}</span>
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
            <span className="text-[11px] font-semibold text-zinc-300">
              {l("画布比例与纸面质感", "Canvas Aspect & Paper")}
            </span>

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
                  {p.id === "auto"
                    ? l("自适应", "Auto")
                    : orientedAspectLabel(p.id, studio.orientation)}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>{l("画布底色", "Background Color")}</span>
                <span className="font-mono text-[10px] uppercase">{studio.canvasBg}</span>
              </div>
              <div className="grid grid-cols-8 gap-1.5">
                {CANVAS_BG_SWATCHES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    title={isEn ? (SWATCH_NAMES_EN[s.id] ?? s.name) : s.name}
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
                <span className="text-[10px] text-zinc-500 shrink-0">
                  {l("画面取色", "Photo Palette")}
                </span>
                {paletteColors.slice(0, 5).map((hex, i) => (
                  <button
                    key={`${hex}-${i}`}
                    type="button"
                    title={l(`使用画面提取色 ${hex}`, `Use extracted color ${hex}`)}
                    onClick={() => updateStudio({ canvasBg: hex })}
                    className="w-5 h-5 border border-white/25 hover:scale-110 transition"
                    style={{ backgroundColor: hex }}
                  />
                ))}
                <label
                  title={l("自定义画布颜色", "Custom background color")}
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
                <span>{l("纸张颗粒材质", "Paper Grain")}</span>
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
              <span className="text-[11px] font-semibold text-zinc-300">
                {l("照片构图与阴影", "Photo Framing & Shadow")}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => updateStudio({ photoFlipH: !studio.photoFlipH })}
                  title={l("水平翻转", "Flip Horizontal")}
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
                  title={l("垂直翻转", "Flip Vertical")}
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
              {(["cover", "contain"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={(studio.photoFit ?? "cover") === mode}
                  className="flex-1 py-1.5 bg-white/5 aria-pressed:bg-amber-500/15 aria-pressed:text-amber-300"
                  onClick={() =>
                    updateStudio({ photoFit: mode, photoZoom: 1, photoOffsetX: 0, photoOffsetY: 0 })
                  }
                >
                  {mode === "cover" ? l("填充画框", "Fill Frame") : l("完整显示", "Fit Full")}
                </button>
              ))}
              <button
                type="button"
                onClick={resetCrop}
                className="px-1.5 text-zinc-400 hover:text-white"
              >
                {l("复位", "Reset")}
              </button>
            </div>
            <p className="text-[10px] text-zinc-400">
              {studio.photoFit === "contain"
                ? l(
                    "主图完整显示，机身屏幕仍按比例填充",
                    "Full photo shown; camera LCD still fills proportionally",
                  )
                : l(
                    "拖动主图调整构图，双击恢复居中",
                    "Drag photo to pan framing, double-click to center",
                  )}
            </p>

            {studio.templateId !== "editorial_spread" && (
              <>
                <label className="block space-y-1">
                  <div className="flex justify-between text-[11px] text-zinc-400">
                    <span>{l("画面留白边距", "Photo Margin")}</span>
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
                      <span>{l("照片圆角", "Corner Radius")}</span>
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
                    <span>{l("悬浮阴影", "Drop Shadow")}</span>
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
                  <span>{l("取景缩放", "Crop Zoom")}</span>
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
            <span className="text-[11px] font-semibold text-zinc-300">
              {l("标题与注脚覆盖", "Title & Subtitle Overrides")}
            </span>
            <input
              type="text"
              value={studio.customTitle}
              onChange={(e) => updateStudio({ customTitle: e.target.value })}
              placeholder={l(
                `默认标题: ${cameraName || "自定义标题"}`,
                `Default title: ${cameraName || "Custom title"}`,
              )}
              className="w-full px-2.5 py-1.5 bg-white/[0.04] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/60"
            />
            <input
              type="text"
              value={studio.customSubtitle}
              onChange={(e) => updateStudio({ customSubtitle: e.target.value })}
              placeholder={l("自定义副标题或拍摄地点", "Custom subtitle or location")}
              className="w-full px-2.5 py-1.5 bg-white/[0.04] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/60"
            />
          </section>

          <div className="h-px bg-white/[0.07]" />

          {/* Export Output Options */}
          <section className="space-y-2.5 pb-4">
            <span className="text-[11px] font-semibold text-zinc-300">
              {l("高清导出规格", "HD Export Settings")}
            </span>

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
                {l(`压缩质量 ${jpegQuality}%`, `Quality ${jpegQuality}%`)}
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
                  {l("复制原始元数据（可能包含 GPS）", "Copy original metadata (may include GPS)")}
                  <br />
                  <span className="text-zinc-400">
                    {l("不影响画面上的拍摄参数", "Does not affect EXIF shown on the canvas")}
                  </span>
                </span>
              </label>
            )}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>{l("保存目录", "Output Folder")}</span>
                <button
                  type="button"
                  onClick={async () => {
                    const dir = await api.pickFolderDialog(
                      l("选择创意工坊成图输出目录", "Choose Creative Studio Output Folder"),
                    );
                    if (dir) setOutputDirOverride(dir);
                  }}
                  className="text-amber-300 hover:text-amber-200 text-[10px]"
                >
                  {l("更改目录", "Change")}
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
