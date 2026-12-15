import { useShallow } from "zustand/react/shallow";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  CheckSquare,
  Copy,
  ChevronDown,
  Grid3X3,
  Layers,
  Minus,
  Plus,
  X,
  SlidersHorizontal,
  Star,
} from "lucide-react";
import { assetCounts, usePhotoStore } from "../store/usePhotoStore";
import type { FlagFilter, FormatFilter, SortMode } from "../types/media";
import { PickMark } from "./Archive";
import { DateCalendarPopover } from "./DateCalendarPopover";
import { useI18n } from "../i18n/useI18n";

const SORT_OPTIONS: {
  id: SortMode;
  shortZh: string;
  shortEn: string;
  labelZh: string;
  labelEn: string;
  desc: boolean;
}[] = [
  {
    id: "timeDesc",
    shortZh: "时间",
    shortEn: "Date",
    labelZh: "拍摄时间（最新在前）",
    labelEn: "Capture Time (Newest First)",
    desc: true,
  },
  {
    id: "timeAsc",
    shortZh: "时间",
    shortEn: "Date",
    labelZh: "拍摄时间（最早在前）",
    labelEn: "Capture Time (Oldest First)",
    desc: false,
  },
  {
    id: "nameDesc",
    shortZh: "文件名",
    shortEn: "Name",
    labelZh: "文件名（Z → A）",
    labelEn: "Filename (Z → A)",
    desc: true,
  },
  {
    id: "nameAsc",
    shortZh: "文件名",
    shortEn: "Name",
    labelZh: "文件名（A → Z）",
    labelEn: "Filename (A → Z)",
    desc: false,
  },
  {
    id: "ratingDesc",
    shortZh: "星级",
    shortEn: "Rating",
    labelZh: "星级（高 → 低）",
    labelEn: "Rating (High → Low)",
    desc: true,
  },
  {
    id: "sizeDesc",
    shortZh: "体积",
    shortEn: "Size",
    labelZh: "文件大小（大 → 小）",
    labelEn: "File Size (Largest First)",
    desc: true,
  },
  {
    id: "sizeAsc",
    shortZh: "体积",
    shortEn: "Size",
    labelZh: "文件大小（小 → 大）",
    labelEn: "File Size (Smallest First)",
    desc: false,
  },
];

function flipSortDirection(mode: SortMode): SortMode {
  switch (mode) {
    case "timeDesc":
      return "timeAsc";
    case "timeAsc":
      return "timeDesc";
    case "nameDesc":
      return "nameAsc";
    case "nameAsc":
      return "nameDesc";
    case "sizeDesc":
      return "sizeAsc";
    case "sizeAsc":
      return "sizeDesc";
    case "ratingDesc":
      return "timeDesc";
  }
}

