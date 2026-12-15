import { useCallback, useMemo, useState } from "react";
import { useI18n } from "../i18n/useI18n";
import { mediaUrl, type MediaAsset } from "../types/media";

const PAGE_SIZE = 60;

export function StudioPhotoPicker({
  photos,
  activeId,
  onSelect,
}: {
  photos: MediaAsset[];
  activeId?: string;
  onSelect: (id: string) => void;
}) {
  const { l } = useI18n();
  const [query, setQuery] = useState("");
  const [pageIndex, setPageIndex] = useState(() =>
    Math.floor(
      Math.max(
        0,
        photos.findIndex((a) => a.id === activeId),
      ) / PAGE_SIZE,
    ),
  );
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? photos.filter((a) => a.stem.toLowerCase().includes(needle)) : photos;
  }, [query, photos]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(pageIndex, pages - 1);
  const reveal = useCallback((el: HTMLButtonElement | null) => {
    el?.scrollIntoView({ block: "nearest" });
  }, []);

  return (
    <div className="absolute left-0 top-full mt-2 w-80 bg-[var(--pv-panel)] border border-white/[0.12] p-2 z-50">
      <div className="flex items-center gap-2 mb-2 text-xs">
        <input
          type="search"
          placeholder={l("搜索文件名", "Search filename")}
          aria-label={l("搜索文件名", "Search filename")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPageIndex(0);
          }}
          className="min-w-0 flex-1 rounded bg-white/10 px-2 py-1.5"
        />
        <button
          disabled={!page}
          className="disabled:opacity-30"
          onClick={() => setPageIndex(page - 1)}
        >
          {l("上一页", "Prev")}
        </button>
        <span>
          {page + 1}/{pages}
        </span>
        <button
          disabled={page + 1 >= pages}
          className="disabled:opacity-30"
          onClick={() => setPageIndex(page + 1)}
        >
          {l("下一页", "Next")}
        </button>
      </div>
      {!filtered.length && (
        <p className="p-3 text-center text-xs">{l("没有匹配的照片", "No matching photos")}</p>
      )}
      <div key={page +":" + query} className="grid grid-cols-4 gap-1.5 max-h-72 overflow-y-auto">
        {filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((asset) => (
          <button
            key={asset.id}
            type="button"
            title={asset.stem}
            aria-current={asset.id === activeId}
            ref={asset.id === activeId && !query ? reveal : undefined}
            className="aspect-square overflow-hidden border border-white/10 hover:border-white/40 aria-[current=true]:border-amber-400"
            onClick={() => onSelect(asset.id)}
          >
            <img
              src={mediaUrl("thumb", asset.id)}
              alt={asset.stem}
              className="w-full h-full object-cover"
              loading="lazy"
            />
          </button>
        ))}
      </div>
    </div>
  );
}
