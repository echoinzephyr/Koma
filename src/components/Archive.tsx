import { useEffect, useState, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { usePhotoStore } from "../store/usePhotoStore";
import type { AppSettings } from "../types/media";
import { SWALLOW_PATH } from "./BrandIcon";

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
      viewBox="44 52 42 27"
      className={"oa-pick " + className}
    >
      <path fill="currentColor" d={SWALLOW_PATH} />
    </svg>
  );
}

export function FrameCorners() {
  return <span aria-hidden className="oa-corners" />;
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
  const number =
    stem.match(/(\d+)(?!.*\d)/)?.[1]?.replace(/^0+(?=\d{4})/, "") ??
    String(position).padStart(4, "0");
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
  ["0135", "最后一道浪", "Last wave"],
  ["0127", "江之电", "Enoden"],
  ["0132", "转向", "In flight"],
  ["0134", "富士日暮", "Fuji at dusk"],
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

export function CoverPlate({ drag }: { drag: boolean }) {
  const value = useCover();
  const en = usePhotoStore((s) => s.settings.uiLanguage === "en");
  const entry = plates[Number(value)];
  return (
    <figure className={"oa-plate" + (drag ? " dropping" : "")}>
      <img
        src={entry ? source(entry[0]) : value}
        alt=""
        draggable={false}
        onError={() => {
          if (!entry) publish("0");
        }}
      />
      {drag && <FrameCorners />}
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

export function ArchiveSettings() {
  const value = useCover();
  const en = usePhotoStore((s) => s.settings.uiLanguage === "en");
  const coverLeft = usePhotoStore(
    (s) => s.settings.welcomeCoverSide === "left",
  );
  const update = usePhotoStore((s) => s.updateSettings);
  const [previous, setPrevious] = useState<Colors | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void invoke<Colors | null>("previous_colors")
      .then(setPrevious)
      .catch(() => {});
  }, []);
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
          (en ? "Cover unchanged · " : "封面未更改 · ") + String(e),
          "error",
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="oa-settings">
      <h3>
        {en ? "Optical Archive" : "光学档案"}
        <span>.</span>
      </h3>
      <div>
        <button
          onClick={() =>
            void update({ surfaceTone: "paper", accentTheme: "signal" })
          }
        >
          {en ? "Recommended palette" : "使用推荐配色"}
        </button>
        {previous && (
          <button onClick={() => void update(previous)}>
            {en ? "Restore previous colors" : "恢复升级前配色"}
          </button>
        )}
      </div>
      <h4>{en ? "Welcome cover" : "欢迎页封面"}</h4>
      <div className="oa-plates">
        {plates.map(([id, zh, name], i) => (
          <button
            key={id}
            disabled={busy}
            aria-pressed={String(i) === value}
            onClick={() => void change(i)}
          >
            <img src={source(id)} alt={en ? name : zh} />
          </button>
        ))}
        {value.startsWith("data:") && <img src={value} alt="Custom" />}
      </div>
      <div>
        <button disabled={busy} onClick={() => void change()}>
          {en ? "Choose image…" : "选择本地照片…"}
        </button>
        <button disabled={busy} onClick={() => void change(-1)}>
          {en ? "Reset cover" : "恢复默认封面"}
        </button>
        <button
          onClick={() =>
            void update({ welcomeCoverSide: coverLeft ? "right" : "left" })
          }
        >
          {en
            ? coverLeft
              ? "Cover on left (Swap)"
              : "Cover on right (Swap)"
            : coverLeft
              ? "封面在左（点此互换）"
              : "封面在右（点此互换）"}
        </button>
      </div>
      <small>
        {en
          ? "A private copy stays on this device, outside settings backups."
          : "本地保留独立封面副本，不随设置备份导出。"}
      </small>
    </section>
  );
}
