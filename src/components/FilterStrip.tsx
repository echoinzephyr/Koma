import { useShallow } from "zustand/react/shallow";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  Calendar,
  Check,
  CheckSquare,
  Layers,
  Maximize,
  Minimize,
  Minus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Star,
} from "lucide-react";
import { assetCounts, usePhotoStore } from "../store/usePhotoStore";
import type { FlagFilter, FormatFilter, SortMode } from "../types/media";
import { DarkSelect } from "./DarkSelect";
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
      creativeAssets: s.creativeAssets,
      burstStacking: s.burstStacking,
      dateBuckets: s.dateBuckets,
      editedOnly: s.editedOnly,
      flagFilter: s.flagFilter,
      formatFilter: s.formatFilter,
      gridCols: s.gridCols,
      lensFilter: s.lensFilter,
      minRating: s.minRating,
      multiSelectMode: s.multiSelectMode,
      pushToast: s.pushToast,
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
  const [dateOpen, setDateOpen] = useState(false);
  const [datePos, setDatePos] = useState({ left: 0, top: 0 });
  const dateBtnRef = useRef<HTMLButtonElement | null>(null);
  const datePopRef = useRef<HTMLDivElement | null>(null);

  const [sortOpen, setSortOpen] = useState(false);
  const [sortPos, setSortPos] = useState({ left: 0, top: 0 });
  const sortBtnRef = useRef<HTMLButtonElement | null>(null);
  const sortPopRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!dateOpen && !sortOpen) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        dateOpen &&
        datePopRef.current &&
        !datePopRef.current.contains(target) &&
        dateBtnRef.current &&
        !dateBtnRef.current.contains(target)
      ) {
        setDateOpen(false);
      }
      if (
        sortOpen &&
        sortPopRef.current &&
        !sortPopRef.current.contains(target) &&
        sortBtnRef.current &&
        !sortBtnRef.current.contains(target)
      ) {
        setSortOpen(false);
      }
    };
    window.addEventListener("mousedown", onOutside);
    return () => window.removeEventListener("mousedown", onOutside);
  }, [dateOpen, sortOpen]);

  if ((store.assets.length === 0 && store.creativeAssets.length === 0) || store.viewMode !== "grid") return null;

  const pairedCount = store.scanStats?.pairedCount ?? 0;
  const videoCount = store.scanStats?.videoCount ?? 0;
  const creativeCount = store.creativeAssets.length;

  const hasFilter =
    store.formatFilter !== "all" ||
    store.flagFilter !== "all" ||
    store.minRating > 0 ||
    store.selectedDate !== null ||
    store.lensFilter !== null ||
    store.editedOnly ||
    store.searchQuery.trim() !== "";
  const isTimeSort =
    store.sortMode === "timeDesc" || store.sortMode === "timeAsc";

  const formatChips: {
    id: FormatFilter;
    label: string;
    count?: number;
    accent?: boolean;
  }[] = [
    { id: "all", label: "全部" },
    ...(pairedCount > 0
      ? [{ id: "paired" as const, label: "ARW+JPG", count: pairedCount }]
      : []),
    { id: "raw", label: "RAW" },
    { id: "jpg", label: "JPG" },
    ...(videoCount > 0
      ? [{ id: "video" as const, label: "视频", count: videoCount }]
      : []),
    ...(creativeCount > 0
      ? [
          {
            id: "creative" as const,
            label: "✦ 合成",
            count: creativeCount,
            accent: true,
          },
        ]
      : []),
  ];

  const flagChips: {
    id: FlagFilter;
    label: string;
    dot?: string;
    count?: number;
  }[] = [
    { id: "all", label: "全部" },
    { id: "picked", label: "入选", dot: "bg-emerald-400", count: pickedCount },
    { id: "unflagged", label: "待选" },
    { id: "hideRejected", label: "隐藏淘汰" },
    ...(rejectedCount > 0
      ? [
          {
            id: "rejected" as const,
            label: "淘汰",
            dot: "bg-rose-400",
            count: rejectedCount,
          },
        ]
      : []),
  ];

  const currentSort =
    SORT_OPTIONS.find((o) => o.id === store.sortMode) ?? SORT_OPTIONS[0];

  const toggleDateMenu = () => {
    setSortOpen(false);
    if (!dateOpen && dateBtnRef.current) {
      const rect = dateBtnRef.current.getBoundingClientRect();
      setDatePos({
        left: Math.min(rect.left, window.innerWidth - 210),
        top: rect.bottom + 6,
      });
    }
    setDateOpen((v) => !v);
  };

  const toggleSortMenu = () => {
    setDateOpen(false);
    if (!sortOpen && sortBtnRef.current) {
      const rect = sortBtnRef.current.getBoundingClientRect();
      setSortPos({
        left: Math.max(12, Math.min(rect.right - 210, window.innerWidth - 222)),
        top: rect.bottom + 6,
      });
    }
    setSortOpen((v) => !v);
  };

  return (
    <div className="min-h-10 shrink-0 px-3.5 py-1.5 bg-[var(--pv-bg)] flex items-center justify-between gap-2 border-b border-white/[0.06]">
      {/* Left: Modern pill chips with hidden scrollbar and fixed unclipped popovers */}
      <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-0.5 bg-white/[0.03] p-0.5 rounded-full shrink-0">
          {formatChips.map((c) => (
            <button
              key={c.id}
              onClick={() => store.setFormatFilter(c.id)}
              className={`px-2 py-0.5 rounded-full text-[11px] transition flex items-center gap-1 whitespace-nowrap ${
                store.formatFilter === c.id
                  ? c.accent
                    ? "bg-amber-500/20 text-amber-300 border border-amber-400/40 font-semibold"
                    : "bg-white/[0.12] text-zinc-100 font-medium"
                  : c.accent
                    ? "text-amber-300/80 hover:text-amber-200 hover:bg-amber-500/10"
                    : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {c.label}
              {c.count !== undefined && (
                <span className="text-[10px] text-zinc-500 tabular-nums">
                  {c.count}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="h-3.5 w-px bg-white/[0.07] shrink-0" />

        <div className="flex items-center gap-0.5 bg-white/[0.03] p-0.5 rounded-full shrink-0">
          {flagChips.map((c) => (
            <button
              key={c.id}
              onClick={() => store.setFlagFilter(c.id)}
              className={`px-2 py-0.5 rounded-full text-[11px] transition flex items-center gap-1 whitespace-nowrap ${
                store.flagFilter === c.id
                  ? "bg-white/[0.12] text-zinc-100 font-medium"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {c.dot && (
                <span className={`w-1.5 h-1.5 rounded-full ${c.dot}`} />
              )}
              {c.label}
              {c.count !== undefined && c.count > 0 && (
                <span className="text-[10px] text-zinc-400 tabular-nums">
                  {c.count}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="hidden md:flex items-center gap-0.5 bg-white/[0.03] px-2 py-1 rounded-full shrink-0">
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              onClick={() =>
                store.setMinRating(store.minRating === star ? 0 : star)
              }
              title={`筛选 ≥ ${star} 星`}
              className="p-0.2 hover:scale-110 transition"
            >
              <Star
                className={`w-3 h-3 ${
                  star <= store.minRating
                    ? "fill-amber-400 text-amber-400"
                    : "text-zinc-600 hover:text-zinc-400"
                }`}
              />
            </button>
          ))}
        </div>

        {store.dateBuckets.length > 1 && (
          <button
            ref={dateBtnRef}
            onClick={toggleDateMenu}
            className={`px-2.5 py-1 rounded-full text-[11px] flex items-center gap-1.5 transition whitespace-nowrap shrink-0 ${
              store.selectedDate
                ? "bg-amber-500/18 text-amber-300 font-medium"
                : "bg-white/[0.03] text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Calendar className="w-3 h-3" />
            {store.selectedDate
              ? store.selectedDate.length === 4
                ? `${store.selectedDate} 全年`
                : store.selectedDate.length === 7
                  ? `${store.selectedDate} 整月`
                  : store.selectedDate
              : `日期 (${store.dateBuckets.length})`}
          </button>
        )}

        {lenses.length >= 2 && (
          <DarkSelect<string>
            value={store.lensFilter ?? "__all__"}
            align="left"
            onChange={(val) =>
              store.setLensFilter(val === "__all__" ? null : val)
            }
            className={`!py-1 !rounded-full !border-transparent max-w-[160px] shrink-0 ${
              store.lensFilter
                ? "!bg-amber-500/18 !text-amber-300 font-medium"
                : "!bg-white/[0.03] !text-zinc-400 hover:!text-zinc-200"
            }`}
            options={[
              { value: "__all__", label: `全部镜头 (${lenses.length})` },
              ...lenses.map((l) => ({
                value: l.name,
                label: `${l.name} (${l.count})`,
              })),
            ]}
          />
        )}

        {editedCount > 0 && (
          <button
            onClick={() => store.setEditedOnly(!store.editedOnly)}
            title="只看已做过调色或裁剪的照片"
            className={`px-2.5 py-1 rounded-full text-[11px] flex items-center gap-1 transition whitespace-nowrap shrink-0 ${
              store.editedOnly
                ? "bg-sky-500/20 text-sky-300 font-medium"
                : "bg-white/[0.03] text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <SlidersHorizontal className="w-3 h-3" />
            已调色 {editedCount}
          </button>
        )}

        {isTimeSort && (
          <button
            onClick={() => {
              store.toggleBurstStacking();
              const next = usePhotoStore.getState().burstStacking;
              store.pushToast(
                next
                  ? "已开启连拍折叠：1.5 秒内的连拍将收成一叠，原片全部保留"
                  : "已展开全部连拍",
                "neutral",
              );
            }}
            title="把 1.5 秒内的连续快门折叠为一叠，只折叠不删除，点叠角标可展开或直接对比"
            className={`px-2.5 py-1 rounded-full text-[11px] flex items-center gap-1 transition whitespace-nowrap shrink-0 ${
              store.burstStacking
                ? "bg-amber-500/20 text-amber-300 font-medium border border-amber-500/35"
                : "bg-white/[0.03] text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Layers className="w-3 h-3" />
            连拍折叠
          </button>
        )}

        <button
          onClick={() => {
            const next = !store.multiSelectMode;
            store.setMultiSelectMode(next);
            store.pushToast(
              next
                ? "已开启单手多选：直接点任意照片累加选中，点间隙也不会清空"
                : "已关闭单手多选模式",
              "neutral",
            );
          }}
          title="开启后直接点击整张照片卡片即可累加/取消多选，无需瞄准复选框，也不怕误点清空"
          className={`px-2.5 py-1 rounded-full text-[11px] flex items-center gap-1 transition whitespace-nowrap shrink-0 ${
            store.multiSelectMode
              ? "bg-amber-500 text-zinc-950 font-semibold shadow-sm"
              : "bg-white/[0.03] text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <CheckSquare className="w-3 h-3" />
          {store.multiSelectMode ? "多选中" : "多选"}
        </button>

        {hasFilter && (
          <button
            onClick={() => store.resetFilters()}
            className="px-2 py-1 rounded-full text-[11px] text-amber-400 hover:bg-amber-500/10 flex items-center gap-1 transition whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            重置
          </button>
        )}
      </div>

      {/* Right: Transfer format + Sort Popover & 1-click Asc/Desc flip + Grid density */}
      <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
        <div
          className="hidden xl:flex items-center gap-0.5 bg-white/[0.03] p-0.5 rounded-full border border-white/[0.05]"
          title="设置 Ctrl+C 复制与拖出到微信/文件夹时附带的文件格式"
        >
          <span className="text-[10px] text-zinc-500 pl-2 pr-1 whitespace-nowrap">
            复制/拖出
          </span>
          {(
            [
              { id: "jpgPreferred", label: "JPG" },
              { id: "rawAndJpg", label: "ARW+JPG" },
              { id: "rawOnly", label: "仅ARW" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              onClick={() => store.setTransferFormat(opt.id)}
              className={`px-2 py-0.5 rounded-full text-[10px] transition whitespace-nowrap ${
                store.transferFormat === opt.id
                  ? "bg-amber-500/20 text-amber-300 font-medium"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          onClick={() =>
            void store.updateSettings({
              autoAdvanceOnFlag: !store.settings.autoAdvanceOnFlag,
            })
          }
          title="按 P/X 标记后自动跳到下一张"
          className={`hidden 2xl:flex items-center gap-1 px-2.5 py-1 rounded-full transition whitespace-nowrap ${
            store.settings.autoAdvanceOnFlag
              ? "bg-amber-500/12 text-amber-300"
              : "text-zinc-500 hover:text-zinc-300"
          }`}
        >
          <Sparkles className="w-3 h-3" />
          自动下一张
        </button>

        {/* Explicit Sort Popover + 1-click Asc/Desc Reverse Button */}
        <div className="flex items-center bg-white/[0.03] rounded-full border border-white/[0.05] overflow-hidden">
          <button
            ref={sortBtnRef}
            onClick={toggleSortMenu}
            title="选择排序依据与正序/倒序"
            className="flex items-center gap-1.5 pl-2.5 pr-2 py-1 hover:bg-white/[0.06] text-zinc-200 transition whitespace-nowrap"
          >
            <ArrowDownUp className="w-3 h-3 text-amber-400" />
            <span>{currentSort.short}</span>
          </button>
          <button
            onClick={() => store.setSortMode(flipSortDirection(store.sortMode))}
            title={
              currentSort.desc
                ? "当前为倒序，点击切换为正序"
                : "当前为正序，点击切换为倒序"
            }
            className="px-1.5 py-1 border-l border-white/[0.06] hover:bg-white/[0.08] text-zinc-300 hover:text-amber-300 transition"
          >
            {currentSort.desc ? (
              <ArrowDown className="w-3 h-3" />
            ) : (
              <ArrowUp className="w-3 h-3" />
            )}
          </button>
        </div>

        <button
          onClick={() =>
            void store.updateSettings({
              thumbFit:
                store.settings.thumbFit === "contain" ? "cover" : "contain",
            })
          }
          title={
            store.settings.thumbFit === "contain"
              ? "当前：完整比例（不裁切竖图），点击切换为 3:2 铺满"
              : "当前：3:2 裁切铺满，点击切换为完整比例（竖图显示完整）"
          }
          className={`px-2 py-1 rounded-full text-[11px] flex items-center gap-1 transition whitespace-nowrap ${
            store.settings.thumbFit === "contain"
              ? "bg-amber-500/15 text-amber-300 font-medium"
              : "bg-white/[0.03] text-zinc-400 hover:text-zinc-200"
          }`}
        >
          {store.settings.thumbFit === "contain" ? (
            <>
              <Minimize className="w-3 h-3" />
              完整
            </>
          ) : (
            <>
              <Maximize className="w-3 h-3" />
              铺满
            </>
          )}
        </button>

        <div
          className="flex items-center gap-0.5 bg-white/[0.03] rounded-full px-1 py-0.5"
          title="调整每行显示列数"
        >
          <button
            onClick={() => store.setGridCols(store.gridCols - 1)}
            disabled={store.gridCols <= 3}
            className="p-1 rounded-full text-zinc-400 hover:text-zinc-100 disabled:opacity-30"
          >
            <Minus className="w-3 h-3" />
          </button>
          <span className="text-[10px] text-zinc-500 tabular-nums w-5 text-center">
            {store.gridCols}列
          </span>
          <button
            onClick={() => store.setGridCols(store.gridCols + 1)}
            disabled={store.gridCols >= 9}
            className="p-1 rounded-full text-zinc-400 hover:text-zinc-100 disabled:opacity-30"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Fixed unclipped Darkroom Calendar Date Picker Popover */}
      {dateOpen && (
        <div
          ref={datePopRef}
          style={{
            left: Math.min(datePos.left, Math.max(12, window.innerWidth - 318)),
            top: datePos.top,
          }}
          className="pv-popover-in fixed z-50"
        >
          <DateCalendarPopover
            buckets={store.dateBuckets}
            totalCount={store.assets.length}
            selectedDate={store.selectedDate}
            onSelect={(d) => store.setSelectedDate(d)}
            onClose={() => setDateOpen(false)}
          />
        </div>
      )}

      {/* Fixed unclipped Sort Popover */}
      {sortOpen && (
        <div
          ref={sortPopRef}
          style={{ left: sortPos.left, top: sortPos.top }}
          className="pv-popover-in fixed w-52 rounded-xl bg-[#161822]/98 border border-white/[0.11] shadow-2xl backdrop-blur-xl p-1.5 z-50"
        >
          {SORT_OPTIONS.map((opt) => {
            const active = store.sortMode === opt.id;
            return (
              <button
                key={opt.id}
                onClick={() => {
                  store.setSortMode(opt.id);
                  setSortOpen(false);
                }}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition ${
                  active
                    ? "bg-amber-500/18 text-amber-200 font-medium"
                    : "text-zinc-300 hover:bg-white/[0.06]"
                }`}
              >
                <span>{opt.label}</span>
                {active && <Check className="w-3.5 h-3.5 text-amber-400" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
