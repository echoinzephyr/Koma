import { useState, useEffect, useRef, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { Book, Bird, Pic } from "./Book.jsx";
import { Gallery } from "./Gallery.jsx";
import {
  pad,
  dirs,
  pages,
  initial,
  flags,
  snapshot,
  scopes,
  files,
  formats,
} from "./model.mjs";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Grid2X2,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  GripVertical,
  X,
  Download,
  CircleHelp,
  Bookmark,
  Maximize2,
  Minimize2,
  Activity,
} from "lucide-react";
const key = "Koma.Photobook.demo.1";

function loadDemo() {
  try {
    const data = JSON.parse(localStorage.getItem(key));
    if (data?.albums?.length && data.drafts?.length === 2) return data;
  } catch {}
  return initial();
}
function Panel({ title, close, children }) {
  return (
    <div
      className="shade"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div role="dialog" aria-modal="true" className="panel">
        <div className="panel-title">
          <h2>{title}</h2>
          <button onClick={close} title="关闭">
            <X />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
function AlbumList({ albums, num, choose, go }) {
  return (
    <aside className="library">
      <div className="side-title">
        <h2>我的影集</h2>
        <span>{pad(albums.length)}</span>
      </div>
      <div className="volumes">
        {albums.map((album, i) => (
          <button
            key={i}
            className="volume"
            aria-pressed={i === num - 1}
            onClick={() => choose(i)}
          >
            <Pic photo={photos[album.cover]} />
            <span>
              <b>{album.title}</b>
              <small>
                VOL. {pad(i + 1)}　/　{pad(album.ids.length)} 张
              </small>
            </span>
          </button>
        ))}
      </div>
      <button className="toGrid" onClick={() => go("gallery")}>
        <FolderOpen /> 浏览照片 <ArrowUpRight />
      </button>
    </aside>
  );
}
function Editor({ draft, patch, save, flag, go, focus, layout }) {
  const { ids, cover } = draft;
  const dragging = useRef();
  const move = (from, to) => {
    if (from == null || from === to || to < 0 || to >= ids.length) return;
    const list = [...ids];
    list.splice(to, 0, ...list.splice(from, 1));
    patch({ ids: list, cover: list[0] });
  };
  return (
    <aside className="library edit">
      <div className="side-title">
        <h2>入选集</h2>
        <span>{pad(ids.length)}</span>
      </div>
      <label>
        影集标题
        <input
          value={draft.title}
          maxLength={22}
          onChange={(e) => patch({ title: e.target.value })}
          placeholder="为影集命名"
        />
      </label>
      {layout}
      <div className="edit-note">拖动排序 · 书签置顶为封面</div>
      <div className="order">
        {ids.map((id, i) => (
          <div
            key={id}
            draggable
            onDragStart={(e) => {
              dragging.current = i;
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", String(i));
            }}
            onDragEnd={() => (dragging.current = null)}
            onDragOver={(e) => {
              if (dragging.current != null) {
                e.preventDefault();
                e.currentTarget.classList.add("over");
              }
            }}
            onDragLeave={(e) => e.currentTarget.classList.remove("over")}
            onDrop={(e) => {
              e.preventDefault();
              e.currentTarget.classList.remove("over");
              move(dragging.current, i);
              dragging.current = null;
            }}
          >
            <GripVertical />
            <button onClick={() => focus(id)} title="定位照片">
              <Pic photo={photos[id]} />
            </button>
            <span>
              <b>{photos[id].title}</b>
              <small>{cover === id ? "封面" : photos[id].id}</small>
            </span>
            <div className="sortpair">
              <button disabled={!i} title="前移" onClick={() => move(i, i - 1)}>
                <ChevronUp />
              </button>
              <button
                disabled={i === ids.length - 1}
                title="后移"
                onClick={() => move(i, i + 1)}
              >
                <ChevronDown />
              </button>
            </div>
            <button
              className="setcover"
              aria-pressed={cover === id}
              title="设为封面"
              onClick={() =>
                patch({ cover: id, ids: [id, ...ids.filter((i) => i !== id)] })
              }
            >
              <Bookmark fill={cover === id ? "currentColor" : "none"} />
            </button>
            <button title="取消入选" onClick={() => flag([id], "")}>
              <X />
            </button>
          </div>
        ))}
      </div>
      <button
        className="primary"
        disabled={!ids.length || !draft.title.trim()}
        onClick={save}
      >
        <BookOpen />
        保存影集
        <ArrowRight />
      </button>
      <button className="back" onClick={() => go("gallery")}>
        <ArrowLeft /> 返回画廊
      </button>
    </aside>
  );
}
function App() {
  const [data, setData] = useState(loadDemo);
  const [dir, changeDir] = useState(0);
  const [scene, setScene] = useState("home");
  const [style, changeStyle] = useState(0);
  const [number, setNumber] = useState(1);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(false);
  const [focusMode, focusScreen] = useState(false);
  const [selection, select] = useState([]);
  const [format, setFormat] = useState(0);
  const [modal, show] = useState(null);
  const [toast, setToast] = useState("");
  const [sessionOnly, limited] = useState(false);
  const [reduced, reduce] = useState(
    () => matchMedia("(prefers-reduced-motion:reduce)").matches,
  );
  const [sceneBefore, previous] = useState("gallery");
  const reading = useRef(null);
  const [bookmark, setBookmark] = useState({});
  const gallery = useRef();
  const undoStack = useRef([[], []]);
  const timer = useRef();
  const { albums, drafts } = data;
  const draft = drafts[dir];
  const edit = scene === "picks";
  const num = edit ? albums.length + 1 : number;
  const album = edit ? draft : albums[number - 1];
  const allPages = pages(album, style === 2);
  const index = Math.max(0, Math.min(page, allPages.length - 1));
  const closed = style === 1 && !open;
  const options = scopes(selection, draft.ids);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(data));
    } catch {
      limited(true);
    }
  }, [data]);
  useLayoutEffect(() => {
    document.documentElement.dataset.reduced = reduced ? "yes" : "no";
  }, [reduced]);
  function say(message) {
    setToast(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(""), 2200);
  }
  const patch = (delta) => {
    if (edit && delta.cover !== undefined && delta.cover !== draft.cover)
      setPage(0);
    setData((old) => ({
      ...old,
      drafts: old.drafts.map((a, i) => (i === dir ? { ...a, ...delta } : a)),
    }));
  };
  function flag(ids, value) {
    if (!ids.length) return;
    if (ids.every((id) => (draft.marks[id] || "") === value)) return;
    const stack = undoStack.current[dir];
    stack.push({ marks: draft.marks, ids: draft.ids, cover: draft.cover });
    if (stack.length > 100) stack.shift();
    patch(flags(draft, ids, value));
    say(
      (value === "pick"
        ? "已入选"
        : value === "reject"
          ? "已淘汰"
          : "已清除标记") +
        "　" +
        ids.length +
        " 张",
    );
  }
  function undo() {
    const before = undoStack.current[dir].pop();
    if (before) {
      patch(before);
      say("已撤销上一次标记");
    } else say("没有可撤销的标记");
  }
  function go(target) {
    if (target === scene) return;
    reading.current = null;
    show(null);
    focusScreen(false);
    if (target === "picks") previous(scene);
    setBookmark((old) => ({ ...old, [scene]: { page: index, open } }));
    setPage(bookmark[target]?.page ?? 0);
    setOpen(bookmark[target]?.open ?? false);
    setScene(target);
  }
  function choose(i) {
    reading.current = null;
    setNumber(i + 1);
    setPage(0);
    setOpen(false);
  }
  function save() {
    if (!draft.ids.length || !draft.title.trim()) return;
    setData({ ...data, albums: [...albums, snapshot(draft)] });
    go("home");
    choose(albums.length);
    say("影集已保存　/　" + draft.ids.length + " 张");
  }
  function setStyle(n) {
    if (n === style) return;
    const current = allPages[index] || [];
    const lead = current.includes(reading.current)
      ? reading.current
      : current[0];
    reading.current = lead;
    const pos = pages(album, n === 2).findIndex((row) => row.includes(lead));
    setPage(Math.max(pos, 0));
    changeStyle(n);
    setOpen(false);
  }
  const turn = (delta) => {
    reading.current = null;
    if (closed) {
      setOpen(true);
      return;
    }
    setPage(Math.max(0, Math.min(index + delta, allPages.length - 1)));
  };
  function folder(i) {
    changeDir(i);
    select([]);
    setBookmark({});
    setPage(0);
    setOpen(false);
  }
  function layout(count) {
    const shown =
      album.layout <= album.ids.length
        ? album.layout
        : album.ids.length >= 2
          ? 2
          : 1;
    const update = () =>
      edit
        ? patch({ layout: count })
        : setData({
            ...data,
            albums: albums.map((a, i) =>
              i === number - 1 ? { ...a, layout: count } : a,
            ),
          });
    return (
      <button
        key={count}
        disabled={count > album.ids.length}
        aria-pressed={shown === count}
        onClick={update}
      >
        {count === 1 ? "单图" : count === 2 ? "双图" : "四图"}
      </button>
    );
  }
  useEffect(() => {
    const keys = (e) => {
      if (e.key === "Escape") {
        if (modal) show(null);
        else if (focusMode) focusScreen(false);
        else if (scene === "gallery") gallery.current?.escape();
        else if (style === 1 && open) setOpen(false);
        else if (edit) go(sceneBefore);
        return;
      }
      if (modal || e.target.matches("input,textarea,select") || e.isComposing)
        return;
      if (e.key === "Enter" && e.target.closest("button")) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === "z") {
        e.preventDefault();
        undo();
        return;
      }
      if (isGrid && (e.ctrlKey || e.metaKey) && k === "e") {
        e.preventDefault();
        if (options[0].ids.length) show(options[0]);
        return;
      }
      if (k === "?") {
        show("help");
        return;
      }
      if (k === "g") {
        if (isGrid) gallery.current?.grid();
        else go("gallery");
        return;
      }
      if (scene === "gallery") {
        gallery.current?.key(e);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (["1", "2", "3"].includes(k)) {
        setStyle(+k - 1);
        return;
      }
      if (k === "arrowright" || k === "arrowleft") {
        e.preventDefault();
        turn(k === "arrowright" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  const cycle = (d) => choose((number - 1 + d + albums.length) % albums.length);
  const isGrid = scene === "gallery";
  const settings = (
    <>
      <button
        className="icon"
        aria-pressed={reduced}
        onClick={() => {
          reduce(!reduced);
          say(reduced ? "已开启动画" : "已减少动画");
        }}
        title="减少动画"
      >
        <Activity />
      </button>
      <button
        className="icon"
        title="快捷键与说明"
        onClick={() => show("help")}
      >
        <CircleHelp />
      </button>
    </>
  );
  return (
    <main
      className={
        (isGrid ? "gridscene" : "albumscene") + (focusMode ? " fullscreen" : "")
      }
    >
      <header className="mast">
        <button className="logo" title="回到首页" onClick={() => go("home")}>
          <Bird size={33} />
          <span>
            Koma<em>.</em>
          </span>
        </button>
        {isGrid ? (
          <label className="folder">
            <FolderOpen />
            <select
              aria-label="样片目录"
              value={dir}
              onChange={(e) => folder(+e.target.value)}
            >
              {dirs.map((d, i) => (
                <option value={i} key={i}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="brand-note">拾帧</div>
        )}
        <nav>
          {[
            ["home", "我的影集", BookOpen],
            ["gallery", "画廊", Grid2X2],
            ["picks", "入选集", Bird],
          ].map(([id, label, Icon]) => (
            <button
              key={id}
              aria-current={scene === id ? "page" : undefined}
              onClick={() => go(id)}
            >
              <Icon />
              {label}
              {id === "picks" && <b>{pad(draft.ids.length)}</b>}
            </button>
          ))}
        </nav>
        <div className="utilities">
          {isGrid && (
            <div className="exports">
              <button
                disabled={!options[0].ids.length}
                className="primary"
                onClick={() => show(options[0])}
              >
                <Download />
                {options[0].label}
              </button>
              {options[1] && (
                <button
                  className="more"
                  title={options[1].label}
                  onClick={() => show("ranges")}
                >
                  <ChevronDown />
                </button>
              )}
            </div>
          )}
          {settings}
        </div>
      </header>
      <div className="gridmount" hidden={!isGrid}>
        <Gallery
          key={dir}
          {...{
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
            modal,
          }}
          active={isGrid}
          controls={gallery}
          exportIds={(ids) =>
            show({
              ids,
              scope: "选中",
              label: "导出选中 " + ids.length + " 张",
            })
          }
        />
      </div>
      {!isGrid && (
        <>
          <div className={"desk " + (style === 2 ? "white" : "")}>
            {edit ? (
              <Editor
                {...{ draft, patch, save, flag, go }}
                focus={(id) => {
                  setPage(allPages.findIndex((p) => p.includes(id)));
                  setOpen(true);
                }}
                layout={
                  style === 1 && (
                    <div className="layoutChoice">
                      封面 {[1, 2, 4].map(layout)}
                    </div>
                  )
                }
              />
            ) : (
              <AlbumList {...{ albums, num, choose, go }} />
            )}
            <div className="stage">
              <Book
                key={scene + num + "-" + style}
                {...{
                  album,
                  albums,
                  num,
                  photos,
                  style,
                  page: index,
                  turn,
                  open,
                  setOpen,
                  cycle,
                  edit,
                }}
                emptyAction={() => go("gallery")}
              />
              {style === 1 && album.ids.length > 0 && (
                <div className="binding-actions">
                  {!edit && closed && (
                    <div className="layoutChoice">
                      封面 {[1, 2, 4].map(layout)}
                    </div>
                  )}
                  <button onClick={() => setOpen(!open)}>
                    <BookOpen />
                    {closed ? "翻开相簿" : "合上相簿"}
                  </button>
                  {!edit && closed && (
                    <>
                      <button title="上一本" onClick={() => cycle(-1)}>
                        <ChevronLeft />
                      </button>
                      <button title="下一本" onClick={() => cycle(1)}>
                        <ChevronRight />
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
          <footer className="bar bookbar">
            <div className="styleOptions">
              <span>装帧</span>
              {["摊开摄影集", "精装收藏", "摄影年鉴"].map((s, i) => (
                <button
                  key={i}
                  aria-pressed={style === i}
                  onClick={() => setStyle(i)}
                  title={"数字键 " + (i + 1)}
                >
                  <i>{"ABC"[i]}</i>
                  {s}
                </button>
              ))}
            </div>
            <div className="navigation">
              <button
                title="上一跨页"
                disabled={!index || closed}
                onClick={() => turn(-1)}
              >
                <ArrowLeft />
              </button>
              <span>
                {closed || !album.ids.length ? "00" : pad(index + 1)}{" "}
                <small>/　{pad(allPages.length)}</small>
              </span>
              <button
                title="下一跨页"
                disabled={
                  !album.ids.length ||
                  (!closed && index === allPages.length - 1)
                }
                onClick={() => turn(1)}
              >
                <ArrowRight />
              </button>
            </div>
            <button
              className="icon"
              title="专注阅读"
              onClick={() => focusScreen(!focusMode)}
            >
              {focusMode ? <Minimize2 /> : <Maximize2 />}
            </button>
          </footer>
        </>
      )}
      {modal && (
        <Panel
          title={
            modal === "help"
              ? "使用预览"
              : modal === "ranges"
                ? "选择导出范围"
                : modal.label
          }
          close={() => show(null)}
        >
          {modal === "help" ? (
            <div className="help">
              <p>独立预览　/　12 张湘南样片 · 模拟拍摄数据</p>
              <p>
                <b>1　2　3</b>
                　在影集与入选集切换装帧。左右键翻页，精装封面可左右拖动换册。
              </p>
              <p>
                <b>G　画廊</b>　单击选中，双击检阅。Ctrl 或 Shift
                多选，空白处框选。拖动照片到模拟接收区。
              </p>
              <p>
                <b>P　入选　 X　淘汰　 U　清除</b>　Ctrl+Z
                撤销。点击实心飞燕取消入选。入选集可拖动排序，保存后的成员独立保留。
              </p>
              <p>
                切换目录可体验跨月与单月视图。预览只在本浏览器保存样片状态，导出与拖出均为模拟。
              </p>
              <button className="primary" onClick={() => show(null)}>
                知道了
              </button>
            </div>
          ) : modal === "ranges" ? (
            <div className="ranges">
              {options.map((o) => (
                <button
                  key={o.scope}
                  disabled={!o.ids.length}
                  onClick={() => show(o)}
                >
                  {o.label}
                  <ArrowRight />
                </button>
              ))}
            </div>
          ) : (
            <div className="manifest">
              <p>
                模拟导出　·　{formats[format]}　/　
                {files(modal.ids, format).length} 个文件
              </p>
              <pre>{files(modal.ids, format).join("\n")}</pre>
              <button
                className="primary"
                onClick={() => {
                  show(null);
                  say("已模拟导出 " + modal.ids.length + " 张");
                }}
              >
                模拟导出
              </button>
            </div>
          )}
        </Panel>
      )}
      {toast && (
        <div role="status" className="toast">
          {toast}
        </div>
      )}
      {sessionOnly && (
        <span className="warning">
          浏览器禁用了存储，本次预览仅在当前页面有效
        </span>
      )}
    </main>
  );
}
// Read orientation from the embedded photos before deciding the layout.
Promise.all(
  photos.map(async (p) => {
    const img = new Image();
    img.src = IMAGES[p.i];
    await img.decode();
    p.portrait = img.naturalHeight > img.naturalWidth;
  }),
).then(() => createRoot(document.getElementById("root")).render(<App />));
