import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export interface DarkSelectOption<T extends string | number> {
  value: T;
  label: string;
  desc?: string;
}

interface DarkSelectProps<T extends string | number> {
  value: T;
  options: DarkSelectOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
  align?: "left" | "right";
}

export function DarkSelect<T extends string | number>({
  value,
  options,
  onChange,
  disabled = false,
  className = "",
  align = "right",
}: DarkSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    minWidth: number;
    openUp: boolean;
  } | null>(null);

  const selected = options.find((o) => o.value === value) ?? options[0];

  const computePos = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const estHeight = Math.min(280, options.length * 34 + 14);
    const spaceBelow = window.innerHeight - rect.bottom - 10;
    const openUp = spaceBelow < estHeight && rect.top > estHeight;
    const minWidth = Math.max(rect.width, 168);
    const rawLeft = align === "right" ? rect.right - minWidth : rect.left;
    const left = Math.max(10, Math.min(rawLeft, window.innerWidth - minWidth - 10));
    const top = openUp ? rect.top - 6 : rect.bottom + 6;
    setPos({ top, left, minWidth, openUp });
  };

  useEffect(() => {
    if (!open) return;
    computePos();

    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onResizeOrScroll = () => computePos();

    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
    };
  }, [open, options.length, align]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          if (!open) computePos();
          setOpen((v) => !v);
        }}
        className={`inline-flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#0b0d12] border text-[11px] text-zinc-200 transition focus:outline-none disabled:opacity-45 ${
          open
            ? "border-amber-500/60 bg-[#0f121a]"
            : "border-white/[0.1] hover:border-white/[0.2] hover:bg-[#0e1118]"
        } ${className}`}
      >
        <span className="truncate">{selected?.label ?? ""}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform duration-150 ${
            open ? "rotate-180 text-amber-400" : ""
          }`}
        />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              left: pos.left,
              top: pos.top,
              minWidth: pos.minWidth,
              transform: pos.openUp ? "translateY(-100%)" : undefined,
            }}
            className="z-[80]"
          >
            <div className="pv-popover-in max-h-72 overflow-y-auto py-1.5 px-1 rounded-xl bg-[#161923]/98 border border-white/[0.12] shadow-2xl shadow-black/70 backdrop-blur-xl">
              {options.map((opt) => {
                const active = opt.value === value;
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-lg text-left text-[11px] flex items-center justify-between gap-3 transition ${
                      active
                        ? "bg-amber-500/15 text-amber-300 font-medium"
                        : "text-zinc-200 hover:bg-white/[0.07]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate">{opt.label}</div>
                      {opt.desc && (
                        <div className="text-[10px] text-zinc-500 truncate mt-0.5">
                          {opt.desc}
                        </div>
                      )}
                    </div>
                    {active && <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
