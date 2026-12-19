import React from "react";
import { mediaUrl, type AlbumItemMeta } from "../../types/media";
import {
  formatPhotobookExif,
  getAssetOrientation,
  pad2,
  parseCapturedParts,
  resolveSpreadHeading,
  type PhotobookSpread,
} from "./photobookLayout";

interface AnnualLayoutProps {
  albumTitle: string;
  albumSubtitle: string;
  volumeNumber: number;
  spread: PhotobookSpread;
  totalCount: number;
  itemMetas: Record<string, AlbumItemMeta>;
  chapters: Record<string, string>;
  isEn: boolean;
  onOpenLoupe?: (assetId: string) => void;
}

export const AnnualLayout: React.FC<AnnualLayoutProps> = ({
  albumTitle,
  albumSubtitle,
  volumeNumber,
  spread,
  totalCount,
  itemMetas,
  chapters,
  isEn,
  onOpenLoupe,
}) => {
  const [hero, ...rest] = spread.assets;
  if (!hero) return null;

  const captured = parseCapturedParts(hero);
  const heading = resolveSpreadHeading({
    albumTitle,
    albumSubtitle,
    hero,
    spreadIndex: spread.index,
    chapters,
    isEn,
  });
  const mastBrand =
    albumSubtitle.trim().slice(0, 18) ||
    hero.exif?.cameraModel?.split(/\s+/)[0] ||
    "Koma";
  const heroMeta = itemMetas[hero.fingerprint];
  const { isPortrait: heroPortrait } = getAssetOrientation(hero);
  const heroFit =
    heroMeta?.fitMode === "contain" || heroMeta?.fitMode === "cover"
      ? heroMeta.fitMode
      : heroPortrait && spread.cutIndex === 0
        ? "contain"
        : "cover";

  return (
    <section className={`pb-annual-space cut${spread.cutIndex}`}>
      <header className="pb-annual-head">
        <strong>
          {mastBrand}
          <em>.</em>
        </strong>
        <span>PHOTOGRAPHIC ANNUAL &nbsp; / &nbsp; {captured.year}</span>
        <span>VOL. {pad2(volumeNumber)}</span>
      </header>

      <div className="pb-annual-grid">
        <div className="pb-annual-legend">
          <div className="pb-annual-date">
            {captured.month}
            <br />
            {captured.day}
            <em>.</em>
          </div>
          <h1>{heading.title}</h1>
          <small>
            {spread.index === 0
              ? `${pad2(totalCount)} FRAMES`
              : heading.eyebrow}
          </small>
          <span>
            {hero.stem}
            {captured.time && (
              <>
                <br />
                {captured.time.slice(0, 8)}
              </>
            )}
          </span>
        </div>

        <div className={"pb-editorial" + (rest.length === 0 ? " is-single" : "")}>
          <div className="pb-annual-slot">
            <img
              src={mediaUrl(hero.offline ? "thumb" : "preview", hero.id)}
              alt={hero.stem}
              draggable={false}
              style={{
                objectFit: heroFit,
                objectPosition: `${heroMeta?.focalX ?? 50}% ${heroMeta?.focalY ?? 50}%`,
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onOpenLoupe?.(hero.id);
              }}
            />
            {hero.offline && (
              <span className="pb-offline-pill">
                {isEn ? "OFFLINE" : "离线"}
              </span>
            )}
          </div>

          {rest.length > 0 && (
            <div className="pb-subphotos">
              {rest.map((asset) => {
                const m = itemMetas[asset.fingerprint];
                return (
                  <div key={asset.id} className="pb-annual-slot">
                    <img
                      src={mediaUrl(asset.offline ? "thumb" : "preview", asset.id)}
                      alt={asset.stem}
                      draggable={false}
                      style={{
                        objectFit: m?.fitMode === "contain" ? "contain" : "cover",
                        objectPosition: `${m?.focalX ?? 50}% ${m?.focalY ?? 50}%`,
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        onOpenLoupe?.(asset.id);
                      }}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <footer className="pb-annual-foot">
        <span>
          {isEn ? "Koma" : "拾帧"} &nbsp; / &nbsp;{" "}
          {albumTitle || (isEn ? "Untitled Album" : "未命名影集")}
        </span>
        <span>{formatPhotobookExif(hero)}</span>
        <b>{pad2(spread.index + 1)}</b>
      </footer>
    </section>
  );
};
