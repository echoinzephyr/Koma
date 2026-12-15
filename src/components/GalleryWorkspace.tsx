import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  GripVertical,
  Info,
  Pin,
  PinOff,
  RotateCcw,
  Rows2,
  SlidersHorizontal,
  Star,
  X,
} from "lucide-react";
import {
  assetCounts,
  selectFilteredAssets,
  usePhotoStore,
} from "../store/usePhotoStore";
import {
  COLOR_LABEL_META,
  DEFAULT_EDIT_RECIPE,
  formatBytes,
  formatDuration,
  kindBadge,
  mediaUrl,
  type MediaAsset,
} from "../types/media";
import { FrameIndex, frameNumber, PickMark } from "./Archive";
import { NativePhoto, type HistogramData } from "./NativePhoto";
import { PhotoGrid } from "./PhotoGrid";
import {
  previewPhoto,
  selectedAssets,
  selectionSummary,
  type QuickChanges,
} from "../lib/gallerySelection";
import { GalleryFiles } from "./GalleryFiles";
import { HistogramChart } from "./RightInspector";
import { SelectionActions } from "./SelectionActions";
import { useI18n } from "../i18n/useI18n";
import "./gallery.css";

// Sample a cached thumbnail only after navigation settles. The adjustment
// drawer instead receives RGB bins from the same native render as its proof.
function useThumbnailHistogram(id?: string) {
  const [sample, setSample] = useState<{ id: string; data: HistogramData }>();
  useEffect(() => {
    if (!id) return;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 192;
      canvas.height = 128;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      let pixels;
      try {
        pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      } catch {
        return;
      } // Some WebViews disallow reading custom protocol images.
      const [r, g, b] = Array.from({ length: 3 }, () =>
        Array<number>(96).fill(0),
      );
      for (let i = 0; i < pixels.length; i += 4) {
        r[(pixels[i] * 96) >> 8]++;
        g[(pixels[i + 1] * 96) >> 8]++;
        b[(pixels[i + 2] * 96) >> 8]++;
      }
      setSample({ id, data: { r, g, b, max: Math.max(1, ...r, ...g, ...b) } });
    };
    const timer = window.setTimeout(() => {
      image.src = mediaUrl("thumb", id);
    }, 100);
    return () => {
      window.clearTimeout(timer);
      image.onload = null;
    };
  }, [id]);
  return sample && sample.id === id ? sample.data : null;
}

function Parameters({
  asset,
  detail = false,
}: {
  asset: MediaAsset;
  detail?: boolean;
}) {
  const { exif } = asset;
  const summary =
    asset.kind !== "video" &&
    !(exif.focalLength || exif.aperture || exif.shutterSpeed || exif.iso);
  return (
    <div className="gallery-params" data-summary={summary || undefined}>
      {asset.kind === "video" ? (
        <>
          <span>{exif.videoCodec || "VIDEO"}</span>
          <span>{formatDuration(exif.durationSecs)}</span>
          <span>{exif.fps}</span>
        </>
      ) : summary ? (
        <>
          <span>
            {detail
              ? asset.dateGroup
              : exif.width && exif.height
                ? exif.width + " × " + exif.height
                : formatBytes(asset.totalSizeBytes)}
          </span>
          <span>{asset.capturedAt?.match(/\d\d:\d\d:\d\d/)?.[0]}</span>
        </>
      ) : (
        <>
          <span>{exif.focalLength || "—"}</span>
          <span>{exif.aperture || "—"}</span>
          <span>{exif.shutterSpeed || "—"}</span>
          <span>
            <small>ISO</small> {exif.iso || "—"}
          </span>
        </>
      )}
    </div>
  );
}

