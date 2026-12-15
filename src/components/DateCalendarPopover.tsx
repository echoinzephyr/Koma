import React, { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  X,
} from "lucide-react";
import type { DateBucket } from "../types/media";
import { useI18n } from "../i18n/useI18n";

interface DateCalendarPopoverProps {
  buckets: DateBucket[];
  totalCount: number;
  selectedDate: string | null;
  onSelect: (dateOrMonthOrYear: string | null) => void;
  onClose: () => void;
}

type PickerMode = "day" | "month" | "year";

const WEEKDAYS_ZH = ["一", "二", "三", "四", "五", "六", "日"];
const WEEKDAYS_EN = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const MONTH_SHORT_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parseDatePrefix(s: string): { year: number; month?: number; day?: number } | null {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(s);
  if (!m) return null;
  return {
    year: Number(m[1]),
    month: m[2] ? Number(m[2]) : undefined,
    day: m[3] ? Number(m[3]) : undefined,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export const DateCalendarPopover: React.FC<DateCalendarPopoverProps> = ({
  buckets,
  totalCount,
  selectedDate,
  onSelect,
  onClose,
}) => {
  const { isEn, l } = useI18n();
  const weekdays = isEn ? WEEKDAYS_EN : WEEKDAYS_ZH;
  // Aggregate counts by Day ("YYYY-MM-DD"), Month ("YYYY-MM"), and Year ("YYYY")
  const { countByDay, countByMonth, countByYear, monthsWithPhotos, yearsWithPhotos } =
    useMemo(() => {
      const dayMap = new Map<string, number>();
      const monthMap = new Map<string, number>();
      const yearMap = new Map<string, number>();

      for (const b of buckets) {
        dayMap.set(b.date, b.count);
        const ym = b.date.slice(0, 7);
        if (/^\d{4}-\d{2}$/.test(ym)) {
          monthMap.set(ym, (monthMap.get(ym) ?? 0) + b.count);
        }
        const y = b.date.slice(0, 4);
        if (/^\d{4}$/.test(y)) {
          yearMap.set(y, (yearMap.get(y) ?? 0) + b.count);
        }
      }

      const months = Array.from(monthMap.keys()).sort((a, b) => b.localeCompare(a));
      const years = Array.from(yearMap.keys())
        .map(Number)
        .sort((a, b) => b - a);

      return {
        countByDay: dayMap,
        countByMonth: monthMap,
        countByYear: yearMap,
        monthsWithPhotos: months,
        yearsWithPhotos: years,
      };
    }, [buckets]);

  // Initial visible year & month
  const initialYm = useMemo(() => {
    if (selectedDate) {
      const p = parseDatePrefix(selectedDate);
      if (p) {
        if (p.month) return { year: p.year, month: p.month };
        // Selected whole year -> jump to latest month with photos in that year
        const inYear = monthsWithPhotos.find((ym) => ym.startsWith(`${p.year}-`));
        if (inYear) {
          const pm = parseDatePrefix(inYear);
          if (pm?.month) return { year: pm.year, month: pm.month };
        }
        return { year: p.year, month: 1 };
      }
    }
    if (monthsWithPhotos.length > 0) {
      const p = parseDatePrefix(monthsWithPhotos[0]);
      if (p?.month) return { year: p.year, month: p.month };
    }
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }, [selectedDate, monthsWithPhotos]);

  const [viewYm, setViewYm] = useState(initialYm);
  const [mode, setMode] = useState<PickerMode>("day");
  const [yearPageStart, setYearPageStart] = useState(() => Math.floor(initialYm.year / 12) * 12);

  const curYearKey = String(viewYm.year);
  const curMonthKey = `${viewYm.year}-${pad2(viewYm.month)}`;
  const curYearTotal = countByYear.get(curYearKey) ?? 0;
  const curMonthTotal = countByMonth.get(curMonthKey) ?? 0;

  const isWholeYearSelected = selectedDate === curYearKey;
  const isWholeMonthSelected = selectedDate === curMonthKey;

  const shiftMonth = (delta: number) => {
    setViewYm((prev) => {
      let m = prev.month + delta;
      let y = prev.year;
      while (m < 1) {
        m += 12;
        y -= 1;
      }
      while (m > 12) {
        m -= 12;
        y += 1;
      }
      return { year: y, month: m };
    });
  };

  const shiftYear = (delta: number) => {
    setViewYm((prev) => ({ year: prev.year + delta, month: prev.month }));
  };

  // Build Monday-first calendar cells for viewYm
  const cells = useMemo(() => {
    const firstDay = new Date(viewYm.year, viewYm.month - 1, 1);
    const daysInMonth = new Date(viewYm.year, viewYm.month, 0).getDate();
    const startOffset = (firstDay.getDay() + 6) % 7;

    const result: ({ day: number; key: string; count: number } | null)[] = [];
    for (let i = 0; i < startOffset; i++) result.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${viewYm.year}-${pad2(viewYm.month)}-${pad2(d)}`;
      result.push({ day: d, key, count: countByDay.get(key) ?? 0 });
    }
    return result;
  }, [viewYm, countByDay]);

  const openYearMode = () => {
    setYearPageStart(Math.floor(viewYm.year / 12) * 12);
    setMode("year");
  };

  return (
    <div className="w-[316px] bg-[var(--pv-panel)] border border-white/[0.12] shadow-black/70 p-3 space-y-2.5 text-xs">
      {/* Top quick actions: All dates + Context Whole Month / Whole Year filter */}
      <div className="flex items-center justify-between gap-1.5">
        <button
          type="button"
          onClick={() => {
            onSelect(null);
            onClose();
          }}
          className={`flex-1 px-2.5 py-1.5 text-[11px] font-medium flex items-center justify-between transition ${
            selectedDate === null
              ? "bg-amber-500/18 text-amber-300 border border-amber-500/35"
              : "bg-white/[0.04] hover:bg-white/[0.08] text-zinc-300 border border-transparent"
          }`}
        >
          <span>{l("全部日期", "All Dates")}</span>
          <span className="tabular-nums opacity-75">{totalCount}</span>
        </button>

        {mode === "day" && curMonthTotal > 0 && (
          <button
            type="button"
            onClick={() => {
              onSelect(isWholeMonthSelected ? null : curMonthKey);
              onClose();
            }}
            className={`px-2.5 py-1.5 text-[11px] font-medium flex items-center gap-1.5 transition whitespace-nowrap ${
              isWholeMonthSelected
                ? "bg-amber-500 text-[var(--pv-accent-fg)] font-semibold"
                : "bg-white/[0.04] hover:bg-white/[0.09] text-zinc-300"
            }`}
            title={l(
              `筛选 ${viewYm.year} 年 ${viewYm.month} 月全部 ${curMonthTotal} 张`,
              `Filter all ${curMonthTotal} in ${MONTH_SHORT_EN[viewYm.month - 1]} ${viewYm.year}`,
            )}
          >
            <span>{l("整月", "Month")}</span>
            <span className="tabular-nums opacity-80">{curMonthTotal}</span>
          </button>
        )}

        {mode === "month" && curYearTotal > 0 && (
          <button
            type="button"
            onClick={() => {
              onSelect(isWholeYearSelected ? null : curYearKey);
              onClose();
            }}
            className={`px-2.5 py-1.5 text-[11px] font-medium flex items-center gap-1.5 transition whitespace-nowrap ${
              isWholeYearSelected
                ? "bg-amber-500 text-[var(--pv-accent-fg)] font-semibold"
                : "bg-white/[0.04] hover:bg-white/[0.09] text-zinc-300"
            }`}
            title={l(
              `筛选 ${viewYm.year} 全年 ${curYearTotal} 张`,
              `Filter all ${curYearTotal} in ${viewYm.year}`,
            )}
          >
            <span>{l("全年", "Year")}</span>
            <span className="tabular-nums opacity-80">{curYearTotal}</span>
          </button>
        )}
      </div>

      {/* Navigation Header — clickable Year & Month selectors */}
      <div className="flex items-center justify-between px-0.5 pt-0.5">
        <div className="flex items-center gap-0.5">
          {mode ==="day" && (
            <button
              type="button"
              onClick={() => shiftYear(-1)}
              title={l("上一年", "Previous year")}
              className="p-1.5 text-zinc-500 hover:text-zinc-100 hover:bg-white/[0.08] active:scale-90 transition"
            >
              <ChevronsLeft className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (mode === "day") shiftMonth(-1);
              else if (mode === "month") shiftYear(-1);
              else setYearPageStart((y) => y - 12);
            }}
            title={
              mode === "day"
                ? l("上一个月", "Previous month")
                : mode === "month"
                  ? l("上一年", "Previous year")
                  : l("前 12 年", "Previous 12 years")
            }
            className="p-1.5 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] active:scale-90 transition"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>

        {/* Interactive center breadcrumb: Year + Month */}
        <div className="flex items-center gap-1">
          {mode ==="year" ? (
            <span className="px-2 py-1 text-xs font-semibold text-zinc-100 tabular-nums">
              {yearPageStart} – {yearPageStart + 11}
            </span>
          ) : (
            <>
              <button
                type="button"
                onClick={openYearMode}
                title={l("点击快速选择年份", "Click to pick a year")}
                className="px-2 py-1 hover:bg-white/[0.09] text-xs font-semibold text-zinc-100 tabular-nums flex items-center gap-0.5 transition"
              >
                {l(`${viewYm.year} 年`, String(viewYm.year))}
                <ChevronDown className="w-3 h-3 text-zinc-400" />
              </button>
              {mode ==="day" && (
                <button
                  type="button"
                  onClick={() => setMode("month")}
                  title={l("点击快速选择月份", "Click to pick a month")}
                  className="px-2 py-1 hover:bg-white/[0.09] text-xs font-semibold text-amber-300 tabular-nums flex items-center gap-0.5 transition"
                >
                  {l(`${viewYm.month} 月`, MONTH_SHORT_EN[viewYm.month - 1])}
                  <ChevronDown className="w-3 h-3 text-amber-400/80" />
                </button>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => {
              if (mode === "day") shiftMonth(1);
              else if (mode === "month") shiftYear(1);
              else setYearPageStart((y) => y + 12);
            }}
            title={
              mode === "day"
                ? l("下一个月", "Next month")
                : mode === "month"
                  ? l("下一年", "Next year")
                  : l("后 12 年", "Next 12 years")
            }
            className="p-1.5 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] active:scale-90 transition"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          {mode ==="day" && (
            <button
              type="button"
              onClick={() => shiftYear(1)}
              title={l("下一年", "Next year")}
              className="p-1.5 text-zinc-500 hover:text-zinc-100 hover:bg-white/[0.08] active:scale-90 transition"
            >
              <ChevronsRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* MODE 1: YEAR GRID */}
      {mode === "year" && (
        <div key="year-mode" className="pv-tab-in space-y-2.5">
          {yearsWithPhotos.length > 0 && (
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
              <span className="text-[10px] text-zinc-500 shrink-0 mr-0.5">{l("有片年份", "Active years")}</span>
              {yearsWithPhotos.map((y) => {
                const cnt = countByYear.get(String(y)) ?? 0;
                return (
                  <button
                    key={y}
                    type="button"
                    onClick={() => {
                      setViewYm((prev) => ({ ...prev, year: y }));
                      setMode("month");
                    }}
                    className={`px-2 py-0.5 text-[10px] tabular-nums transition shrink-0 ${
                      y === viewYm.year
                        ? "bg-amber-500/20 text-amber-300 font-semibold"
                        : "bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09]"
                    }`}
                  >
                    {y}
                    <span className="ml-1 opacity-65">{cnt}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-3 gap-1.5">
            {Array.from({ length: 12 }, (_, idx) => yearPageStart + idx).map((y) => {
              const key = String(y);
              const cnt = countByYear.get(key) ?? 0;
              const hasPhotos = cnt > 0;
              const isSelectedYear = selectedDate === key;
              const isCurrent = y === viewYm.year;

              return (
                <div key={y} className="relative group">
                  <button
                    type="button"
                    onClick={() => {
                      setViewYm((prev) => ({ ...prev, year: y }));
                      setMode("month");
                    }}
                    className={`w-full h-14 flex flex-col items-center justify-center transition-all ${
                      isSelectedYear
                        ? "bg-amber-500 text-[var(--pv-accent-fg)] font-bold shadow-amber-500/25"
                        : hasPhotos
                          ? isCurrent
                            ? "bg-amber-500/14 text-amber-200 border border-amber-400/45 font-semibold"
                            : "bg-white/[0.05] hover:bg-amber-500/18 text-zinc-100 hover:text-amber-200 border border-white/[0.07] hover:border-amber-400/40"
                          : "bg-white/[0.015] text-zinc-600 hover:bg-white/[0.04] hover:text-zinc-400 border border-transparent"
                    }`}
                  >
                    <span className="text-xs tabular-nums">{y}</span>
                    {hasPhotos && (
                      <span
                        className={`text-[10px] tabular-nums mt-0.5 ${
                          isSelectedYear ? "text-[var(--pv-accent-fg-muted)]" : "text-amber-400/90"
                        }`}
                      >
                        {l(`${cnt} 张`, `${cnt} ${cnt === 1 ? "shot" : "shots"}`)}
                      </span>
                    )}
                  </button>
                  {hasPhotos && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(isSelectedYear ? null : key);
                        onClose();
                      }}
                      title={l(`直接筛选 ${y} 全年 ${cnt} 张`, `Filter all ${cnt} in ${y}`)}
                      className="absolute top-1 right-1 px-1.5 py-0.5 bg-black/65 hover:bg-amber-500 text-[9px] text-zinc-200 hover:text-[var(--pv-accent-fg)] font-medium opacity-0 group-hover:opacity-100 transition"
                    >
                      {l("全年", "Year")}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* MODE 2: 12-MONTH GRID */}
      {mode === "month" && (
        <div key={`month-mode-${viewYm.year}`} className="pv-tab-in grid grid-cols-3 gap-1.5 pt-0.5">
          {MONTHS.map((m) => {
            const key = `${viewYm.year}-${pad2(m)}`;
            const cnt = countByMonth.get(key) ?? 0;
            const hasPhotos = cnt > 0;
            const isSelectedMonth = selectedDate === key;
            const isViewingMonth = m === viewYm.month;

            return (
              <div key={m} className="relative group">
                <button
                  type="button"
                  onClick={() => {
                    setViewYm({ year: viewYm.year, month: m });
                    setMode("day");
                  }}
                  className={`w-full h-14 flex flex-col items-center justify-center transition-all ${
                    isSelectedMonth
                      ? "bg-amber-500 text-[var(--pv-accent-fg)] font-bold shadow-amber-500/25"
                      : hasPhotos
                        ? isViewingMonth
                          ? "bg-amber-500/14 text-amber-200 border border-amber-400/45 font-semibold"
                          : "bg-white/[0.05] hover:bg-amber-500/18 text-zinc-100 hover:text-amber-200 border border-white/[0.07] hover:border-amber-400/40"
                        : "bg-white/[0.015] text-zinc-600 hover:bg-white/[0.04] hover:text-zinc-400 border border-transparent"
                  }`}
                >
                  <span className="text-xs tabular-nums">
                    {l(`${m} 月`, MONTH_SHORT_EN[m - 1])}
                  </span>
                  {hasPhotos && (
                    <span
                      className={`text-[10px] tabular-nums mt-0.5 ${
                        isSelectedMonth ? "text-[var(--pv-accent-fg-muted)]" : "text-amber-400/90"
                      }`}
                    >
                      {l(`${cnt} 张`, `${cnt} ${cnt === 1 ? "shot" : "shots"}`)}
                    </span>
                  )}
                </button>
                {hasPhotos && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect(isSelectedMonth ? null : key);
                      onClose();
                    }}
                    title={l(
                      `直接筛选 ${viewYm.year} 年 ${m} 月全部 ${cnt} 张`,
                      `Filter all ${cnt} in ${MONTH_SHORT_EN[m - 1]} ${viewYm.year}`,
                    )}
                    className="absolute top-1 right-1 px-1.5 py-0.5 bg-black/65 hover:bg-amber-500 text-[9px] text-zinc-200 hover:text-[var(--pv-accent-fg)] font-medium opacity-0 group-hover:opacity-100 transition"
                  >
                    {l("整月", "Month")}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* MODE 3: DAY CALENDAR GRID */}
      {mode === "day" && (
        <div key={`day-mode-${curMonthKey}`} className="pv-tab-in space-y-2">
          {/* Quick jump pills for months that actually have photos */}
          {monthsWithPhotos.length > 1 && (
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
              {monthsWithPhotos.slice(0, 8).map((ym) => {
                const p = parseDatePrefix(ym)!;
                const isViewing = ym === curMonthKey;
                const cnt = countByMonth.get(ym) ?? 0;
                return (
                  <button
                    key={ym}
                    type="button"
                    onClick={() => setViewYm({ year: p.year, month: p.month! })}
                    className={`px-2 py-0.5 text-[10px] tabular-nums transition shrink-0 ${
                      isViewing
                        ? "bg-white/[0.13] text-zinc-100 font-semibold"
                        : "bg-white/[0.03] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.07]"
                    }`}
                  >
                    {isEn
                      ? p.year === viewYm.year
                        ? MONTH_SHORT_EN[p.month! - 1]
                        : `${MONTH_SHORT_EN[p.month! - 1]} ${p.year}`
                      : p.year === viewYm.year
                        ? `${p.month}月`
                        : `${p.year}/${p.month}月`}
                    <span className="ml-1 opacity-60">{cnt}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Weekday header */}
          <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-zinc-500 font-medium">
            {weekdays.map((w) => (
              <div key={w} className="py-0.5">
                {w}
              </div>
            ))}
          </div>

          {/* Calendar days grid */}
          <div className="grid grid-cols-7 gap-1">
            {cells.map((cell, idx) => {
              if (!cell) {
                return <div key={`empty-${idx}`} className="h-10" />;
              }
              const hasPhotos = cell.count > 0;
              const isSelected = selectedDate === cell.key;
              const inSelectedPeriod =
                (isWholeMonthSelected || isWholeYearSelected) && hasPhotos;

              return (
                <button
                  key={cell.key}
                  type="button"
                  disabled={!hasPhotos}
                  onClick={() => {
                    onSelect(isSelected ? null : cell.key);
                    onClose();
                  }}
                  title={
                    hasPhotos
                      ? l(
                          `${cell.key} / ${cell.count} 张`,
                          `${cell.key} / ${cell.count} ${cell.count === 1 ? "shot" : "shots"}`,
                        )
                      : l(`${cell.key} / 无拍摄`, `${cell.key} / No photos`)
                  }
                  className={`h-10 flex flex-col items-center justify-center leading-none transition-all ${
                    isSelected
                      ? "bg-amber-500 text-[var(--pv-accent-fg)] font-bold shadow-amber-500/25 scale-[1.03]"
                      : inSelectedPeriod
                        ? "bg-amber-500/20 text-amber-200 border border-amber-400/40 font-semibold"
                        : hasPhotos
                          ? "bg-white/[0.05] hover:bg-amber-500/20 text-zinc-100 hover:text-amber-200 border border-white/[0.07] hover:border-amber-400/40 active:scale-95"
                          : "text-zinc-600/45 cursor-default"
                  }`}
                >
                  <span className="text-[11.5px] tabular-nums">{cell.day}</span>
                  {hasPhotos && (
                    <span
                      className={`text-[9px] tabular-nums mt-0.5 ${
                        isSelected ? "text-[var(--pv-accent-fg-muted)] font-semibold" : "text-amber-400/90"
                      }`}
                    >
                      {cell.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Footer legend / active filter clear */}
      <div className="pt-1.5 border-t border-white/[0.06] flex items-center justify-between text-[10px] text-zinc-500">
        <span>
          {mode === "day"
            ? l(
                "点顶部年/月可快速跳转，高亮数字为当日张数",
                "Click year/month above to jump; highlighted numbers show daily count",
              )
            : mode === "month"
              ? l(
                  "点击进入该月选日，悬停可一键筛选整月",
                  "Click a month to pick a day; hover to filter the whole month",
                )
              : l(
                  "点击进入该年选月，悬停可一键筛选全年",
                  "Click a year to pick a month; hover to filter the whole year",
                )}
        </span>
        {selectedDate && (
          <button
            type="button"
            onClick={() => {
              onSelect(null);
              onClose();
            }}
            className="text-amber-300 hover:text-amber-200 flex items-center gap-0.5 font-medium shrink-0 ml-2"
          >
            <X className="w-3 h-3" />
            {l("清除", "Clear")}
          </button>
        )}
      </div>
    </div>
  );
};
