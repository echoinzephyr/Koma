import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Bird, Pic } from "./Book.jsx";
import { pad, formats, files, day } from "./model.mjs";
import {
  Check,
  CalendarDays,
  Layers3,
  SlidersHorizontal,
  ChevronDown,
  GripVertical,
  ChevronLeft,
  ChevronRight,
  X,
  Columns2,
  SquareCheck,
  Undo2,
  ArrowLeft,
  ImageUp,
  ArrowUpRight,
} from "lucide-react";

function hit(a, b) {
  return (
    a.left < b.right && a.right > b.left && a.bottom > b.top && a.top < b.bottom
  );
}

export function Gallery({
  photos,
  dir,
  draft,
  flag,
  undo,
  selection,
  select,
  format,
  setFormat,
  go,
  say,
  active,
  controls,
  exportIds,
  modal,
}) {
  const { ids: picked, marks } = draft;
  const [filter, setFilter] = useState("");
  const [date, setDate] = useState("");
  const [fold, setFold] = useState(false);
  const [multi, setMulti] = useState(false);
  const [menu, popup] = useState(null);
  const [viewer, view] = useState(null);
  const [gesture, paint] = useState(null);
  const [month, setMonth] = useState(null);
  const [hover, setHover] = useState("");
  const scroll = useRef(),
    zone = useRef(),
    pending = useRef(),
    anchor = useRef(),
    autoscroll = useRef();
  const dates = [...new Set(photos.map((p) => day(dir, p.i)))].sort().reverse();
  const list = photos.filter(
    (p) =>
      (!filter || (filter === "none" ? !marks[p.i] : marks[p.i] === filter)) &&
      (!date || date === day(dir, p.i)),
  );
  const groups = dates
    .map((d) => ({
      d,
      ids: list.filter((p) => day(dir, p.i) === d).map((p) => p.i),
    }))
    .filter((g) => g.ids.length);
  const burst = list.filter((p) => p.burst).map((p) => p.i);
  const visible = groups.flatMap((g) =>
    g.ids.filter((i) => !fold || !photos[i].burst || i === burst[0]),
  );
  const sel = selection.filter((id) => visible.includes(id));
  const current = sel.at(-1);
  const months = [...new Set(groups.map((g) => g.d.slice(0, 7)))];
  const display = viewer?.ids ?? [];
  const focus = viewer?.id ?? current;
  const count = sel.length;
  const more = count > 1;
  const toggled = (id) => (marks[id] === "pick" ? "" : "pick");
  function toggle(id) {
    flag([id], toggled(id));
  }
  function context(ids, x, y) {
    popup({
      ids,
      x: Math.min(x, innerWidth - 196),
      y: Math.min(y, innerHeight - 255),
    });
  }
  function choose(id, ctrl = false, shift = false) {
    if (shift && visible.includes(anchor.current)) {
      const a = visible.indexOf(anchor.current),
        b = visible.indexOf(id);
      const range = visible.slice(Math.min(a, b), Math.max(a, b) + 1);
      select(ctrl ? [...new Set([...sel, ...range])] : range);
    } else {
      anchor.current = id;
      select(
        ctrl || multi
          ? sel.includes(id)
            ? sel.filter((i) => i !== id)
            : [...sel, id]
          : [id],
      );
    }
  }
  function inspect(id) {
    select([id]);
    anchor.current = id;
    view({ ids: [id], id });
  }
  function compare() {
    if (count >= 2 && count <= 4) view({ ids: [...sel], id: current });
  }
  function step(n) {
    const pool = display.length > 1 ? display : visible;
    if (!pool.length) return;
    const pos = pool.indexOf(focus);
    const id = pool[pos < 0 ? 0 : (pos + n + pool.length) % pool.length];
    if (display.length > 1) view({ ...viewer, id });
    else if (viewer) inspect(id);
    else {
      select([id]);
      anchor.current = id;
      scroll.current
        .querySelector('[data-id="' + id + '"]')
        ?.scrollIntoView({ block: "nearest" });
    }
  }
  function jump(d) {
    const target = scroll.current.querySelector('[data-day="' + d + '"]');
    if (target) {
      scroll.current.scrollTop = target.offsetTop;
      setMonth(d.slice(0, 7));
    }
  }
  function track() {
    const sc = scroll.current;
    if (!sc) return;
    const days = [...sc.querySelectorAll("[data-day]")];
    const atEnd =
      sc.scrollTop > 0 && sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2;
    const group = atEnd
      ? days.at(-1)
      : (days.filter((el) => el.offsetTop <= sc.scrollTop + 12).at(-1) ??
        days[0]);
    setMonth(group?.dataset.day.slice(0, 7));
  }
  useLayoutEffect(() => {
    if (!active) {
      popup(null);
      return;
    }
    if (sel.length !== selection.length) select(sel);
    if (viewer && viewer.ids.some((id) => !visible.includes(id))) view(null);
    track();
  }, [active, visible.join(",")]);
  useEffect(() => {
    function close(e) {
      if (!e.target.closest(".popup,[data-popup]")) popup(null);
    }
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, []);
  function finish() {
    pending.current = null;
    cancelAnimationFrame(autoscroll.current);
    paint(null);
    setHover("");
  }
  useEffect(() => {
    const abort = () => finish();
    window.addEventListener("blur", abort);
    return () => {
      window.removeEventListener("blur", abort);
      cancelAnimationFrame(autoscroll.current);
    };
  }, []);
  useEffect(() => {
    if (!active || modal) finish();
  }, [active, modal]);
  function down(e, bar = false) {
    if (
      e.button !== 0 ||
      !e.isPrimary ||
      !active ||
      (!bar && e.target.closest("button,[data-nodrag]"))
    )
      return;
    const sc = scroll.current;
    if (!bar && e.clientX >= sc.getBoundingClientRect().left + sc.clientWidth)
      return;
    const card = e.target.closest("[data-id]");
    const id = card ? Number(card.dataset.id) : null;
    const dragIds = bar || sel.includes(id) ? sel : [id];
    pending.current = {
      x: e.clientX,
      y: e.clientY,
      top: sc.scrollTop,
      id,
      bar,
      ids: dragIds,
      ctrl: e.ctrlKey || e.metaKey,
      shift: e.shiftKey,
      pointer: e.pointerId,
    };
    const receiver = card ?? e.currentTarget;
    receiver.setPointerCapture(e.pointerId);
  }
  function marquee(g) {
    const r = scroll.current.getBoundingClientRect();
    const x = Math.min(r.right, Math.max(r.left, g.mx)),
      y = Math.min(r.bottom, Math.max(r.top, g.my));
    const start = g.y + g.top - scroll.current.scrollTop;
    const box = {
      left: Math.min(g.x, x),
      right: Math.max(g.x, x),
      top: Math.min(start, y),
      bottom: Math.max(start, y),
    };
    const hits = [...scroll.current.querySelectorAll("[data-id]")]
      .filter((el) => hit(box, el.getBoundingClientRect()))
      .map((el) => +el.dataset.id);
    select([...new Set([...g.base, ...hits])]);
    paint({
      kind: "marquee",
      box: {
        left: box.left,
        top: Math.max(box.top, r.top),
        width: box.right - box.left,
        height: Math.min(box.bottom, r.bottom) - Math.max(box.top, r.top),
      },
    });
  }
  function move(e) {
    const g = pending.current;
    if (!g || e.pointerId !== g.pointer) return;
    if (!g.kind) {
      if (Math.hypot(e.clientX - g.x, e.clientY - g.y) <= 6) return;
      g.kind = g.id != null || g.bar ? "drag" : "marquee";
      g.base = g.ctrl || multi ? sel : [];
      popup(null);
      setHover("");
      if (g.kind === "marquee") {
        const tick = () => {
          if (pending.current !== g) return;
          const sc = scroll.current,
            r = sc.getBoundingClientRect(),
            prior = sc.scrollTop;
          if (g.my < r.top + 30) sc.scrollTop -= 12;
          else if (g.my > r.bottom - 30) sc.scrollTop += 12;
          if (prior !== sc.scrollTop) marquee(g);
          autoscroll.current = requestAnimationFrame(tick);
        };
        autoscroll.current = requestAnimationFrame(tick);
      }
    }
    g.mx = e.clientX;
    g.my = e.clientY;
    if (g.kind === "marquee") marquee(g);
    else
      paint({
        kind: "drag",
        x: g.mx,
        y: g.my,
        ids: g.ids,
        over: inside(g.mx, g.my),
      });
  }
  function inside(x, y) {
    const r = zone.current?.getBoundingClientRect();
    return r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }
  function up(e) {
    const g = pending.current;
    if (!g || g.pointer !== e.pointerId) return;
    if (g.kind === "drag") {
      if (inside(e.clientX, e.clientY))
        say(
          "模拟接收成功　" +
            g.ids.length +
            " 张 · " +
            formats[format] +
            " · " +
            files(g.ids, format).length +
            " 个文件",
        );
    } else if (!g.kind && !g.bar) {
      if (g.id != null) choose(g.id, g.ctrl, g.shift);
      else if (!g.ctrl && !multi) select([]);
    }
    finish();
  }
  const handlers = {
    onPointerMove: move,
    onPointerUp: up,
    onPointerCancel: finish,
    onLostPointerCapture: () => {
      if (pending.current) finish();
    },
  };
  const target = viewer ? [focus] : sel;
  controls.current = {
    grid: () => view(null),
    escape: () => {
      if (pending.current) finish();
      else if (menu) popup(null);
      else if (viewer) view(null);
      else {
        select([]);
        setMulti(false);
      }
    },
    key: (e) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === "a" && !viewer) {
        e.preventDefault();
        select(visible);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || pending.current?.kind) return;
      if (["p", "x", "u"].includes(k)) {
        e.preventDefault();
        if (!e.repeat) flag(target, { p: "pick", x: "reject", u: "" }[k]);
        return;
      }
      if (k === "arrowright" || k === "arrowleft") {
        e.preventDefault();
        step(k === "arrowright" ? 1 : -1);
      }
      if (k === "c") viewer ? view(null) : compare();
      if (k === " " || k === "enter") {
        e.preventDefault();
        if (viewer) view(null);
        else if (visible.length) inspect(current ?? visible[0]);
      }
    },
  };
  const toggleFilter = (f) => {
    setFilter(f === filter ? "" : f);
    popup(null);
  };
  const labels = { pick: "只看入选", reject: "只看淘汰", none: "待选" };
  const dragging = gesture?.kind === "drag";
  return (
    <section className={"gallery " + (gesture ? "busy" : "")}>
      <div className="toolbar">
        <div className="control">
          <button
            data-popup
            onClick={() => popup(menu === "filter" ? null : "filter")}
            aria-pressed={!!filter && filter !== "pick"}
          >
            <SlidersHorizontal />
            {filter && filter !== "pick" ? labels[filter] : "筛选"}
            <ChevronDown />
          </button>
          {menu === "filter" && (
            <div className="popup">
              {["", "pick", "none", "reject"].map((f) => (
                <button
                  key={f}
                  onClick={() => toggleFilter(f)}
                  aria-pressed={filter === f}
                >
                  {labels[f] || "全部照片"}
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          data-testid="only"
          aria-pressed={filter === "pick"}
          onClick={() => toggleFilter("pick")}
        >
          <Bird />
          只看入选
        </button>
        <div className="control">
          <button
            data-popup
            aria-pressed={!!date}
            onClick={() => popup(menu === "date" ? null : "date")}
          >
            <CalendarDays />
            {date || "日期"}
            <ChevronDown />
          </button>
          {menu === "date" && (
            <div className="popup">
              {["", ...dates].map((d) => (
                <button
                  key={d}
                  aria-pressed={d === date}
                  onClick={() => {
                    setDate(d);
                    popup(null);
                  }}
                >
                  {d || "全部日期"}
                </button>
              ))}
            </div>
          )}
        </div>
        <i />
        <button aria-pressed={fold} onClick={() => setFold(!fold)}>
          <Layers3 />
          {fold ? "展开连拍" : "折叠连拍"}
        </button>
        <button aria-pressed={multi} onClick={() => setMulti(!multi)}>
          <SquareCheck />
          多选
        </button>
        <div className="formats">
          <span>复制 / 拖出</span>
          {formats.map((name, i) => (
            <button
              key={name}
              aria-pressed={i === format}
              onClick={() => setFormat(i)}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className="workspace" hidden={!!viewer}>
        <div
          className="scroll"
          ref={scroll}
          onScroll={track}
          onPointerDown={(e) => down(e)}
          {...handlers}
        >
          {!list.length && (
            <div className="empty">
              <h2>没有符合条件的照片</h2>
              <button
                className="primary"
                onClick={() => {
                  setFilter("");
                  setDate("");
                }}
              >
                显示全部
              </button>
            </div>
          )}
          {groups.map(({ d, ids }) => (
            <section key={d} data-day={d}>
              <div className="dateline">
                <b>{d.slice(5)}</b>
                <small>
                  {d.slice(0, 4)}　/　{ids.length} 张
                </small>
                <hr />
                <button
                  onClick={() => {
                    setFold(false);
                    select(ids);
                  }}
                >
                  全选当天
                </button>
              </div>
              <div className="tiles">
                {ids
                  .filter((i) => visible.includes(i))
                  .map((id) => {
                    const p = photos[id],
                      picked = marks[id] === "pick",
                      chosen = sel.includes(id);
                    return (
                      <article
                        key={id}
                        data-id={id}
                        data-selected={chosen}
                        data-flag={marks[id] || ""}
                        onDoubleClick={(e) => {
                          if (!e.target.closest("button")) inspect(id);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          const ids = chosen ? sel : [id];
                          if (!chosen) select(ids);
                          context(ids, e.clientX, e.clientY);
                        }}
                      >
                        <div className="photo">
                          <Pic photo={p} />
                          <div className="tags">
                            {chosen && (
                              <b>
                                <Check />
                              </b>
                            )}
                            <small>RAW+JPG</small>
                            {p.burst && fold && burst.length > 1 && (
                              <button onClick={() => setFold(false)}>
                                <Layers3 />
                                {burst.length}
                              </button>
                            )}
                          </div>
                          <div className="quick">
                            <button
                              title={picked ? "取消入选" : "入选"}
                              aria-pressed={picked}
                              onClick={() => toggle(id)}
                            >
                              <Bird filled={picked} />
                            </button>
                            <button
                              title="淘汰"
                              aria-pressed={marks[id] === "reject"}
                              onClick={() => flag([id], "reject")}
                            >
                              <X />
                            </button>
                          </div>
                        </div>
                        <div className="caption">
                          {picked && (
                            <button title="取消入选" onClick={() => toggle(id)}>
                              <Bird size={18} />
                            </button>
                          )}
                          {marks[id] === "reject" && <X />}DSC{p.id}
                          <small>
                            {p.mm}mm　ƒ/{p.aperture}　1/{p.speed}s
                          </small>
                        </div>
                      </article>
                    );
                  })}
              </div>
            </section>
          ))}
        </div>
        {months.length > 1 && (
          <aside className="months">
            {months.map((m) => (
              <button
                key={m}
                aria-label={m}
                aria-pressed={month === m}
                onPointerEnter={() => {
                  if (!gesture) setHover(m);
                }}
                onPointerLeave={() => setHover("")}
                onClick={() => jump(groups.find((g) => g.d.startsWith(m)).d)}
              >
                {m.slice(5)}
                <i />
                {hover === m && !gesture && (
                  <span>
                    {m.slice(0, 4)} 年 {m.slice(5)} 月　/　
                    {list.filter((p) => day(dir, p.i).startsWith(m)).length} 张
                  </span>
                )}
              </button>
            ))}
          </aside>
        )}
      </div>
      {viewer && (
        <div className="viewer">
          <div>
            <button onClick={() => view(null)}>
              <ArrowLeft /> 返回画廊
            </button>
            <span>
              {display.length > 1
                ? "对比　/　" + display.length + " 张"
                : "大图检阅"}
            </span>
          </div>
          <section className={"v" + display.length}>
            {display.map((i) => (
              <div
                key={i}
                data-frame={i}
                aria-current={i === focus}
                onClick={() => view({ ...viewer, id: i })}
                onContextMenu={(e) => {
                  e.preventDefault();
                  context([i], e.clientX, e.clientY);
                }}
              >
                <Pic photo={photos[i]} />
                <div>
                  DSC{photos[i].id}
                  <button
                    aria-pressed={marks[i] === "pick"}
                    title="切换入选"
                    onClick={() => toggle(i)}
                  >
                    <Bird filled={marks[i] === "pick"} />
                  </button>
                  <button
                    aria-pressed={marks[i] === "reject"}
                    title="淘汰"
                    onClick={() => flag([i], "reject")}
                  >
                    <X />
                  </button>
                </div>
              </div>
            ))}
          </section>
        </div>
      )}
      <footer className="bar gridbar">
        {viewer || count === 1 ? (
          <>
            <strong>{photos[focus].id}</strong>
            <div className="camera">
              ILCE-6700<small>DSC{photos[focus].id}.ARW</small>
            </div>
            <span className="exposure">
              {photos[focus].mm}mm　ƒ/{photos[focus].aperture}　1/
              {photos[focus].speed}s　 ISO {photos[focus].iso}
            </span>
            <button title="上一张" onClick={() => step(-1)}>
              <ChevronLeft />
            </button>
            <button title="下一张" onClick={() => step(1)}>
              <ChevronRight />
            </button>
          </>
        ) : more ? (
          <>
            <strong>{pad(count)}</strong> 已选{" "}
            <button
              data-drag
              onPointerDown={(e) => down(e, true)}
              {...handlers}
            >
              <GripVertical />
              按住拖出
            </button>
            <button disabled={count > 4} onClick={compare}>
              <Columns2 />
              对比
            </button>
          </>
        ) : (
          <>
            <strong>{pad(list.length)}</strong> 筛选结果　/　共 {photos.length}{" "}
            张
          </>
        )}
        {!!target.length && (
          <>
            <button
              className="pickbtn"
              aria-pressed={target.every((i) => marks[i] === "pick")}
              onClick={() =>
                flag(
                  target,
                  target.every((i) => marks[i] === "pick") ? "" : "pick",
                )
              }
            >
              <Bird filled={target.every((i) => marks[i] === "pick")} />
              {target.every((i) => marks[i] === "pick")
                ? "已入选"
                : "入选"}{" "}
              <kbd>P</kbd>
            </button>
            <button
              aria-pressed={target.every((i) => marks[i] === "reject")}
              onClick={() => flag(target, "reject")}
            >
              <X />
              淘汰 <kbd>X</kbd>
            </button>
            <button onClick={() => flag(target, "")}>
              清除 <kbd>U</kbd>
            </button>
          </>
        )}
        <div className="tail">
          {count > 0 && (
            <small>
              筛选 {list.length} / {photos.length}
            </small>
          )}
          <button title="撤销标记 Ctrl+Z" onClick={undo}>
            <Undo2 />
          </button>
          <button onClick={() => go("picks")}>
            预览成册
            <ArrowUpRight />
          </button>
        </div>
      </footer>
      {gesture?.kind === "marquee" && (
        <div className="marquee" style={gesture.box} />
      )}
      {dragging && (
        <>
          <div className="drop" ref={zone} data-over={!!gesture.over}>
            <ImageUp />
            模拟接收区{" "}
            <b>
              {gesture.ids.length} 张　{formats[format]}
            </b>
          </div>
          <div
            className="floating"
            style={{
              left: Math.min(gesture.x + 16, innerWidth - 140),
              top: Math.min(gesture.y + 12, innerHeight - 90),
            }}
          >
            <Pic photo={photos[gesture.ids[0]]} />
            <b>{gesture.ids.length}</b>
          </div>
        </>
      )}
      {menu?.ids && (
        <div className="popup context" style={{ left: menu.x, top: menu.y }}>
          {[
            ["pick", "标为入选", "P"],
            ["reject", "标为淘汰", "X"],
            ["", "清除标记", "U"],
          ].map(([v, t, k]) => (
            <button
              key={k}
              onClick={() => {
                flag(menu.ids, v);
                popup(null);
              }}
            >
              {t}
              <kbd>{k}</kbd>
            </button>
          ))}
          <button
            onClick={() => {
              exportIds(menu.ids);
              popup(null);
            }}
          >
            导出选中 {menu.ids.length} 张
          </button>
          <button
            onClick={() => {
              popup(null);
              go("picks");
            }}
          >
            查看入选集
            <ArrowUpRight />
          </button>
        </div>
      )}
    </section>
  );
}
