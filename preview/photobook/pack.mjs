// node preview/photobook/pack.mjs
import { build } from "esbuild";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const at = (p) => new URL(p, import.meta.url);
const read = (p) => readFileSync(at(p), "utf8");
const bird = read("../inspector/swallow.svg");
const data = read("../preview.js").split("const themes =")[0];
const images = Array.from(
  { length: 12 },
  (_, i) =>
    "data:image/webp;base64," +
    readFileSync(at("../photos/0" + (126 + i) + ".webp")).toString("base64"),
);
const { outputFiles } = await build({
  stdin: {
    contents: data + "\n" + read("App.jsx"),
    resolveDir: fileURLToPath(at(".")),
    loader: "jsx",
  },
  bundle: true,
  write: false,
  minify: true,
  jsx: "automatic",
  target: "es2020",
  define: {
    "process.env.NODE_ENV": '"production"',
    BIRD: JSON.stringify(bird.match(/ d="([^"]+)"/)[1]),
  },
});
const output = at("../../.cache/koma-preview/Koma-Photobook.html");
mkdirSync(new URL(".", output), { recursive: true });
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Koma 拾帧 · 摄影相簿</title>
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(bird)}">
<style>${read("style.css")}</style></head><body><div id="root"></div>
<script>const IMAGES=${JSON.stringify(images)};</script><script>${outputFiles[0].text.replaceAll("</script", "<\\/script")}</script></body></html>`;
writeFileSync(output, html);
console.log(fileURLToPath(output), html.length);
