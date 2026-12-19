import React, { useState } from "react";
import { mediaUrl, type AlbumItemMeta, type MediaAsset } from "../../types/media";
import { PickMark } from "../Archive";
import {
  formatImpressionMeta,
  formatPhotobookExif,
  formatPlateCaption,
  getAssetOrientation,
  pad2,
  resolveSpreadHeading,
  type PhotobookSpread,
} from "./photobookLayout";

interface SpreadLayoutProps {
  albumTitle: string;
  albumSubtitle: string;
  volumeNumber: number;
  spread: PhotobookSpread;
  orderedAll: MediaAsset[];
  itemMetas: Record<string, AlbumItemMeta>;
  chapters: Record<string, string>;
  isEn: boolean;
  canEdit: boolean;
  onUpdateChapter?: (spreadIndex: number, title: string) => void;
  onUpdateItemMeta?: (
    fingerprint: string,
    patch: {
      caption?: string | null;
      clearCaption?: boolean;
      focalX?: number | null;
      focalY?: number | null;
      fitMode?: "cover" | "contain";
    },
  ) => void;
  onOpenLoupe?: (assetId: string) => void;
}

export const SpreadLayout: React.FC<SpreadLayoutProps> = ({
  albumTitle,
  albumSubtitle,
  volumeNumber,
  spread,
  orderedAll,
  itemMetas,
  chapters,
  isEn,
  canEdit,
  onUpdateChapter,
  onUpdateItemMeta,
  onOpenLoupe,
}) => {
  const [hero, ...rest] = spread.assets;
  const [editingHeading, setEditingHeading] = useState(false);
  const [headingDraft, setHeadingDraft] = useState("");
  const [editingCaptionFp, setEditingCaptionFp] = useState<string | null>(null);
  const [captionDraft, setCaptionDraft] = useState("");

  if (!hero) return null;

  const heroMeta = itemMetas[hero.fingerprint];
  const { isPortrait: heroPortrait } = getAssetOrientation(hero);
  const heroFit: "cover" | "contain" =
    heroMeta?.fitMode === "contain" || heroMeta?.fitMode === "cover"
      ? heroMeta.fitMode
      : heroPortrait
        ? "contain"
        : "cover";

  const heading = resolveSpreadHeading({
    albumTitle,
    albumSubtitle,
    hero,
    spreadIndex: spread.index,
    chapters,
    isEn,
  });

  const handleToggleFit = (
    e: React.MouseEvent,
    asset: MediaAsset,
    currentFit: "cover" | "contain",
  ) => {
    e.stopPropagation();
    onUpdateItemMeta?.(asset.fingerprint, {
      fitMode: currentFit === "cover" ? "contain" : "cover",
    });
  };

  const handleFocalClick = (
    e: React.MouseEvent<HTMLImageElement>,
    asset: MediaAsset,
    fit: "cover" | "contain",
  ) => {
    if (!canEdit || !e.altKey || fit !== "cover") return;
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
    onUpdateItemMeta?.(asset.fingerprint, { focalX: x, focalY: y });
  };

  const commitHeading = () => {
    setEditingHeading(false);
    if (spread.index > 0) {
      onUpdateChapter?.(spread.index, headingDraft.trim());
    }
  };

  const commitCaption = (fp: string) => {
    setEditingCaptionFp(null);
    const trimmed = captionDraft.trim();
    onUpdateItemMeta?.(
      fp,
      trimmed ? { caption: trimmed } : { clearCaption: true },
    );
  };

  return (
    <div className={"pb-paper" + (spread.isSequence ? " is-sequence" : "")}>
      {/* Left page: Verso */}
      <section className={"pb-verso" + (heroFit === "contain" ? " is-matted" : "")}>
        <img
          className="pb-verso-img"
          src={mediaUrl(hero.offline ? "thumb" : "preview", hero.id)}
          alt={hero.stem}
          draggable={false}
          style={{
            objectPosition: `${heroMeta?.focalX ?? 50}% ${heroMeta?.focalY ?? 50}%`,
          }}
          onClick={(e) => handleFocalClick(e, hero, heroFit)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onOpenLoupe?.(hero.id);
          }}
        />
        {hero.offline && (
          <span className="pb-offline-pill">
            {isEn ? "OFFLINE" : "离线缓存"}
          </span>
        )}
        <div className="pb-photo-tools" onPointerDown={(e) => e.stopPropagation()}>
          {canEdit && (
            <button
              type="button"
              onClick={(e) => handleToggleFit(e, hero, heroFit)}
              title={
                isEn
                  ? "Switch fit mode (Alt+Click image to set focal point)"
                  : "切换铺满或留白（Alt+点击图片可设焦点）"
              }
            >
              {heroFit === "cover"
                ? isEn
                  ? "Matte"
                  : "留白"
                : isEn
                  ? "Fill"
                  : "铺满"}
            </button>
          )}
          {onOpenLoupe && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenLoupe(hero.id);
              }}
            >
              {isEn ? "Loupe" : "大图"}
            </button>
          )}
        </div>
        <div className="pb-folio-no">
          <span>{pad2(spread.index * 2 + 1)}</span>
          <i aria-hidden="true" />
          <span>{hero.stem}</span>
        </div>
      </section>

      {/* Right page: Recto */}
      <section className="pb-recto">
        <div className="pb-imprint">
          <PickMark className="w-[2.2cqw] h-[1.8cqw]" />
          <span>VOL. {pad2(volumeNumber)}</span>
        </div>

        <div className="pb-typography" onPointerDown={(e) => e.stopPropagation()}>
          <span className="pb-eyebrow">{heading.eyebrow}</span>
          {editingHeading && spread.index > 0 ? (
            <input
              className="pb-inline-title-input"
              value={headingDraft}
              maxLength={24}
              autoFocus
              placeholder={isEn ? "Chapter title" : "输入章节标题"}
              onChange={(e) => setHeadingDraft(e.target.value)}
              onBlur={commitHeading}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") commitHeading();
                if (e.key === "Escape") setEditingHeading(false);
              }}
            />
          ) : (
            <h1
              className={heading.title.length > 9 ? "is-long" : undefined}
              title={
                canEdit && spread.index > 0
                  ? isEn
                    ? "Click to edit chapter title"
                    : "点击编辑章节标题"
                  : undefined
              }
              onClick={(e) => {
                if (!canEdit || spread.index === 0) return;
                e.stopPropagation();
                setHeadingDraft(chapters[String(spread.index)] ?? "");
                setEditingHeading(true);
              }}
            >
              {heading.title}
              <em>.</em>
            </h1>
          )}
        </div>

        {spread.isSequence && (
          <div className="pb-run-note">
            {isEn ? "BURST   /   SEQUENCE" : "连续摄影   /   SEQUENCE"}
          </div>
        )}

        {rest.length > 0 ? (
          <div className={`pb-plates n${rest.length}`}>
            {rest.map((asset) => {
              const meta = itemMetas[asset.fingerprint];
              const { isPortrait } = getAssetOrientation(asset);
              const fit: "cover" | "contain" =
                meta?.fitMode === "contain" ? "contain" : "cover";
              const posIdx = orderedAll.findIndex((a) => a.id === asset.id);
              const captionText = formatPlateCaption(
                asset,
                posIdx >= 0 ? posIdx : spread.index * 3 + 1,
                meta,
                spread.isSequence,
              );
              const isEditingThisCap = editingCaptionFp === asset.fingerprint;

              return (
                <figure
                  key={asset.id}
                  className={"pb-plate-fig" + (isPortrait ? " is-portrait" : "")}
                >
                  <div className="pb-plate-frame">
                    <img
                      src={mediaUrl(asset.offline ? "thumb" : "preview", asset.id)}
                      alt={asset.stem}
                      draggable={false}
                      style={{
                        objectFit: fit,
                        objectPosition: `${meta?.focalX ?? 50}% ${meta?.focalY ?? 50}%`,
                      }}
                      onClick={(e) => handleFocalClick(e, asset, fit)}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        onOpenLoupe?.(asset.id);
                      }}
                    />
                    {asset.offline && (
                      <span className="pb-offline-pill">
                        {isEn ? "OFFLINE" : "离线"}
                      </span>
                    )}
                    <div
                      className="pb-photo-tools"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      {canEdit && (
                        <button
                          type="button"
                          onClick={(e) => handleToggleFit(e, asset, fit)}
                        >
                          {fit === "cover"
                            ? isEn
                              ? "Fit"
                              : "完整"
                            : isEn
                              ? "Fill"
                              : "铺满"}
                        </button>
                      )}
                    </div>
                  </div>
                  {isEditingThisCap ? (
                    <input
                      className="pb-inline-cap-input"
                      value={captionDraft}
                      maxLength={36}
                      autoFocus
                      placeholder={isEn ? "Caption" : "输入图注"}
                      onPointerDown={(e) => e.stopPropagation()}
                      onChange={(e) => setCaptionDraft(e.target.value)}
                      onBlur={() => commitCaption(asset.fingerprint)}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Enter") commitCaption(asset.fingerprint);
                        if (e.key === "Escape") setEditingCaptionFp(null);
                      }}
                    />
                  ) : (
                    <figcaption
                      title={
                        canEdit
                          ? isEn
                            ? "Click to edit caption"
                            : "点击编辑图注"
                          : captionText
                      }
                      onPointerDown={(e) => {
                        if (canEdit) e.stopPropagation();
                      }}
                      onClick={(e) => {
                        if (!canEdit) return;
                        e.stopPropagation();
                        setCaptionDraft(meta?.caption ?? "");
                        setEditingCaptionFp(asset.fingerprint);
                      }}
                    >
                      {captionText}
                    </figcaption>
                  )}
                </figure>
              );
            })}
          </div>
        ) : (
          <div className="pb-colophon">
            <strong>{heroMeta?.caption || hero.stem}</strong>
            <span>{formatPhotobookExif(hero)}</span>
          </div>
        )}

        <div className="pb-impression">
          <span>{formatImpressionMeta(hero)}</span>
          <b>{pad2(spread.index * 2 + 2)}</b>
        </div>
      </section>
    </div>
  );
};
