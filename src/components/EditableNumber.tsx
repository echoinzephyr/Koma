import React, { useEffect, useRef, useState } from "react";
import {
  formatEditableNumber,
  inferDecimals,
  parseAndClampEditableNumber,
} from "../lib/editableNumber";

export interface EditableNumberProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Multiplier between stored value and displayed/typed value (e.g. 100 for 0..1 shown as 0..100%). */
  displayScale?: number;
  /** Decimal digits shown in display and edit modes. */
  decimals?: number;
  /** Unit suffix shown in display mode (e.g. "%", "px", " EV", "°"). */
  suffix?: string;
  /** Show leading "+" for positive numbers in display mode. */
  showSign?: boolean;
  /** Optional custom display formatter. */
  format?: (value: number) => string;
  onCommit: (next: number) => void;
  disabled?: boolean;
  className?: string;
  inputClassName?: string;
  title?: string;
  ariaLabel?: string;
}

export const EditableNumber: React.FC<EditableNumberProps> = ({
  value,
  min,
  max,
  step = 1,
  displayScale = 1,
  decimals,
  suffix = "",
  showSign = false,
  format,
  onCommit,
  disabled = false,
  className = "",
  inputClassName = "",
  title = "点击直接输入数值",
  ariaLabel,
}) => {
  const displayDecimals =
    decimals !== undefined ? decimals : inferDecimals(step, displayScale);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelledRef = useRef(false);

  const rawEditString = () => {
    const scaled = value * displayScale;
    const clean = Math.abs(scaled) < 1e-9 ? 0 : scaled;
    return clean.toFixed(displayDecimals);
  };

  useEffect(() => {
    if (!editing) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [editing]);

  const startEdit = () => {
    if (disabled) return;
    cancelledRef.current = false;
    setDraft(rawEditString());
    setEditing(true);
  };

  const commit = (text: string) => {
    const parsed = parseAndClampEditableNumber(text, {
      min,
      max,
      step,
      displayScale,
      decimals: displayDecimals,
    });
    setEditing(false);
    if (parsed !== null && parsed !== value) {
      onCommit(parsed);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      commit(draft);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      cancelledRef.current = true;
      setEditing(false);
      return;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      const base =
        parseAndClampEditableNumber(draft, {
          min,
          max,
          step,
          displayScale,
          decimals: displayDecimals,
        }) ?? value;
      const delta = (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
      const next = Math.max(min, Math.min(max, base + delta));
      const factor = Math.pow(10, 6);
      const cleanNext = Math.round(next * factor) / factor;
      onCommit(cleanNext);
      const scaled = cleanNext * displayScale;
      setDraft((Math.abs(scaled) < 1e-9 ? 0 : scaled).toFixed(displayDecimals));
    }
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="text"
        inputMode="decimal"
        data-editable-number-input="true"
        aria-label={ariaLabel}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          if (cancelledRef.current) {
            cancelledRef.current = false;
            return;
          }
          commit(draft);
        }}
        className={`px-1 py-0 rounded bg-[var(--pv-input)] border border-amber-400/70 text-amber-200 font-semibold tabular-nums text-right focus:outline-none focus:ring-1 focus:ring-amber-400/40 ${inputClassName}`}
      />
    );
  }

  const label = format
    ? format(value)
    : formatEditableNumber(value, {
        displayScale,
        decimals: displayDecimals,
        suffix,
        showSign,
      });

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={startEdit}
      title={disabled ? undefined : title}
      aria-label={ariaLabel}
      className={`px-1 py-0 rounded border border-transparent hover:border-white/[0.16] hover:bg-white/[0.06] tabular-nums text-right transition cursor-text disabled:cursor-default disabled:hover:border-transparent disabled:hover:bg-transparent ${className}`}
    >
      {label}
    </button>
  );
};
