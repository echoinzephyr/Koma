import React, { useEffect, useMemo, useState } from "react";
import { BookOpen, BookPlus, Check, Loader2, Plus, X } from "lucide-react";
import { usePhotoStore } from "../store/usePhotoStore";
import { albumCoverUrl } from "../types/media";

export const AlbumPickerModal: React.FC = () => {
  const store = usePhotoStore();
  const en = store.settings.uiLanguage === "en";

  const pickedIds = useMemo(
    () => store.assets.filter((a) => a.flag === "picked").map((a) => a.id),
    [store.assets],
  );

  const [scope, setScope] = useState<"selected" | "picked">("selected");
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [busy, setBusy] = useState(false);

  const defaultTitle = useMemo(() => {
    if (store.rootPath && !store.rootPath.startsWith("album://")) {
      const seg = store.rootPath.split(/[\\/]/).filter(Boolean).pop();
      if (seg && !/^[A-Z]:$/i.test(seg)) return seg;
    }
    const firstDate = store.dateBuckets[0]?.date;
    return firstDate || `${new Date().getFullYear()} 影集`;
  }, [store.rootPath, store.dateBuckets]);

  useEffect(() => {
    if (!store.albumPickerOpen) return;
    setScope(
      store.albumPickerAssetIds.length > 0
        ? "selected"
        : pickedIds.length > 0
          ? "picked"
          : "selected",
    );
    setTitle(defaultTitle);
    setSubtitle(store.dateBuckets[0]?.date?.slice(0, 7) || String(new Date().getFullYear()));
    setBusy(false);
  }, [store.albumPickerOpen, defaultTitle]);

  useEffect(() => {
    if (!store.albumPickerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        store.closeAlbumPicker();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [store.albumPickerOpen]);

  if (!store.albumPickerOpen) return null;

  const targetIds =
    scope === "picked" ? pickedIds : store.albumPickerAssetIds;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = title.trim();
    if (!clean) {
      store.pushToast(en ? "Enter an album title" : "请输入影集名称", "warn");
      return;
    }
    if (targetIds.length === 0) {
      store.pushToast(en ? "No photos selected" : "请先选择要编入的照片", "warn");
      return;
    }
    setBusy(true);
    try {
      const created = await store.createAlbumFromAssets(clean, subtitle.trim(), targetIds);
      if (created) {
        store.closeAlbumPicker();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddToExisting = async (albumId: string) => {
    if (targetIds.length === 0) {
      store.pushToast(en ? "No photos selected" : "请先选择要编入的照片", "warn");
      return;
    }
    setBusy(true);
    try {
      await store.addAssetsToAlbum(albumId, targetIds);
      store.closeAlbumPicker();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      onClick={() => !busy && store.closeAlbumPicker()}
      className="pv-backdrop-in fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={en ? "Add to album" : "编入影集"}
        onClick={(e) => e.stopPropagation()}
        className="pv-modal-in w-full max-w-md bg-[var(--pv-panel)] border border-white/[0.12] flex flex-col max-h-[85vh] overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BookPlus className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              {en ? "Add to Album" : "编入虚拟影集"}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => store.closeAlbumPicker()}
            className="p-1 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto text-xs">
          {/* Scope switch */}
          {store.assets.length > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-400">
                {en ? "Photos to add" : "编入范围"}
              </span>
              <div className="inline-flex border border-white/[0.1] bg-[var(--pv-input)]">
                <button
                  type="button"
                  onClick={() => setScope("selected")}
                  className={`px-2.5 py-1 text-[11px] transition ${
                    scope === "selected"
                      ? "bg-amber-500 text-[var(--pv-accent-fg)] font-semibold"
                      : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {en ? "Selected" : "当前选中"} ({store.albumPickerAssetIds.length})
                </button>
                {pickedIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setScope("picked")}
                    className={`px-2.5 py-1 text-[11px] border-l border-white/[0.1] transition ${
                      scope === "picked"
                        ? "bg-amber-500 text-[var(--pv-accent-fg)] font-semibold"
                        : "text-zinc-400 hover:text-zinc-100"
                    }`}
                  >
                    {en ? "All Picked" : "全部入选"} ({pickedIds.length})
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Create new album */}
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-2.5 pb-3 border-b border-white/[0.08]">
            <div className="text-[11px] font-semibold text-zinc-300">
              {en ? "Create new album" : "新建影集"}
            </div>
            <div className="grid grid-cols-1 gap-2">
              <input
                type="text"
                value={title}
                disabled={busy}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder={en ? "Album title" : "影集名称（如 湘南海岸）"}
                className="w-full px-3 py-2 bg-[var(--pv-input)] border border-white/[0.1] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/70"
                autoFocus
              />
              <input
                type="text"
                value={subtitle}
                disabled={busy}
                onChange={(e) => setSubtitle(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder={en ? "Subtitle / Date (optional)" : "副标题或日期（选填，如 2026-12）"}
                className="w-full px-3 py-1.5 bg-[var(--pv-input)] border border-white/[0.1] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/70"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !title.trim() || targetIds.length === 0}
              className="w-full py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-[var(--pv-accent-fg)] font-semibold flex items-center justify-center gap-1.5 transition"
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              {en
                ? `Create & add ${targetIds.length} photo(s)`
                : `新建并编入 ${targetIds.length} 张（不复制原片）`}
            </button>
          </form>

          {/* Existing albums */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-300">
              <span>{en ? "Add to existing album" : "加入已有影集"}</span>
              <span className="text-zinc-500 font-normal tabular-nums">
                {store.albums.length} {en ? "albums" : "本"}
              </span>
            </div>

            {store.albums.length === 0 ? (
              <div className="py-4 text-center text-zinc-500 border border-dashed border-white/[0.08]">
                {en ? "No albums yet" : "还没有已创建的影集"}
              </div>
            ) : (
              <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
                {store.albums.map((alb) => (
                  <button
                    key={alb.id}
                    type="button"
                    disabled={busy || targetIds.length === 0}
                    onClick={() => void handleAddToExisting(alb.id)}
                    className="w-full flex items-center gap-3 p-2 bg-[var(--pv-input)] hover:bg-white/[0.08] border border-white/[0.07] text-left transition disabled:opacity-45"
                  >
                    <div className="w-9 h-11 shrink-0 bg-black/40 border border-white/[0.08] overflow-hidden flex items-center justify-center">
                      {alb.hasCover ? (
                        <img
                          src={albumCoverUrl(alb.id, alb.updatedAt)}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <BookOpen className="w-3.5 h-3.5 text-zinc-500" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold text-zinc-100 truncate">
                        {alb.title}
                      </div>
                      <div className="text-[10.5px] text-zinc-400 flex items-center gap-2 mt-0.5 tabular-nums">
                        <span className="font-mono">{alb.serialCode}</span>
                        <span>{alb.itemCount} {en ? "frames" : "张"}</span>
                        {alb.subtitle && (
                          <span className="truncate">{alb.subtitle}</span>
                        )}
                      </div>
                    </div>
                    <Check className="w-3.5 h-3.5 text-amber-400 shrink-0 opacity-70" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
