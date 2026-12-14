import { useState, useEffect, useRef, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  Grid2X2,
  Columns2,
  Maximize2,
  Info,
  SlidersHorizontal,
  PanelRight,
  Rows2,
  X,
  Pin,
  PinOff,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  RotateCcw,
  CircleHelp,
  GripVertical,
  ArrowDownUp,
  FolderOpen,
} from "lucide-react";

const images = IMAGES;
const pad = (n) => String(n).padStart(2, "0");
function Bird({ size = 20 }) {
  return (
    <svg
      className="bird"
      width={size}
      height={size * 0.79}
      viewBox="43 47.5 42 33"
      aria-hidden="true"
    >
      <path d={BIRD} fill="currentColor" />
    </svg>
  );
}
const empty = [0, 0, 0];
function filter([ev, c, t]) {
  return (
    "brightness(" +
    2 ** (ev / 10) +
    ") contrast(" +
    (1 + c / 100) +
    ") sepia(" +
    Math.abs(t) / 125 +
    ") hue-rotate(" +
    (t < 0 ? 175 : 0) +
    "deg)"
  );
}
function Histogram({ p, edit }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current,
      ctx = canvas.getContext("2d"),
      img = new Image();
    img.onload = () => {
      const tmp = document.createElement("canvas");
      tmp.width = 180;
      tmp.height = 120;
      const g = tmp.getContext("2d");
      g.filter = filter(edit);
      g.drawImage(img, 0, 0, 180, 120);
      const pixels = g.getImageData(0, 0, 180, 120).data;
      const bins = [0, 1, 2].map(() => Array(128).fill(0));
      for (let i = 0; i < pixels.length; i += 4)
        for (let k = 0; k < 3; k++) bins[k][pixels[i + k] >> 1]++;
      const max = Math.sqrt(Math.max(...bins.flat()));
      ctx.clearRect(0, 0, 512, 144);
      ctx.globalCompositeOperation = "screen";
      bins.forEach((bin, i) => {
        ctx.beginPath();
        ctx.moveTo(0, 144);
        bin.forEach((n, x) =>
          ctx.lineTo(x * 4, 144 - (140 * Math.sqrt(n)) / max),
        );
        ctx.lineTo(512, 144);
        ctx.closePath();
        ctx.fillStyle = ["#e35957c9", "#8ad26fc9", "#6397f9d9"][i];
        ctx.fill();
      });
    };
    img.src = images[p.i];
    return () => {
      img.onload = null;
    };
  }, [p, edit]);
  return <canvas ref={ref} width="512" height="144" aria-label="RGB 直方图" />;
}
function Params({ p }) {
  return (
    <div className="params">
      <span>
        {p.mm}
        <small> mm</small>
      </span>
      <span>ƒ/{p.aperture}</span>
      <span>
        1/{p.speed}
        <small> s</small>
      </span>
      <span>
        <small>ISO </small>
        {p.iso}
      </span>
    </div>
  );
}
function Gallery() {
  const [index, setIndex] = useState(2),
    [view, setView] = useState(0),
    [mode, setMode] = useState("bar");
  const [marks, setMarks] = useState(
      photos.map((p) => ([2, 6, 9].includes(p.i) ? "pick" : "")),
    ),
    [edits, setEdits] = useState({});
  const [only, setOnly] = useState(false),
    [desc, sort] = useState(false),
    [cols, density] = useState(4);
  const [pin, tack] = useState(false),
    [pos, position] = useState(null),
    [help, tips] = useState(false);
  const scroller = useRef(null),
    drag = useRef(null),
    dialog = useRef(null);
  const count = marks.filter((m) => m === "pick").length;
  const list = photos.filter((p) => !only || marks[p.i] === "pick");
  if (desc) list.reverse();
  const p = photos[index],
    edit = edits[index] || empty;
  const at = list.indexOf(p);
  const adjacent = list[(at + 1) % list.length];
  const apply = (next) => setEdits((old) => ({ ...old, [index]: next }));
  function mark(m) {
    if (!p) return;
    const next = marks[index] === m ? "" : m;
    setMarks(marks.map((v, i) => (i === index ? next : v)));
    if (only && next !== "pick") {
      if (count === 1) setOnly(false);
      else {
        setIndex(adjacent.i);
        if (count === 2 && view === 2) setView(1);
      }
    }
  }
  function step(n) {
    setIndex(
      list[at < 0 ? 0 : (((at + n) % list.length) + list.length) % list.length]
        .i,
    );
  }
  function scene(n) {
    if (!p && n) setIndex(list[0].i);
    if (n === 2 && list.length === 1) setOnly(false);
    if (n && mode === "row") setMode("bar");
    setView(n);
  }
  function panel(m) {
    if (m === "row") setView(0);
    if (!p && m !== "side") setIndex(list[0].i);
    setMode(mode === m ? "bar" : m);
  }
  function clear() {
    if (help) {
      tips(false);
      return;
    }
    if (mode !== "bar") setMode("bar");
    else if (view) scene(0);
    else setIndex(-1);
  }
  useEffect(() => {
    function keys(e) {
      if (e.key === "Escape") {
        clear();
        return;
      }
      if (help || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.target.tagName === "INPUT" && e.key.startsWith("Arrow")) return;
      const actions = {
        arrowleft: () => step(-1),
        arrowright: () => step(1),
        arrowup: () => step(-cols),
        arrowdown: () => step(cols),
        i: () => panel("float"),
        e: () => panel("edit"),
        d: () => panel("row"),
        b: () => panel("side"),
        p: () => mark("pick"),
        x: () => mark("reject"),
        g: () => scene(0),
        c: () => scene(2),
        " ": () => scene(view ? 0 : 1),
        "?": () => tips(true),
      };
      const fn = actions[e.key.toLowerCase()];
      if (fn) {
        e.preventDefault();
        fn();
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  useEffect(() => {
    const fit = () => position(null);
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  useLayoutEffect(() => {
    const area = scroller.current;
    const cell = area?.querySelector(".cell.selected");
    if (!cell) return;
    let bottom = cell.getBoundingClientRect().bottom;
    if (mode === "row")
      bottom = area.querySelector(".inline").getBoundingClientRect().bottom;
    const bounds = area.getBoundingClientRect(),
      top = cell.getBoundingClientRect().top;
    if (bottom > bounds.bottom) area.scrollTop += bottom - bounds.bottom + 7;
    else if (top < bounds.top) area.scrollTop -= bounds.top - top + 7;
  }, [index, view, cols, mode, desc, only]);
  const flag = (f) =>
    marks[f.i] === "pick" ? (
      <Bird size={18} />
    ) : marks[f.i] === "reject" ? (
      <X size={14} />
    ) : null;
  const photo = (f) => (
    <img
      src={images[f.i]}
      draggable={false}
      style={{ filter: filter(edits[f.i] || empty) }}
      alt={f.title}
    />
  );
  const controls = (
    <div className="arrows">
      <button title="上一张" onClick={() => step(-1)}>
        <ChevronLeft />
      </button>
      <button title="下一张" onClick={() => step(1)}>
        <ChevronRight />
      </button>
    </div>
  );
  const decision = p && (
    <div className="decision">
      <button
        title="入选 / 清除 (P)"
        aria-pressed={marks[index] === "pick"}
        onClick={() => mark("pick")}
      >
        <Bird size={22} />
        入选
      </button>
      <button
        title="淘汰 / 清除 (X)"
        aria-pressed={marks[index] === "reject"}
        onClick={() => mark("reject")}
      >
        <X />
        淘汰
      </button>
    </div>
  );
  const detail = p && (
    <>
      <div className="serial">
        <b>{p.id}</b>
        <small>
          {pad(at + 1)} / {pad(list.length)}
        </small>
      </div>
      <div className="scale">
        {list.map((f) => (
          <i key={f.id} className={p === f ? "here" : ""} />
        ))}
      </div>
      <div className="meta">
        <strong>SONY　α6700</strong>
        <small>RAW + JPG</small>
      </div>
      <Params p={p} />
      <Histogram p={p} edit={edit} />
      <div className="meta">
        <span>DSC0{p.id}.ARW</span>
        <span>{p.time}</span>
      </div>
      <div className="meta">
        <span>焦距范围</span>
        <span>16 – 200 mm</span>
      </div>
      {decision}
    </>
  );
  const stats = (
    <div className="stats">
      <span>
        共 <b>12</b> 张
      </span>
      <span>
        入选 <b>{pad(count)}</b>
      </span>
      <span>
        淘汰 <b>{pad(marks.filter((m) => m === "reject").length)}</b>
      </span>
    </div>
  );
  function floatStart(e) {
    if (pin || e.target.closest("button")) return;
    const rect = dialog.current.getBoundingClientRect();
    drag.current = [e.clientX - rect.x, e.clientY - rect.y];
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function floatMove(e) {
    if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId))
      return;
    const el = dialog.current;
    position({
      left: Math.max(
        0,
        Math.min(innerWidth - el.offsetWidth, e.clientX - drag.current[0]),
      ),
      top: Math.max(
        0,
        Math.min(innerHeight - el.offsetHeight, e.clientY - drag.current[1]),
      ),
    });
  }
  const cells = list.flatMap((f, i) => {
    const row = [
      <button
        key={f.id}
        className={"cell " + (f === p ? "selected " : "") + marks[f.i]}
        aria-pressed={f === p}
        onClick={() => setIndex(f.i)}
        onDoubleClick={() => {
          setIndex(f.i);
          setView(1);
          if (mode === "row") setMode("bar");
        }}
      >
        <div className="print">
          {photo(f)}
          {f === p && <i />}
        </div>
        <div className="caption">
          {flag(f)}
          <b>DSC0{f.id}</b>
          {edits[f.i]?.some(Boolean) && <SlidersHorizontal size={12} />}
          <time>{f.time}</time>
        </div>
      </button>,
    ];
    if (
      mode === "row" &&
      p &&
      Math.floor(i / cols) === Math.floor(at / cols) &&
      ((i + 1) % cols === 0 || i === list.length - 1)
    )
      row.push(
        <div
          key="detail"
          className="inline"
          style={{ "--place": (((at % cols) + 0.5) * 100) / cols + "%" }}
        >
          <b>{p.id}</b>
          <strong>SONY α6700</strong>
          <Params p={p} />
          <Histogram p={p} edit={edit} />
          {decision}
          <button onClick={clear}>
            <X />
          </button>
        </div>,
      );
    return row;
  });

  return (
    <div className={"app " + mode} style={{ "--cols": cols }}>
      <header>
        <div>
          <button
            className="stamp"
            title="查看飞燕新旧轮廓"
            onClick={() => tips("bird")}
          >
            <Bird size={29} />
            <strong className="brand">
              Koma<i>.</i>
            </strong>
          </button>
          <span className="folder">
            <FolderOpen /> 100MSDCF <small>/　{pad(list.length)} 张</small>
          </span>
        </div>
        <nav>
          {["画廊", "大图", "对比"].map((s, i) => (
            <button key={s} aria-pressed={i === view} onClick={() => scene(i)}>
              {[<Grid2X2 />, <Maximize2 />, <Columns2 />][i]}
              {s}
            </button>
          ))}
        </nav>
        <div className="end">
          <button
            title="对照原来的固定侧栏 (B)"
            aria-pressed={mode === "side"}
            onClick={() => panel("side")}
          >
            <PanelRight />
            {mode === "side" ? "恢复全宽" : "原侧栏"}
          </button>
          <button title="使用说明与快捷键" onClick={() => tips(true)}>
            <CircleHelp />
          </button>
        </div>
      </header>
      <main
        onPointerDown={() => {
          if (mode === "float" && !pin) setMode("bar");
        }}
      >
        <section className="workspace">
          {!view ? (
            <>
              <div className="dateline">
                <h1>07.05</h1>
                <small>
                  2026
                  <br />
                  SUNDAY
                </small>
                <span className="divider" />
                <strong>湘南海岸</strong>
                <small className="sub">SHONAN, JAPAN</small>
                <div className="tools">
                  <button
                    disabled={!count}
                    aria-pressed={only}
                    onClick={() => {
                      if (!only && (!p || marks[index] !== "pick"))
                        setIndex(marks.indexOf("pick"));
                      setOnly(!only);
                    }}
                  >
                    <Bird />
                    {only ? "查看全部" : "只看入选"} <small>{pad(count)}</small>
                  </button>
                  <button onClick={() => sort(!desc)}>
                    <ArrowDownUp />
                    时间{desc ? "倒序" : "正序"}
                  </button>
                  <div className="density">
                    <button
                      title="减少列数"
                      disabled={cols <= 3}
                      onClick={() => density(cols - 1)}
                    >
                      <Minus />
                    </button>
                    {cols} 列
                    <button
                      title="增加列数"
                      disabled={cols >= 6}
                      onClick={() => density(cols + 1)}
                    >
                      <Plus />
                    </button>
                  </div>
                </div>
              </div>
              <div
                className="scroll"
                ref={scroller}
                onClick={(e) => {
                  if (e.target === e.currentTarget) {
                    setIndex(-1);
                    setMode("bar");
                  }
                }}
              >
                <div
                  className="grid"
                  onClick={(e) => {
                    if (e.target === e.currentTarget) {
                      setIndex(-1);
                      setMode("bar");
                    }
                  }}
                >
                  {cells}
                </div>
              </div>
            </>
          ) : (
            <div className="stage">
              <div className="pictures">
                {(view === 1 ? [p] : [p, adjacent]).map((f) => (
                  <figure key={f.i}>
                    {photo(f)}
                    <figcaption>
                      {flag(f)}DSC0{f.id}　 {f.title} <time>{f.time}</time>
                    </figcaption>
                  </figure>
                ))}
              </div>
              <div className="strip">
                {list.map((f) => (
                  <button
                    key={f.i}
                    aria-pressed={p === f}
                    onClick={() => setIndex(f.i)}
                  >
                    {photo(f)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
        {mode === "side" && (
          <aside>
            <div className="handle">
              信息 EXIF
              <button title="关闭侧栏" onClick={clear}>
                <X />
              </button>
            </div>
            {p ? (
              detail
            ) : (
              <>
                <h3>当前图库概览</h3>
                {stats}
                <p>选择照片查看拍摄参数</p>
              </>
            )}
          </aside>
        )}
      </main>
      {mode === "float" && p && (
        <aside ref={dialog} className="floating" style={pos || {}}>
          <div
            className="handle"
            onPointerDown={floatStart}
            onPointerMove={floatMove}
            onLostPointerCapture={() => (drag.current = null)}
          >
            <GripVertical />
            照片信息<small>EXIF</small>
            <button
              title={pin ? "取消固定" : "固定位置"}
              aria-pressed={pin}
              onClick={() => tack(!pin)}
            >
              {pin ? <PinOff /> : <Pin />}
            </button>
            <button title="关闭检查器" onClick={clear}>
              <X />
            </button>
          </div>
          {detail}
        </aside>
      )}
      {mode === "edit" && p && (
        <section className="darkroom">
          <div className="proof">{photo(p)}</div>
          <div className="wave">
            <small>RGB　/　{p.id}</small>
            <Histogram p={p} edit={edit} />
          </div>
          <div className="rails">
            {["曝光", "对比度", "冷暖"].map((s, i) => (
              <label key={s}>
                {s}
                <input
                  aria-label={s}
                  type="range"
                  min={i ? -60 : -20}
                  max={i ? 60 : 20}
                  value={edit[i]}
                  onDoubleClick={() =>
                    apply(edit.map((n, j) => (j === i ? 0 : n)))
                  }
                  onChange={(e) =>
                    apply(
                      edit.map((n, j) =>
                        j === i ? Number(e.target.value) : n,
                      ),
                    )
                  }
                />
                <output>
                  {edit[i] > 0 ? "+" : ""}
                  {i ? edit[i] : (edit[i] / 10).toFixed(1) + " EV"}
                </output>
              </label>
            ))}
          </div>
          <div className="reset">
            <button onClick={() => apply(empty)}>
              <RotateCcw />
              重置
            </button>
            <button onClick={clear}>完成</button>
          </div>
        </section>
      )}
      <footer>
        {p ? (
          <>
            <button
              className="serialBtn"
              title="查看照片信息 (I)"
              onClick={() => panel("float")}
            >
              <b>{p.id}</b>
              <span>
                SONY α6700<small>DSC0{p.id}.ARW</small>
              </span>
            </button>
            <button
              className="pick"
              title="入选 / 清除 (P)"
              aria-pressed={marks[index] === "pick"}
              onClick={() => mark("pick")}
            >
              {marks[index] === "reject" ? <X /> : <Bird size={25} />}
            </button>
            <Params p={p} />
            <Histogram p={p} edit={edit} />
            {controls}
          </>
        ) : (
          <>
            <b className="roll">07.05</b>
            {stats}
            <small>RAW + JPG</small>
          </>
        )}
        <div className="modes">
          {[
            ["float", "信息", "I", Info],
            ["edit", "调整", "E", SlidersHorizontal],
            ["row", "行内", "D", Rows2],
          ].map(([id, label, k, Icon]) => (
            <button
              key={id}
              aria-pressed={mode === id}
              onClick={() => panel(id)}
            >
              <Icon />
              {label}
              <kbd>{k}</kbd>
            </button>
          ))}
        </div>
      </footer>
      {help === "bird" && (
        <div className="shade" onClick={() => tips(false)}>
          <div className="study" onClick={(e) => e.stopPropagation()}>
            <div className="handle">
              飞燕　/　入选标记
              <button title="关闭" onClick={() => tips(false)}>
                <X />
              </button>
            </div>
            <div className="proofs">
              <figure>
                <div>
                  <svg className="bird" width="190" viewBox="43 48 42 33">
                    <path d={OLD} fill="currentColor" />
                  </svg>
                </div>
                <figcaption>
                  原版 <small>01 / ORIGINAL</small>
                </figcaption>
              </figure>
              <figure>
                <div>
                  <Bird size={190} />
                </div>
                <figcaption>
                  新版 <small>02 / REDRAW</small>
                </figcaption>
              </figure>
            </div>
            <div className="samples">
              {[16, 18, 24, 32, 48].map((size) => (
                <span key={size}>
                  <Bird size={size} />
                  {size} px
                </span>
              ))}
            </div>
            <p>
              两翼从肩部展开，腹线向尾部收窄，分叉的尾羽在缩略图旁也能辨认。
            </p>
          </div>
        </div>
      )}
      {help === true && (
        <div className="shade" onClick={() => tips(false)}>
          <article onClick={(e) => e.stopPropagation()}>
            <div className="handle">
              <Bird size={30} />
              全宽画廊
              <button onClick={() => tips(false)}>
                <X />
              </button>
            </div>
            <p>单击选片，双击看大图。按 Esc 收起工具，再按一次查看图库统计。</p>
            {[
              "I　悬浮信息，可拖动或固定",
              "E　底部调整，双击滑杆归零",
              "D　当前行下方显示参数",
              "B　切换固定侧栏对照",
              "← →　翻图　　 P / X　入选或淘汰",
            ].map((t) => (
              <div key={t}>{t}</div>
            ))}
            <small>
              交互示例使用 AI 样片与模拟拍摄参数，调整仅用于当前页面。
            </small>
          </article>
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")).render(<Gallery />);
