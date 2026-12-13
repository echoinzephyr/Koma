import React, { useId } from "react";

export type BrandIconVariant = "small" | "medium" | "large";

interface BrandIconProps {
  className?: string;
  /**
   * Optical sizing tier:
   * - "small"  (16–24px): ultra-crisp squircle + bold luminous frame + swallow (TitleBar)
   * - "medium" (32–48px): simplified sprockets + enlarged center frame
   * - "large"  (56px+):   full darkroom filmstrip with viewfinder ticks & burst echoes (WelcomeView)
   */
  variant?: BrandIconVariant;
  /**
   * When true (default), accent color automatically follows the active app theme
   * (Amber Gold by default, Electric Lime when switched in Settings).
   * When false, locks to the signature Electric Lime (#D5ED65).
   */
  followTheme?: boolean;
}

export const SWALLOW_PATH =
  "M 45.5 52.5 C 53.8 52.5, 61.2 55.2, 65.8 59.4 C 69 57.2, 73 55.2, 77.5 56.3 C 79.3 56.8, 81 58, 82.5 58.6 C 80 59.6, 78.5 60.9, 76.7 62.6 C 73.6 66.2, 71.2 71.8, 65.6 78 C 66.1 72.5, 65.3 68.8, 62.4 66.9 C 58 69.4, 52.2 72.8, 46 74.6 C 50.3 70.9, 54.2 67.7, 57.3 64.6 C 53 65.8, 49.1 66.6, 44.8 66.6 C 49.4 63.7, 54.1 61.2, 58.4 59.6 C 54.3 56.6, 50.1 54.4, 45.5 52.5 Z";

/**
 * Koma 拾帧 Optical-Sized Vector Brand Icon (Theme-Aware)
 */
