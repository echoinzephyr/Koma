import type { MediaAsset, EditRecipe } from "../types/media";

export type QuickChanges = Partial<
  Pick<EditRecipe, "exposure" | "temperature" | "contrast">
>;

export function selectedAssets(assets: MediaAsset[], ids: string[]) {
  if (!ids.length) return [];
  if (ids.length === 1) {
    const asset = assets.find((a) => a.id === ids[0]);
    return asset ? [asset] : [];
  }
  const byId = new Map(assets.map((a) => [a.id, a]));
  return ids.map((id) => byId.get(id)).filter((a): a is MediaAsset => !!a);
}

export function previewPhoto(selection: MediaAsset[], activeId: string | null) {
  const focused = selection.find(
    (a) => a.id === activeId && a.kind !== "video",
  );
  if (focused) return focused;
  for (let i = selection.length - 1; i >= 0; i--) {
    if (selection[i].kind !== "video") return selection[i];
  }
}

export function selectionSummary(selection: MediaAsset[]) {
  let videos = 0,
    bytes = 0,
    rated = 0,
    picked = 0,
    rejected = 0,
    edited = 0;
  let start = "",
    end = "";
  const cameras = new Set<string>();
  const lenses = new Set<string>();
  for (const a of selection) {
    if (a.kind === "video") videos++;
    if (a.rating) rated++;
    if (a.flag === "picked") picked++;
    if (a.flag === "rejected") rejected++;
    if (a.editRecipe) edited++;
    bytes += a.totalSizeBytes;
    if (a.exif.cameraModel) cameras.add(a.exif.cameraModel);
    if (a.exif.lensModel) lenses.add(a.exif.lensModel);
    if (a.capturedAt) {
      if (!start || a.capturedAt < start) start = a.capturedAt;
      if (a.capturedAt > end) end = a.capturedAt;
    }
  }
  return {
    videos,
    photos: selection.length - videos,
    bytes,
    picked,
    rejected,
    rated,
    edited,
    start,
    end,
    cameras,
    lenses,
  };
}
