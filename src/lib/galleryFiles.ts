import type { MediaAsset } from "../types/media";

export function sourcePaths(asset: MediaAsset) {
  return [
    asset.rawPath,
    asset.jpgPath,
    asset.hifPath,
    asset.videoPath,
    asset.sidecarXml,
  ].filter((p): p is string => !!p);
}

export function fileName(path: string) {
  return path.slice(
    Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1,
  );
}

// Windows filenames are compared with their extension. A RAW+JPG pair is
// one shot with two different filenames, not a conflict.
export function fileIndex(assets: MediaAsset[]) {
  const paths = new Set<string>();
  const folders = new Map<string, MediaAsset>();
  const first = new Map<string, MediaAsset>();
  const conflicts = new Map<string, MediaAsset[]>();
  for (const asset of assets) {
    if (!folders.has(asset.folder)) folders.set(asset.folder, asset);
    for (const path of sourcePaths(asset)) {
      if (paths.has(path)) continue;
      paths.add(path);
      const name = fileName(path).toLowerCase();
      const prior = first.get(name);
      if (!prior) first.set(name, asset);
      else {
        const group = conflicts.get(name);
        if (group) group.push(asset);
        else conflicts.set(name, [prior, asset]);
      }
    }
  }
  return { paths, folders, conflicts };
}
