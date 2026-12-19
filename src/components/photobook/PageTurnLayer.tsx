import React, { useLayoutEffect, useRef } from "react";

interface PageTurnLayerProps {
  forward: boolean;
  oldContent: React.ReactNode;
  newContent: React.ReactNode;
  reducedMotion: boolean;
}

const SLICE_COUNT = 10;

export const PageTurnLayer: React.FC<PageTurnLayerProps> = ({
  forward,
  oldContent,
  newContent,
  reducedMotion,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || reducedMotion) return;
    const sliceW = el.clientWidth / SLICE_COUNT;
    const dir = forward ? 1 : -1;
    const tracks: Keyframe[][] = Array.from({ length: SLICE_COUNT }, () => []);

    const steps = 32;
    for (let s = 0; s <= steps; s++) {
      const progress = ((1 - Math.cos((Math.PI * s) / steps)) / 2) * Math.PI;
      let x = 0;
      let z = 0;
      for (let i = 0; i < SLICE_COUNT; i++) {
        const angle =
          progress + Math.sin(progress) * (0.45 - (0.9 * (i + 0.5)) / SLICE_COUNT);
        const shade = Math.sin(progress) * 0.17;
        tracks[i].push({
          transform: `translate3d(${x.toFixed(2)}px,0,${z.toFixed(2)}px) rotateY(${(-dir * angle).toFixed(4)}rad)`,
          "--shade": shade.toFixed(3),
        } as Keyframe);
        x += dir * sliceW * Math.cos(angle);
        z += sliceW * Math.sin(angle);
      }
    }

    const anims = Array.from(el.children, (child, idx) =>
      child.animate(tracks[idx], { duration: 580, fill: "both" }),
    );
    return () => {
      anims.forEach((a) => a.cancel());
    };
  }, [forward, reducedMotion]);

  if (reducedMotion) return null;

  return (
    <div
      className={"pb-leaves " + (forward ? "is-forward" : "is-backward")}
      aria-hidden="true"
    >
      <div className="pb-standing">{oldContent}</div>
      <div className="pb-turning" ref={containerRef}>
        {Array.from({ length: SLICE_COUNT }, (_, idx) => {
          const frontOffset = forward
            ? 50 + (idx * 50) / SLICE_COUNT
            : 50 - ((idx + 1) * 50) / SLICE_COUNT;
          const backOffset = 100 - 50 / SLICE_COUNT - frontOffset;
          return (
            <div
              key={idx}
              className="pb-slice"
              style={{ width: `calc(${100 / SLICE_COUNT}% + 0.7px)` }}
            >
              <div className="pb-front">
                <div
                  className="pb-slice-inner"
                  style={{ "--offset": `-${frontOffset}cqw` } as React.CSSProperties}
                >
                  {oldContent}
                </div>
              </div>
              <div className="pb-back">
                <div
                  className="pb-slice-inner"
                  style={{ "--offset": `-${backOffset}cqw` } as React.CSSProperties}
                >
                  {newContent}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
