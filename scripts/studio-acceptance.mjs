// Executed only in the local synthetic-fixture test window by studio-bench.mjs.
export async function acceptance(root) {
  const { invoke, transformCallback } = window.__TAURI_INTERNALS__;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const check = (v, msg) => {
    if (!v) throw Error(msg);
  };
  const scan = async (dir) =>
    (
      await invoke("scan_folder", {
        path: root + "/" + dir,
        firstPage: "__CHANNEL__:" + transformCallback(() => {}),
      })
    ).assets;
  const packet = async (name, args) => {
    const bytes = await invoke(name, args);
    const size = new DataView(bytes).getUint32(0, true);
    const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, size)));
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(bytes, 4 + size)], { type: "image/jpeg" }),
    );
    const image = new Image();
    image.src = url;
    await image.decode();
    URL.revokeObjectURL(url);
    return { meta, w: image.naturalWidth, h: image.naturalHeight };
  };
  const assets = await scan("mixed");
  const id = (stem) => assets.find((a) => a.stem === stem)?.id;
  const active = id("anon00");
  check(
    active && assets.length === 22,
    "Unexpected scan " + JSON.stringify(assets.map((a) => [a.stem, a.kind])),
  );
  const ids = assets.map((a) => a.id);
  const opened = await invoke("studio_open_session", { ids, active });
  let view = opened.view;
  const version = () => ({ sessionId: view.sessionId, revision: view.revision });
  const edit = async (edit) =>
    (view = await invoke("studio_apply_edit", { version: version(), edit, refresh: false }));
  const preview = async (proof = false, fast = false) =>
    packet("studio_preview", {
      version: version(),
      options: { fast, proof, edge: 1200, exportEdge: 3200 },
    });
  const out = { formats: {}, styles: [], templates: [], inspect: [], size: assets.length };
  for (const a of assets) out.formats[a.kind] = (out.formats[a.kind] || 0) + 1;
  const noMatch = await preview();
  check(!noMatch.meta.camera && noMatch.meta.layout.camera === null, "unconfirmed camera shown");
  const sony = opened.cameras.filter((c) => c.brand === "SONY" && !c.isCustom);
  check(sony.length === 20, "Sony catalog incomplete");
  out.sonyFinishes = 0;
  for (const camera of sony) {
    for (const color of camera.colorways) {
      const { meta, w, h } = await packet("studio_camera_thumbnail", {
        cameraId: camera.id, colorwayId: color.id,
      });
      const photo = camera.id === "sony-a6700" || camera.id === "sony-fx30" ||
        (camera.id === "sony-a6000" && color.id === "black");
      check(w === 248 && h === 164 && meta.kind === (photo ? "photo" : "detailed"),
        "wrong thumbnail " + camera.id + " " + color.id);
      out.sonyFinishes++;
    }
  }
  for (const colorwayId of ["black", "silver-black", "black"]) {
    await edit({ op: "patch", fields: { manualCamera: true, cameraId: "sony-a6000", colorwayId } });
    const { meta } = await preview();
    check(meta.bundled === (colorwayId === "black"), "stale camera finish");
    check(colorwayId === "black" ? meta.credit?.license === "CC BY-SA 3.0" : !meta.credit,
      "stale photo credit");
  }
  await edit({
    op: "patch",
    fields: {
      manualCamera: true,
      cameraId: "sony-a6700",
      customSubtitle: "海边 · 夏日",
      photoZoom: 1.35,
    },
  });
  check((await preview()).meta.bundled, "missing bundled body");
  for (const t of opened.templates) {
    await edit({ op: "template", id: t.id });
    const res = await preview();
    check(
      t.thumbnail.photo.w > 0 &&
        res.w === res.meta.layout.width &&
        res.h === res.meta.layout.height,
      "bad layout " + t.id,
    );
    out.templates.push(t.id);
  }
  const stamp = version();
  await edit({ op: "pan", gesture: 1, dx: 0.13, dy: 0.05 });
  await edit({ op: "pan", gesture: 1, dx: 0.21, dy: 0.07 });
  const composed = view.document;
  check(composed.photoOffsetX || composed.photoOffsetY, "drag had no effect");
  await edit({ op: "undo" });
  check(view.document.photoOffsetX === 0 && view.document.photoOffsetY === 0, "gesture undo");
  await edit({ op: "redo" });
  check(view.document.photoOffsetX === composed.photoOffsetX, "redo");
  let rejected = false;
  try {
    await invoke("studio_apply_edit", { version: stamp, edit: { op: "reset" }, refresh: false });
  } catch {
    rejected = true;
  }
  check(rejected, "stale edits accepted");
  const draft = await invoke("studio_write_draft", { version: version() });
  check(JSON.parse(draft.stateJson).version === 1, "draft missing version");
  await edit({ op: "reset" });
  await edit({ op: "draft", id: draft.id });
  check(JSON.stringify(composed) === JSON.stringify(view.document), "draft mismatch");
  await edit({ op: "sync", ids });
  await edit({ op: "select", id: id("anon01") });
  check(
    view.document.photoZoom === 1 &&
      view.document.customSubtitle === composed.customSubtitle &&
      !view.document.manualCamera,
    "style copied crop or camera",
  );
  await edit({ op: "select", id: active });
  check(view.document.photoZoom === 1.35, "lost individual crop");
  await preview();
  const prepared = await invoke("studio_prepare_camera_photo", {
    sourcePath: root + "/mixed/anon00.JPG",
    autoRemoveBg: false,
  });
  const calibrated = await packet("studio_calibrate", {
    quad: [
      [0.1, 0.23],
      [0.71, 0.18],
      [0.7, 0.81],
      [0.13, 0.9],
    ],
    straighten: true,
  });
  check(
    prepared.width > 0 &&
      calibrated.meta.valid &&
      calibrated.meta.quad[1][1] === calibrated.meta.quad[0][1],
    "calibrator",
  );
  const variant = { cameraId: "sony-a6000", colorwayId: "black" };
  const existing = sony.find((camera) => camera.id === variant.cameraId);
  check(existing && !existing.customImagePath, "test requires a clean synthetic camera library");
  await invoke("studio_attach_camera_photo", {
    input: {
      cameraId: variant.cameraId,
      sourcePath: root + "/mixed/anon00.JPG",
      autoRemoveBg: false,
      screenQuad: calibrated.meta.quad,
    },
  });
  try {
    const override = await packet("studio_camera_thumbnail", variant);
    check(override.meta.kind === "custom", "user photo did not take priority");
  } finally {
    await invoke("studio_clear_camera_photo", { cameraId: variant.cameraId });
  }
  const restored = await packet("studio_camera_thumbnail", variant);
  check(restored.meta.kind === "photo", "failed to restore bundled body");
  await edit({ op: "select", id: id("preview") });
  const raw = await preview();
  check(raw.meta.warnings.length > 0, "RAW not labeled");
  out.raw = raw.meta.warnings;
  await edit({ op: "select", id: active });
  await preview();
  const submit = (ids, format = "jpg") =>
    invoke("studio_start_export", {
      version: version(),
      options: {
        ids,
        edge: 720,
        outputFormat: format,
        quality: 82,
        includeSourceMetadata: false,
        copyToClipboard: false,
        outputDirOverride: root + "/batch",
      },
    });
  const poll = async (job) => {
    for (let n = 0; n < 600 && !job.done; n++) {
      await sleep(80);
      job = await invoke("studio_job_status");
    }
    check(job.done, "batch timeout");
    return job;
  };
  let job = await submit(ids);
  await invoke("studio_cancel_job", { id: job.id });
  job = await poll(job);
  check(job.cancelled, "cancel failed");
  check(
    job.remaining.length + job.results.length === ids.length &&
      !job.results.some((r) => job.remaining.includes(r.id)),
    "cancel lost pending files",
  );
  job = await submit(ids);
  await invoke("studio_close_session", { sessionId: view.sessionId });
  job = await poll(job);
  out.batch = job.results.filter((r) => r.saved).length;
  out.errors = job.results
    .filter((r) => r.error)
    .map((r) => [assets.find((a) => a.id === r.id).stem, r.error]);
  check(out.batch === 20 && out.errors.length === 2, "batch " + JSON.stringify(out.errors));
  const frames = {
    padding: "standard",
    maxLongEdge: 1024,
    inset: 1,
    captionScale: 1,
    captionOffset: 0,
    showCamera: true,
    showLens: true,
    showDate: true,
    showParams: true,
    customText: "海边 · 夏日",
  };
  for (const [i, style] of [
    "galleryWhite",
    "darkroomBlack",
    "polaroid",
    "blurBackdrop",
  ].entries()) {
    const assetId = id("anon0" + i);
    const options = { ...frames, style };
    const { meta, w, h } = await packet("native_frame_preview", {
      assetId,
      options,
      original: false,
    });
    const format = ["jpg", "png", "webp", "jpg"][i];
    const result = await invoke("native_frame_save", {
      assetId,
      options,
      save: {
        outputDirOverride: root + "/frames",
        outputFormat: format,
        copyToClipboard: false,
        quality: 90,
        includeSourceMetadata: false,
      },
    });
    check(
      result.outputPath.endsWith("." + format) && meta.info.totalW === w && meta.info.totalH === h,
      style + " frame mismatch",
    );
    if (i === 2) check(w < h, "orientation not applied");
    out.styles.push([style, w, h, format]);
  }
  await invoke("close_native_frame");
  const fixture = (await scan("fixtures"))[0];
  for (const [slot, full, rotate90] of [
    [0, false, 0],
    [0, true, 0],
    [1, false, 90],
    [2, false, 180],
  ]) {
    const { meta, w, h } = await packet("inspect_photo", {
      options: {
        assetId: fixture.id,
        slot,
        full,
        histogram: true,
        peak: [0, 1, 0],
        clipping: true,
        recipe: { rotate90, exposure: 0.2, contrast: 15 },
      },
    });
    check(
      meta.hist.r.length === 256 && meta.hist.max > 0 && w === meta.w && h === meta.h,
      "histogram",
    );
    check(
      full ? w === 6000 && h === 4000 : rotate90 === 90 ? h === 2048 : w === 2048,
      "focus resolution " + w + " " + h,
    );
    out.inspect.push([slot, w, h, meta.gpu]);
    await invoke("close_inspector", { slot });
  }
  await invoke("plugin:event|emit", {
    event: "tauri://drag-drop",
    payload: { paths: [root + "/fixtures"], position: { x: 100, y: 100 } },
  });
  return out;
}

