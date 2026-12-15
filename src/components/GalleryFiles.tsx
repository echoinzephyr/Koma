import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Files,
  Folder,
  FolderSearch,
  List,
  X,
} from "lucide-react";
import { revealInExplorer } from "../lib/api";
import { fileIndex, fileName, sourcePaths } from "../lib/galleryFiles";
import { usePhotoStore } from "../store/usePhotoStore";
import type { MediaAsset } from "../types/media";
import { FileHashCheck } from "./FileHashCheck";
import { useI18n } from "../i18n/useI18n";
import "./galleryFiles.css";

interface Props {
  visible: MediaAsset[];
  asset?: MediaAsset;
  selection: MediaAsset[];
  close: () => void;
}

export function GalleryFiles({ open, ...props }: Props & { open: boolean }) {
  const rail = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(open);
  useLayoutEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    // A reversed transition cancels its predecessor. Only unmount after the
    // current close has really finished, including reduced-motion rendering.
    const animations = rail.current?.getAnimations() ?? [];
    if (!animations.length) {
      setMounted(false);
      return;
    }
    let cancelled = false;
    void Promise.allSettled(animations.map((a) => a.finished)).then(() => {
      if (!cancelled) setMounted(false);
    });
    return () => {
      cancelled = true;
    };
  }, [open, mounted]);
  return (
    <div
      className="gallery-file-rail"
      ref={rail}
      data-open={open}
      inert={!open}
    >
      {(open || mounted) && <FilePanel {...props} />}
    </div>
  );
}

