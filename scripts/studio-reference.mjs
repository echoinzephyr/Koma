// Generate fixtures from the pre-migration commit. Run from the repository root.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const revision = "e01acfb8b2687f655ff87b8b257413358ec02577";
const out = path.resolve(".cache/studio-reference");
const chrome = process.env.CHROME_BIN || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const read = (name) => execFileSync("git", ["show", revision + ":" + name], { maxBuffer: 8 << 20 });
fs.mkdirSync(out, { recursive: true });

const body = read("src/assets/camera-bodies/sony-a6700.png");
const template = String.raw`
import { STUDIO_TEMPLATES, DEFAULT_STUDIO_STATE, FALLBACK_CAMERA_CATALOG, resolveCanvasDimensions } from "./cameraStudioLayout";
import { renderCameraStudioCanvas } from "./drawCameraStudio";
import { getBundledCameraBody } from "./studioCameraBody";

const photo = document.createElement("canvas");
photo.width = 1800;
photo.height = 1200;
const g = photo.getContext("2d");
const colors = ["#163b55", "#207f90", "#70c7c2", "#ffcc75", "#ea7043"];
const grad = g.createLinearGradient(0, 0, photo.width, photo.height);
colors.forEach((color, i) => grad.addColorStop(i / 4, color));
g.fillStyle = grad;
g.fillRect(0, 0, 1800, 1200);
for(let i = 0; i < 18; i++){
  g.fillStyle = i % 2 ? "#ffffff50" : "#00000030";
  g.fillRect(i * 100, 820 + 15 * Math.sin(i), 100, 380);
}
for (const [x, y, radius, color] of [[900,600,260,"#f9e6c4"],[900,600,200,"#207f90"],[900,600,90,"#163b55"],[1280,245,95,"#ffcc75"]]) {
  g.fillStyle = color;
  g.beginPath(); g.arc(x, y, radius, 0, 2*Math.PI); g.fill();
}
const asset = {capturedAt:"2026-08-19T17:42:08",exif:{hasOriginalTime:true,cameraModel:"ILCE-6700",lensModel:"E 16-55mm F2.8 G",focalLength:"44mm",aperture:"f/4.5",shutterSpeed:"1/160",iso:100}};
const camera = {...FALLBACK_CAMERA_CATALOG[0],id:"sony-a6700",displayName:"SONY α6700"};
const image = new Image();
image.src = "data:image/png;base64," + BODY;
image.onload = () => {
  const cameraBody = {...getBundledCameraBody(camera.id), image, kind:"bundled"};
  const t = STUDIO_TEMPLATES[Number(location.search.slice(1))];
  const canvas = document.createElement("canvas");
  const rows = [];
  for(const orientation of ["portrait","landscape"]) for(const edge of [1200,3200,4096]){
    const state = {...DEFAULT_STUDIO_STATE, templateId:t.id, orientation, aspectPreset:t.defaultAspect, cameraId:camera.id, customSubtitle:"海边 · 夏日"};
    const dims = resolveCanvasDimensions(state.aspectPreset,orientation,1800,1200,edge);
    let box;
    const start = performance.now();
    renderCameraStudioCanvas({canvas, ...dims, photo, asset, camera, cameraBody, paletteColors:colors, state, onPhotoBox:b=>box=b});
    canvas.getContext("2d").getImageData(0,0,1,1);
    const ms = performance.now() - start;
    rows.push({state,edge,...dims,box,ms,png:canvas.toDataURL()});
  }
  document.querySelector("pre").textContent=JSON.stringify({rows, asset, colors, source:photo.toDataURL(),browser:navigator.userAgent});
};
`;
export async function compileBaseline(source) {
  const result = await build({
    stdin: { contents: source, loader: "ts", resolveDir: out },
    bundle: true,
    write: false,
    format: "esm",
    define: { "import.meta.url":"location.href", BODY: JSON.stringify(body.toString("base64")) },
    plugins: [
      {
        name: "baseline",
        setup(b) {
          b.onResolve({ filter: /^\.\// }, (args) => ({
            namespace: "baseline",
            path: args.path.slice(2),
          }));
          b.onLoad({ filter: /.*/, namespace: "baseline" }, (args) => ({
            loader: "ts",
            contents: read("src/lib/" + args.path + ".ts"),
          }));
        },
      },
    ],
  });
  return result.outputFiles[0].text;
}
if (path.resolve(process.argv[1] || ".") === path.resolve("scripts/studio-reference.mjs")) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "koma-reference-"));
  const bundled = await compileBaseline(template);
  const file = path.join(out, "index.html");
  fs.writeFileSync(
    file,
    '<!doctype html><meta charset="utf-8"><pre></pre><script type="module">' +
      bundled +
      "</script>",
  );
  const save = (name, data) =>
    fs.writeFileSync(path.join(out, name + ".png"), Buffer.from(data.split(",")[1], "base64"));
  const manifest = {
    revision,
    cpu: os.cpus()[0].model,
    platform: os.release(),
    mode: "headless Chrome, software Canvas, cold process per template",
    rows: [],
  };
  for (let i = 0; i < 6; i++) {
    const html = execFileSync(
      chrome,
      [
        "--headless",
        "--no-first-run",
        "--disable-accelerated-2d-canvas",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--user-data-dir=" + profile,
        "--dump-dom",
        pathToFileURL(file).href + "?" + i,
      ],
      { windowsHide: true, encoding: "utf8", maxBuffer: 256 << 20, timeout: 120000 },
    );
    const data = JSON.parse(html.match(/<pre>(.*?)<\/pre>/s)[1]);
    const { rows, source, ...meta } = data;
    Object.assign(manifest, meta);
    if (i === 0) save("source", source);
    for (const { png, ...record } of rows) {
      const name = [record.state.templateId, record.state.orientation, record.edge].join("-");
      save(name, png);
      manifest.rows.push({ name, ...record });
    }
    console.log(rows[0].state.templateId, rows.length);
  }
  if (manifest.rows.length !== 36) throw Error("incomplete matrix");
  fs.writeFileSync(path.join(out, "reference.json"), JSON.stringify(manifest, null, 2));
}
