import { useEffect, useState, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { usePhotoStore } from "../store/usePhotoStore";
import type { AppSettings, WelcomeCoverStyle } from "../types/media";
import { SWALLOW_PATH } from "./BrandIcon";
import { BookshelfCover } from "./BookshelfCover";

export function KomaWordmark() {
  return (
    <span className="oa-brand">
      Koma<span>.</span>
    </span>
  );
}

export function PickMark({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-label="Picked"
      viewBox="43 47.5 42 33"
      className={"oa-pick " + className}
    >
      <path fill="currentColor" d={SWALLOW_PATH} />
    </svg>
  );
}

export function FrameCorners() {
  return <span aria-hidden className="oa-corners" />;
}

export function frameNumber(stem: string, position: number) {
  return (
    stem.match(/(\d+)(?!.*\d)/)?.[1]?.replace(/^0+(?=\d{4})/, "") ??
    String(position).padStart(4, "0")
  );
}

export function FrameIndex({
  stem,
  position,
  total,
}: {
  stem: string;
  position: number;
  total: number;
}) {
  const number = frameNumber(stem, position);
  return (
    <header className="oa-index">
      <div>
        FRAME INDEX{" "}
        <span>
          {position || "—"} / {total}
        </span>
      </div>
      <strong
        style={{ fontSize: number.length > 5 ? "36px" : undefined }}
        title={stem}
      >
        {number}
      </strong>
      <div className="oa-index-track">
        <i
          style={{
            left:
              (total > 1 && position > 0
                ? ((position - 1) / (total - 1)) * 96
                : 0) + "%",
          }}
        />
      </div>
    </header>
  );
}

const plates = [
  ["0135", "最后一道浪", "Last wave", "湘南", "壱"],
  ["0127", "江之电", "Enoden", "湘南", "弐"],
  ["0132", "转向", "In flight", "湘南", "参"],
  ["0134", "富士日暮", "Fuji at dusk", "湘南", "肆"],
] as const;

const COVER_STYLES: readonly {
  id: WelcomeCoverStyle;
  zh: string;
  en: string;
}[] = [
  { id: "original", zh: "默认", en: "Classic" },
  { id: "bunko", zh: "文库腰封", en: "Bunko" },
  { id: "cinema", zh: "青春电影", en: "Cinema" },
  { id: "ribbon", zh: "精装书签", en: "Ribbon" },
  { id: "margin", zh: "书边装帧", en: "Margin" },
  { id: "bookshelf", zh: "立体书架", en: "Bookshelf" },
];
const sources: Record<string, string> = {
  "0135": new URL("../../preview/photos/0135.webp", import.meta.url).href,
  "0127": new URL("../../preview/photos/0127.webp", import.meta.url).href,
  "0132": new URL("../../preview/photos/0132.webp", import.meta.url).href,
  "0134": new URL("../../preview/photos/0134.webp", import.meta.url).href,
};
const source = (id: string) => sources[id];
const subscribers = new Set<() => void>();
let cover = "0";
let loaded = false;

function publish(value: string) {
  cover = value;
  loaded = true;
  subscribers.forEach((fn) => fn());
}
function subscribe(fn: () => void) {
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
}
function useCover() {
  const value = useSyncExternalStore(subscribe, () => cover);
  useEffect(() => {
    if (!loaded)
      void invoke<string>("get_welcome_cover")
        .then((value) => {
          if (!loaded) publish(value);
        })
        .catch(() => {
          /* the bundled plate stays available */
        });
  }, []);
  return value;
}

function CoverArtwork({
  value,
  style,
  en,
  drag = false,
  compact = false,
}: {
  value: string;
  style: WelcomeCoverStyle;
  en: boolean;
  drag?: boolean;
  compact?: boolean;
}) {
  const entry = plates[Number(value)];
  const vol = entry ? String(Number(value) + 1).padStart(2, "0") : "00";
  const title = entry ? entry[en ? 2 : 1] : en ? "Personal cover" : "个人封面";
  const year = new Date().getFullYear();
  const sub = entry
    ? en
      ? `SHONAN ${year}`
      : `${entry[3]} ${year}`
    : en
      ? `KOMA ${year}`
      : `拾帧 ${year}`;
  const location = entry ? "Shonan, Japan" : "Koma.";
  const seal = entry ? entry[4] : "帧";

  return (
    <div
      className={"oa-plate-stage" + (compact ? " oa-plate-compact" : "")}
      data-cover-style={style}
    >
      {style === "margin" && (
        <div className="oa-ln-margin" aria-hidden="true">
          <div className="oa-ln-margin-top">
            <span className="oa-ln-margin-vol">{vol}</span>
            <strong className={en ? "oa-ln-margin-title-en" : "oa-ln-margin-title"}>
              {title}
            </strong>
            {!compact && <span className="oa-ln-margin-sub">{sub}</span>}
          </div>
          <div className="oa-ln-margin-bottom">
            {!compact && <PickMark className="oa-ln-swallow" />}
            <span className="oa-ln-seal">{seal}</span>
          </div>
        </div>
      )}

      <div className="oa-plate-photo">
        <img
          src={entry ? source(entry[0]) : value}
          alt={compact ? (en ? "Cover preview" : "封面预览") : ""}
          draggable={false}
          onError={() => {
            if (!entry) publish("0");
          }}
        />
        {style !== "original" && <span aria-hidden className="oa-ln-spine" />}

        {style === "bunko" && (
          <>
            <div
              className={"oa-ln-daisen" + (en ? " oa-ln-daisen-en" : "")}
              aria-hidden="true"
            >
              {en ? (
                <>
                  <span className="oa-ln-daisen-vol">VOL.{vol}</span>
                  <strong>{title}</strong>
                  <span className="oa-ln-seal">{seal}</span>
                </>
              ) : (
                <>
                  <strong className="oa-ln-daisen-title">{title}</strong>
                  {!compact && <span className="oa-ln-daisen-sub">{sub}</span>}
                  <span className="oa-ln-seal">{seal}</span>
                </>
              )}
            </div>
            <div className="oa-ln-obi" aria-hidden="true">
              <div className="oa-ln-obi-bar" />
              <div className="oa-ln-obi-body">
                <div className="oa-ln-obi-meta">
                  <span className="oa-ln-obi-vol">VOL.{vol}</span>
                  <span className="oa-ln-obi-imprint">
                    {en ? "OPTICAL ARCHIVE" : "拾帧年鉴"}
                  </span>
                </div>
                <div className="oa-ln-obi-line">
                  <strong>{title}</strong>
                  <span>{location}</span>
                </div>
              </div>
              {!compact && (
                <div className="oa-ln-obi-colophon">
                  <PickMark className="oa-ln-swallow" />
                  <span>KOMA</span>
                </div>
              )}
            </div>
          </>
        )}

        {style === "cinema" && (
          <>
            <div
              className={"oa-ln-cinema-title" + (en ? " oa-ln-cinema-en" : "")}
              aria-hidden="true"
            >
              <strong className="oa-ln-cinema-main">{title}</strong>
              {!compact && <span className="oa-ln-cinema-line" />}
              {!compact && <span className="oa-ln-cinema-sub">{sub}</span>}
            </div>
            <div className="oa-ln-cinema-bottom" aria-hidden="true">
              <span className="oa-ln-cinema-loc">{location}</span>
              <div className="oa-ln-cinema-badge">
                <strong>{vol}</strong>
                <span>KOMA</span>
              </div>
            </div>
          </>
        )}

        {style === "ribbon" && (
          <>
            <div className="oa-ln-ribbon" aria-hidden="true">
              <span>VOL</span>
              <strong>{vol}</strong>
            </div>
            <div className="oa-ln-corner" aria-hidden="true">
              <span className="oa-ln-seal">{seal}</span>
              <div className="oa-ln-corner-text">
                <strong>{title}</strong>
                {!compact && <small>{location}</small>}
              </div>
            </div>
          </>
        )}

        {style === "margin" && (
          <div className="oa-ln-slim-obi" aria-hidden="true">
            <span className="oa-ln-slim-chip">FIG.{vol}</span>
            <strong>{title}</strong>
            <span>{location}</span>
          </div>
        )}

        {drag && <FrameCorners />}
      </div>
    </div>
  );
}

export function CoverPlate({ drag }: { drag: boolean }) {
  const value = useCover();
  const en = usePhotoStore((s) => s.settings.uiLanguage === "en");
  const style: WelcomeCoverStyle =
    usePhotoStore((s) => s.settings.welcomeCoverStyle) || "original";
  if (style === "bookshelf") {
    return <BookshelfCover drag={drag} />;
  }
  const entry = plates[Number(value)];
  return (
    <figure className={"oa-plate" + (drag ? " dropping" : "")}>
      <CoverArtwork value={value} style={style} en={en} drag={drag} />
      <figcaption>
        <span>
          {entry
            ? "Fig. 0" + (Number(value) + 1) + "　  " + entry[en ? 2 : 1]
            : en
              ? "Personal cover"
              : "个人封面"}
        </span>
        <em>{entry ? "Shonan, Japan" : "Koma."}</em>
      </figcaption>
    </figure>
  );
}

type Colors = Pick<
  AppSettings,
  "surfaceTone" | "accentTheme" | "customAccentColor"
>;

export function PaletteActions() {
  const en = usePhotoStore((s) => s.settings.uiLanguage === "en");
  const update = usePhotoStore((s) => s.updateSettings);
  const [previous, setPrevious] = useState<Colors | null>(null);
  useEffect(() => {
    void invoke<Colors | null>("previous_colors")
      .then(setPrevious)
      .catch(() => {});
  }, []);
  return (
    <div className="oa-palette-actions">
      <button
        onClick={() =>
          void update({ surfaceTone: "paper", accentTheme: "signal" })
        }
        title={en ? "Paper and signal green" : "相纸白与信号绿"}
      >
        {en ? "Recommended palette" : "使用推荐配色"}
      </button>
      {previous && (
        <button onClick={() => void update(previous)}>
          {en ? "Restore previous colors" : "恢复升级前配色"}
        </button>
      )}
    </div>
  );
}

export function ArchiveSettings() {
  const value = useCover();
  const en = usePhotoStore((s) => s.settings.uiLanguage === "en");
  const coverLeft = usePhotoStore(
    (s) => s.settings.welcomeCoverSide === "left",
  );
  const coverStyle: WelcomeCoverStyle =
    usePhotoStore((s) => s.settings.welcomeCoverStyle) || "original";
  const update = usePhotoStore((s) => s.updateSettings);
  const [busy, setBusy] = useState(false);
  const entry = plates[Number(value)];
  async function change(index?: number) {
    setBusy(true);
    try {
      if (index === undefined) {
        const path = await open({
          multiple: false,
          directory: false,
          filters: [
            {
              name: "JPEG / PNG / WebP",
              extensions: ["jpg", "jpeg", "png", "webp"],
            },
          ],
        });
        if (path)
          publish(await invoke<string>("import_welcome_cover", { path }));
      } else {
        publish(
          await invoke<string>(
            index < 0 ? "reset_welcome_cover" : "set_builtin_welcome_cover",
            { index },
          ),
        );
      }
    } catch (e) {
      usePhotoStore
        .getState()
        .pushToast(
          (en ? "Cover unchanged: " : "封面未更改：") + String(e),
          "error",
        );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="oa-cover-prefs">
      <header>
        <h3>{en ? "Welcome cover" : "欢迎页封面"}</h3>
        <div
          className="oa-choices"
          role="group"
          aria-label={en ? "Cover position" : "封面位置"}
        >
          <button
            aria-pressed={coverLeft}
            onClick={() => void update({ welcomeCoverSide: "left" })}
          >
            {en ? "Image left" : "封面在左"}
          </button>
          <button
            aria-pressed={!coverLeft}
            onClick={() => void update({ welcomeCoverSide: "right" })}
          >
            {en ? "Image right" : "封面在右"}
          </button>
        </div>
      </header>
      <div
        className="oa-cover-sample"
        data-left={coverLeft}
        data-cover={coverLeft ? "left" : "right"}
      >
        <div className="oa-cover-sample-meta">
          <KomaWordmark />
          <em>Optical Archive</em>
          <span>
            {entry ? entry[en ? 2 : 1] : en ? "Personal cover" : "个人封面"}
          </span>
        </div>
        {coverStyle === "bookshelf" ? (
          <BookshelfCover compact />
        ) : (
          <CoverArtwork
            value={value}
            style={coverStyle}
            en={en}
            compact
          />
        )}
      </div>
      <div className="oa-cover-style-row">
        <span>{en ? "Cover style" : "封面装帧"}</span>
        <div
          className="oa-choices"
          role="group"
          aria-label={en ? "Cover style" : "封面装帧"}
        >
          {COVER_STYLES.map((item) => (
            <button
              key={item.id}
              aria-pressed={coverStyle === item.id}
              onClick={() => void update({ welcomeCoverStyle: item.id })}
            >
              {en ? item.en : item.zh}
            </button>
          ))}
        </div>
      </div>
      <div className="oa-plates">
        {plates.map(([id, zh, name], i) => (
          <button
            key={id}
            disabled={busy}
            aria-pressed={String(i) === value}
            onClick={() => void change(i)}
          >
            <img src={source(id)} alt="" />
            <span>
              <small>0{i + 1}</small>
              {en ? name : zh}
            </span>
          </button>
        ))}
      </div>
      <div className="oa-palette-actions">
        <button
          disabled={busy}
          onClick={() => void change()}
          title={
            en
              ? "A separate local copy stays outside settings backups"
              : "本地保留独立封面副本，不随设置备份导出"
          }
        >
          {en ? "Choose image…" : "选择本地照片…"}
        </button>
        <button disabled={busy} onClick={() => void change(-1)}>
          {en ? "Reset cover" : "恢复默认封面"}
        </button>
      </div>
    </section>
  );
}