function FilePanel({ visible, asset: active, selection, close }: Props) {
  const multi = selection.length > 1;
  const [focused, setFocused] = useState<string>();
  const asset = multi
    ? (selection.find((a) => a.id === (focused ?? active?.id)) ?? selection[0])
    : active;
  const position = asset ? selection.indexOf(asset) : -1;
  const scope = multi ? selection : visible;

  const { isEn: en, l } = useI18n();
  const select = usePhotoStore((s) => s.selectAsset);
  const selected = usePhotoStore((s) => s.selectedIds);
  useLayoutEffect(() => {
    setFocused(undefined);
  }, [selected]);
  const toast = usePhotoStore((s) => s.pushToast);
  const root = usePhotoStore((s) => s.rootPath);
  const scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [asset?.id]);
  function folderLabel(folder: string) {
    if (!root) return folder;
    const clean = root.replace(/[\\/]+$/, "");
    const prefix = clean.toLowerCase();
    if (folder.toLowerCase() === prefix) return fileName(clean) || root;
    if (
      folder.slice(0, clean.length).toLowerCase() === prefix &&
      /[\\/]/.test(folder.charAt(clean.length))
    )
      return folder.slice(clean.length + 1) || root;
    return folder;
  }
  const [cursor, setCursor] = useState(0);
  const { paths, folders, conflicts } = useMemo(
    () => fileIndex(scope),
    [scope],
  );
  const names = useMemo(() => Array.from(conflicts.keys()), [conflicts]);
  const current = Math.min(cursor, names.length - 1);
  const matching = conflicts.get(names[current]);
  const list = useMemo(() => {
    return selection.length === 1 ? new Set(sourcePaths(selection[0])) : paths;
  }, [paths, selection]);
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast(en ? "Paths copied" : "已复制文件路径", "success");
    } catch (error) {
      toast(String(error), "error");
    }
  };
  const locate = en ? "Show in Explorer" : "在资源管理器中定位";
  return (
    <aside
      id="gallery-files"
      className="gallery-files"
      aria-label={en ? "File audit" : "文件核对"}
    >
      <header>
        <Files size={17} />
        <b>{en ? "File audit" : "文件核对"}</b>
        <button onClick={close} title={en ? "Close (B)" : "关闭文件核对 (B)"}>
          <X size={16} />
        </button>
      </header>
      {multi && (
        <div className="audit-selection">
          <b>
            {l(`已选文件　${position + 1} / ${selection.length}`, `Selection ${position + 1} / ${selection.length}`)}
          </b>
          <button
            title={en ? "Previous selected file" : "上一个选中项"}
            disabled={position <= 0}
            onClick={() => setFocused(selection[position - 1].id)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            title={en ? "Next selected file" : "下一个选中项"}
            disabled={position >= selection.length - 1}
            onClick={() => setFocused(selection[position + 1].id)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}
      <div className="audit-scroll" ref={scroll}>
        {asset ? (
          <>
            <section>
              <h3>
                {en ? "Source files" : "源文件"}
                <small>{asset.stem}</small>
              </h3>
              <div className="audit-path" title={asset.folder}>
                {folderLabel(asset.folder)}
              </div>
              {sourcePaths(asset).map((path) => (
                <div className="audit-file" key={path}>
                  <span title={path}>{fileName(path)}</span>
                  <button
                    title={en ? "Copy path" : "复制完整路径"}
                    onClick={() => void copy(path)}
                  >
                    <Copy size={14} />
                  </button>
                  <button
                    title={locate}
                    onClick={() =>
                      void revealInExplorer(path).catch((err) =>
                        toast(String(err), "error"),
                      )
                    }
                  >
                    <FolderSearch size={15} />
                  </button>
                </div>
              ))}
            </section>
            <FileHashCheck asset={asset} />
          </>
        ) : (
          <section>
            <h3>
              {en ? "Source folders" : "源目录"}
              <small>{folders.size}</small>
            </h3>
            <div className="audit-folders">
              {Array.from(folders, ([path, first]) => (
                <button
                  className="audit-jump"
                  key={path}
                  title={path}
                  onClick={() => select(first.id)}
                >
                  <Folder size={15} />
                  <span>{folderLabel(path)}</span>
                  <ArrowUpRight size={14} />
                </button>
              ))}
            </div>
            <p>
              {!visible.length
                ? en
                  ? "No files in this view"
                  : "当前筛选下没有文件"
                : en
                  ? "Choose a folder to inspect its first shot, or click a photo to verify its files."
                  : "点目录定位首张照片，或直接选片校验文件哈希。"}
            </p>
          </section>
        )}
        <section className="audit-conflicts">
          <h3>
            {en ? "Name conflicts" : "同名检查"}
            {matching && (
              <div>
                <button
                  title={en ? "Previous group" : "上一组同名文件"}
                  disabled={current === 0}
                  onClick={() => setCursor(current - 1)}
                >
                  <ChevronLeft size={14} />
                </button>
                <small>
                  {current + 1} / {names.length}
                </small>
                <button
                  title={en ? "Next group" : "下一组同名文件"}
                  disabled={current === names.length - 1}
                  onClick={() => setCursor(current + 1)}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
          </h3>
          {matching ? (
            <>
              <div className="audit-name">
                {sourcePaths(matching[0])
                  .map(fileName)
                  .find((name) => name.toLowerCase() === names[current])}
              </div>
              <div className="audit-folders">
                {matching.map((a) => (
                  <button
                    className="audit-jump"
                    key={a.id}
                    title={a.folder}
                    aria-current={a.id === asset?.id}
                    onClick={() => (multi ? setFocused(a.id) : select(a.id))}
                  >
                    <Folder size={15} />
                    <span>{folderLabel(a.folder)}</span>
                    <ArrowUpRight size={14} />
                  </button>
                ))}
              </div>
              <p>
                {en
                  ? "Check the hashes before merging these folders."
                  : "合并目录前，请核对这些文件的哈希值。"}
              </p>
            </>
          ) : (
            <p>
              {paths.size > 0 && <Check size={15} />}
              {paths.size
                ? en
                  ? multi
                    ? "No name conflicts in selection"
                    : "No repeated filenames in this view"
                  : multi
                    ? "选区内没有同名文件"
                    : "当前筛选范围内没有同名文件"
                : en
                  ? "No files to check"
                  : "暂无可检查的文件"}
            </p>
          )}
        </section>
      </div>
      <footer>
        <div>
          {selected.length
            ? en
              ? "Selected files"
              : "选中项的路径清单"
            : en
              ? "Files in view"
              : "当前筛选的路径清单"}
          <small>
            {list.size} {en ? (list.size === 1 ? "file" : "files") : "个文件"}
          </small>
        </div>
        <button
          disabled={!list.size}
          onClick={() => void copy(Array.from(list).join("\r\n"))}
        >
          <List size={15} />
          {en ? "Copy path list" : "复制路径清单"}
        </button>
      </footer>
    </aside>
  );
}
