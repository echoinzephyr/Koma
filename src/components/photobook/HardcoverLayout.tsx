import React, { useEffect, useState } from "react";
import {
  albumCoverUrl,
  mediaUrl,
  type AlbumItemMeta,
  type AlbumSummary,
  type MediaAsset,
} from "../../types/media";
import { usePhotoStore } from "../../store/usePhotoStore";
import { PickMark } from "../Archive";
import {
  extractClothColorFromUrl,
  normalizeCoverLayout,
  pad2,
  parseCapturedParts,
} from "./photobookLayout";
import "./photobook.css";

const SAMPLE_COVER_SRCS = [
  new URL("../../../preview/photos/0132.webp", import.meta.url).href,
  new URL("../../../preview/photos/0127.webp", import.meta.url).href,
  new URL("../../../preview/photos/0135.webp", import.meta.url).href,
  new URL("../../../preview/photos/0134.webp", import.meta.url).href,
];

interface HardcoverBoardProps {
  title: string;
  subtitle: string;
  volumeNumber: number;
  dateLabel: string;
  itemCount: number;
  imageUrls: string[];
  focalPoints?: Array<{ x: number; y: number }>;
  coverLayout: 1 | 2 | 4;
  clothColor?: string | null;
  backClass?: string;
  onClick?: () => void;
  titleHint?: string;
}

export const HardcoverBoard: React.FC<HardcoverBoardProps> = ({
  title,
  subtitle,
  volumeNumber,
  dateLabel,
  itemCount,
  imageUrls,
  focalPoints,
  coverLayout,
  clothColor,
  backClass = "",
  onClick,
  titleHint,
}) => {
  const [autoColor, setAutoColor] = useState("#564538");
  const primarySrc = imageUrls[0] ?? "";

  useEffect(() => {
    if (clothColor) return;
    let alive = true;
    void extractClothColorFromUrl(primarySrc).then((c) => {
      if (alive) setAutoColor(c);
    });
    return () => {
      alive = false;
    };
  }, [primarySrc, clothColor]);

  const effectiveCloth = clothColor || autoColor;
  const shown = imageUrls.slice(0, coverLayout);

  return (
    <div
      className={"pb-binding " + backClass}
      style={{ "--cloth": effectiveCloth } as React.CSSProperties}
      onClick={onClick}
      title={titleHint}
    >
      <div className="pb-spine-crease" aria-hidden="true" />
      <div className="pb-board">
        <div className="pb-gold">
          <PickMark className="w-[3.4cqw] h-[2.7cqw]" />
          <span>KOMA &nbsp; / &nbsp; NO. {pad2(volumeNumber)}</span>
        </div>

        <div className={`pb-inlay n${coverLayout}`}>
          {shown.map((src, i) => {
            const fp = focalPoints?.[i];
            return (
              <img
                key={`${src}-${i}`}
                src={src}
                alt=""
                draggable={false}
                style={
                  fp
                    ? { objectPosition: `${fp.x}% ${fp.y}%` }
                    : undefined
                }
              />
            );
          })}
        </div>

        <div className="pb-emboss">
          <h1>{title}</h1>
          <span>
            {[subtitle.trim().toUpperCase(), dateLabel]
              .filter(Boolean)
              .join("   ")}
            <br />
            {pad2(itemCount)} &nbsp; PHOTOGRAPHS
          </span>
        </div>
      </div>
    </div>
  );
};

interface HardcoverLayoutProps {
  albumTitle: string;
  albumSubtitle: string;
  volumeNumber: number;
  assets: MediaAsset[];
  coverLayout: 1 | 2 | 4;
  clothColor?: string | null;
  itemMetas: Record<string, AlbumItemMeta>;
  companionAlbums: AlbumSummary[];
  isEn: boolean;
  onOpenBook: () => void;
}

export const HardcoverLayout: React.FC<HardcoverLayoutProps> = ({
  albumTitle,
  albumSubtitle,
  volumeNumber,
  assets,
  coverLayout,
  clothColor,
  itemMetas,
  companionAlbums,
  isEn,
  onOpenBook,
}) => {
  const effectiveLayout = normalizeCoverLayout(coverLayout, assets.length);
  const picked = assets.slice(0, effectiveLayout);
  const imageUrls = picked.map((a) =>
    mediaUrl(a.offline ? "thumb" : "preview", a.id),
  );
  const focalPoints = picked.map((a) => {
    const m = itemMetas[a.fingerprint];
    return { x: m?.focalX ?? 50, y: m?.focalY ?? 50 };
  });
  const dateLabel = assets[0] ? parseCapturedParts(assets[0]).dateDot : "";

  const backBooks = companionAlbums.slice(0, 2);

  return (
    <div className="pb-hardcover-wrap">
      {backBooks.map((alb, idx) => (
        <HardcoverBoard
          key={alb.id}
          title={alb.title}
          subtitle={alb.subtitle}
          volumeNumber={idx + 2}
          dateLabel=""
          itemCount={alb.itemCount}
          imageUrls={
            alb.hasCover ? [albumCoverUrl(alb.id, alb.updatedAt)] : []
          }
          coverLayout={1}
          clothColor={alb.clothColor || (idx === 0 ? "#3c473e" : "#563435")}
          backClass={`is-back is-back-${idx + 1}`}
        />
      ))}

      <HardcoverBoard
        title={albumTitle || (isEn ? "Untitled Album" : "未命名影集")}
        subtitle={albumSubtitle}
        volumeNumber={volumeNumber}
        dateLabel={dateLabel}
        itemCount={assets.length}
        imageUrls={imageUrls}
        focalPoints={focalPoints}
        coverLayout={effectiveLayout}
        clothColor={clothColor}
        onClick={onOpenBook}
        titleHint={isEn ? "Click to open photobook" : "点击翻开相簿"}
      />
    </div>
  );
};

