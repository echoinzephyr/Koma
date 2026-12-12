// Run in a dedicated test process with a temporary KOMA_DATA_DIR and synthetic fixtures.
import fs from "node:fs";
import { acceptance, userInterface } from "./studio-acceptance.mjs";
import path from "node:path";
const dir = path.resolve(".cache/studio-tests");
const port = Number(process.argv[2]);
if (!port || !fs.existsSync(path.join(dir, "fixtures/source.jpg")))
  throw Error("Missing port or test fixture");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let page;
for (let n = 0; n < 150 && !page; n++) {
  try {
    page = (await (await fetch("http://127.0.0.1:" + port + "/json")).json()).find(
      (x) => x.type === "page" && x.url.includes("tauri.localhost"),
    );
  } catch {}
  if (!page) await pause(200);
}
if (!page) throw Error("No Tauri test window");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
function call(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id === id) {
        if (m.error || m.result.exceptionDetails) reject(Error(JSON.stringify(m)));
        else resolve(m.result);
      }
    };
    ws.send(JSON.stringify({ method, id, params }));
  });
}
async function bench(root, count, surface) {
  const api = window.__TAURI_INTERNALS__,
    invoke = api.invoke;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const tick = () => new Promise((r) => requestAnimationFrame(r));
  const cb = api.transformCallback(() => {});
  const ids = (
    await invoke("scan_folder", { path: root + "/fixtures", firstPage: "__CHANNEL__:" + cb })
  ).assets.map((a) => a.id);
  if (!ids.length) throw Error("No benchmark images");
  const img = new Image();
  img.style = "position:fixed;left:0;top:0;height:80vh;z-index:9999";
  document.body.appendChild(img);
  const results = { cold: [], switch: [], drag: [], settle: [], export: [] };
  const now = () => performance.now();
  let version;
  async function open() {
    const { view } = await invoke("studio_open_session", { active: ids[0], ids });
    version = { sessionId: view.sessionId, revision: view.revision };
    await edit({
      op: "patch",
      fields: {
        manualCamera: true,
        cameraId: "sony-a6700",
        customSubtitle: "海边 · 夏日",
        photoZoom: 1.3,
      },
    });
  }
  async function edit(edit) {
    const v = await invoke("studio_apply_edit", { version, edit, refresh: false });
    version.revision = v.revision;
  }
  async function preview(type, editOp) {
    await tick();
    const start = now();
    if (type === "cold") await open();
    if (editOp) await edit(editOp);
    const edited = now();
    const data = await invoke("studio_preview", {
      version,
      options: {
        edge: 1200,
        exportEdge: 3200,
        proof: false,
        fast: type === "drag",
        prepareSurface: surface,
      },
    });
    const received = now();
    const len = new DataView(data).getUint32(0, true) + 4;
    const { timings } = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, len - 4)));
    const url = URL.createObjectURL(new Blob([new Uint8Array(data, len)], { type: "image/jpeg" }));
    img.src = url;
    await img.decode();
    URL.revokeObjectURL(url);
    const decoded = now();
    await tick();
    results[type].push({
      elapsed: now() - start,
      edit: edited - start,
      ipc: received - edited,
      decode: decoded - received,
      bytes: data.byteLength,
      ...timings,
    });
  }
  for (let i = 0; i < count; i++) await preview("cold");
  for (let i = 0; i < count; i++)
    await preview("switch", { op: "select", id: ids[(i + 1) % ids.length] });
  await preview("settle", { op: "select", id: ids[0] });
  if (surface) {
    const viewport = { x: 10, y: 10, width: 600, height: 800 };
    const present = () => invoke("studio_present", { version, viewport });
    if (!(await present())) throw Error("GPU swapchain unavailable");
    results.surface = [];
    let last = now();
    for (let i = 0; i < count; i++) {
      const start = now();
      await edit({
        op: "pan",
        gesture: 100,
        dx: Math.sin(i / 4) * 0.12,
        dy: Math.cos(i / 4) * 0.1,
      });
      const edited = now();
      if (!(await present())) throw Error("GPU swapchain lost");
      const end = now();
      results.surface.push({
        elapsed: end - start,
        edit: edited - start,
        present: end - edited,
        interval: end - last,
      });
      last = end;
    }
    await invoke("studio_hide_surface", {
      sessionId: version.sessionId,
      through: version.revision,
      release: true,
    });
    const invalid = await invoke("studio_present", { version, viewport: { ...viewport, x: -100 } });
    if (invalid) throw Error("unbounded surface accepted");
  }
  for (let i = 0; i < count; i++) {
    await preview("drag", {
      op: "pan",
      gesture: 1,
      dx: Math.sin(i / 4) * 0.12,
      dy: Math.cos(i / 4) * 0.1,
    });
    if (i > 0) await preview("settle");
  }
  for (let i = 0; i < count; i++) {
    const start = now();
    let job = await invoke("studio_start_export", {
      version,
      options: {
        ids: [ids[0]],
        edge: 3200,
        outputFormat: "jpg",
        quality: 94,
        includeSourceMetadata: false,
        copyToClipboard: false,
        outputDirOverride: root + "/exports",
      },
    });
    while (!job.done) {
      await sleep(20);
      job = await invoke("studio_job_status");
    }
    if (!job.results[0]?.saved) throw Error(JSON.stringify(job));
    results.export.push({
      elapsed: now() - start,
      disk: job.results[0].saved.elapsedMs,
      ...job.results[0].timings,
    });
  }
  img.remove();
  await invoke("studio_close_session", { sessionId: version.sessionId });
  await invoke("plugin:event|emit", {
    event: "tauri://drag-drop",
    payload: { paths: [root + "/fixtures"], position: { x: 100, y: 100 } },
  });
  const waitFor = async (fn) => {
    for (let n = 0; n < 100; n++) {
      if (fn()) return fn();
      await sleep(100);
    }
    throw Error(document.body.innerText.slice(-600));
  };
  await waitFor(() => document.querySelector("[data-asset-card]"));
  const button = await waitFor(() => document.querySelector('button[title^="创意工坊"]'));
  button.click();
  await waitFor(() => document.querySelector("[data-studio-photo]")?.naturalWidth);
  const target = [...document.querySelectorAll("button")].find((b) =>
    b.textContent.includes("侧影"),
  );
  if (!target) throw Error("template unavailable");
  target.click();
  await waitFor(() => document.querySelector("[data-studio-photo]")?.naturalWidth === 1200);
  return results;
}
try {
  for (let i = 0; i < 80; i++) {
    const ready = await call("Runtime.evaluate", {
      expression: "!!window.__TAURI_INTERNALS__?.invoke && document.readyState==='complete'",
      returnByValue: true,
    });
    if (ready.result.value) break;
    await pause(150);
  }
  await pause(750);
  const capture = async (name) => {
    const { data } = await call("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(dir, name + ".png"), Buffer.from(data, "base64"));
  };
  if (process.argv[3] === "accept") {
    const {
      result: { value: res },
    } = await call("Runtime.evaluate", {
      expression: "(" + acceptance + ")(" + JSON.stringify(dir) + ")",
      awaitPromise: true,
      returnByValue: true,
    });
    console.log(res);
    fs.writeFileSync(path.join(dir, "acceptance.json"), JSON.stringify(res));
    const ui = await userInterface(call, pause, capture);
    console.log(ui);
    if (process.env.KOMA_FORCE_CPU && (ui.adapters.length || res.inspect.some((row) => row[3])))
      throw Error("CPU override ignored");
    if (ui.adapters.length && !res.inspect.every((row) => row[3]))
      throw Error("Unexpected compute fallback");
    fs.writeFileSync(path.join(dir, "ui.json"), JSON.stringify(ui));
  } else {
    const baseline = process.argv[3] === "legacy";
    const surface = process.argv[3] === "surface";
    const n = baseline || surface ? 30 : Number(process.argv[3] || 30);
    const {
      result: { value: results },
    } = await call("Runtime.evaluate", {
      expression: baseline
        ? await (await import("./studio-legacy-bench.mjs")).legacy(dir)
        : "(" + bench + ")(" + JSON.stringify(dir) + "," + n + "," + surface + ")",
      awaitPromise: true,
      returnByValue: true,
    });
    fs.writeFileSync(
      path.join(dir, (baseline ? "legacy-" : surface ? "surface-" : "metrics-") + n + ".json"),
      JSON.stringify(results),
    );
    for (const [group, rows] of Object.entries(results)) {
      console.log(
        group,
        Object.fromEntries(
          Object.keys(rows[0]).map((k) => {
            const values = rows.map((r) => Number(r[k])).sort((a, b) => a - b);
            return [k, [0.5, 0.95].map((p) => Number(values[Math.ceil(n * p) - 1].toFixed(2)))];
          }),
        ),
      );
    }
  }
} finally {
  const { data } = await call("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(dir, "end-screen.png"), Buffer.from(data, "base64"));
  ws.close();
}
