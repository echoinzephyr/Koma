export interface MarqueeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MarqueeGeometryParams {
  containerLeft: number;
  containerTop: number;
  containerClientWidth: number;
  containerClientHeight: number;
  scrollTop: number;
  anchorContentX: number;
  anchorContentY: number;
  currentClientX: number;
  currentClientY: number;
}

/**
 * Converts a drag anchor (in scroll-content coordinates) and the current
 * pointer position (in viewport client coordinates) into a container-relative
 * rectangle clamped to the visible scroll viewport.
 */
export function computeMarqueeRect(params: MarqueeGeometryParams): MarqueeRect {
  const startRelX = params.anchorContentX;
  const startRelY = params.anchorContentY - params.scrollTop;
  const curRelX = params.currentClientX - params.containerLeft;
  const curRelY = params.currentClientY - params.containerTop;

  const left = Math.max(0, Math.min(startRelX, curRelX));
  const right = Math.min(
    params.containerClientWidth,
    Math.max(startRelX, curRelX),
  );
  const top = Math.max(0, Math.min(startRelY, curRelY));
  const bottom = Math.min(
    params.containerClientHeight,
    Math.max(startRelY, curRelY),
  );

  return {
    left,
    top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}