export async function userInterface(call, pause, capture) {
  // A background WebView can lose focus to the native preview while the
  // slider is still down. Reproduce the focused desktop gesture under CDP.
  await call("Emulation.setFocusEmulationEnabled", { enabled: true });
  const evaluate = async (expression) =>
    (await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result
      .value;
  const waitFor = async (expression) => {
    for (let n = 0; n < 180; n++) {
      const result = await evaluate(expression);
      if (result) return result;
      await pause(80);
    }
    throw Error(
      "UI timeout " + expression + " " + (await evaluate("document.body.innerText.slice(-450)")),
    );
  };
  const image = 'document.querySelector("[data-studio-photo]")';
  const card = 'document.querySelectorAll("[data-asset-card]")';
  const button = (t) => "document.querySelector('button[title^=\"" + t + "\"]')";
  const click = async (target) => {
    await waitFor(target + "!=null");
    await evaluate(target + ".click()");
  };
  const check = (ok, msg) => {
    if (!ok) throw Error(msg);
  };
  const byText = (label) =>
    '[...document.querySelectorAll("button")].find(b=>b.textContent.trim()===' + JSON.stringify(label) + ')';
  await waitFor(card + ".length>=2");
  await waitFor(button("画廊网格") + '?.ariaCurrent==="true"');
  const transfer = 'document.querySelectorAll(".oa-transfer button")';
  for (const i of [1, 2, 0]) {
    await click(transfer + "[" + i + "]");
    await waitFor(transfer + "[" + i + '].ariaPressed==="true"');
  }
  await click(button("设置与缓存"));
  await waitFor('!!document.querySelector(".oa-interface")');
  await click(byText("欢迎页"));
  await waitFor('document.querySelector(".oa-cover-sample img")?.naturalWidth>0');
  await click(byText("画廊与启动"));
  await waitFor('document.body.innerText.includes("画廊网格与排序")');
  await click(byText("界面与配色"));
  await click(button("关闭设置"));
  await click(button("把 1.5 秒"));
  await waitFor(card + ".length===1");
  await click(button("展开这组 2 张连拍"));
  await waitFor(card + ".length===2");
  await click(button("收起这组连拍"));
  await waitFor(card + ".length===1");
  await click(button("把 1.5 秒"));
  await waitFor(card + ".length===2");
  // Keep the serial number, metadata, histogram slot and navigation aligned
  // before and after the thumbnail histogram arrives.
  const tracks = `[...document.querySelectorAll(
    ".gallery-serial>span,.gallery-single .gallery-pick,.gallery-single .gallery-params,.gallery-single .gallery-chart,.gallery-nav button"
  )].map(el=>[el.offsetLeft,el.offsetWidth])`;
  await click(card + "[0]");
  await waitFor('!!document.querySelector(".gallery-single")');
  const initial = await evaluate(tracks);
  check(initial.length === 6, "gallery metadata tracks missing");
  await click(card + "[1]");
  await waitFor('!!document.querySelector(".gallery-single .gallery-chart svg")');
  check(JSON.stringify(await evaluate(tracks)) === JSON.stringify(initial), "gallery controls moved on navigation");
  for (const [label, panel] of [["信息 (I)", ".gallery-float"], ["行内 (D)", ".gallery-row"]]) {
    await click(button(label));
    await waitFor('!!document.querySelector("' + panel + ' .gallery-params")');
    check(await evaluate('!document.querySelector(".gallery-bar .gallery-params,.gallery-bar .oa-hist")'), "duplicate footer EXIF in " + panel);
    check(await evaluate('document.querySelectorAll(".gallery-rating button,.gallery-colors button").length===10'), "selection controls missing");
    const expanded = await evaluate(tracks);
    check(JSON.stringify(expanded) === JSON.stringify([initial[0], initial[1], initial[4], initial[5]]), "gallery navigation shifted in " + panel);
    await click(button(label));
    await waitFor('!!document.querySelector(".gallery-single .gallery-params")');
  }
  const audit = button("文件核对 (B)");
  check(await evaluate(audit + '.textContent.trim()===""'), "file audit toggle must be icon only");
  await click(audit);
  await waitFor('!!document.querySelector("#gallery-files .audit-file")');
  check(await evaluate('!!document.querySelector("#gallery-files .file-hash")'), "file verification missing");
  check(await evaluate('!document.querySelector(".gallery-stage .oa-panel,.gallery-stage .oa-hist,.gallery-edit")'), "gallery sidebar repeats photo controls");
  await click(audit);
  await waitFor('!document.querySelector("#gallery-files")');
  await click(card + "[0]");
  await evaluate(card + '[1].dispatchEvent(new MouseEvent("click",{bubbles:true,ctrlKey:true}))');
  await waitFor('!!document.querySelector(".gallery-bar .gallery-batch")');
  check(await evaluate('!document.querySelector(".gallery-bar .gallery-params")'), "multi-select should replace EXIF with actions");
  await click(audit);
  await waitFor('!!document.querySelector(".audit-selection")');
  await click('document.querySelector(".audit-selection button")');
  await waitFor('document.querySelector(".audit-selection b")?.textContent.includes("1 / 2")');
  await click(button("信息 (I)"));
  await waitFor('document.querySelector(".gallery-summary strong")?.textContent==="2"');
  await click(button("调整 (E)"));
  await waitFor('!!document.querySelector(".gallery-edit[data-batch=true] .gallery-done:disabled")');
  const exposure = 'document.querySelector(".gallery-sliders input")';
  const initialEV = await evaluate(exposure + ".value");
  const previewEV = async () => {
    await evaluate(`(() => {
      const input = ${exposure};
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "0.65");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await waitFor('!!document.querySelector(".gallery-done:enabled")');
  };
  await previewEV();
  await click('document.querySelector(".gallery-reset button")');
  await waitFor('!document.querySelector(".gallery-edit")');
  await click(button("调整 (E)"));
  await waitFor(exposure + "?.value===" + JSON.stringify(initialEV));
  await previewEV();
  await click('document.querySelector(".gallery-done")');
  await waitFor('!document.querySelector(".gallery-edit")');
  await click(button("信息 (I)"));
  const editedCount = 'document.querySelectorAll(".gallery-summary .gallery-pair b")[2]?.textContent';
  await waitFor(editedCount + '?.endsWith("/ 2")');
  await call("Input.dispatchKeyEvent", { type: "keyDown", key: "z", code: "KeyZ", modifiers: 2 });
  await call("Input.dispatchKeyEvent", { type: "keyUp", key: "z", code: "KeyZ" });
  await waitFor(editedCount + '?.endsWith("/ 0")');
  await click(button("信息 (I)"));
  check(await evaluate(card + '[0].dataset.selected==="true" && ' + card + '[1].dataset.selected==="true"'), "selection lost across gallery panels");
  // Dismissing a gallery popover must leave both studio inputs selected.
  await click(button("画廊布局"));
  await waitFor('!!document.getElementById("oa-tools-panel")');
  await call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
  await call("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
  await waitFor('!document.getElementById("oa-tools-panel")');
  check(await evaluate(card + '[0].dataset.selected==="true" && ' + card + '[1].dataset.selected==="true"'), "selection lost on Escape");
  await click(button("创意工坊"));
  await waitFor(image + "?.naturalWidth");
  await waitFor('document.body.innerText.includes("批量导出 (2)")');
  const other = '[...document.querySelectorAll("button")].find(b=>b.textContent.includes("侧影"))';
  await click(other);
  await waitFor(image + "?.naturalWidth===1200");
  const [x, y] = await evaluate(
    "(()=>{const r=" +
      image +
      ".getBoundingClientRect();return [r.left+r.width*.35,r.top+r.height*.5]})()",
  );
  const mouse = (type, x, y) =>
    call("Input.dispatchMouseEvent", {
      type,
      x,
      y,
      button: "left",
      buttons: type === "mouseReleased" ? 0 : 1,
      clickCount: 1,
    });
  const rev = async () => Number(await evaluate(image + ".dataset.revision"));
  const before = await rev();
  const ready = await evaluate(image + '.dataset.surfaceReady==="true"');
  const original = await evaluate(image + ".src");
  const adapters = new Set();
  // Pair a pointer with the next React commit only when no subsequent input
  // arrived in between. A present acknowledgment does not measure scanout.
  await evaluate(`(()=>{
    const img=${image};
    const data=window.__timing={samples:[],pending:[],coalesced:0};
    img.addEventListener("pointermove",()=>data.pending.push(performance.now()));
    const observer=new MutationObserver(()=>{
      if(data.pending.length===1) data.samples.push(performance.now()-data.pending[0]);
      else data.coalesced+=data.pending.length;
      data.pending=[];
    });
    observer.observe(img,{attributes:true,attributeFilter:["data-revision"]});
    img.addEventListener("pointerup",()=>observer.disconnect(),{once:true});
  })()`);
  await mouse("mousePressed", x, y);
  const samples = new Set();
  for (let i = 0; i < 32; i++) {
    await mouse("mouseMoved", x + 5 * i, y + 1);
    await pause(12);
    samples.add(await rev());
    const adapter = await evaluate(image + ".dataset.adapter");
    if (adapter) {
      check((await evaluate(image + ".src")) === original, "JPEG replaced during native pan");
      adapters.add(adapter);
    }
  }
  await mouse("mouseReleased", x + 155, y + 1);
  await pause(350);
  const timings = await evaluate("window.__timing");
  const latency = timings.samples.sort((a, b) => a - b);
  const pct = (p) => latency[Math.ceil(p * latency.length) - 1];
  const after = await rev();
  check(!(await evaluate(image + ".dataset.adapter")), "native surface did not settle");
  check(ready === !!adapters.size, "GPU preview not presented");
  check(samples.size > 2 && after > before, "missing intermediate drag previews " + [...samples]);
  await click(button("撤销"));
  await waitFor("Number(" + image + "?.dataset.revision)>" + after);
  await click(button("重做"));
  await waitFor("Number(" + image + "?.dataset.revision)>" + (after + 1));
  await pause(450);
  await capture("studio");
  const slider = "document.querySelector('input[type=range][max=\"2.4\"]')";
  const [sx, sy] = await evaluate(
    `(()=>{const r=${slider}.getBoundingClientRect();return [r.left+15,r.top+r.height/2]})()`,
  );
  await mouse("mousePressed", sx, sy);
  await mouse("mouseMoved", sx + 80, sy);
  await waitFor("Number(" + image + ".dataset.revision)>" + (after + 2));
  if (ready) await waitFor(image + ".dataset.adapter");
  await mouse("mouseReleased", sx + 80, sy);
  await waitFor("!" + image + ".dataset.adapter");
  await waitFor("Number(" + slider + ".value)>1");
  await click(byText("机身"));
  await click(byText("SONY"));
  const filter = 'document.querySelector("select[aria-label=筛选机身系列]")';
  await waitFor(filter + "!=null");
  await evaluate(`(()=>{const s=${filter};s.value="Alpha 6000";s.dispatchEvent(new Event("change",{bubbles:true}))})()`);
  const rear = 'document.querySelector(\'img[alt="SONY α6000 背面"]\')';
  await waitFor(rear + "?.naturalWidth===248");
  await click(rear);
  await waitFor('document.body.innerText.includes("内置实机图来源")');
  await click('[...document.querySelectorAll("summary")].find(s=>s.textContent.includes("内置实机图来源"))');
  await waitFor('document.body.innerText.includes("Jürgen Matern")');
  await pause(150);
  await capture("studio-sony-photo");
  await click(byText("银色"));
  await waitFor('!document.body.innerText.includes("内置实机图来源")');
  await waitFor(rear + '?.closest("[role=button]")?.innerText.includes("精细插画")');
  await pause(150);
  await capture("studio-sony-silver");
  await click(button("退出创意工坊"));
  await waitFor("!" + image);
  await waitFor('!!document.querySelector(".gallery-batch button[title^=为选中照片添加]")');
  await click(button("为选中照片添加"));
  await waitFor("document.querySelector('img[alt=\"相框预览\"]')?.naturalWidth");
  await capture("frame");
  await click(button("关闭 (Esc)"));
  await click(button("连拍并排对比"));
  await waitFor(button("连拍并排对比") + '?.ariaCurrent==="true"');
  await click(button("实时峰值"));
  const inspect = "document.querySelectorAll('[data-rendered=\"true\"]')";
  await waitFor(inspect + ".length===2");
  await evaluate(inspect + '[0].dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))');
  await pause(350);
  const transforms = await evaluate(
    "[..." + inspect + "].map(i=>i.parentElement.parentElement.parentElement.style.transform)",
  );
  check(
    transforms[0] === transforms[1] && transforms[0].includes("2.4"),
    "compare not synchronized " + transforms,
  );
  await waitFor("[..." + inspect + "].every(img=>img.naturalWidth===6000)");
  const oneToOne = async () => {
    await click(button("按原始像素查焦"));
    await waitFor(
      inspect +
        ".length>0 && [..." +
        inspect +
        "].every(img=>img.naturalWidth===6000 && Math.abs(img.getBoundingClientRect().width * devicePixelRatio - img.naturalWidth)<1)",
    );
  };
  await oneToOne();
  await capture("compare");
  await evaluate(
    'window.dispatchEvent(new KeyboardEvent("keydown",{code:"Escape",key:"Escape",bubbles:true}))',
  );
  await waitFor(card + ".length>0");
  await evaluate(card + '[0].dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))');
  await waitFor(button("峰值对焦轮廓") + "!=null");
  await waitFor(button("大图查对焦") + '?.ariaCurrent==="true"');
  await click(button("高光过曝"));
  await waitFor(inspect + ".length===1");
  await click(button("切换 "));
  await waitFor(inspect + "[0]?.naturalWidth===6000");
  await oneToOne();
  await capture("loupe");
  const lastSrc = await evaluate(inspect + "[0].src");
  await click(button("下一张"));
  await waitFor(button("已是最后一张") + "!=null");
  await waitFor(
    inspect + "[0]?.naturalWidth===2048 && " + inspect + "[0].src!==" + JSON.stringify(lastSrc),
  );
  await click(button("上一张"));
  await waitFor(button("已是第一张") + "!=null");
  await waitFor(inspect + "[0]?.naturalWidth===2048");
  return {
    burstAndNavigation: true,
    adapters: [...adapters],
    latency: { count: latency.length, p50: pct(0.5), p95: pct(0.95), coalesced: timings.coalesced },
    framesDuringDrag: samples.size,
    transforms,
    pixelRatio: await evaluate("devicePixelRatio"),
  };
}
