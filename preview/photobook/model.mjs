export const pad = (n) => String(n).padStart(2, "0");
export const dirs = ["湘南海岸", "七月散步"];
export function day(dir, id) {
  return !dir && id < 5 ? "2026.06.21" : "2026.07.05";
}
export const formats = ["JPG", "RAW+JPG", "仅 RAW"];
export const files = (ids, fmt) =>
  ids.flatMap((i) => {
    const base = "DSC0" + String(126 + i).padStart(4, "0");
    return (fmt === 1 ? ["ARW", "JPG"] : fmt === 2 ? ["ARW"] : ["JPG"]).map(
      (ext) => base + "." + ext,
    );
  });
export function scopes(selected, picked) {
  const offer = (scope, ids) => ({
    scope,
    ids,
    label: "导出" + scope + " " + ids.length + " 张",
  });
  const all = offer("入选", picked);
  return selected.length ? [offer("选中", selected), all] : [all];
}
export function flags(draft, ids, flag) {
  const marks = { ...draft.marks };
  for (const id of ids) marks[id] = flag;
  const list = draft.ids.filter((id) => marks[id] === "pick");
  for (const id of ids)
    if (marks[id] === "pick" && !list.includes(id)) list.push(id);
  return {
    ...draft,
    marks,
    ids: list,
    cover: list.includes(draft.cover) ? draft.cover : (list[0] ?? null),
  };
}
export function snapshot(draft) {
  const { title, dir, ids, cover, layout } = draft;
  return { title: title.trim(), dir, ids: [...ids], cover, layout };
}
export function pages(album, annual) {
  const order = [album.cover, ...album.ids.filter((i) => i !== album.cover)];
  if (!album.ids.length) return [];
  const result = [];
  for (let i = 0; i < order.length;) {
    const size = annual ? [4, 2, 1, 5][result.length % 4] : 3;
    result.push(order.slice(i, i + size));
    i += size;
  }
  return result;
}
export function initial() {
  const draft = (dir, title, ids) =>
    flags({ title, dir, ids: [], marks: {}, layout: 1 }, ids, "pick");
  return {
    drafts: [
      draft(0, "海风来信", [6, 1, 3, 4, 8, 9]),
      draft(1, "七月散步", []),
    ],
    albums: [
      snapshot(draft(0, "湘南，夏日", [6, 1, 2, 0, 3, 4, 5, 7, 8, 9, 10, 11])),
      snapshot(draft(0, "沿海列车", [1, 0, 2, 3, 11, 10])),
      snapshot(draft(0, "落日之后", [9, 8, 6, 4, 7, 10, 11])),
    ],
  };
}
