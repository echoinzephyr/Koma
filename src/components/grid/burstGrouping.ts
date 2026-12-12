import type { MediaAsset } from "../../types/media";
export interface Stack {
  ids: string[];
  cover: string;
}
export function displayStacks(assets: MediaAsset[], stacks: Stack[], expandedKeys: string[]) {
  const expandedSet = new Set(expandedKeys);
  const burstMetaMap = new Map<
    string,
    { key: string; ids: string[]; count: number; expanded: boolean; isHead: boolean }
  >();
  if (!stacks.length) return { visibleAssets: assets, burstMetaMap };
  const hidden = new Set<string>();
  for (const { ids, cover } of stacks) {
    const key = ids[0] + "__" + ids.length;
    const expanded = expandedSet.has(key);
    ids.forEach((id, i) => {
      if (!expanded && cover !== id) hidden.add(id);
      else
        burstMetaMap.set(id, {
          key,
          ids,
          count: ids.length,
          expanded,
          isHead: !expanded || i === 0,
        });
    });
  }
  return { visibleAssets: assets.filter((a) => !hidden.has(a.id)), burstMetaMap };
}
