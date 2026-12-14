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

const SORT_OPTIONS: {
  id: SortMode;
  short: string;
  label: string;
  desc: boolean;
}[] = [
  {
    id: "timeDesc",
    short: "时间 · 倒序",
    label: "拍摄时间（最新在前）",
    desc: true,
  },
  {
    id: "timeAsc",
    short: "时间 · 正序",
    label: "拍摄时间（最早在前）",
    desc: false,
  },
  {
    id: "nameDesc",
    short: "文件名 · 倒序",
    label: "文件名（Z → A）",
    desc: true,
  },
  {
    id: "nameAsc",
    short: "文件名 · 正序",
    label: "文件名（A → Z）",
    desc: false,
  },
  {
    id: "ratingDesc",
    short: "星级 · 降序",
    label: "星级（高 → 低）",
    desc: true,
  },
  {
    id: "sizeDesc",
    short: "体积 · 降序",
    label: "文件大小（大 → 小）",
    desc: true,
  },
  {
    id: "sizeAsc",
    short: "体积 · 升序",
    label: "文件大小（小 → 大）",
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
    { id: "all", label: "全部" },
    ...(pairedCount > 0 || store.formatFilter === "paired"
      ? [{ id: "paired" as const, label: "RAW+JPG", count: pairedCount }]
      : []),
    { id: "raw", label: "RAW" },
    { id: "jpg", label: "JPG" },
    ...(videoCount > 0 || store.formatFilter === "video"
      ? [{ id: "video" as const, label: "视频", count: videoCount }]
      : []),
  ];

  const flagChips: {
    id: FlagFilter;
    label: string;
    count?: number;
  }[] = [
    { id: "all", label: "全部" },
    { id: "picked", label: "入选", count: pickedCount },
    { id: "unflagged", label: "待选" },
    { id: "hideRejected", label: "隐藏淘汰" },
    ...(rejectedCount > 0 || store.flagFilter === "rejected"
      ? [
          {
            id: "rejected" as const,
            label: "淘汰",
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
    store.minRating > 0 && "≥ " + store.minRating + " 星",
    store.lensFilter,
    store.editedOnly && "已调色",
    store.colorLabelFilter !== "all" && "色标",
    store.searchQuery.trim() && "搜索",
  ].filter(Boolean);
  const filtered = conditions.length > 0;
  const picked = store.flagFilter === "picked";
  const contain = store.settings.thumbFit === "contain";
  const dateLabel = store.selectedDate ?? "日期";
  return (
    <div className="oa-filters" role="group" aria-label="画廊工具">
      <div className="oa-tools">
        <div className="oa-anchor">
          <button
            {...control("filter")}
            className="oa-tool"
            data-active={filtered}
            title={conditions.join(" · ") || "按格式、标记、星级或镜头筛选"}
          >
            <SlidersHorizontal size={15} />
            筛选
            {filtered && <b>{conditions.length}</b>}
            <ChevronDown size={12} />
          </button>
          {panel === "filter" &&
            popover(
              "filter",
              "筛选照片",
              <>
                <header>
                  <strong>筛选照片</strong>
                  <button onClick={store.resetFilters}>重置全部</button>
                </header>
                <fieldset>
                  <legend>文件格式</legend>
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
                  <legend>选片标记</legend>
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
                  <legend>最低星级</legend>
                  <div className="oa-stars">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        title={"筛选 ≥ " + star + " 星"}
                        aria-label={star + " 星及以上"}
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
                      {store.minRating ? store.minRating + " 星及以上" : "不限"}
                    </span>
                  </div>
                </fieldset>
                {(lenses.length > 0 || store.lensFilter) && (
                  <label className="oa-lenses">
                    镜头
                    <select
                      value={store.lensFilter ?? ""}
                      onChange={(e) =>
                        store.setLensFilter(e.target.value || null)
                      }
                    >
                      <option value="">全部镜头</option>
                      {lenses.map((l) => (
                        <option key={l.name} value={l.name}>
                          {l.name} ({l.count})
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
                    仅看已调色照片 ({editedCount})
                  </label>
                )}
              </>,
            )}
        </div>
        <button
          className="oa-tool"
          aria-pressed={picked}
          onClick={() => store.setFlagFilter(picked ? "all" : "picked")}
          title="只看入选照片"
        >
          <PickMark />
          入选{!!pickedCount && <small>{pickedCount}</small>}
        </button>
        {(store.dateBuckets.length > 1 || store.selectedDate) && (
          <div className="oa-anchor">
            <button
              {...control("date")}
              className="oa-tool"
              data-active={!!store.selectedDate}
              title={"按日期筛选 · " + store.dateBuckets.length + " 天"}
            >
              <Calendar size={14} />
              {dateLabel}
            </button>
            {panel === "date" &&
              popover(
                "date",
                "按日期筛选",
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
            title="重置全部筛选"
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
            title="把 1.5 秒内的连续快门折叠为一叠，点击叠角标可展开或直接对比"
            aria-label="折叠连拍"
            onClick={store.toggleBurstStacking}
          >
            <Layers size={15} />
            <span>{store.burstStacking ? "已折叠连拍" : "折叠连拍"}</span>
          </button>
        )}
        <button
          className="oa-tool"
          aria-pressed={store.multiSelectMode}
          title="开启后点击照片即可累加或取消选择"
          aria-label="多选"
          onClick={() => store.setMultiSelectMode(!store.multiSelectMode)}
        >
          <CheckSquare size={15} />
          <span>{store.multiSelectMode ? "多选中" : "多选"}</span>
        </button>
      </div>
      {filtered && (
        <span className="oa-filter-summary" title={conditions.join(" · ")}>
          {conditions.join(" · ")}
        </span>
      )}
      <div
        className="oa-transfer"
        role="group"
        aria-label="复制与拖出格式"
        title="Ctrl+C 复制与拖出照片时使用的文件格式"
      >
        <Copy size={14} aria-hidden="true" />
        <span>复制 / 拖出</span>
        <div className="oa-choices">
          {(
            [
              ["jpgPreferred", "JPG"],
              ["rawAndJpg", "RAW+JPG"],
              ["rawOnly", "仅 RAW"],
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
            title="选择排序依据与正序/倒序"
          >
            {currentSort.short.split(" · ")[0]}
            <ChevronDown size={12} />
          </button>
          {panel === "sort" &&
            popover(
              "sort",
              "排序方式",
              SORT_OPTIONS.map((o) => (
                <button
                  key={o.id}
                  aria-pressed={store.sortMode === o.id}
                  onClick={() => {
                    store.setSortMode(o.id);
                    setPanel(null);
                  }}
                >
                  {o.label}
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
              ? "切回时间倒序"
              : currentSort.desc
                ? "当前为倒序，点击切换为正序"
                : "当前为正序，点击切换为倒序"
          }
        >
          {currentSort.desc ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
        </button>
        <div className="oa-anchor">
          <button
            {...control("layout")}
            title="画廊布局与选片行为"
            className="oa-tool"
          >
            <Grid3X3 size={14} />
            {store.gridCols} 列<ChevronDown size={12} />
          </button>
          {panel === "layout" &&
            popover(
              "layout",
              "画廊布局",
              <>
                <header>
                  <strong>画廊布局</strong>
                </header>
                <div>
                  <span>每行列数</span>
                  <div className="oa-choices">
                    <button
                      aria-label="减少列数"
                      onClick={() => store.setGridCols(store.gridCols - 1)}
                      disabled={store.gridCols <= 3}
                    >
                      <Minus size={14} />
                    </button>
                    <b>{store.gridCols}</b>
                    <button
                      aria-label="增加列数"
                      onClick={() => store.setGridCols(store.gridCols + 1)}
                      disabled={store.gridCols >= 9}
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>
                <div>
                  <span>缩略图</span>
                  <div className="oa-choices">
                    <button
                      aria-pressed={contain}
                      title="保留照片完整比例"
                      onClick={() =>
                        void store.updateSettings({ thumbFit: "contain" })
                      }
                    >
                      完整
                    </button>
                    <button
                      aria-pressed={!contain}
                      title="裁切为 3:2 铺满"
                      onClick={() =>
                        void store.updateSettings({ thumbFit: "cover" })
                      }
                    >
                      铺满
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
                  标记后自动切到下一张
                </label>
              </>,
            )}
        </div>
      </div>
    </div>
  );
};
