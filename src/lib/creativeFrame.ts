export type FrameStyle = "galleryWhite" | "darkroomBlack" | "polaroid" | "blurBackdrop";
export type FramePadding = "compact" | "standard" | "wide";

export function layoutCreativeFrame(
  srcW: number,
  srcH: number,
  style: FrameStyle,
  padding: FramePadding,
  maxLongEdge: number,
  inset = 1,
) {
  function layout(scale: number) {
    const photoW = Math.max(1, Math.round(srcW * scale));
    const photoH = Math.max(1, Math.round(srcH * scale));
    const shortSide = Math.min(photoW, photoH);
    const padMult = padding === "compact" ? 0.042 : padding === "wide" ? 0.085 : 0.06;
    const sidePad = Math.max(18, Math.round(shortSide * padMult * inset));
    const topPad = sidePad;
    const bottomPad = style === "polaroid"
      ? Math.max(Math.round(shortSide * 0.2), Math.round(sidePad * 2.9))
      : Math.max(Math.round(shortSide * 0.145), Math.round(sidePad * 2.2));
    return { photoW, photoH, shortSide, sidePad, topPad, bottomPad,
      totalW: photoW + sidePad * 2, totalH: photoH + topPad + bottomPad };
  }
  let dimensions = layout(1);
  if (Math.max(dimensions.totalW, dimensions.totalH) > maxLongEdge) {
    let lower = 0;
    let upper = 1;
    for (let i = 0; i < 24; i++) {
      const scale = (lower + upper) / 2;
      const test = layout(scale);
      if (Math.max(test.totalW, test.totalH) <= maxLongEdge) lower = scale;
      else upper = scale;
    }
    dimensions = layout(lower);
  }
  return dimensions;
}
