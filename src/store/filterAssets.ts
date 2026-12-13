import type {
  ColorLabel,
  FlagFilter,
  FormatFilter,
  MediaAsset,
  SortMode,
} from "../types/media";

export interface AssetFilterCriteria {
  assets: MediaAsset[];
  formatFilter: FormatFilter;
  flagFilter: FlagFilter;
  colorLabelFilter: ColorLabel | "all";
  minRating: number;
  selectedDate: string | null;
  lensFilter: string | null;
  editedOnly: boolean;
  searchQuery: string;
  sortMode: SortMode;
}

// Several panels need the same ordering on every navigation event. Asset updates
// replace the array, so each immutable snapshot only needs its last filter result.
const cache = new WeakMap<MediaAsset[], { key: string; rows: MediaAsset[] }>();

export function selectFilteredAssets(state: AssetFilterCriteria): MediaAsset[] {
  const key = JSON.stringify([
    state.formatFilter,
    state.flagFilter,
    state.colorLabelFilter,
    state.minRating,
    state.selectedDate,
    state.lensFilter,
    state.editedOnly,
    state.searchQuery,
    state.sortMode,
  ]);
  const hit = cache.get(state.assets);
  if (hit?.key === key) return hit.rows;
  const q = state.searchQuery.trim().toLowerCase();
  const list = state.assets.filter((a) => {
    if (state.selectedDate && !a.dateGroup.startsWith(state.selectedDate)) {
      return false;
    }
    if (state.lensFilter && (a.exif.lensModel ?? "") !== state.lensFilter) {
      return false;
    }
    if (state.editedOnly && !a.editRecipe) return false;
    if (state.minRating > 0 && a.rating < state.minRating) return false;
    if (
      state.colorLabelFilter !== "all" &&
      (a.colorLabel ?? "none") !== state.colorLabelFilter
    ) {
      return false;
    }

    switch (state.formatFilter) {
      case "paired":
        if (a.kind !== "pairedRawJpg" && a.kind !== "pairedRawHif")
          return false;
        break;
      case "raw":
        if (!a.rawPath) return false;
        break;
      case "jpg":
        if (!a.jpgPath && !a.hifPath) return false;
        break;
      case "video":
        if (a.kind !== "video") return false;
        break;
    }

    switch (state.flagFilter) {
      case "picked":
        if (a.flag !== "picked") return false;
        break;
      case "unflagged":
        if (a.flag !== "none") return false;
        break;
      case "hideRejected":
        if (a.flag === "rejected") return false;
        break;
      case "rejected":
        if (a.flag !== "rejected") return false;
        break;
    }

    if (q) {
      const hay =
        `${a.stem} ${a.exif.cameraModel ?? ""} ${a.exif.lensModel ?? ""} ${a.dateGroup}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const sorted = [...list];
  sorted.sort((a, b) => {
    switch (state.sortMode) {
      case "timeDesc":
        return (
          b.capturedAt.localeCompare(a.capturedAt) ||
          b.stem.localeCompare(a.stem)
        );
      case "timeAsc":
        return (
          a.capturedAt.localeCompare(b.capturedAt) ||
          a.stem.localeCompare(b.stem)
        );
      case "nameAsc":
        return a.stem.localeCompare(b.stem);
      case "nameDesc":
        return b.stem.localeCompare(a.stem);
      case "ratingDesc":
        return b.rating - a.rating || b.capturedAt.localeCompare(a.capturedAt);
      case "sizeDesc":
        return b.totalSizeBytes - a.totalSizeBytes;
      case "sizeAsc":
        return a.totalSizeBytes - b.totalSizeBytes;
    }
  });
  cache.set(state.assets, { key, rows: sorted });
  return sorted;
}
