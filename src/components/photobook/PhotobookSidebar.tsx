import React, { useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  GripVertical,
  Trash2,
  X,
} from "lucide-react";
import {
  albumCoverUrl,
  mediaUrl,
  type AlbumSummary,
  type MediaAsset,
  type PhotobookPaperTone,
  type PhotobookStyle,
} from "../../types/media";
import {
  CLOTH_SWATCHES,
  formatAlbumVolumeSubtitle,
  pad2,
} from "./photobookLayout";

interface PhotobookSidebarProps {
  mode: "library" | "edit";
  setMode: (m: "library" | "edit") => void;
  albums: AlbumSummary[];
  activeAlbum: AlbumSummary | null;
  draftTitle: string;
  draftSubtitle: string;
  onChangeTitle: (v: string) => void;
  onChangeSubtitle: (v: string) => void;
  onCommitMeta: () => void;
  orderedAssets: MediaAsset[];
  coverFingerprint: string | null;
  style: PhotobookStyle;
  coverLayout: 1 | 2 | 4;
  onChangeCoverLayout: (n: 1 | 2 | 4) => void;
  clothColor: string | null;
  onChangeClothColor: (color: string | null) => void;
  paperTone: "warm" | "bright" | "dark";
  onChangePaperTone: (tone: PhotobookPaperTone) => void;
  onSelectAlbum: (albumId: string) => void;
  onReorderAssets: (fromIdx: number, toIdx: number) => void;
  onSetCover: (asset: MediaAsset) => void;
  onRemoveAsset: (asset: MediaAsset) => void;
  onFocusAsset: (assetId: string) => void;
  onSaveAsAlbum: () => void;
  onDeleteActiveAlbum: () => void;
  onGoGallery: () => void;
  isEn: boolean;
}

