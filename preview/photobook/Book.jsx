import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { day, pad, pages } from "./model.mjs";

export function Bird({ size = 21, filled = true }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size * 0.79}
      viewBox="42 46 44 36"
    >
      <path
        d={BIRD}
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth={filled ? 0 : 2.4}
        strokeLinejoin="round"
      />
    </svg>
  );
}
export function Pic({ photo, mode = "", ...props }) {
  return (
    <img
      draggable="false"
      src={IMAGES[photo.i]}
      data-shot={photo.i}
      alt={photo.title}
      className={mode}
      {...props}
    />
  );
}
const tintCache = new Map();
function useCloth(id) {
  const [tone, set] = useState();
  useLayoutEffect(() => {
    if (tintCache.has(id)) {
      set(tintCache.get(id));
      return;
    }
    const img = new Image();
    img.onload = () => {
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.drawImage(img, 0, 0, 16, 16);
      const bytes = ctx.getImageData(0, 0, 16, 16).data;
      const avg = [0, 0, 0];
      for (let j = 0; j < bytes.length; j += 4)
        avg.forEach((_, c) => (avg[c] += bytes[j + c] / 256));
      const min = Math.min(...avg),
        max = Math.max(...avg);
      const tone =
        "rgb(" +
        avg
          .map((x) =>
            Math.round(50 + (47 * (x - min)) / Math.max(55, max - min)),
          )
          .join(" ") +
        ")";
      tintCache.set(id, tone);
      set(tone);
    };
    img.src = IMAGES[id];
    return () => (img.onload = null);
  }, [id]);
  return tone;
}
const roman = ["I", "II", "III", "IV", "V"];
function Spread({ album, items, index, num, all }) {
  const [lead, ...rest] = items;
  const date = day(album.dir, lead.i);
  const portrait = lead.portrait;
  const strip = items.filter((p) => p.burst).length >= 2;
  return (
    <div className={"paper " + (strip ? "sequence" : "")}>
      <section className={"verso " + (portrait ? "portrait" : "")}>
        <Pic photo={lead} />
        <div className="folio-no">
          {pad(index * 2 + 1)} <i /> DSC{lead.id}
        </div>
      </section>
      <section className="recto">
        <div className="imprint">
          <Bird size="26" />
          <span>VOL. {pad(num)}</span>
        </div>
        <div className="typography">
          <span>
            {index === 0
              ? "SHONAN     /     " + date.slice(0, 4)
              : "CHAPTER   " + (roman[index] || pad(index + 1))}
          </span>
          <h1 className={album.title.length > 9 && index === 0 ? "long" : ""}>
            {index === 0 ? album.title || "未命名影集" : lead.title}
            <em>.</em>
          </h1>
        </div>
        {strip && <div className="run-note">连续摄影　 /　 SEQUENCE</div>}
        {rest.length ? (
          <div className={"plates n" + rest.length}>
            {rest.map((p) => (
              <figure key={p.i} className={p.portrait ? "portrait" : ""}>
                <Pic photo={p} />
                <figcaption>
                  {strip && p.burst
                    ? p.time
                    : "Fig. " + pad(all.indexOf(p.i) + 1) + "　" + p.title}
                </figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <div className="colophon">
            <strong>{lead.title}</strong>
            <span>
              DSC{lead.id}　 /　{lead.mm} mm　 ƒ{lead.aperture}　 1/{lead.speed}
              s
            </span>
          </div>
        )}
        <div className="impression">
          <div>
            {date}
            <span>
              　 /　 {lead.time}　 {lead.mm} mm
            </span>
          </div>
          <b>{pad(index * 2 + 2)}</b>
        </div>
      </section>
    </div>
  );
}
function Annual({ album, items, index, num }) {
  const [main, ...small] = items;
  const date = day(album.dir, main.i).split(".");
  return (
    <section className={"annual cut" + (index % 4)}>
      <div className="annual-head">
        <strong>
          Shonan<em>.</em>
        </strong>
        <span>PHOTOGRAPHIC ANNUAL　 /　 {date[0]}</span>
        <span>VOL. {pad(num)}</span>
      </div>
      <div className="annual-grid">
        <div className="legend">
          <div>
            {date[1]}
            <br />
            {date[2]}
            <em>.</em>
          </div>
          <h1>{index ? main.title : album.title || "未命名影集"}</h1>
          <small>
            {index
              ? "CHAPTER " + (roman[index] || pad(index + 1))
              : pad(album.ids.length) + " FRAMES"}
          </small>
          <span>
            DSC{main.id}
            <br />
            {main.time}
          </span>
        </div>
        <div className="editorial">
          <Pic
            photo={main}
            mode={"feature " + (main.portrait ? "vertical" : "")}
          />
          {small.length > 0 && (
            <div className="subphotos">
              {small.map((p) => (
                <Pic key={p.i} photo={p} />
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="annual-foot">
        <span>拾帧　/　{album.title}</span>
        <span>
          {main.mm} mm　 ƒ{main.aperture}　 1/{main.speed}s
        </span>
        <b>{pad(index + 1)}</b>
      </div>
    </section>
  );
}
function Binding({ album, photos, num, stacked = false }) {
  const tone = useCloth(album.cover);
  const count =
    album.layout <= album.ids.length
      ? album.layout
      : album.ids.length >= 2
        ? 2
        : 1;
  const ids = [
    album.cover,
    ...album.ids.filter((i) => i !== album.cover),
  ].slice(0, count);
  return (
    <div
      className={"binding" + (stacked ? " back-copy" : "")}
      style={{ "--cloth": tone }}
      title={stacked ? "" : "点击翻开相簿"}
    >
      <div className="board">
        <div className="thread" />
        <div className="gold">
          <Bird size={28} /> <span>KOMA　 /　 NO. {pad(num)}</span>
        </div>
        <div className={"inlay panels" + count}>
          {ids.map((i) => (
            <Pic key={i} photo={photos[i]} />
          ))}
        </div>
        <div className="emboss">
          <h1>{album.title || "未命名影集"}</h1>
          <span>
            SHONAN　 {day(album.dir, album.cover)}
            <br />
            {pad(album.ids.length)}　PHOTOGRAPHS
          </span>
        </div>
      </div>
    </div>
  );
}

// Treat a leaf as a row of narrow hinged strips. Integrate each strip's
// tangent from the spine so its two faces always meet the adjacent strip.
function TurningPage({ forward, old, content }) {
  const leaf = useRef();
  const slices = 12;
  useLayoutEffect(() => {
    const node = leaf.current;
    if (document.documentElement.dataset.reduced === "yes") return;
    const width = node.clientWidth / slices;
    const sign = forward ? 1 : -1;
    const frames = Array.from({ length: slices }, () => []);
    for (let f = 0; f <= 36; f++) {
      const t = (1 - Math.cos((Math.PI * f) / 36)) / 2;
      const base = t * Math.PI;
      let x = 0,
        z = 0;
      for (let i = 0; i < slices; i++) {
        const theta =
          base + Math.sin(base) * (0.48 - (0.96 * (i + 0.5)) / slices);
        const light = Math.sin(base) * 0.18;
        frames[i].push({
          transform:
            "translate3d(" +
            x +
            "px,0," +
            z +
            "px) rotateY(" +
            -sign * theta +
            "rad)",
          "--shade": String(light),
        });
        x += sign * width * Math.cos(theta);
        z += width * Math.sin(theta);
      }
    }
    const animations = Array.from(node.children, (segment, i) =>
      segment.animate(frames[i], { duration: 610, fill: "both" }),
    );
    return () => animations.forEach((a) => a.cancel());
  }, [forward]);
  return (
    <div className="turning" ref={leaf} aria-hidden="true">
      {Array.from({ length: slices }, (_, i) => {
        const frontOffset = forward
          ? 50 + (i * 50) / slices
          : 50 - ((i + 1) * 50) / slices;
        const backOffset = 100 - 50 / slices - frontOffset;
        return (
          <div
            className="slice"
            key={i}
            style={{ width: "calc(" + 100 / slices + "% + 0.65px)" }}
          >
            <div className="front" style={{ "--offset": -frontOffset + "cqw" }}>
              {old}
            </div>
            <div className="back" style={{ "--offset": -backOffset + "cqw" }}>
              {content}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Leave the outgoing leaf over the incoming spread until it crosses the gutter.
function Leaves({ content, index, opening }) {
  const previous = useRef({ index, content });
  const [turn, setTurn] = useState(null);
  useLayoutEffect(() => {
    const old = previous.current;
    if (
      old.index !== index &&
      document.documentElement.dataset.reduced !== "yes"
    )
      setTurn({ forward: index > old.index, old: old.content });
    previous.current = { content, index };
  }, [index, content]);
  useLayoutEffect(() => {
    if (!turn) return;
    const timer = setTimeout(() => setTurn(null), 680);
    return () => clearTimeout(timer);
  }, [turn]);
  return (
    <div className={"folio " + (opening ? "unfold" : "")}>
      {content}
      {turn && (
        <div
          key={index}
          className={"leaves " + (turn.forward ? "forward" : "backward")}
        >
          <div className="standing" aria-hidden="true">
            {turn.old}
          </div>
          <TurningPage
            forward={turn.forward}
            old={turn.old}
            content={content}
          />
        </div>
      )}
    </div>
  );
}
export function Book({
  album,
  albums,
  num,
  photos,
  style,
  page,
  turn,
  open,
  setOpen,
  cycle,
  edit,
  emptyAction,
}) {
  const spreads = pages(album, style === 2);
  const index = Math.min(page, spreads.length - 1);
  const items = spreads[index]?.map((i) => photos[i]);
  const origin = useRef();
  const closed = style === 1 && !open;
  const canCycle = closed && !edit && albums.length > 1;
  const move = (step) =>
    canCycle ? cycle(step) : closed ? setOpen(true) : turn(step);

  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = closed;
  }, [closed]);
  if (!items)
    return (
      <div className="empty">
        <Bird size={56} />
        <h2>从一张入选开始</h2>
        <p>在画廊按 P，喜欢的照片就会出现在这里。</p>
        <button className="primary" onClick={emptyAction}>
          前往画廊 <ArrowUpRight />
        </button>
      </div>
    );
  const others = albums
    .map((a, i) => ({ a, n: i + 1 }))
    .filter(({ a }) => a !== album)
    .slice(0, 2)
    .reverse();
  return (
    <div
      className={"book-space style" + style + (closed ? " closed" : "")}
      onPointerDown={(e) => {
        if (e.button === 0) {
          origin.current = e.clientX;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
      }}
      onPointerUp={(e) => {
        if (origin.current == null) return;
        const d = origin.current - e.clientX;
        origin.current = null;
        if (Math.abs(d) > 36) move(d > 0 ? 1 : -1);
        else if (closed) setOpen(true);
        else if (e.target.closest(".book-space")) {
          const r = e.currentTarget.getBoundingClientRect();
          turn(e.clientX < r.x + r.width / 2 ? -1 : 1);
        }
      }}
      onPointerCancel={() => (origin.current = null)}
    >
      {closed ? (
        <div className="collection" key={num}>
          {others.map(({ a, n }) => (
            <Binding key={n} album={a} photos={photos} num={n} stacked />
          ))}
          <Binding album={album} photos={photos} num={num} />
        </div>
      ) : style === 2 ? (
        <Annual key={index} {...{ album, items, index, num }} />
      ) : (
        <Leaves
          opening={mounted.current && style === 1}
          index={index}
          content={
            <Spread {...{ album, items, index, num }} all={spreads.flat()} />
          }
        />
      )}
    </div>
  );
}