function SelectionMarks({
  asset,
  expanded,
}: {
  asset: MediaAsset;
  expanded: boolean;
}) {
  const flag = usePhotoStore((s) => s.flagTargetAssets);
  const rate = usePhotoStore((s) => s.rateTargetAssets);
  const label = usePhotoStore((s) => s.colorLabelTargetAssets);
  const { isEn: en, l } = useI18n();
  const picked = asset.flag === "picked";
  const rejected = asset.flag === "rejected";
  return (
    <>
      <button
        className="gallery-pick"
        title={l("入选 / 清除 (P)", "Pick / Clear (P)")}
        aria-pressed={picked}
        onClick={() => void flag(picked ? "none" : "picked", [asset.id])}
      >
        {!expanded && rejected ? <X size={18} /> : <PickMark />}
      </button>
      {expanded && (
        <div className="gallery-marks">
          <button
            className="gallery-reject"
            title={l("淘汰 / 清除 (X)", "Reject / Clear (X)")}
            aria-pressed={rejected}
            onClick={() =>
              void flag(rejected ? "none" : "rejected", [asset.id])
            }
          >
            <X size={16} />
            <span>{l("淘汰", "Reject")}</span>
          </button>
          <div
            role="group"
            aria-label={l("星级", "Rating")}
            className="gallery-rating"
          >
            {[1, 2, 3, 4, 5].map((star) => {
              const active = asset.rating === star;
              return (
                <button
                  key={star}
                  title={
                    active
                      ? l("清除星级", "Clear rating")
                      : l(star + " 星", star + (star === 1 ? " star" : " stars"))
                  }
                  aria-pressed={active}
                  onClick={() => void rate(active ? 0 : star, [asset.id])}
                >
                  <Star
                    size={16}
                    fill={star <= asset.rating ? "currentColor" : "none"}
                    data-filled={star <= asset.rating}
                  />
                </button>
              );
            })}
          </div>
          <div
            role="group"
            aria-label={l("颜色标签", "Color label")}
            className="gallery-colors"
          >
            {(["red", "yellow", "green", "blue", "purple"] as const).map(
              (color) => {
                const active = asset.colorLabel === color;
                const name = COLOR_LABEL_META[color][en ? "en" : "zh"];
                return (
                  <button
                    key={color}
                    title={
                      active
                        ? l("清除" + name + "标签", "Clear " + name)
                        : name
                    }
                    aria-pressed={active}
                    onClick={() =>
                      void label(active ? "none" : color, [asset.id])
                    }
                  >
                    <span data-label={color}>
                      {active && <Check size={11} strokeWidth={3} />}
                    </span>
                  </button>
                );
              },
            )}
          </div>
        </div>
      )}
    </>
  );
}

