import React from "react";

interface BrandIconProps {
  className?: string;
}

/**
 * Koma 拾帧 Official Brand Icon
 */
export const BrandIcon: React.FC<BrandIconProps> = ({ className = "w-6 h-6" }) => (
  <img
    src="/icon.png"
    alt="Koma 拾帧"
    draggable={false}
    className={`object-contain select-none ${className}`}
  />
);
