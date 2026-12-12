import React, { useEffect, useRef, useState } from "react";
import { Check, Loader2, RotateCcw, Sparkles, Upload, Wand2, X } from "lucide-react";
import * as api from "../lib/api";
import type { CameraModelSpec, PreparedCameraPhotoMeta, ScreenQuad } from "../types/media";

interface CameraPhotoCalibratorModalProps {
  open: boolean;
  /** When set, attaches/overrides a real photo onto this built-in or existing camera; when null, creates a brand new custom camera. */
  targetCamera: CameraModelSpec | null;
  onClose: () => void;
  onSaved: (updated: CameraModelSpec) => void;
  onNotify: (msg: string, tone?: "neutral" | "success" | "warn" | "error") => void;
}

const DEFAULT_QUAD: ScreenQuad = [
  [0.12, 0.28],
  [0.66, 0.28],
  [0.66, 0.88],
  [0.12, 0.88],
];

const CORNER_LABELS = ["左上 TL", "右上 TR", "右下 BR", "左下 BL"] as const;

export const CameraPhotoCalibratorModal: React.FC<CameraPhotoCalibratorModalProps> = ({
  open,
  targetCamera,

  onClose,
  onSaved,
  onNotify,
}) => {
  const isAttachMode = Boolean(targetCamera);

  const [sourcePath, setSourcePath] = useState("");
  const [autoRemoveBg, setAutoRemoveBg] = useState(true);
  const [preparing, setPreparing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preparedMeta, setPreparedMeta] = useState<PreparedCameraPhotoMeta | null>(null);
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const [valid, setValid] = useState(false);
  const [quad, setQuad] = useState<ScreenQuad>(DEFAULT_QUAD);
  const [draggingCorner, setDraggingCorner] = useState<number | null>(null);

  // Only used in "New Custom Camera" mode
  const [displayName, setDisplayName] = useState("");
  const [brand, setBrand] = useState("CUSTOM");
  const [aliases, setAliases] = useState("");

  const requestId = useRef(0);
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setSourcePath("");
    setValid(false);
    setPreparing(false);
    setAutoRemoveBg(true);
    setPreparedMeta(null);
    setPreviewImg(null);
    setQuad(targetCamera?.screenQuad ?? DEFAULT_QUAD);
    setDisplayName("");
    setBrand("CUSTOM");
    setAliases("");
    setDraggingCorner(null);
  }, [open, targetCamera?.id]);

  useEffect(
    () => () => {
      if (previewImg) URL.revokeObjectURL(previewImg);
    },
    [previewImg],
  );
  useEffect(
    () => () => {
      requestId.current++;
    },
    [open],
  );

  const runPrepare = async (path: string, removeBg: boolean) => {
    if (!path.trim()) return;
    const id = ++requestId.current;
    setPreparing(true);
    setValid(false);
    setPreviewImg(null);
    setPreparedMeta(null);
    try {
      const meta = await api.studioPrepareCameraPhoto(path, removeBg);
      if (id !== requestId.current) return;
      setPreparedMeta(meta);
      setQuad(meta.detectedScreenQuad);
    } catch (err) {
      onNotify(`自动抠图预处理失败: ${String(err)}`, "error");
    } finally {
      if (id === requestId.current) setPreparing(false);
    }
  };

  const handlePickFile = async () => {
    const selected = await api.pickCustomCameraPngDialog();
    if (!selected) return;
    setSourcePath(selected);
    if (!isAttachMode && !displayName.trim()) {
      const stem =
        selected
          .split(/[\\/]/)
          .pop()
          ?.replace(/\.(png|jpe?g|webp)$/i, "") ?? "自定义机身";
      setDisplayName(stem);
    }
    await runPrepare(selected, autoRemoveBg);
  };

  const handleToggleAutoBg = async (nextVal: boolean) => {
    setAutoRemoveBg(nextVal);
    if (sourcePath.trim()) {
      await runPrepare(sourcePath, nextVal);
    }
  };

  useEffect(() => {
    if (!open || !preparedMeta) return;
    let stale = false;
    setValid(false);
    const raf = requestAnimationFrame(() => {
      void api
        .studioCalibrate(quad)
        .then((result) => {
          if (stale) return;
          setValid(result.valid);
          setPreviewImg(URL.createObjectURL(result.image));
        })
        .catch((e) => {
          if (!stale) onNotify(String(e), "error");
        });
    });
    return () => {
      stale = true;
      cancelAnimationFrame(raf);
    };
  }, [open, preparedMeta, quad]);

  // Global pointer drag handling for 4-corner handles
  useEffect(() => {
    if (draggingCorner === null) return;
    const onMove = (e: PointerEvent) => {
      const box = stageRef.current?.getBoundingClientRect();
      if (!box || box.width <= 1 || box.height <= 1) return;
      const nx = Math.max(0.01, Math.min(0.99, (e.clientX - box.left) / box.width));
      const ny = Math.max(0.01, Math.min(0.99, (e.clientY - box.top) / box.height));
      setQuad((prev) => {
        const next: ScreenQuad = [[...prev[0]], [...prev[1]], [...prev[2]], [...prev[3]]];
        next[draggingCorner] = [nx, ny];
        return next;
      });
    };
    const onUp = () => setDraggingCorner(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [draggingCorner]);

  if (!open) return null;

  const handleSave = async () => {
    if (!sourcePath.trim()) {
      onNotify("请先选择相机机背产品图（支持白底 JPG / PNG / WebP）", "warn");
      return;
    }
    if (!isAttachMode && !displayName.trim()) {
      onNotify("请填写机型名称", "warn");
      return;
    }
    setSaving(true);
    try {
      let updated: CameraModelSpec;
      if (targetCamera) {
        updated = await api.studioAttachCameraPhoto({
          cameraId: targetCamera.id,
          sourcePath: sourcePath.trim(),
          screenQuad: quad,
          autoRemoveBg,
        });
        onNotify(`已为 ${updated.displayName} 绑定实机透明素材`, "success");
      } else {
        const aliasList = aliases
          .split(/[,，\n]/)
          .map((s) => s.trim())
          .filter(Boolean);
        updated = await api.studioImportCustomCamera({
          displayName: displayName.trim(),
          brand: brand.trim().toUpperCase() || "CUSTOM",
          sourcePngPath: sourcePath.trim(),
          screenQuad: quad,
          exifAliases: aliasList,
        });
        onNotify(`已导入自定义机身 ${updated.displayName}`, "success");
      }
      onSaved(updated);
      onClose();
    } catch (err) {
      onNotify(`保存机身素材失败: ${String(err)}`, "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-60 bg-black/78 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-[#151822] border border-white/[0.12] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-400" />
            <span className="text-sm font-semibold text-zinc-100">
              {targetCamera
                ? `为 ${targetCamera.displayName} 绑定实机背面图`
                : "导入自定义相机机身素材"}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          {/* File Picker + Auto Matting Toggle */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={preparing}
              onClick={() => void handlePickFile()}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#111216] font-semibold transition disabled:opacity-50"
            >
              {preparing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              选择机背产品图
            </button>

            <label className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.08] cursor-pointer">
              <input
                type="checkbox"
                checked={autoRemoveBg}
                onChange={(e) => void handleToggleAutoBg(e.target.checked)}
                className="accent-amber-400"
              />
              <span className="text-zinc-200">自动去除白底并紧致裁切</span>
            </label>

            {preparedMeta && (
              <span className="ml-auto text-[11px] text-emerald-300 flex items-center gap-1">
                <Wand2 className="w-3.5 h-3.5" />
                {preparedMeta.removedBackground
                  ? "已自动去底并定位屏幕"
                  : "已保留透明通道并定位屏幕"}
              </span>
            )}
          </div>

          <p className="text-[11px] text-zinc-400 leading-relaxed">
            直接从索尼、富士、松下、尼康、佳能、哈苏官网保存机背白底 JPG / PNG / WebP 即可，Koma
            会自动去除白底并识别屏幕区域；你也可以直接拖动下方 4
            个琥珀色角点精准贴合翻转屏或斜角屏。
          </p>

          {/* Interactive 4-Corner Visual Drag Calibrator */}
          <div className="rounded-2xl border border-white/[0.1] bg-[#0b0d12] p-4 flex flex-col items-center justify-center min-h-[260px] relative">
            {preparing ? (
              <div className="flex flex-col items-center gap-2 text-zinc-400 py-14">
                <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
                <span>正在自动去除白底并识别屏幕四角...</span>
              </div>
            ) : previewImg ? (
              <div className="space-y-3 w-full flex flex-col items-center">
                <div
                  ref={stageRef}
                  className="relative inline-block select-none rounded-lg overflow-visible"
                  style={{
                    backgroundImage:
                      "linear-gradient(45deg, #1b1f2a 25%, transparent 25%), linear-gradient(-45deg, #1b1f2a 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1b1f2a 75%), linear-gradient(-45deg, transparent 75%, #1b1f2a 75%)",
                    backgroundSize: "16px 16px",
                    backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
                  }}
                >
                  <img
                    alt="屏幕校准预览"
                    src={previewImg}
                    draggable={false}
                    className="block max-w-full max-h-[300px] w-auto h-auto rounded-lg"
                  />

                  {!valid && (
                    <p className="absolute top-1 left-2 text-rose-300 bg-black/80 text-xs">
                      请按顺时针排列四角
                    </p>
                  )}
                  {quad.map(([nx, ny], idx) => (
                    <button
                      key={CORNER_LABELS[idx]}
                      type="button"
                      title={`拖动调整 ${CORNER_LABELS[idx]}`}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        setDraggingCorner(idx);
                      }}
                      style={{
                        left: `${nx * 100}%`,
                        top: `${ny * 100}%`,
                      }}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 flex items-center justify-center text-[9px] font-bold shadow-lg cursor-grab active:cursor-grabbing transition-transform ${
                        draggingCorner === idx
                          ? "bg-amber-400 border-white text-[#111216] scale-125"
                          : "bg-[#151822]/90 border-amber-400 text-amber-300 hover:scale-115"
                      }`}
                    >
                      {idx + 1}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3 text-[11px] text-zinc-400">
                  <span>
                    尺寸 {preparedMeta?.width} × {preparedMeta?.height}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (preparedMeta) setQuad(preparedMeta.detectedScreenQuad);
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200"
                  >
                    <RotateCcw className="w-3 h-3" />
                    恢复自动识别位置
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void api
                        .studioCalibrate(quad, true)
                        .then((r) => setQuad(r.quad))
                        .catch((e) => onNotify(String(e), "error"));
                    }}
                    className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200"
                  >
                    拉直为矩形
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handlePickFile()}
                className="flex flex-col items-center gap-2.5 py-12 px-8 rounded-xl border border-dashed border-white/[0.15] hover:border-amber-400/50 text-zinc-400 hover:text-zinc-200 transition"
              >
                <Upload className="w-7 h-7 text-amber-400/80" />
                <span className="font-medium">点击选择机背产品图开始自动抠图与校准</span>
                <span className="text-[10px] text-zinc-500">
                  支持官网白底 JPG / PNG / WebP 或已抠好的透明 PNG
                </span>
              </button>
            )}
          </div>

          {/* Extra fields only when creating a brand new custom camera */}
          {!isAttachMode && (
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">机型名称</span>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="例如 SIGMA fp L"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.05] border border-white/[0.1] text-zinc-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">品牌标识</span>
                <input
                  type="text"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="例如 SIGMA"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.05] border border-white/[0.1] text-zinc-100"
                />
              </label>
              <label className="col-span-2 space-y-1">
                <span className="text-[11px] text-zinc-400">
                  EXIF 自动匹配别名（逗号分隔，可选）
                </span>
                <input
                  type="text"
                  value={aliases}
                  onChange={(e) => setAliases(e.target.value)}
                  placeholder="例如 SIGMA fp L, FP L"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.05] border border-white/[0.1] text-zinc-100"
                />
              </label>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-white/[0.08] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs text-zinc-300"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving || preparing || !previewImg || !valid}
            onClick={() => void handleSave()}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#111216] font-semibold text-xs disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Check className="w-3.5 h-3.5" />
            )}
            保存并应用到画布
          </button>
        </div>
      </div>
    </div>
  );
};
