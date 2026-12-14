// Run node preview/inspector/pack.mjs from the repository root.
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (path) => new URL(path, import.meta.url);
const read = (path) => readFileSync(here(path), "utf8");
const frames = read("../preview.js").split("const themes =")[0];
const images = Array.from({ length: 12 }, (_, i) => {
  const data = readFileSync(here("../photos/0" + (126 + i) + ".webp"));
  return "data:image/webp;base64," + data.toString("base64");
});
const { outputFiles } = await build({
  stdin: {
    contents: frames + "\n" + read("Gallery.jsx"),
    resolveDir: fileURLToPath(here(".")),
    loader: "jsx",
  },
  define: {
    "process.env.NODE_ENV": '"production"',
    IMAGES: JSON.stringify(images),
    OLD: JSON.stringify(
      read("../index.html").match(/stroke="none" d="([^"]+)"/)[1],
    ),
    BIRD: JSON.stringify(read("swallow.svg").match(/ d="([^"]+)"/)[1]),
  },
  jsx: "automatic",
  minify: true,
  bundle: true,
  write: false,
});
const output = here("../../.cache/koma-preview/Koma-Inspector.html");
mkdirSync(new URL(".", output), { recursive: true });
writeFileSync(
  output,
  `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Koma 拾帧 · 全宽画廊</title>
<style>${read("gallery.css")}</style><div id="root"></div><script>${outputFiles[0].text}</script></html>`,
);
console.log(fileURLToPath(output));
