import React, { useId } from "react";

interface BrandIconProps {
  className?: string;
}

/**
 * Koma Official Minimalist Geometric Mark (B + V1 Fusion)
 * Chamfered SD Card Photo Window × 45° Tapered Kinetic Slash Arrow
 * Palette: Graphite Black #18191C · Warm White #F3F2ED · Titanium Silver #B8C2CE · Electric Lime #D5ED65
 */
export const BrandIcon: React.FC<BrandIconProps> = ({ className = "w-6 h-6" }) => {
  const uid = useId().replace(/:/g, "");
  const bgId = `pv-bg-${uid}`;
  const clipId = `pv-card-${uid}`;

  return (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="50" y1="3" x2="50" y2="97" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1A1B1F" />
          <stop offset="100%" stopColor="#16171A" />
        </linearGradient>
        <clipPath id={clipId}>
          <path d="M24.5 19.0 H49.0 L69.5 39.5 V75.0 A6.0 6.0 0 0 1 63.5 81.0 H24.5 A6.0 6.0 0 0 1 18.5 75.0 V25.0 A6.0 6.0 0 0 1 24.5 19.0 Z" />
        </clipPath>
      </defs>

      <rect x="3.2" y="3.2" width="93.6" height="93.6" rx="21.8" fill={`url(#${bgId})`} />

      <g clipPath={`url(#${clipId})`}>
        <rect x="18.5" y="19.0" width="51.0" height="62.0" fill="#F3F2ED" />
        <rect x="24.5" y="49.3" width="39.0" height="26.4" rx="3.6" fill={`url(#${bgId})`} />
        <polygon points="27.8,73.0 39.8,55.8 50.5,73.0" fill="#B8C2CE" />
        <polygon points="43.5,73.0 51.2,61.6 59.8,73.0" fill="#B8C2CE" />
        <circle cx="55.5" cy="55.4" r="2.8" fill="#F3F2ED" />
        <g transform="translate(69 29.5) rotate(-45)">
          <rect x="-14.8" y="-7.0" width="42" height="14.0" fill={`url(#${bgId})`} />
        </g>
      </g>

      <g transform="translate(69 29.5) rotate(-45)">
        <polygon points="-12.2,0 8.3,-3.8 8.3,3.8" fill="#D5ED65" />
        <polygon points="23.8,0 5.8,-12.2 5.8,12.2" fill="#D5ED65" />
      </g>
    </svg>
  );
};