export const BrandIcon: React.FC<BrandIconProps> = ({
  className = "w-6 h-6",
  variant = "small",
  followTheme = true,
}) => {
  const uid = useId().replace(/:/g, "");
  const bgId = `koma_bg_${uid}`;
  const accId = `koma_acc_${uid}`;
  const rimId = `koma_rim_${uid}`;
  const glId = `koma_gl_${uid}`;

  const accentStart = followTheme ? "var(--color-amber-300, #fcd34d)" : "#DDF279";
  const accentEnd = followTheme ? "var(--color-amber-500, #f59e0b)" : "#B3DF39";
  const accentMid = followTheme ? "var(--color-amber-400, #fbbf24)" : "#D5ED65";
  const swallowFill = followTheme ? "var(--pv-accent-fg, #101318)" : "#101318";
  const squircleStroke = variant === "small" ? 4.5 : variant === "medium" ? 2.8 : 2;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      aria-label="Koma 拾帧"
      className={`select-none shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={bgId} x1="14" y1="6" x2="114" y2="122" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2a3040" />
          <stop offset="48%" stopColor="#171a23" />
          <stop offset="100%" stopColor="#0c0e14" />
        </linearGradient>
        <linearGradient id={accId} x1="36" y1="34" x2="92" y2="94" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={accentStart} />
          <stop offset="100%" stopColor={accentEnd} />
        </linearGradient>
        <linearGradient id={rimId} x1="18" y1="6" x2="110" y2="122" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="rgba(255,255,255,0.32)" />
          <stop offset="48%" stopColor="rgba(255,255,255,0.08)" />
          <stop offset="100%" stopColor={accentMid} stopOpacity="0.42" />
        </linearGradient>
        <radialGradient id={glId} cx="50%" cy="52%" r="48%">
          <stop offset="0%" stopColor={accentMid} stopOpacity="0.34" />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </radialGradient>
      </defs>

      {/* Darkroom Squircle Base */}
      <rect x="6" y="6" width="116" height="116" rx="28" fill={`url(#${bgId})`} />
      <rect
        x="7.5"
        y="7.5"
        width="113"
        height="113"
        rx="26.5"
        fill="none"
        stroke={`url(#${rimId})`}
        strokeWidth={squircleStroke}
      />
      <circle cx="64" cy="64" r="46" fill={`url(#${glId})`} />

      {variant === "small" && (
        <>
          <rect x="24" y="25" width="80" height="78" rx="19" fill={`url(#${accId})`} />
          <g transform="translate(64,64) scale(1.62) translate(-64,-64)">
            <path d={SWALLOW_PATH} fill={swallowFill} />
          </g>
        </>
      )}

      {variant === "medium" && (
        <>
          <rect
            x="15"
            y="24"
            width="98"
            height="80"
            rx="14"
            fill="#0d0f15"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth="2"
          />
          <rect x="26" y="30" width="18" height="7" rx="3" fill="rgba(255,255,255,0.28)" />
          <rect x="84" y="30" width="18" height="7" rx="3" fill="rgba(255,255,255,0.28)" />
          <rect x="26" y="91" width="18" height="7" rx="3" fill="rgba(255,255,255,0.28)" />
          <rect x="84" y="91" width="18" height="7" rx="3" fill="rgba(255,255,255,0.28)" />
          <rect x="33" y="42" width="62" height="44" rx="11" fill={`url(#${accId})`} />
          <g transform="translate(64,64) scale(1.18) translate(-64,-64)">
            <path d={SWALLOW_PATH} fill={swallowFill} />
          </g>
        </>
      )}

      {variant === "large" && (
        <>
          {/* Subtle Viewfinder Corner Brackets */}
          <path
            d="M 20 28 L 20 22 Q 20 20 22 20 L 28 20"
            fill="none"
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M 100 20 L 106 20 Q 108 20 108 22 L 108 28"
            fill="none"
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M 20 100 L 20 106 Q 20 108 22 108 L 28 108"
            fill="none"
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M 100 108 L 106 108 Q 108 108 108 106 L 108 100"
            fill="none"
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="1.8"
            strokeLinecap="round"
          />

          {/* Precision Cinema Filmstrip */}
          <rect
            x="14"
            y="29"
            width="100"
            height="70"
            rx="12"
            fill="#0c0e14"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth="1.4"
          />
          <rect x="23" y="34" width="12" height="5.5" rx="2.4" fill="rgba(255,255,255,0.24)" />
          <rect x="58" y="34" width="12" height="5.5" rx="2.4" fill="rgba(255,255,255,0.62)" />
          <rect x="93" y="34" width="12" height="5.5" rx="2.4" fill="rgba(255,255,255,0.24)" />
          <rect x="23" y="88.5" width="12" height="5.5" rx="2.4" fill="rgba(255,255,255,0.24)" />
          <rect x="58" y="88.5" width="12" height="5.5" rx="2.4" fill="rgba(255,255,255,0.62)" />
          <rect x="93" y="88.5" width="12" height="5.5" rx="2.4" fill="rgba(255,255,255,0.24)" />

          {/* Left & Right Burst Echo Frames */}
          <rect x="17" y="44" width="21" height="40" rx="5" fill="#1b1f2c" />
          <rect x="90" y="44" width="21" height="40" rx="5" fill="#1b1f2c" />
          <g opacity="0.22" transform="translate(27,67) scale(0.42) translate(-64,-64)">
            <path d={SWALLOW_PATH} fill="#ffffff" />
          </g>
          <g opacity="0.22" transform="translate(101,60) scale(0.42) translate(-64,-64)">
            <path d={SWALLOW_PATH} fill="#ffffff" />
          </g>

          {/* Center Picked Hero Frame */}
          <rect x="42" y="43" width="44" height="42" rx="8.5" fill={`url(#${accId})`} />
          <g transform="translate(64,64) scale(0.94) translate(-64,-64)">
            <path d={SWALLOW_PATH} fill={swallowFill} />
          </g>
        </>
      )}
    </svg>
  );
};
