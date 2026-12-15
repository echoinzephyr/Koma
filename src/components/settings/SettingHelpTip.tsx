import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HelpCircle } from "lucide-react";

interface TipCoords {
  top: number;
  left: number;
  placement: "top" | "bottom";
}

export const SettingHelpTip: React.FC<{
  text?: string | null;
  children: React.ReactNode;
  className?: string;
  showIcon?: boolean;
}> = ({ text, children, className = "", showIcon = false }) => {
  const trimmed = text?.trim() || "";
  const triggerRef = useRef<HTMLDivElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const tipId = useId();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<TipCoords | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setOpen(false);
    setCoords(null);
  }, [clearTimer]);

  const scheduleShow = useCallback(
    (delayMs: number) => {
      if (!trimmed) return;
      clearTimer();
      if (delayMs <= 0) {
        setOpen(true);
        return;
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setOpen(true);
      }, delayMs);
    },
    [trimmed, clearTimer],
  );

  useEffect(() => clearTimer, [clearTimer]);

  // Dismiss immediately if the user scrolls or resizes while a tooltip is open
  useEffect(() => {
    if (!open) return;
    const onDismiss = () => hide();
    window.addEventListener("scroll", onDismiss, true);
    window.addEventListener("resize", onDismiss);
    return () => {
      window.removeEventListener("scroll", onDismiss, true);
      window.removeEventListener("resize", onDismiss);
    };
  }, [open, hide]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const tipRect = tipRef.current?.getBoundingClientRect();
    const tipW = tipRect?.width ?? 280;
    const tipH = tipRect?.height ?? 48;
    const margin = 12;
    const gap = 8;

    const spaceBelow = window.innerHeight - rect.bottom;
    const placement: "top" | "bottom" =
      spaceBelow >= tipH + gap + margin || rect.top < tipH + gap + margin
        ? "bottom"
        : "top";

    const top =
      placement === "bottom"
        ? Math.min(window.innerHeight - tipH - margin, rect.bottom + gap)
        : Math.max(margin, rect.top - tipH - gap);

    const left = Math.max(
      margin,
      Math.min(window.innerWidth - tipW - margin, rect.left),
    );

    setCoords({ top, left, placement });
  }, [open, trimmed]);

  if (!trimmed) {
    return <div className={className}>{children}</div>;
  }

  return (
    <>
      <div
        ref={triggerRef}
        className={`oa-help-trigger ${className}`}
        aria-describedby={open ? tipId : undefined}
        onPointerEnter={() => scheduleShow(180)}
        onPointerLeave={hide}
        onPointerDown={hide}
        onFocus={() => scheduleShow(0)}
        onBlur={hide}
      >
        {children}
        {showIcon && (
          <HelpCircle
            className="oa-help-icon"
            aria-hidden="true"
            strokeWidth={1.8}
          />
        )}
      </div>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={tipRef}
            id={tipId}
            role="tooltip"
            className="oa-help-tip"
            data-placement={coords?.placement ?? "bottom"}
            style={{
              top: coords ? `${coords.top}px` : "-9999px",
              left: coords ? `${coords.left}px` : "-9999px",
              opacity: coords ? 1 : 0,
            }}
          >
            {trimmed}
          </div>,
          document.body,
        )}
    </>
  );
};