/**
 * Reusable cloth-bound hardcover showcase for WelcomeView ("精装影集" cover style)
 * and compact Settings preview thumbnail.
 */
export const WelcomePhotobookCover: React.FC<{
  compact?: boolean;
  drag?: boolean;
}> = ({ compact = false, drag = false }) => {
  const store = usePhotoStore();
  const isEn = store.settings.uiLanguage === "en";
  const albums = store.albums;
  const [activeIdx, setActiveIdx] = useState(0);

  const safeIdx = albums.length > 0 ? activeIdx % albums.length : 0;
  const activeAlbum = albums[safeIdx];
  const companions = albums.filter((_, i) => i !== safeIdx).slice(0, 2);

  const handleOpen = () => {
    if (compact) return;
    if (activeAlbum) {
      void store.openAlbum(activeAlbum.id);
    } else {
      store.pushToast(
        isEn
          ? "Open a folder and pick photos to create your first photobook"
          : "打开目录并在画廊选片后即可生成第一本精装影集",
        "neutral",
      );
      void store.browseAndOpenFolder();
    }
  };

  const board = (
    <div
      className="pb-root"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "transparent",
        width: "100%",
        height: "100%",
        overflow: "visible",
        padding: compact ? "10px 14px" : "34px 44px",
        containerType: compact ? undefined : "size",
      }}
    >
      <div
        className={"pb-hardcover-wrap" + (compact ? " is-compact" : "")}
        style={
          compact
            ? undefined
            : { width: "min(76cqw, 86cqh)" }
        }
      >
        {activeAlbum ? (
          <>
            {companions.map((alb, idx) => (
              <HardcoverBoard
                key={alb.id}
                title={alb.title}
                subtitle={alb.subtitle}
                volumeNumber={idx + 2}
                dateLabel=""
                itemCount={alb.itemCount}
                imageUrls={
                  alb.hasCover ? [albumCoverUrl(alb.id, alb.updatedAt)] : []
                }
                coverLayout={1}
                clothColor={
                  alb.clothColor || (idx === 0 ? "#3b473e" : "#563435")
                }
                backClass={`is-back is-back-${idx + 1}`}
              />
            ))}
            <HardcoverBoard
              title={activeAlbum.title}
              subtitle={activeAlbum.subtitle}
              volumeNumber={safeIdx + 1}
              dateLabel={activeAlbum.serialCode}
              itemCount={activeAlbum.itemCount}
              imageUrls={
                activeAlbum.hasCover
                  ? [albumCoverUrl(activeAlbum.id, activeAlbum.updatedAt)]
                  : [SAMPLE_COVER_SRCS[0]]
              }
              coverLayout={1}
              clothColor={activeAlbum.clothColor}
              onClick={handleOpen}
              titleHint={
                compact
                  ? activeAlbum.title
                  : isEn
                    ? "Click to open photobook"
                    : "点击翻开影集"
              }
            />
          </>
        ) : (
          <>
            <HardcoverBoard
              title={isEn ? "Coastal Train" : "沿海列车"}
              subtitle="SHONAN"
              volumeNumber={2}
              dateLabel="2026"
              itemCount={12}
              imageUrls={[SAMPLE_COVER_SRCS[1]]}
              coverLayout={1}
              clothColor="#3b473e"
              backClass="is-back is-back-1"
            />
            <HardcoverBoard
              title={isEn ? "After Dusk" : "落日之后"}
              subtitle="SHONAN"
              volumeNumber={3}
              dateLabel="2026"
              itemCount={16}
              imageUrls={[SAMPLE_COVER_SRCS[2]]}
              coverLayout={1}
              clothColor="#563435"
              backClass="is-back is-back-2"
            />
            <HardcoverBoard
              title={isEn ? "Shonan Summer" : "湘南，夏日"}
              subtitle="SHONAN"
              volumeNumber={1}
              dateLabel="2026"
              itemCount={24}
              imageUrls={[SAMPLE_COVER_SRCS[0]]}
              coverLayout={1}
              clothColor="#5c4738"
              onClick={handleOpen}
              titleHint={
                compact
                  ? undefined
                  : isEn
                    ? "Open folder to create album"
                    : "打开照片目录创建影集"
              }
            />
          </>
        )}
      </div>
    </div>
  );

  if (compact) return board;

  return (
    <figure className={"oa-plate" + (drag ? " dropping" : "")}>
      <div
        className="oa-plate-stage"
        style={{
          alignItems: "center",
          justifyContent: "center",
          overflow: "visible",
        }}
      >
        {board}
      </div>
      <figcaption>
        <span>
          {activeAlbum
            ? `${activeAlbum.serialCode}   ${activeAlbum.title}`
            : isEn
              ? "Photobook Collection"
              : "精装影集收藏"}
        </span>
        {albums.length > 1 ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="px-2 py-0.5 text-xs border border-current/20 hover:bg-current/10"
              onClick={() =>
                setActiveIdx((i) => (i - 1 + albums.length) % albums.length)
              }
            >
              ‹
            </button>
            <em className="text-xs not-italic font-mono">
              {pad2(safeIdx + 1)} / {pad2(albums.length)}
            </em>
            <button
              type="button"
              className="px-2 py-0.5 text-xs border border-current/20 hover:bg-current/10"
              onClick={() => setActiveIdx((i) => (i + 1) % albums.length)}
            >
              ›
            </button>
          </div>
        ) : (
          <em>{activeAlbum ? `${activeAlbum.itemCount} ${isEn ? "frames" : "张"}` : "Koma."}</em>
        )}
      </figcaption>
    </figure>
  );
};
