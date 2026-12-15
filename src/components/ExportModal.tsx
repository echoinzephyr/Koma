import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FolderOpen,
  Loader2,
  X,
} from "lucide-react";
import * as api from "../lib/api";
import { useI18n } from "../i18n/useI18n";
import { selectFilteredAssets, usePhotoStore } from "../store/usePhotoStore";
import { DarkSelect } from "./DarkSelect";
import { EditableNumber } from "./EditableNumber";
import { EjectIcon } from "./EjectIcon";
import {
  formatBytes,
  isPathOnMount,
  type ConflictPolicy,
  type ExportMode,
  type ExportProgress,
  type ExportSummary,
  type FolderOrganization,
} from "../types/media";

type ExportScope = "picked" | "selected" | "rated3" | "filtered";

export const ExportModal: React.FC = () => {
  const store = usePhotoStore();
  const { isEn, l } = useI18n();
  const filtered = selectFilteredAssets(store);

  const pickedAssets = useMemo(
    () => store.assets.filter((a) => a.flag === "picked"),
    [store.assets]
  );
  const selectedAssets = useMemo(() => {
    const set = new Set(store.selectedIds);
    return store.assets.filter((a) => set.has(a.id));
  }, [store.assets, store.selectedIds]);
  const rated3Assets = useMemo(
    () => store.assets.filter((a) => a.rating >= 3),
    [store.assets]
  );

  const [scope, setScope] = useState<ExportScope>(() =>
    pickedAssets.length > 0 ? "picked" : "selected"
  );
  const [targetDir, setTargetDir] = useState<string>(
    store.settings.defaultExportDir || ""
  );
  const [mode, setMode] = useState<ExportMode>(
    store.settings.defaultExportMode || "rawAndJpg"
  );
  const [organization, setOrganization] = useState<FolderOrganization>(
    store.settings.defaultExportOrg || "byDateYmd"
  );
  const [conflictPolicy, setConflictPolicy] =
    useState<ConflictPolicy>("skipExisting");
  const [skipPreviouslyExported, setSkipPreviouslyExported] = useState(
    store.settings.defaultSkipExported
  );
  const [includeVideos, setIncludeVideos] = useState(true);
  const [videosInSubfolder, setVideosInSubfolder] = useState(true);
  const [includeSidecarXml, setIncludeSidecarXml] = useState(false);
  const [includeXmpSidecar, setIncludeXmpSidecar] = useState(
    store.settings.defaultIncludeXmp
  );
  const [filenamePrefix, setFilenamePrefix] = useState("");
  const [moveOriginals, setMoveOriginals] = useState(false);
  const [jpegQuality, setJpegQuality] = useState(
    store.settings.shareJpegQuality || 92
  );
  const [maxLongEdge, setMaxLongEdge] = useState<number | null>(
    store.settings.shareMaxLongEdge ?? null
  );

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [summary, setSummary] = useState<ExportSummary | null>(null);

  useEffect(() => {
    if (store.exportModalOpen) {
      setSummary(null);
      setProgress(null);
      setScope(pickedAssets.length > 0 ? "picked" : "selected");
      setMode(store.settings.defaultExportMode || "rawAndJpg");
      setIncludeXmpSidecar(store.settings.defaultIncludeXmp);
      setOrganization(store.settings.defaultExportOrg || "byDateYmd");
      setSkipPreviouslyExported(store.settings.defaultSkipExported);
      setJpegQuality(store.settings.shareJpegQuality || 92);
      setMaxLongEdge(store.settings.shareMaxLongEdge ?? null);
      if (!targetDir && store.settings.defaultExportDir) {
        setTargetDir(store.settings.defaultExportDir);
      }
    }
  }, [store.exportModalOpen]);

  useEffect(() => {
    if (!running) return;
    let unlisten: (() => void) | null = null;
    void api.onExportProgress((p) => setProgress(p)).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, [running]);

  if (!store.exportModalOpen) return null;

  const activeList =
    scope === "picked"
      ? pickedAssets
      : scope === "selected"
        ? selectedAssets
        : scope === "rated3"
          ? rated3Assets
          : filtered;

  const estimatedBytes = activeList.reduce((acc, a) => {
    if (!includeVideos && a.kind === "video") return acc;
    if (mode === "rawOnly") return acc + (a.rawSizeBytes || a.totalSizeBytes);
    if (mode === "jpgOnly") return acc + (a.jpgSizeBytes || a.totalSizeBytes);
    return acc + a.totalSizeBytes;
  }, 0);

  const pickTarget = async () => {
    const dir = await api.pickFolderDialog(
      l("选择导出目标文件夹", "Choose Export Destination Folder"),
    );
    if (dir) {
      setTargetDir(dir);
      void store.updateSettings({ defaultExportDir: dir });
    }
  };

  const handleStartExport = async () => {
    if (!targetDir.trim()) {
      store.pushToast(
        l("请先选择导出目标目录", "Please select an export destination folder first"),
        "warn",
      );
      return;
    }
    if (activeList.length === 0) {
      store.pushToast(
        l("当前所选范围没有可导出的素材", "No exportable assets in the selected scope"),
        "warn",
      );
      return;
    }
    setRunning(true);
    setSummary(null);
    setProgress({
      completed: 0,
      total: activeList.length,
      skipped: 0,
      failed: 0,
      currentFile: l("准备导出...", "Preparing export..."),
      bytesWritten: 0,
      done: false,
      cancelled: false,
    });

    try {
      const ids = activeList.map((a) => a.id);
      const res = await api.startBatchExport({
        assetIds: ids,
        targetDir,
        mode,
        organization,
        conflictPolicy,
        skipPreviouslyExported,
        includeVideos,
        videosInSubfolder,
        includeSidecarXml,
        includeXmpSidecar,
        filenamePrefix,
        moveOriginals,
        jpegQuality,
        maxLongEdge,
      });
      setSummary(res);
      if (res.exportedAssets > 0) {
        store.markAssetsExported(ids);
      }
      store.pushToast(
        res.cancelled
          ? l("已取消批量导出", "Batch export cancelled")
          : l(
              `导出完成：${res.exportedAssets} 张 (${res.exportedFiles} 个文件)`,
              `Export complete: ${res.exportedAssets} photo(s) (${res.exportedFiles} file(s))`,
            ),
        res.failedAssets > 0 ? "warn" : "success"
      );
    } catch (err) {
      store.pushToast(
        l(`导出失败: ${String(err)}`, `Export failed: ${String(err)}`),
        "error",
      );
    } finally {
      setRunning(false);
    }
  };

  const pct =
    progress && progress.total > 0
      ? Math.round((progress.completed / progress.total) * 100)
      : 0;

  return (
    <div className="pv-backdrop-in fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="oa-export pv-modal-in w-full max-w-2xl bg-[var(--pv-panel)] border border-white/[0.11] overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Download className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              {l(
                "智能批量导出（RAW / JPG / HIF / 视频）",
                "Smart Batch Export (RAW / JPG / HIF / Video)",
              )}
            </h2>
          </div>
          {!running && (
            <button
              onClick={() => store.setExportModalOpen(false)}
              aria-label={l("关闭", "Close")}
              className="p-1 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Scope */}
          <div>
            <div className="text-[11px] font-semibold text-zinc-400 mb-2">
              {l("1. 选择要导出的照片范围", "1. Select Export Scope")}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { id: "picked" as const, label: l("已入选 (P)", "Picked (P)"), count: pickedAssets.length },
                { id: "selected" as const, label: l("当前选中", "Selected"), count: selectedAssets.length },
                { id: "rated3" as const, label: l("≥ 3 星好评", "≥ 3 Stars"), count: rated3Assets.length },
                { id: "filtered" as const, label: l("当前视图全部", "All in View"), count: filtered.length },
              ].map((opt) => (
                <button
                  key={opt.id}
                  disabled={running}
                  onClick={() => setScope(opt.id)}
                  className={`p-2.5 border text-left transition ${
                    scope === opt.id
                      ? "bg-amber-500/15 border-amber-400/60 text-zinc-100"
                      : "bg-[var(--pv-panel)] border-white/[0.06] text-zinc-400 hover:border-white/15"
                  }`}
                >
                  <div className="font-medium">{opt.label}</div>
                  <div className="text-sm font-bold text-amber-300 tabular-nums mt-0.5">
                    {isEn ? `${opt.count} ${opt.count === 1 ? "item" : "items"}` : `${opt.count} 张`}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Target Directory */}
          <div>
            <div className="text-[11px] font-semibold text-zinc-400 mb-1.5">
              {l(
                "2. 导出目标目录（建议选 D 盘或其他非 C 盘目录）",
                "2. Destination Folder (Non-system drive recommended)",
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={targetDir}
                disabled={running}
                onChange={(e) => setTargetDir(e.target.value)}
                placeholder={l(
                  "例如 D:\\Photos\\2026-CameraExport",
                  "e.g. D:\\Photos\\2026-CameraExport",
                )}
                className="flex-1 px-3 py-2 bg-[var(--pv-input)] border border-white/[0.09] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/50"
              />
              <button
                onClick={() => void pickTarget()}
                disabled={running}
                className="px-3.5 py-2 bg-white/[0.07] hover:bg-white/[0.12] text-zinc-100 font-medium flex items-center gap-1.5 transition"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                {l("浏览", "Browse")}
              </button>
            </div>
          </div>

          {/* Export Mode */}
          <div>
            <div className="text-[11px] font-semibold text-zinc-400 mb-2">
              {l("3. 文件格式导出策略", "3. File Format Strategy")}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {[
                {
                  id: "rawAndJpg" as const,
                  title: l("RAW + JPG 原片全导", "RAW + JPG Originals"),
                  desc: l("同时保留 RAW 与机内 JPG/HIF", "Keep both RAW and in-camera JPG/HIF"),
                },
                {
                  id: "rawOnly" as const,
                  title: l("仅导出 RAW 原片", "RAW Originals Only"),
                  desc: l("干净纯粹，直接导入 Lightroom 精修", "Clean set ready for Lightroom editing"),
                },
                {
                  id: "jpgOnly" as const,
                  title: l("仅导出机内 JPG / HIF", "In-Camera JPG / HIF Only"),
                  desc: l(
                    "体积小速度最快（纯 RAW 自动转 JPG）",
                    "Smallest & fastest (RAW-only auto-converts to JPG)",
                  ),
                },
                {
                  id: "adjustedJpg" as const,
                  title: l("直出调整后 JPG", "Adjusted JPG"),
                  desc: l(
                    "应用旋转/裁剪/曝光色温，纯 RAW 全尺寸解码",
                    "Applies rotate/crop/tone edits with full RAW decode",
                  ),
                },
                {
                  id: "rawAndAdjustedJpg" as const,
                  title: l("RAW 原片 + 直出调整 JPG", "RAW Original + Adjusted JPG"),
                  desc: l(
                    "留底原片 + 调色成品一步搞定",
                    "Archive RAW originals alongside edited JPGs",
                  ),
                },
              ].map((m) => (
                <button
                  key={m.id}
                  disabled={running}
                  onClick={() => setMode(m.id)}
                  className={`p-2.5 border text-left transition ${
                    mode === m.id
                      ? "bg-amber-500/14 border-amber-400/60"
                      : "bg-[var(--pv-panel)] border-white/[0.06] hover:border-white/15"
                  }`}
                >
                  <div className="font-semibold text-zinc-100">{m.title}</div>
                  <div className="text-[10px] text-zinc-400 mt-0.5">{m.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Adjusted JPEG parameters */}
          {(mode === "adjustedJpg" || mode === "rawAndAdjustedJpg") && (
            <div className="p-3 bg-sky-500/[0.07] border border-sky-500/20 grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-sky-200">{l("直出 JPEG 画质", "Output JPEG Quality")}</span>
                  <EditableNumber
                    value={jpegQuality}
                    min={75}
                    max={100}
                    step={1}
                    decimals={0}
                    suffix="%"
                    disabled={running}
                    onCommit={setJpegQuality}
                    className="text-[11px] text-sky-300 font-semibold"
                    inputClassName="w-12 text-[11px]"
                    title={l(
                      "点击直接输入 JPEG 画质（75–100%）",
                      "Click to enter JPEG quality (75–100%)",
                    )}
                    ariaLabel={l("直出 JPEG 画质百分比", "Output JPEG quality percentage")}
                  />
                </div>
                <input
                  type="range"
                  min={75}
                  max={100}
                  value={jpegQuality}
                  onChange={(e) => setJpegQuality(Number(e.target.value))}
                  className="pro-slider w-full"
                />
              </div>
              <div>
                <div className="text-[11px] text-sky-200 mb-1">
                  {l("输出尺寸上限", "Max Output Size")}
                </div>
                <DarkSelect<number>
                  value={maxLongEdge ?? 0}
                  disabled={running}
                  align="left"
                  className="w-full"
                  onChange={(v) => setMaxLongEdge(v === 0 ? null : v)}
                  options={[
                    { value: 0, label: l("保持原片全分辨率", "Keep Original Full Resolution") },
                    { value: 4000, label: l("长边限制 4000px (高清发图)", "Max Long Edge 4000px (HD Sharing)") },
                    { value: 2560, label: l("长边限制 2560px (4K 屏幕)", "Max Long Edge 2560px (4K Display)") },
                    { value: 1920, label: l("长边限制 1920px (朋友圈轻量)", "Max Long Edge 1920px (Web / Social)") },
                  ]}
                />
              </div>
            </div>
          )}

          {/* Organization & Naming */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                {l("目录归档方式", "Folder Organization")}
              </label>
              <DarkSelect<FolderOrganization>
                value={organization}
                disabled={running}
                align="left"
                className="w-full"
                onChange={setOrganization}
                options={[
                  { value: "byDateYmd", label: l("按拍摄日期 (2026-11-29)", "By Shoot Date (2026-11-29)") },
                  { value: "byYearAndDate", label: l("按年/日期 (2026/2026-11-29)", "By Year / Date (2026/2026-11-29)") },
                  { value: "flat", label: l("平铺不建子目录", "Flat (No Subfolders)") },
                ]}
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                {l("目标重名处理", "Name Conflict Policy")}
              </label>
              <DarkSelect<ConflictPolicy>
                value={conflictPolicy}
                disabled={running}
                align="left"
                className="w-full"
                onChange={setConflictPolicy}
                options={[
                  { value: "skipExisting", label: l("跳过已存在文件", "Skip Existing Files") },
                  { value: "autoRename", label: l("自动加编号重命名", "Auto-Rename with Suffix") },
                  { value: "overwrite", label: l("覆盖已有文件", "Overwrite Existing") },
                ]}
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                {l("可选文件名前缀", "Optional Filename Prefix")}
              </label>
              <input
                type="text"
                value={filenamePrefix}
                disabled={running}
                onChange={(e) => setFilenamePrefix(e.target.value)}
                placeholder={l("如 Kyoto_", "e.g. Kyoto_")}
                className="w-full px-2.5 py-1.5 bg-[var(--pv-input)] border border-white/[0.09] text-zinc-200 placeholder:text-zinc-600"
              />
            </div>
          </div>

          {/* Toggles */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <label className="flex items-center gap-2 text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={skipPreviouslyExported}
                disabled={running}
                onChange={(e) => setSkipPreviouslyExported(e.target.checked)}
                className="accent-amber-500"
              />
              {l("增量跳过历史已导出照片", "Skip previously exported photos")}
            </label>
            <label className="flex items-center gap-2 text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeVideos}
                disabled={running}
                onChange={(e) => setIncludeVideos(e.target.checked)}
                className="accent-amber-500"
              />
              {l("一并导出视频文件 (MP4/MOV)", "Include video files (MP4/MOV)")}
            </label>
            <label className="flex items-center gap-2 text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={videosInSubfolder}
                disabled={running || !includeVideos}
                onChange={(e) => setVideosInSubfolder(e.target.checked)}
                className="accent-amber-500"
              />
              {l("视频单独放入 Videos/ 子目录", "Place videos in Videos/ subfolder")}
            </label>
            <label className="flex items-center gap-2 text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSidecarXml}
                disabled={running || !includeVideos}
                onChange={(e) => setIncludeSidecarXml(e.target.checked)}
                className="accent-amber-500"
              />
              {l("保留视频伴随 XML 元数据", "Keep video XML sidecar metadata")}
            </label>
            <label className="flex items-center gap-2 text-zinc-300 cursor-pointer col-span-2">
              <input
                type="checkbox"
                checked={includeXmpSidecar}
                disabled={running}
                onChange={(e) => setIncludeXmpSidecar(e.target.checked)}
                className="accent-amber-500"
              />
              {l(
                "伴随生成 .xmp 元数据（Lightroom / Bridge 可直接读取星级与筛选标记）",
                "Generate .xmp sidecars (Lightroom / Bridge ratings & flags)",
              )}
            </label>
          </div>

          <label className="flex items-center gap-2 text-amber-300/90 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={moveOriginals}
              disabled={running}
              onChange={(e) => setMoveOriginals(e.target.checked)}
              className="accent-rose-500"
            />
            <span>
              {l(
                "导出后删除源卡原片（移动模式，默认关闭以保护 SD 卡安全）",
                "Delete originals after export (Move mode, off by default for SD card safety)",
              )}
            </span>
          </label>

          {/* Progress bar */}
          {progress && running && (
            <div className="p-3.5 bg-[var(--pv-input)] border border-amber-500/30 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-amber-300 font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {l("正在导出：", "Exporting: ")}
                  {progress.currentFile}
                </span>
                <span className="tabular-nums text-zinc-300 font-semibold">
                  {progress.completed} / {progress.total} ({pct}%)
                </span>
              </div>
              <div className="h-2 bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-amber-500 to-orange-400 transition-all duration-150"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] text-zinc-500 tabular-nums">
                <span>
                  {l(
                    `已写入 ${formatBytes(progress.bytesWritten)}`,
                    `Written ${formatBytes(progress.bytesWritten)}`,
                  )}
                </span>
                <span>
                  {l(
                    `跳过 ${progress.skipped} / 失败 ${progress.failed}`,
                    `Skipped ${progress.skipped} / Failed ${progress.failed}`,
                  )}
                </span>
              </div>
            </div>
          )}

          {/* Completion Summary */}
          {summary && (
            <div
              className={`p-4 border space-y-2 ${
                summary.failedAssets > 0
                  ? "bg-amber-500/10 border-amber-500/30"
                  : "bg-emerald-500/10 border-emerald-500/30"
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-semibold text-sm text-zinc-100">
                  {summary.failedAssets > 0 ? (
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  )}
                  {summary.cancelled
                    ? l("导出已中断", "Export Cancelled")
                    : l("导出任务已完成", "Export Complete")}
                </div>
                <div className="flex items-center gap-1.5">
                  {!summary.cancelled &&
                    summary.failedAssets === 0 &&
                    (() => {
                      const srcDrive = store.rootPath
                        ? store.drives.find(
                            (d) =>
                              d.canEject &&
                              isPathOnMount(store.rootPath, d.mountPath),
                          )
                        : undefined;
                      if (!srcDrive) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            store.setExportModalOpen(false);
                            void store.ejectDrive(srcDrive.mountPath);
                          }}
                          className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-xs text-amber-200 font-medium flex items-center gap-1 transition"
                          title={l(
                            `安全弹出源设备 ${srcDrive.label} (${srcDrive.letter})`,
                            `Safely eject source drive ${srcDrive.label} (${srcDrive.letter})`,
                          )}
                        >
                          <EjectIcon className="w-3 h-3" />
                          {l("安全弹出", "Safely Eject")} ({srcDrive.letter})
                        </button>
                      );
                    })()}
                  <button
                    onClick={() => void api.revealInExplorer(summary.targetDir)}
                    className="px-2.5 py-1 bg-white/10 hover:bg-white/15 text-xs text-zinc-100 font-medium"
                  >
                    {l("打开导出目录", "Open Export Folder")}
                  </button>
                </div>
              </div>
              <div className="text-xs text-zinc-300 tabular-nums">
                {isEn ? (
                  <>
                    Exported <b>{summary.exportedAssets}</b> photo(s) ({summary.exportedFiles}{" "}
                    file(s), {formatBytes(summary.bytesWritten)}) / Skipped{" "}
                    {summary.skippedAssets} / Failed {summary.failedAssets} / Elapsed{" "}
                    {(summary.elapsedMs / 1000).toFixed(1)}s
                  </>
                ) : (
                  <>
                    成功导出 <b>{summary.exportedAssets}</b> 张（{summary.exportedFiles} 个文件，
                    {formatBytes(summary.bytesWritten)}） / 跳过 {summary.skippedAssets} 张 / 失败{" "}
                    {summary.failedAssets} 张 / 耗时 {(summary.elapsedMs / 1000).toFixed(1)}s
                  </>
                )}
              </div>
              {summary.errors.length > 0 && (
                <div className="text-[11px] text-rose-300 max-h-20 overflow-y-auto bg-black/30 rounded p-2">
                  {summary.errors.join("\n")}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-white/[0.07] bg-[var(--pv-panel)] flex items-center justify-between">
          <div className="text-xs text-zinc-400 tabular-nums">
            {isEn ? (
              <>
                Estimated export <b className="text-zinc-200">{activeList.length}</b> item(s) /{" "}
                Approx. <b className="text-amber-300">{formatBytes(estimatedBytes)}</b>
              </>
            ) : (
              <>
                预计导出 <b className="text-zinc-200">{activeList.length}</b> 张 / 约{" "}
                <b className="text-amber-300">{formatBytes(estimatedBytes)}</b>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            {running ? (
              <button
                onClick={() => void api.cancelBatchExport()}
                className="px-4 py-1.5 bg-rose-500 hover:bg-rose-400 text-white text-xs font-semibold"
              >
                {l("中止导出", "Cancel Export")}
              </button>
            ) : (
              <>
                <button
                  onClick={() => store.setExportModalOpen(false)}
                  className="px-3.5 py-1.5 bg-white/[0.06] hover:bg-white/[0.11] text-zinc-300 text-xs"
                >
                  {l("关闭", "Close")}
                </button>
                <button
                  onClick={() => void handleStartExport()}
                  disabled={activeList.length === 0}
                  className="px-4 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-[var(--pv-accent-fg)] text-xs font-bold flex items-center gap-1.5 shadow shadow-amber-500/20 transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  {l("开始导出", "Start Export")}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