function FloatingInfo({
  multi,
  children,
  close,
}: {
  multi: boolean;
  children: ReactNode;
  close: () => void;
}) {
  const [pinned, pin] = useState(false);
  const [position, move] = useState<{ right: number; bottom: number }>({
    right: 24,
    bottom: 16,
  });
  const panel = useRef<HTMLElement>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const { l } = useI18n();
  useEffect(() => {
    if (pinned) return;
    const dismiss = (e: PointerEvent) => {
      if (
        (e.target as HTMLElement).closest(".gallery-stage") &&
        !panel.current?.contains(e.target as Node)
      )
        close();
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [pinned, close]);
  return (
    <aside
      ref={panel}
      className="gallery-float pv-tab-in"
      style={{
        right: "clamp(8px, " + position.right + "px, 100% - 334px)",
        bottom: "clamp(8px, " + position.bottom + "px, 100% - 486px)",
      }}
    >
      <header
        onPointerDown={(e) => {
          if (
            pinned ||
            e.button !== 0 ||
            (e.target as HTMLElement).closest("button")
          )
            return;
          const el = panel.current!;
          const bounds = el.parentElement!.getBoundingClientRect(),
            rect = el.getBoundingClientRect();
          origin.current = {
            x: e.clientX + bounds.right - rect.right,
            y: e.clientY + bounds.bottom - rect.bottom,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onLostPointerCapture={() => {
          origin.current = null;
        }}
        onPointerMove={(e) => {
          if (
            !origin.current ||
            !e.currentTarget.hasPointerCapture(e.pointerId)
          )
            return;
          const el = panel.current!,
            parent = el.parentElement!;
          move({
            right: Math.max(
              8,
              Math.min(
                parent.clientWidth - el.offsetWidth - 8,
                origin.current.x - e.clientX,
              ),
            ),
            bottom: Math.max(
              8,
              Math.min(
                parent.clientHeight - el.offsetHeight - 8,
                origin.current.y - e.clientY,
              ),
            ),
          });
        }}
      >
        <GripVertical size={16} />
        {multi
          ? l("选区汇总", "Selection info")
          : l("照片信息", "Image info")}{" "}
        <small>{multi ? "SET" : "EXIF"}</small>
        <button
          title={pinned ? l("取消固定", "Unpin") : l("固定位置", "Pin panel")}
          aria-pressed={pinned}
          onClick={() => pin(!pinned)}
        >
          {pinned ? <PinOff size={15} /> : <Pin size={15} />}
        </button>
        <button title={l("关闭 (Esc)", "Close (Esc)")} onClick={close}>
          <X size={16} />
        </button>
      </header>
      <section>{children}</section>
    </aside>
  );
}

const sliders = [
  ["exposure", "曝光", "Exposure", 2.5, 0.05],
  ["contrast", "对比度", "Contrast", 100, 1],
  ["temperature", "冷暖", "Warmth", 100, 1],
] as const;

function SelectionInfo({
  selection,
  en,
}: {
  selection: MediaAsset[];
  en: boolean;
}) {
  const info = useMemo(() => selectionSummary(selection), [selection]);
  const date = (value: string) => value.replace("T", " ").slice(0, 19) || "—";
  const equipment = (items: Set<string>) =>
    items.size > 1
      ? items.size + (en ? " models" : " 种")
      : Array.from(items)[0] || "—";
  return (
    <div className="gallery-summary">
      <div>
        <strong>{selection.length}</strong>
        <span>{formatBytes(info.bytes)}</span>
      </div>
      {[
        [
          en ? "Photos / videos" : "照片 / 视频",
          info.photos + " / " + info.videos,
        ],
        [
          en ? "Picked / rejected" : "入选 / 淘汰",
          info.picked + " / " + info.rejected,
        ],
        [
          en ? "Rated / edited" : "已评级 / 已调整",
          info.rated + " / " + info.edited,
        ],
        [en ? "First" : "开始", date(info.start)],
        [en ? "Last" : "结束", date(info.end)],
        [en ? "Camera" : "机身", equipment(info.cameras)],
        [en ? "Lens" : "镜头", equipment(info.lenses)],
      ].map(([label, value]) => (
        <div className="gallery-pair" key={label}>
          <span>{label}</span>
          <b title={String(value)}>{value}</b>
        </div>
      ))}
    </div>
  );
}

function QuickEdit({
  asset,
  close,
  selection,
}: {
  asset: MediaAsset;
  close: () => void;
  selection: MediaAsset[];
}) {
  const update = usePhotoStore((s) => s.updateActiveEditRecipe);
  const { isEn: en, l } = useI18n();
  const ids = usePhotoStore((s) => s.selectedIds);
  const apply = usePhotoStore((s) => s.applyQuickChanges);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<QuickChanges>({});
  const batch = selection.length > 1;
  const photos = selection.filter((a) => a.kind !== "video").length;
  const skipped = selection.length - photos;
  const recipe = { ...(asset.editRecipe ?? DEFAULT_EDIT_RECIPE), ...draft };
  const change = (key: keyof QuickChanges, value: number, persist = false) => {
    if (batch) setDraft((prev) => ({ ...prev, [key]: value }));
    else update({ ...recipe, [key]: value }, persist);
  };
  const confirm = async () => {
    if (!batch) {
      close();
      return;
    }
    if (busy) return;
    setBusy(true);
    const saved = await apply(ids, draft);
    setBusy(false);
    const latest = usePhotoStore.getState();
    if (saved && latest.galleryPanel === "edit" && latest.selectedIds === ids)
      close();
  };
  const [hist, setHist] = useState<HistogramData | null>(null);
  return (
    <section className="oa-dark gallery-edit pv-tab-in" data-batch={batch}>
      <div className="gallery-proof">
        <NativePhoto
          slot={0}
          assetId={asset.id}
          recipe={recipe}
          full={false}
          onHistogram={setHist}
        />
      </div>
      <div className="gallery-wave">
        <small>RGB / {asset.stem}</small>
        <HistogramChart data={hist} />
      </div>
      <div className="gallery-sliders">
        {batch && (
          <div className="batch-hint">
            <b>
              {l(`预览　${asset.stem}`, `Preview ${asset.stem}`)}
            </b>{" "}
            <span>
              {l("仅同步改动的参数", "Only changed sliders apply")}
              {skipped > 0 &&
                l(
                  " / 跳过 " + skipped + " 条视频",
                  " / Skip " + skipped + (skipped === 1 ? " video" : " videos"),
                )}
            </span>
          </div>
        )}
        {sliders.map(([key, zh, eng, max, step]) => (
          <label key={key} data-changed={key in draft}>
            {en ? eng : zh}
            <input
              type="range"
              min={-max}
              max={max}
              step={step}
              value={recipe[key]}
              aria-label={en ? eng : zh}
              onChange={(e) => change(key, e.currentTarget.valueAsNumber)}
              disabled={busy}
              onDoubleClick={() => change(key, 0, true)}
            />
            <output>
              {recipe[key] > 0 ? "+" : ""}
              {key === "exposure"
                ? recipe[key].toFixed(2) + " EV"
                : recipe[key]}
            </output>
          </label>
        ))}
      </div>
      <div className="gallery-reset">
        {batch ? (
          <button disabled={busy} onClick={close}>
            {en ? "Cancel" : "取消"}
          </button>
        ) : (
          <button
            onClick={() =>
              update(
                { ...recipe, exposure: 0, contrast: 0, temperature: 0 },
                true,
              )
            }
          >
            <RotateCcw size={14} />
            {en ? "Reset" : "重置"}
          </button>
        )}
        <button
          className="gallery-done"
          disabled={busy || (batch && !Object.keys(draft).length)}
          onClick={() => void confirm()}
        >
          {batch
            ? en
              ? "Apply to " + photos
              : "应用到 " + photos + " 张"
            : en
              ? "Done"
              : "完成"}
        </button>
      </div>
    </section>
  );
}

const modes = [
  ["float", "信息", "Info", "I", Info],
  ["edit", "调整", "Adjust", "E", SlidersHorizontal],
  ["row", "行内", "Inline", "D", Rows2],
] as const;

export function GalleryWorkspace() {
  const store = usePhotoStore();
  const {
    galleryPanel: mode,
    toggleGalleryPanel: toggle,
    selectedIds,
    assets,
  } = store;
  const { isEn: en, l } = useI18n();
  const visible = selectFilteredAssets(store);
  const index = selectedIds.length
    ? visible.findIndex((a) => a.id === store.activeAssetId)
    : -1;
  const asset = visible[index];
  const multi = selectedIds.length > 1;
  const selection = useMemo(
    () => selectedAssets(assets, selectedIds),
    [assets, selectedIds],
  );
  const proof = multi ? previewPhoto(selection, store.activeAssetId) : asset;
  const showMarks = mode === "float" || mode === "row";
  const [actions, showActions] = useState(false);
  const hist = useThumbnailHistogram(
    asset?.kind === "video" || (multi && mode !== "row")
      ? undefined
      : asset?.id,
  );
  const close = useCallback(() => toggle("bar"), [toggle]);
  const { pickedCount, rejectedCount } = assetCounts(visible);
  const size = useMemo(
    () => visible.reduce((sum, a) => sum + a.totalSizeBytes, 0),
    [visible],
  );
  const number = asset ? frameNumber(asset.stem, index + 1) : "";
  const chart = hist && (
    <div
      className="gallery-chart"
      title={en ? "Thumbnail RGB" : "缩略图 RGB 直方图"}
    >
      <HistogramChart data={hist} />
    </div>
  );
  const filename =
    (asset?.rawPath || asset?.jpgPath || asset?.hifPath || asset?.videoPath)
      ?.split(/[\\/]/)
      .pop() || asset?.stem;
  useEffect(() => {
    if (
      (mode === "row" && !asset) ||
      (mode === "float" && !asset && !selection.length) ||
      (mode === "edit" && (!proof || proof.kind === "video"))
    )
      toggle("bar");
  }, [mode, asset, toggle, proof, selection.length]);
  useEffect(() => {
    showActions(false);
  }, [mode, selectedIds]);
  useEffect(() => {
    if (!actions) return;
    const click = (e: PointerEvent) => {
      if (
        !(e.target as HTMLElement).closest("#gallery-actions,.gallery-selected")
      )
        showActions(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") showActions(false);
    };
    document.addEventListener("pointerdown", click);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", click);
      document.removeEventListener("keydown", key);
    };
  }, [actions]);
  const row = mode === "row" && asset && (
    <div className="oa-dark gallery-row">
      <strong>{number}</strong>
      <span>{asset.exif.cameraModel || asset.stem}</span>
      <Parameters asset={asset} />
      {chart}
      <div className="gallery-row-file">
        {asset.exif.lensModel && (
          <span title={asset.exif.lensModel}>{asset.exif.lensModel}</span>
        )}
        {formatBytes(asset.totalSizeBytes)}
      </div>
      <button title={l("关闭 (Esc)", "Close (Esc)")} onClick={close}>
        <X size={16} />
      </button>
    </div>
  );
  return (
    <div className="gallery-workspace">
      <div className="gallery-stage">
        <PhotoGrid inlineInfo={row} />
        <GalleryFiles
          open={mode === "side"}
          visible={visible}
          asset={asset}
          selection={selection}
          close={close}
        />
        {mode === "float" && (multi || asset) && (
          <FloatingInfo close={close} multi={multi}>
            {multi ? (
              <SelectionInfo selection={selection} en={en} />
            ) : (
              asset && (
                <>
                  <FrameIndex
                    stem={asset.stem}
                    position={index + 1}
                    total={visible.length}
                  />
                  <div className="gallery-pair">
                    <b>{asset.exif.cameraModel || asset.stem}</b>
                    <span>
                      {asset.exif.width && asset.exif.height
                        ? asset.exif.width + " × " + asset.exif.height
                        : formatBytes(asset.totalSizeBytes)}
                    </span>
                  </div>
                  <Parameters asset={asset} detail />
                  {chart}
                  <div className="gallery-pair" title={filename}>
                    <b>{filename}</b>
                    <span>
                      {asset.exif.focalLength ||
                      asset.exif.aperture ||
                      asset.exif.shutterSpeed ||
                      asset.exif.iso
                        ? asset.capturedAt?.match(/\d\d:\d\d:\d\d/)?.[0]
                        : ""}
                    </span>
                  </div>
                  <div className="gallery-pair">
                    <b>
                      {asset.exif.lensModel ||
                        kindBadge(asset.kind, asset.rawPath).label}
                    </b>
                    <span>{formatBytes(asset.totalSizeBytes)}</span>
                  </div>
                </>
              )
            )}
          </FloatingInfo>
        )}
      </div>
      {mode === "edit" && proof && proof.kind !== "video" && (
        <QuickEdit
          key={multi ? JSON.stringify([proof.id, selectedIds]) : proof.id}
          asset={proof}
          selection={selection}
          close={close}
        />
      )}
      <footer className="oa-dark gallery-bar">
        {multi ? (
          <SelectionActions />
        ) : asset ? (
          <div className="gallery-single">
            <button
              title={en ? "Image info (I)" : "查看照片信息 (I)"}
              className="gallery-serial"
              onClick={() => toggle("float")}
            >
              <strong
                title={number}
                style={
                  number.length > 4
                    ? {
                        fontSize:
                          "min(2vw," +
                          Math.max(14, Math.floor(158 / number.length)) +
                          "px)",
                      }
                    : undefined
                }
              >
                {number}
              </strong>
              <span title={filename}>
                {asset.exif.cameraModel ||
                  kindBadge(asset.kind, asset.rawPath).label}
                <small>{filename}</small>
              </span>
            </button>
            <SelectionMarks asset={asset} expanded={showMarks} />
            {!showMarks && (
              <>
                <Parameters asset={asset} />
                {chart || <div className="gallery-chart" aria-hidden="true" />}
              </>
            )}
            <div className="gallery-nav">
              <button title={l("上一张 (←)", "Previous (←)")} onClick={() => store.navigate(-1)}>
                <ChevronLeft size={16} />
              </button>
              <button title={l("下一张 (→)", "Next (→)")} onClick={() => store.navigate(1)}>
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        ) : (
          <div className="gallery-totals">
            <strong>{visible.length}</strong> {en ? (visible.length === 1 ? "Frame" : "Frames") : "张"}
            {visible.length !== assets.length ? " / " + assets.length : ""}
            <span>{formatBytes(size)}</span>
            <span>
              <PickMark />
              {en ? `Picked ${pickedCount}` : `入选　${pickedCount}`}
            </span>
            <span>
              {en ? `Rejected ${rejectedCount}` : `淘汰　${rejectedCount}`}
            </span>
          </div>
        )}
        <div className="gallery-modes">
          {selectedIds.length === 1 && actions && <SelectionActions />}
          {selectedIds.length === 1 && (
            <button
              title={l("已选照片操作", "Actions for selected photo")}
              className="gallery-selected"
              aria-expanded={actions}
              aria-controls="gallery-actions"
              onClick={() => showActions(!actions)}
            >
              {en ? "Selected" : "已选"} {selectedIds.length}{" "}
              <ChevronUp size={13} />
            </button>
          )}
          {modes.map(([id, zh, eng, k, Icon]) => (
            <button
              key={id}
              aria-pressed={mode === id}
              disabled={!visible.length}
              onClick={() => toggle(id)}
              title={(en ? eng : zh) + " (" + k + ")"}
            >
              <Icon size={15} />
              {en ? eng : zh}
              <kbd>{k}</kbd>
            </button>
          ))}
        </div>
      </footer>
    </div>
  );
}