export const FilterStrip: React.FC = () => {
  const { isEn, l } = useI18n();
  const store = usePhotoStore(
    useShallow((s) => ({
      assets: s.assets,
      burstStacking: s.burstStacking,
      dateBuckets: s.dateBuckets,
      colorLabelFilter: s.colorLabelFilter,
      editedOnly: s.editedOnly,
      flagFilter: s.flagFilter,
      formatFilter: s.formatFilter,
      gridCols: s.gridCols,
      lensFilter: s.lensFilter,
      minRating: s.minRating,
      multiSelectMode: s.multiSelectMode,
      resetFilters: s.resetFilters,
      scanStats: s.scanStats,
      searchQuery: s.searchQuery,
      selectedDate: s.selectedDate,
      setEditedOnly: s.setEditedOnly,
      setFlagFilter: s.setFlagFilter,
      setFormatFilter: s.setFormatFilter,
      setGridCols: s.setGridCols,
      setLensFilter: s.setLensFilter,
      setMinRating: s.setMinRating,
      setMultiSelectMode: s.setMultiSelectMode,
      setSelectedDate: s.setSelectedDate,
      setSortMode: s.setSortMode,
      setTransferFormat: s.setTransferFormat,
      settings: s.settings,
      sortMode: s.sortMode,
      toggleBurstStacking: s.toggleBurstStacking,
      transferFormat: s.transferFormat,
      updateSettings: s.updateSettings,
      viewMode: s.viewMode,
    })),
  );
  const { pickedCount, rejectedCount } = assetCounts(store.assets);
  const { lenses, editedCount } = useMemo(() => {
    const counts = new Map<string, number>();
    let edited = 0;
    for (const a of store.assets) {
      if (a.exif.lensModel) {
        counts.set(a.exif.lensModel, (counts.get(a.exif.lensModel) ?? 0) + 1);
      }
      if (a.editRecipe) edited += 1;
    }
    const list = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
    return { lenses: list, editedCount: edited };
  }, [store.assets]);
  type Panel = "filter" | "date" | "sort" | "layout";
  const [panel, setPanel] = useState<Panel | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const popup = useRef<HTMLDivElement | null>(null);
  const visible = store.viewMode === "grid" && store.assets.length > 0;
  useEffect(() => {
    if (!visible) setPanel(null);
    if (!panel || !visible) return;
    const closeOutside = (event: Event) => {
      const node = event.target as Node;
      if (!popup.current?.contains(node) && !trigger.current?.contains(node))
        setPanel(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setPanel(null);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
      document.removeEventListener("keydown", escape);
    };
  }, [panel, visible]);
  const control = (name: Panel) => ({
    "aria-expanded": panel === name,
    "aria-controls": panel === name ? "oa-tools-panel" : undefined,
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
      trigger.current = e.currentTarget;
      setPanel(panel === name ? null : name);
    },
  });
  const popover = (name: Panel, label: string, body: React.ReactNode) => (
    <div
      ref={popup}
      id="oa-tools-panel"
      role="group"
      aria-label={label}
      className={"oa-menu pv-popover-in oa-menu-" + name}
    >
      {body}
    </div>
  );

  if (!visible) return null;

  const pairedCount = store.scanStats?.pairedCount ?? 0;
  const videoCount = store.scanStats?.videoCount ?? 0;

  const isTimeSort =
    store.sortMode === "timeDesc" || store.sortMode === "timeAsc";

  const formatChips: {
    id: FormatFilter;
    label: string;
    count?: number;
  }[] = [
    { id: "all", label: l("全部", "All") },
    ...(pairedCount > 0 || store.formatFilter === "paired"
      ? [{ id: "paired" as const, label: "RAW+JPG", count: pairedCount }]
      : []),
    { id: "raw", label: "RAW" },
    { id: "jpg", label: "JPG" },
    ...(videoCount > 0 || store.formatFilter === "video"
      ? [{ id: "video" as const, label: l("视频", "Video"), count: videoCount }]
      : []),
  ];

  const flagChips: {
    id: FlagFilter;
    label: string;
    count?: number;
  }[] = [
    { id: "all", label: l("全部", "All") },
    { id: "picked", label: l("入选", "Picked"), count: pickedCount },
    { id: "unflagged", label: l("待选", "Unflagged") },
    { id: "hideRejected", label: l("隐藏淘汰", "Hide Rejected") },
    ...(rejectedCount > 0 || store.flagFilter === "rejected"
      ? [
          {
            id: "rejected" as const,
            label: l("淘汰", "Rejected"),
            count: rejectedCount,
          },
        ]
      : []),
  ];

  const currentSort =
    SORT_OPTIONS.find((o) => o.id === store.sortMode) ?? SORT_OPTIONS[0];

  const conditions = [
    store.formatFilter !== "all" &&
      formatChips.find((c) => c.id === store.formatFilter)?.label,
    !["picked", "all"].includes(store.flagFilter) &&
      flagChips.find((c) => c.id === store.flagFilter)?.label,
    store.minRating > 0 && l("≥ " + store.minRating + " 星", "≥ " + store.minRating + "★"),
    store.lensFilter,
    store.editedOnly && l("已调色", "Edited"),
    store.colorLabelFilter !== "all" && l("色标", "Color"),
    store.searchQuery.trim() && l("搜索", "Search"),
  ].filter(Boolean);
  const filtered = conditions.length > 0;
  const picked = store.flagFilter === "picked";
  const contain = store.settings.thumbFit === "contain";
  const dateLabel = store.selectedDate ?? l("日期", "Date");
  return (
    <div className="oa-filters" role="group" aria-label={l("画廊工具", "Gallery tools")}>
      <div className="oa-tools">
        <div className="oa-anchor">
          <button
            {...control("filter")}
            className="oa-tool"
            data-active={filtered}
            title={conditions.join(" / ") || l("按格式、标记、星级或镜头筛选", "Filter by format, flag, rating, or lens")}
          >
            <SlidersHorizontal size={15} />
            {l("筛选", "Filter")}
            {filtered && <b>{conditions.length}</b>}
            <ChevronDown size={12} />
          </button>
          {panel === "filter" &&
            popover(
              "filter",
              l("筛选照片", "Filter photos"),
              <>
                <header>
                  <strong>{l("筛选照片", "Filter Photos")}</strong>
                  <button onClick={store.resetFilters}>{l("重置全部", "Reset All")}</button>
                </header>
                <fieldset>
                  <legend>{l("文件格式", "Format")}</legend>
                  <div className="oa-choices">
                    {formatChips.map((c) => (
                      <button
                        key={c.id}
                        aria-pressed={store.formatFilter === c.id}
                        onClick={() => store.setFormatFilter(c.id)}
                      >
                        {c.label}
                        {c.count !== undefined && <small>{c.count}</small>}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <fieldset>
                  <legend>{l("选片标记", "Flag")}</legend>
                  <div className="oa-choices">
                    {flagChips.map((c) => (
                      <button
                        key={c.id}
                        aria-pressed={store.flagFilter === c.id}
                        onClick={() => store.setFlagFilter(c.id)}
                      >
                        {c.label}
                        {!!c.count && <small>{c.count}</small>}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <fieldset>
                  <legend>{l("最低星级", "Minimum Rating")}</legend>
                  <div className="oa-stars">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        title={l("筛选 ≥ " + star + " 星", "Filter ≥ " + star + (star === 1 ? " star" : " stars"))}
                        aria-label={l(star + " 星及以上", star + (star === 1 ? " star and up" : " stars and up"))}
                        aria-pressed={star === store.minRating}
                        onClick={() =>
                          store.setMinRating(
                            store.minRating === star ? 0 : star,
                          )
                        }
                      >
                        <Star
                          size={17}
                          fill={
                            star <= store.minRating ? "currentColor" : "none"
                          }
                        />
                      </button>
                    ))}
                    <span>
                      {store.minRating
                        ? l(
                            store.minRating + " 星及以上",
                            store.minRating + (store.minRating === 1 ? " star+" : " stars+"),
                          )
                        : l("不限", "Any")}
                    </span>
                  </div>
                </fieldset>
                {(lenses.length > 0 || store.lensFilter) && (
                  <label className="oa-lenses">
                    {l("镜头", "Lens")}
                    <select
                      value={store.lensFilter ?? ""}
                      onChange={(e) =>
                        store.setLensFilter(e.target.value || null)
                      }
                    >
                      <option value="">{l("全部镜头", "All Lenses")}</option>
                      {lenses.map((lens) => (
                        <option key={lens.name} value={lens.name}>
                          {lens.name} ({lens.count})
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {(editedCount > 0 || store.editedOnly) && (
                  <label>
                    <input
                      type="checkbox"
                      checked={store.editedOnly}
                      onChange={(e) => store.setEditedOnly(e.target.checked)}
                    />
                    {l(`仅看已调色照片 (${editedCount})`, `Edited photos only (${editedCount})`)}
                  </label>
                )}
              </>,
            )}
        </div>
        <button
          className="oa-tool"
          aria-pressed={picked}
          onClick={() => store.setFlagFilter(picked ? "all" : "picked")}
          title={l("只看入选照片", "Show picked photos only")}
        >
          <PickMark />
          {l("入选", "Picked")}{!!pickedCount && <small>{pickedCount}</small>}
        </button>
        {(store.dateBuckets.length > 1 || store.selectedDate) && (
          <div className="oa-anchor">
            <button
              {...control("date")}
              className="oa-tool"
              data-active={!!store.selectedDate}
              title={l(
                "按日期筛选 / " + store.dateBuckets.length + " 天",
                `Filter by date / ${store.dateBuckets.length} ${store.dateBuckets.length === 1 ? "day" : "days"}`,
              )}
            >
              <Calendar size={14} />
              {dateLabel}
            </button>
            {panel === "date" &&
              popover(
                "date",
                l("按日期筛选", "Filter by date"),
                <DateCalendarPopover
                  buckets={store.dateBuckets}
                  totalCount={store.assets.length}
                  selectedDate={store.selectedDate}
                  onSelect={store.setSelectedDate}
                  onClose={() => setPanel(null)}
                />,
              )}
          </div>
        )}
        {(filtered || store.selectedDate || picked) && (
          <button
            className="oa-tool"
            title={l("重置全部筛选", "Reset all filters")}
            onClick={store.resetFilters}
          >
            <X size={14} />
          </button>
        )}
      </div>
      <div className="oa-tools oa-selection">
        {isTimeSort && (
          <button
            className="oa-tool"
            aria-pressed={store.burstStacking}
            title={l(
              "把 1.5 秒内的连续快门折叠为一叠，点击叠角标可展开或直接对比",
              "Stack continuous bursts within 1.5s; click the badge to expand or compare",
            )}
            aria-label={l("折叠连拍", "Stack bursts")}
            onClick={store.toggleBurstStacking}
          >
            <Layers size={15} />
            <span>{store.burstStacking ? l("已折叠连拍", "Bursts Stacked") : l("折叠连拍", "Stack Bursts")}</span>
          </button>
        )}
        <button
          className="oa-tool"
          aria-pressed={store.multiSelectMode}
          title={l("开启后点击照片即可累加或取消选择", "Click photos to add or toggle selection")}
          aria-label={l("多选", "Multi-select")}
          onClick={() => store.setMultiSelectMode(!store.multiSelectMode)}
        >
          <CheckSquare size={15} />
          <span>{store.multiSelectMode ? l("多选中", "Selecting") : l("多选", "Multi-select")}</span>
        </button>
      </div>
      {filtered && (
        <span className="oa-filter-summary" title={conditions.join(" / ")}>
          {conditions.join(" / ")}
        </span>
      )}
      <div
        className="oa-transfer"
        role="group"
        aria-label={l("复制与拖出格式", "Copy and drag-out format")}
        title={l("Ctrl+C 复制与拖出照片时使用的文件格式", "File format used for Ctrl+C copy and drag-out")}
      >
        <Copy size={14} aria-hidden="true" />
        <span>{l("复制 / 拖出", "Copy / Drag")}</span>
        <div className="oa-choices">
          {(
            [
              ["jpgPreferred", "JPG"],
              ["rawAndJpg", "RAW+JPG"],
              ["rawOnly", l("仅 RAW", "RAW Only")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              aria-pressed={store.transferFormat === id}
              onClick={() => store.setTransferFormat(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="oa-tools oa-display">
        <div className="oa-anchor">
          <button
            {...control("sort")}
            className="oa-tool"
            title={l("选择排序依据与正序/倒序", "Choose sort field and order")}
          >
            {isEn ? currentSort.shortEn : currentSort.shortZh}
            <ChevronDown size={12} />
          </button>
          {panel === "sort" &&
            popover(
              "sort",
              l("排序方式", "Sort by"),
              SORT_OPTIONS.map((o) => (
                <button
                  key={o.id}
                  aria-pressed={store.sortMode === o.id}
                  onClick={() => {
                    store.setSortMode(o.id);
                    setPanel(null);
                  }}
                >
                  {isEn ? o.labelEn : o.labelZh}
                  {store.sortMode === o.id && <Check size={14} />}
                </button>
              )),
            )}
        </div>
        <button
          className="oa-tool oa-reverse"
          onClick={() => store.setSortMode(flipSortDirection(store.sortMode))}
          title={
            store.sortMode === "ratingDesc"
              ? l("切回时间倒序", "Switch back to newest first")
              : currentSort.desc
                ? l("当前为倒序，点击切换为正序", "Descending — click for ascending")
                : l("当前为正序，点击切换为倒序", "Ascending — click for descending")
          }
        >
          {currentSort.desc ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
        </button>
        <div className="oa-anchor">
          <button
            {...control("layout")}
            title={l("画廊布局与选片行为", "Gallery layout and culling behavior")}
            className="oa-tool"
          >
            <Grid3X3 size={14} />
            {l(`${store.gridCols} 列`, `${store.gridCols} cols`)}
            <ChevronDown size={12} />
          </button>
          {panel === "layout" &&
            popover(
              "layout",
              l("画廊布局", "Gallery layout"),
              <>
                <header>
                  <strong>{l("画廊布局", "Gallery Layout")}</strong>
                </header>
                <div>
                  <span>{l("每行列数", "Columns")}</span>
                  <div className="oa-choices">
                    <button
                      aria-label={l("减少列数", "Fewer columns")}
                      onClick={() => store.setGridCols(store.gridCols - 1)}
                      disabled={store.gridCols <= 3}
                    >
                      <Minus size={14} />
                    </button>
                    <b>{store.gridCols}</b>
                    <button
                      aria-label={l("增加列数", "More columns")}
                      onClick={() => store.setGridCols(store.gridCols + 1)}
                      disabled={store.gridCols >= 9}
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>
                <div>
                  <span>{l("缩略图", "Thumbnails")}</span>
                  <div className="oa-choices">
                    <button
                      aria-pressed={contain}
                      title={l("保留照片完整比例", "Preserve full photo aspect ratio")}
                      onClick={() =>
                        void store.updateSettings({ thumbFit: "contain" })
                      }
                    >
                      {l("完整", "Fit")}
                    </button>
                    <button
                      aria-pressed={!contain}
                      title={l("裁切为 3:2 铺满", "Crop to fill 3:2 frame")}
                      onClick={() =>
                        void store.updateSettings({ thumbFit: "cover" })
                      }
                    >
                      {l("铺满", "Fill")}
                    </button>
                  </div>
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={store.settings.autoAdvanceOnFlag}
                    onChange={(e) =>
                      void store.updateSettings({
                        autoAdvanceOnFlag: e.target.checked,
                      })
                    }
                  />
                  {l("标记后自动切到下一张", "Auto-advance after flagging")}
                </label>
              </>,
            )}
        </div>
      </div>
    </div>
  );
};