export const PhotobookSidebar: React.FC<PhotobookSidebarProps> = ({
  mode,
  setMode,
  albums,
  activeAlbum,
  draftTitle,
  draftSubtitle,
  onChangeTitle,
  onChangeSubtitle,
  onCommitMeta,
  orderedAssets,
  coverFingerprint,
  style,
  coverLayout,
  onChangeCoverLayout,
  clothColor,
  onChangeClothColor,
  paperTone,
  onChangePaperTone,
  onSelectAlbum,
  onReorderAssets,
  onSetCover,
  onRemoveAsset,
  onFocusAsset,
  onSaveAsAlbum,
  onDeleteActiveAlbum,
  onGoGallery,
  isEn,
}) => {
  const dragFromRef = useRef<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);

  return (
    <aside className="pb-side">
      <div className="pb-side-head">
        <h2>
          {mode === "library"
            ? isEn
              ? "My Albums"
              : "我的影集"
            : activeAlbum
              ? isEn
                ? "Edit Album"
                : "编排影集"
              : isEn
                ? "Picks Draft"
                : "入选成册"}
        </h2>
        <span>
          {pad2(mode === "library" ? albums.length : orderedAssets.length)}
        </span>
      </div>

      <div className="pb-side-tabs" role="group">
        <button
          type="button"
          aria-pressed={mode === "library"}
          onClick={() => setMode("library")}
        >
          {isEn ? "Albums" : "影集列表"}
        </button>
        <button
          type="button"
          aria-pressed={mode === "edit"}
          onClick={() => setMode("edit")}
        >
          {isEn ? "Arrange" : "编排顺序"}
        </button>
      </div>

      {mode === "library" ? (
        <>
          <div className="pb-volumes">
            {albums.length === 0 ? (
              <div className="py-8 text-xs text-[var(--pb-muted)]">
                {isEn ? "No saved albums" : "暂无已保存影集"}
              </div>
            ) : (
              albums.map((alb) => (
                <button
                  key={alb.id}
                  type="button"
                  className="pb-vol-btn"
                  aria-pressed={activeAlbum?.id === alb.id}
                  onClick={() => onSelectAlbum(alb.id)}
                >
                  <div className="pb-vol-thumb">
                    {alb.hasCover && (
                      <img
                        src={albumCoverUrl(alb.id, alb.updatedAt)}
                        alt=""
                        draggable={false}
                      />
                    )}
                  </div>
                  <div className="pb-vol-info">
                    <b>{alb.title}</b>
                    <small>{formatAlbumVolumeSubtitle(alb, isEn)}</small>
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="pb-side-foot">
            <button
              type="button"
              className="pb-ghost-btn"
              onClick={onGoGallery}
            >
              <span className="flex items-center gap-2">
                <FolderOpen size={14} />
                {isEn ? "Browse Gallery" : "返回画廊选片"}
              </span>
              <ArrowUpRight size={14} />
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="pb-field">
            <label>{isEn ? "Album Title" : "影集标题"}</label>
            <input
              type="text"
              value={draftTitle}
              maxLength={32}
              placeholder={isEn ? "Name this photobook" : "为影集命名"}
              onChange={(e) => onChangeTitle(e.target.value)}
              onBlur={onCommitMeta}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.currentTarget.blur();
                }
              }}
            />
          </div>

          <div className="pb-field">
            <label>{isEn ? "Subtitle / Location" : "副标题 / 拍摄地"}</label>
            <input
              type="text"
              value={draftSubtitle}
              maxLength={32}
              placeholder={isEn ? "Optional subtitle" : "可选（如拍摄地或年份）"}
              onChange={(e) => onChangeSubtitle(e.target.value)}
              onBlur={onCommitMeta}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.currentTarget.blur();
                }
              }}
            />
          </div>

          <div className="pb-pill-row">
            <span>{isEn ? "Paper" : "纸张"}</span>
            <div className="pb-pills">
              {(
                [
                  ["warm", isEn ? "Warm" : "暖宣"],
                  ["bright", isEn ? "White" : "纯白"],
                  ["dark", isEn ? "Dark" : "暗黑"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={paperTone === id}
                  onClick={() => onChangePaperTone(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {style === "hardcover" && (
            <>
              <div className="pb-pill-row">
                <span>{isEn ? "Cover" : "封面"}</span>
                <div className="pb-pills">
                  {([1, 2, 4] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      disabled={n > orderedAssets.length}
                      aria-pressed={coverLayout === n}
                      onClick={() => onChangeCoverLayout(n)}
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
                </div>
              </div>

              <div className="pb-pill-row">
                <span>{isEn ? "Cloth" : "布面"}</span>
                <div className="pb-swatches">
                  {CLOTH_SWATCHES.map((sw) => (
                    <button
                      key={sw.id}
                      type="button"
                      className="pb-swatch"
                      title={isEn ? sw.en : sw.zh}
                      aria-pressed={(clothColor ?? null) === sw.color}
                      style={{
                        background:
                          sw.color ??
                          "conic-gradient(#5c4738, #3b473e, #573335, #364352, #5c4738)",
                      }}
                      onClick={() => onChangeClothColor(sw.color)}
                    />
                  ))}
                </div>
              </div>
            </>
          )}

          <div className="pb-order-list">
            {orderedAssets.map((asset, idx) => {
              const isCover =
                coverFingerprint
                  ? asset.fingerprint === coverFingerprint
                  : idx === 0;
              return (
                <div
                  key={asset.id}
                  draggable
                  className={
                    "pb-order-row" +
                    (overIdx === idx ? " is-over" : "") +
                    (isCover ? " is-cover" : "")
                  }
                  onDragStart={(e) => {
                    dragFromRef.current = idx;
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", String(idx));
                  }}
                  onDragEnd={() => {
                    dragFromRef.current = null;
                    setOverIdx(null);
                  }}
                  onDragOver={(e) => {
                    if (dragFromRef.current == null) return;
                    e.preventDefault();
                    setOverIdx(idx);
                  }}
                  onDragLeave={() => {
                    if (overIdx === idx) setOverIdx(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const from = dragFromRef.current;
                    dragFromRef.current = null;
                    setOverIdx(null);
                    if (from != null && from !== idx) {
                      onReorderAssets(from, idx);
                    }
                  }}
                >
                  <GripVertical size={13} className="pb-order-grip" />
                  <button
                    type="button"
                    className="pb-order-thumb"
                    title={isEn ? "Jump to photo" : "定位到此页"}
                    onClick={() => onFocusAsset(asset.id)}
                  >
                    <img
                      src={mediaUrl("thumb", asset.id)}
                      alt=""
                      draggable={false}
                    />
                  </button>
                  <div className="pb-order-meta">
                    <b>{asset.stem}</b>
                    <small>
                      {isCover
                        ? isEn
                          ? "Cover"
                          : "封面"
                        : pad2(idx + 1)}
                    </small>
                  </div>
                  <div className="pb-order-actions">
                    <button
                      type="button"
                      disabled={idx === 0}
                      title={isEn ? "Move up" : "前移"}
                      onClick={() => onReorderAssets(idx, idx - 1)}
                    >
                      <ChevronUp size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={idx === orderedAssets.length - 1}
                      title={isEn ? "Move down" : "后移"}
                      onClick={() => onReorderAssets(idx, idx + 1)}
                    >
                      <ChevronDown size={13} />
                    </button>
                    <button
                      type="button"
                      className={isCover ? "is-cover-pin" : undefined}
                      title={isEn ? "Set as cover" : "设为封面"}
                      onClick={() => onSetCover(asset)}
                    >
                      <Bookmark
                        size={12}
                        fill={isCover ? "currentColor" : "none"}
                      />
                    </button>
                    <button
                      type="button"
                      title={
                        activeAlbum
                          ? isEn
                            ? "Remove from album"
                            : "从影集移出"
                          : isEn
                            ? "Unpick"
                            : "取消入选"
                      }
                      onClick={() => onRemoveAsset(asset)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pb-side-foot">
            {!activeAlbum ? (
              <button
                type="button"
                className="pb-primary-btn"
                disabled={orderedAssets.length === 0 || !draftTitle.trim()}
                onClick={onSaveAsAlbum}
              >
                <BookOpen size={14} />
                {isEn ? "Save as Album" : "保存为影集"}
                <ArrowRight size={14} />
              </button>
            ) : (
              <button
                type="button"
                className="pb-danger-btn"
                onClick={onDeleteActiveAlbum}
              >
                <Trash2 size={13} />
                {isEn ? "Delete Album" : "删除此影集"}
              </button>
            )}
            <button
              type="button"
              className="pb-ghost-btn"
              onClick={onGoGallery}
            >
              <span className="flex items-center gap-2">
                <ArrowLeft size={14} />
                {isEn ? "Back to Gallery" : "返回画廊"}
              </span>
            </button>
          </div>
        </>
      )}
    </aside>
  );
};
