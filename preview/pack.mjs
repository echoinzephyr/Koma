// Bundle the comparison prototype for offline viewing without a local server.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (name) => new URL(name, import.meta.url);
const read = (name) => readFileSync(here(name), "utf8");
const sources = {};
for (const file of readdirSync(here("photos/")).sort()) {
  if (!/^\d{4}\.webp$/.test(file)) continue;
  const bytes = readFileSync(here("photos/" + file));
  sources[file.slice(0, 4)] = "data:image/webp;base64," + bytes.toString("base64");
}

const script = read("preview.js").replace(
  'photos/${p.id}.webp',
  '${sources[p.id]}',
);
const html = read("index.html")
  .replace('<link rel="stylesheet" href="preview.css">', () => `<style>${read("preview.css")}</style>`)
  .replace(/<script defer.*<\/script>/g, "")
  .replace("</body>", () => `<script>
const sources = ${JSON.stringify(sources)};
${read("luminance.js")}
${script}
</script></body>`);
const output = here("../.cache/koma-preview/Koma.html");
mkdirSync(new URL(".", output), { recursive: true });
writeFileSync(output, html);
console.log(fileURLToPath(output));
