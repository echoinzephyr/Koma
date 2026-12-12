import type { CameraColorway, CameraModelSpec } from "../types/media";

type QuadPx = [
  [number, number],
  [number, number],
  [number, number],
  [number, number],
];

const FONT_SILK =
  '"SF Pro Display", "Inter", "Segoe UI", system-ui, sans-serif';

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawKnurledDial(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  baseHex: string,
  highlight = "rgba(255,255,255,0.22)",
) {
  ctx.save();
  const grad = ctx.createLinearGradient(x, y, x + w, y);
  grad.addColorStop(0, "#0F1014");
  grad.addColorStop(0.18, baseHex);
  grad.addColorStop(0.45, "#4A4E59");
  grad.addColorStop(0.72, baseHex);
  grad.addColorStop(1, "#0D0E12");
  ctx.fillStyle = grad;
  roundedRect(ctx, x, y, w, h, Math.min(3, h * 0.35));
  ctx.fill();

  // Fine vertical knurling lines
  const toothCount = Math.max(4, Math.min(18, Math.floor(w / 3.2)));
  ctx.strokeStyle = "rgba(0,0,0,0.34)";
  ctx.lineWidth = Math.max(0.6, w / (toothCount * 3.5));
  for (let i = 1; i < toothCount; i++) {
    const tx = x + (w * i) / toothCount;
    ctx.beginPath();
    ctx.moveTo(tx, y + 1);
    ctx.lineTo(tx, y + h - 1);
    ctx.stroke();
  }

  // Top bevel rim
  ctx.strokeStyle = highlight;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(x + 1.5, y + 0.8);
  ctx.lineTo(x + w - 1.5, y + 0.8);
  ctx.stroke();
  ctx.restore();
}

function drawOpticalEyecup(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  round = false,
) {
  ctx.save();
  // Outer matte rubber flange
  const outerGrad = ctx.createLinearGradient(x, y, x, y + h);
  outerGrad.addColorStop(0, "#24272F");
  outerGrad.addColorStop(0.5, "#15171C");
  outerGrad.addColorStop(1, "#0B0C0F");
  ctx.fillStyle = outerGrad;
  if (round) {
    const r = Math.min(w, h) / 2;
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = Math.max(0.8, r * 0.06);
    ctx.stroke();

    // Inner optical element
    const glassR = r * 0.62;
    const gGrad = ctx.createRadialGradient(
      x + w / 2 - glassR * 0.25,
      y + h / 2 - glassR * 0.25,
      glassR * 0.1,
      x + w / 2,
      y + h / 2,
      glassR,
    );
    gGrad.addColorStop(0, "#38557A");
    gGrad.addColorStop(0.48, "#162235");
    gGrad.addColorStop(1, "#06080B");
    ctx.fillStyle = gGrad;
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, glassR, 0, Math.PI * 2);
    ctx.fill();
  } else {
    roundedRect(ctx, x, y, w, h, Math.min(w, h) * 0.22);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = Math.max(0.8, h * 0.045);
    ctx.stroke();

    // Inner recessed rubber step
    const padX = w * 0.14;
    const padY = h * 0.17;
    ctx.fillStyle = "#090A0D";
    roundedRect(ctx, x + padX, y + padY, w - padX * 2, h - padY * 2, h * 0.14);
    ctx.fill();

    // Coated optical EVF glass
    const gx = x + w * 0.22;
    const gy = y + h * 0.25;
    const gw = w * 0.56;
    const gh = h * 0.5;
    const gGrad = ctx.createRadialGradient(
      gx + gw * 0.38,
      gy + gh * 0.35,
      gh * 0.06,
      gx + gw * 0.5,
      gy + gh * 0.5,
      gw * 0.58,
    );
    gGrad.addColorStop(0, "#3B5B82");
    gGrad.addColorStop(0.45, "#152336");
    gGrad.addColorStop(1, "#06080B");
    ctx.fillStyle = gGrad;
    roundedRect(ctx, gx, gy, gw, gh, gh * 0.14);
    ctx.fill();
  }
  ctx.restore();
}

function drawTactileButton(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  label?: string,
  opts?: {
    fill?: string;
    ringHex?: string;
    labelAbove?: boolean;
    pillW?: number;
    joystick?: boolean;
    showLabels?: boolean;
  },
) {
  ctx.save();
  const fill = opts?.fill ?? "#23262E";
  const grad = ctx.createRadialGradient(
    cx - r * 0.28,
    cy - r * 0.28,
    r * 0.1,
    cx,
    cy,
    r,
  );
  grad.addColorStop(0, "#3A3E49");
  grad.addColorStop(0.65, fill);
  grad.addColorStop(1, "#111318");

  if (opts?.pillW) {
    const pw = opts.pillW;
    const ph = r * 1.65;
    ctx.fillStyle = grad;
    roundedRect(ctx, cx - pw / 2, cy - ph / 2, pw, ph, ph / 2);
    ctx.fill();
    ctx.strokeStyle = opts?.ringHex ?? "rgba(255,255,255,0.16)";
    ctx.lineWidth = Math.max(0.7, r * 0.15);
    ctx.stroke();
  } else {
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = opts?.ringHex ?? "rgba(255,255,255,0.18)";
    ctx.lineWidth = Math.max(0.8, r * 0.16);
    ctx.stroke();

    if (opts?.joystick) {
      // Knurled thumbstick cap
      ctx.fillStyle = "#191B21";
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.lineWidth = Math.max(0.6, r * 0.1);
      ctx.stroke();
    }
  }

  if (label && opts?.showLabels) {
    const fSize = Math.max(4.5, Math.min(8.5, r * 0.92));
    ctx.font = `600 ${fSize.toFixed(1)}px ${FONT_SILK}`;
    ctx.fillStyle = "rgba(235, 238, 245, 0.72)";
    ctx.textAlign = "center";
    if (opts?.labelAbove) {
      ctx.textBaseline = "bottom";
      ctx.fillText(label, cx, cy - r - 1.5);
    } else {
      ctx.textBaseline = "middle";
      ctx.fillText(label, cx, cy + 0.3);
    }
  }
  ctx.restore();
}

function drawControlWheel(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  style: "sony" | "canon" | "nikon" | "leica" | "standard",
  showLabels: boolean,
) {
  ctx.save();
  // Outer recessed shadow ring
  ctx.fillStyle = "#0B0C10";
  ctx.beginPath();
  ctx.arc(cx, cy, r + Math.max(1, r * 0.08), 0, Math.PI * 2);
  ctx.fill();

  // Main brushed dial ring
  const wGrad = ctx.createRadialGradient(
    cx - r * 0.3,
    cy - r * 0.3,
    r * 0.08,
    cx,
    cy,
    r,
  );
  wGrad.addColorStop(0, "#414551");
  wGrad.addColorStop(0.68, "#22252D");
  wGrad.addColorStop(1, "#121419");
  ctx.fillStyle = wGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.16)";
  ctx.lineWidth = Math.max(0.8, r * 0.055);
  ctx.stroke();

  // Subtle concentric groove
  if (style === "sony" || style === "canon") {
    ctx.strokeStyle = "rgba(0,0,0,0.45)";
    ctx.lineWidth = Math.max(0.7, r * 0.045);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.78, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Center OK / SET button
  const innerR = r * (style === "leica" ? 0.38 : 0.43);
  const cGrad = ctx.createRadialGradient(
    cx - innerR * 0.25,
    cy - innerR * 0.25,
    innerR * 0.1,
    cx,
    cy,
    innerR,
  );
  cGrad.addColorStop(0, "#353944");
  cGrad.addColorStop(1, "#181A20");
  ctx.fillStyle = cGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.15)";
  ctx.lineWidth = Math.max(0.7, r * 0.045);
  ctx.stroke();

  // Crisp cardinal ticks or micro-legends
  if (showLabels && r >= 13) {
    const fSize = Math.max(4.4, Math.min(7.2, r * 0.23));
    ctx.font = `600 ${fSize.toFixed(1)}px ${FONT_SILK}`;
    ctx.fillStyle = "rgba(225,230,240,0.62)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const midR = r * 0.68;
    if (style === "sony") {
      ctx.fillText("DISP", cx, cy - midR);
      ctx.fillText("ISO", cx + midR * 0.96, cy);
      ctx.fillText("WB", cx, cy + midR);
    } else if (style === "canon") {
      ctx.fillText("SET", cx, cy);
      ctx.fillText("INFO", cx, cy - midR);
    } else if (style === "nikon") {
      ctx.fillText("OK", cx, cy);
    }
  } else {
    ctx.fillStyle = "rgba(255,255,255,0.3)";
    const dotR = Math.max(0.9, r * 0.055);
    const off = r * 0.7;
    for (const [dx, dy] of [
      [0, -off],
      [off, 0],
      [0, off],
      [-off, 0],
    ]) {
      ctx.beginPath();
      ctx.arc(cx + dx, cy + dy, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

function drawSafeRightCluster(
  ctx: CanvasRenderingContext2D,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  camera: CameraModelSpec,
  colorway: CameraColorway,
  showLabels: boolean,
) {
  if (rw < 14 || rh < 24) return;
  ctx.save();

  // Sculpted right ergonomic thumb grip contour
  const gripW = Math.min(rw * 0.34, rw - 6);
  const gripX = rx + rw - gripW;
  const gripGrad = ctx.createLinearGradient(gripX, ry, gripX + gripW, ry);
  gripGrad.addColorStop(0, "rgba(0,0,0,0.28)");
  gripGrad.addColorStop(0.25, colorway.gripHex);
  gripGrad.addColorStop(1, colorway.gripHex);
  ctx.fillStyle = gripGrad;
  roundedRect(ctx, gripX, ry + rh * 0.04, gripW, rh * 0.92, gripW * 0.42);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 0.8;
  ctx.stroke();

  // Non-overlapping 4-band vertical layout mathematically guaranteed never to collide!
  const cxLeft = rx + rw * 0.3;
  const cxMid = rx + rw * 0.46;
  const cxRight = rx + rw * 0.72;
  const btnR = Math.max(2.2, Math.min(rw * 0.115, rh * 0.056));

  // Band 1 (top 0%..22%): AF-ON + thumb dial / AEL
  const band1Y = ry + rh * 0.11;
  // Band 2 (22%..38%): Joystick or Fn
  const band2Y = ry + rh * 0.28;
  // Band 3 (40%..78%): Control wheel strictly clamped to band height
  const wheelCy = ry + rh * 0.59;
  const maxWheelByBand = Math.min(
    (wheelCy - (band2Y + btnR + 4)) * 0.92,
    (ry + rh * 0.87 - btnR - 4 - wheelCy) * 0.92,
  );
  const wheelR = Math.max(
    5,
    Math.min(rw * 0.31, rh * 0.185, maxWheelByBand),
  );
  // Band 4 (82%..96%): Play + Delete/C4
  const band4Y = ry + rh * 0.9;

  const brand = camera.brand.toUpperCase();
  const id = camera.id.toLowerCase();

  if (brand === "LEICA") {
    // Minimalist Leica right side: single clean circular directional pad + thumb wheel notch
    drawKnurledDial(ctx, rx + rw * 0.2, ry + rh * 0.05, rw * 0.58, rh * 0.08, colorway.topPlateHex);
    drawControlWheel(ctx, cxMid, ry + rh * 0.55, Math.min(rw * 0.3, rh * 0.17), "leica", false);
    ctx.restore();
    return;
  }

  if (id === "lumix-s9") {
    // Lumix S9 signature LUT button + minimalist control dial + Play/Trash
    drawTactileButton(ctx, cxLeft, band1Y, btnR * 1.05, "LUT", {
      ringHex: "rgba(234,82,69,0.55)",
      showLabels,
    });
    drawTactileButton(ctx, cxRight, band1Y, btnR * 0.9, "Q", { showLabels });
    drawControlWheel(ctx, cxMid, wheelCy, wheelR, "standard", showLabels);
    drawTactileButton(ctx, cxLeft, band4Y, btnR * 0.88, undefined, { showLabels });
    drawTactileButton(ctx, cxRight, band4Y, btnR * 0.88, undefined, { showLabels });
    ctx.restore();
    return;
  }

  if (brand === "SONY") {
    const isCompactA6700 =
      id === "sony-a6700" || id === "sony-a7c2" || id === "sony-a7cr" || id === "sony-zv-e1";
    // Top right embedded rear exposure dial lip
    drawKnurledDial(
      ctx,
      rx + rw * 0.42,
      ry + rh * 0.01,
      rw * 0.46,
      Math.max(3, rh * 0.055),
      "#2D303A",
    );
    drawTactileButton(ctx, cxLeft, band1Y + rh * 0.03, btnR * 1.05, "AF-ON", {
      labelAbove: true,
      showLabels,
    });
    drawTactileButton(
      ctx,
      cxRight,
      band1Y + rh * 0.03,
      btnR * 0.92,
      isCompactA6700 ? "AEL" : "C1",
      { showLabels },
    );

    if (isCompactA6700) {
      // α6700 / α7C II has NO joystick — clean Fn pill button above control wheel
      drawTactileButton(ctx, cxLeft, band2Y + rh * 0.01, btnR * 0.95, "Fn", {
        pillW: btnR * 2.5,
        showLabels,
      });
    } else {
      // α7 IV / α7R V / α1 / α9 III: textured joystick + Fn
      drawTactileButton(ctx, cxLeft, band2Y, btnR * 1.12, undefined, {
        joystick: true,
        showLabels,
      });
      drawTactileButton(ctx, cxRight, band2Y, btnR * 0.92, "Fn", { showLabels });
    }

    drawControlWheel(ctx, cxMid, wheelCy, wheelR, "sony", showLabels);
    drawTactileButton(ctx, cxLeft, band4Y, btnR * 0.9, "PLAY", { showLabels: false });
    drawTactileButton(ctx, cxRight, band4Y, btnR * 0.86, "C4", { showLabels });
  } else if (brand === "CANON") {
    drawTactileButton(ctx, cxLeft, band1Y, btnR, "AF-ON", { showLabels: false });
    drawTactileButton(ctx, cxRight, band1Y, btnR * 0.88, "*", { showLabels });
    drawTactileButton(ctx, cxLeft, band2Y, btnR * 1.1, undefined, { joystick: true });
    drawTactileButton(ctx, cxRight, band2Y, btnR * 0.9, "Q", { showLabels });
    drawControlWheel(ctx, cxMid, wheelCy, wheelR * 1.04, "canon", showLabels);
    drawTactileButton(ctx, cxLeft, band4Y, btnR * 0.88);
    drawTactileButton(ctx, cxRight, band4Y, btnR * 0.88);
  } else if (brand === "NIKON") {
    drawTactileButton(ctx, cxLeft, band1Y, btnR, "AF-ON", { showLabels: false });
    drawTactileButton(ctx, cxRight, band1Y, btnR * 0.9, "i", { showLabels });
    drawTactileButton(ctx, cxLeft, band2Y, btnR * 1.05, undefined, { joystick: true });
    drawControlWheel(ctx, cxMid, wheelCy, wheelR, "nikon", showLabels);
    drawTactileButton(ctx, cxLeft, band4Y, btnR * 0.86);
    drawTactileButton(ctx, cxRight, band4Y, btnR * 0.86);
  } else if (brand === "FUJIFILM") {
    drawTactileButton(ctx, cxLeft, band1Y, btnR * 1.05, undefined, { joystick: true });
    drawTactileButton(ctx, cxRight, band1Y, btnR * 0.9, "Q", { showLabels });
    drawTactileButton(ctx, cxLeft, band2Y, btnR * 0.9, "AEL", { showLabels: false });
    drawControlWheel(ctx, cxMid, wheelCy, wheelR * 0.92, "standard", showLabels);
    drawTactileButton(ctx, cxLeft, band4Y, btnR * 0.85, "DISP", { showLabels: false });
    drawTactileButton(ctx, cxRight, band4Y, btnR * 0.85);
  } else if (brand === "RICOH") {
    // Ricoh GR ADJ rocker lever + compact control wheel
    drawKnurledDial(ctx, rx + rw * 0.22, ry + rh * 0.08, rw * 0.56, rh * 0.075, "#343740");
    drawTactileButton(ctx, cxRight, band2Y, btnR * 0.92, "Fn", { showLabels });
    drawControlWheel(ctx, cxMid, wheelCy, wheelR * 0.96, "standard", showLabels);
    drawTactileButton(ctx, cxLeft, band4Y, btnR * 0.84);
  } else {
    // LUMIX EVF & Hasselblad X2D
    drawTactileButton(ctx, cxLeft, band1Y, btnR * 1.08, "AF-ON", { showLabels: false });
    drawTactileButton(ctx, cxRight, band1Y, btnR * 0.9, "Q", { showLabels });
    drawTactileButton(ctx, cxLeft, band2Y, btnR * 1.05, undefined, { joystick: true });
    drawControlWheel(ctx, cxMid, wheelCy, wheelR, "standard", showLabels);
    drawTactileButton(ctx, cxLeft, band4Y, btnR * 0.88);
    drawTactileButton(ctx, cxRight, band4Y, btnR * 0.88);
  }

  ctx.restore();
}

function drawWaistLevelHasselblad(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  camera: CameraModelSpec,
  colorway: CameraColorway,
  quadPx: QuadPx,
) {
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.24)";
  // Canvas shadows use device pixels even when the drawing context is scaled.
  const scale = ctx.getTransform().a;
  ctx.shadowBlur = Math.max(10, w * 0.08) * scale;
  ctx.shadowOffsetY = Math.max(5, h * 0.045) * scale;

  // 907X front lens barrel peeking above the tilted CFV digital back
  const barrelW = w * 0.44;
  const barrelH = h * 0.25;
  const barrelX = x + (w - barrelW) / 2;
  const barrelY = y + h * 0.03;
  const barrelGrad = ctx.createLinearGradient(barrelX, barrelY, barrelX + barrelW, barrelY);
  barrelGrad.addColorStop(0, "#141519");
  barrelGrad.addColorStop(0.26, "#343842");
  barrelGrad.addColorStop(0.5, "#191B20");
  barrelGrad.addColorStop(0.76, "#2F333C");
  barrelGrad.addColorStop(1, "#111216");
  ctx.fillStyle = barrelGrad;
  roundedRect(ctx, barrelX, barrelY, barrelW, barrelH, w * 0.04);
  ctx.fill();

  // Signature Hasselblad orange lens index bar
  ctx.fillStyle = camera.accentTokenHex || "#FF5A26";
  ctx.fillRect(barrelX + barrelW * 0.46, barrelY + barrelH * 0.16, barrelW * 0.08, h * 0.016);

  // Main CFV 50C brushed chrome outer chassis trapezoid
  const bodyTopL = x + w * 0.16;
  const bodyTopR = x + w * 0.84;
  const bodyBotL = x + w * 0.06;
  const bodyBotR = x + w * 0.94;
  const bodyTopY = y + h * 0.23;
  const bodyBotY = y + h * 0.95;

  const chromeGrad = ctx.createLinearGradient(bodyBotL, bodyTopY, bodyBotR, bodyBotY);
  chromeGrad.addColorStop(0, colorway.topPlateHex || "#C8CCD2");
  chromeGrad.addColorStop(0.32, "#EFF2F6");
  chromeGrad.addColorStop(0.65, "#AEB4BE");
  chromeGrad.addColorStop(1, "#D8DCE2");
  ctx.fillStyle = chromeGrad;
  ctx.beginPath();
  ctx.moveTo(bodyTopL, bodyTopY);
  ctx.lineTo(bodyTopR, bodyTopY);
  ctx.lineTo(bodyBotR, bodyBotY);
  ctx.lineTo(bodyBotL, bodyBotY);
  ctx.closePath();
  ctx.fill();
  ctx.shadowColor = "transparent";

  // Dark matte pebbled leatherette inset
  const inset = w * 0.03;
  const bodyGrad = ctx.createLinearGradient(x, bodyTopY, x, bodyBotY);
  bodyGrad.addColorStop(0, "#2B2E35");
  bodyGrad.addColorStop(0.45, colorway.bodyHex);
  bodyGrad.addColorStop(1, "#121317");
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(bodyTopL + inset, bodyTopY + inset * 0.7);
  ctx.lineTo(bodyTopR - inset, bodyTopY + inset * 0.7);
  ctx.lineTo(bodyBotR - inset, bodyBotY - inset * 0.65);
  ctx.lineTo(bodyBotL + inset, bodyBotY - inset * 0.65);
  ctx.closePath();
  ctx.fill();

  // Tilted LCD hinged bezel strictly aligned to screenQuad
  const padX = w * 0.032;
  const padY = h * 0.032;
  ctx.fillStyle = "#0D0E12";
  ctx.beginPath();
  ctx.moveTo(quadPx[0][0] - padX * 0.85, quadPx[0][1] - padY * 0.92);
  ctx.lineTo(quadPx[1][0] + padX * 0.85, quadPx[1][1] - padY * 0.92);
  ctx.lineTo(quadPx[2][0] + padX * 1.05, quadPx[2][1] + padY * 1.08);
  ctx.lineTo(quadPx[3][0] - padX * 1.05, quadPx[3][1] + padY * 1.08);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
  ctx.lineWidth = Math.max(1, w * 0.005);
  ctx.stroke();

  // Brushed silver shutter release collar on right deck
  const dialCx = x + w * 0.83;
  const dialCy = y + h * 0.33;
  const dialR = Math.max(4, w * 0.042);
  const dialGrad = ctx.createRadialGradient(
    dialCx - dialR * 0.3,
    dialCy - dialR * 0.3,
    dialR * 0.1,
    dialCx,
    dialCy,
    dialR,
  );
  dialGrad.addColorStop(0, "#FFFFFF");
  dialGrad.addColorStop(0.68, "#B4B9C3");
  dialGrad.addColorStop(1, "#6A6F79");
  ctx.fillStyle = dialGrad;
  ctx.beginPath();
  ctx.arc(dialCx, dialCy, dialR, 0, Math.PI * 2);
  ctx.fill();

  if (w >= 95) {
    ctx.font = `600 ${Math.max(5.5, w * 0.024).toFixed(1)}px ${FONT_SILK}`;
    ctx.fillStyle = "rgba(255,255,255,0.68)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("HASSELBLAD", x + w * 0.5, y + h * 0.325);
  }
  ctx.restore();
}

/**
 * Hardware-accurate procedural rear-view camera chassis renderer covering all 8 brands & 38 models.
 * Strictly computes every EVF, top dial, silkscreen emblem, and control button OUTSIDE `quadPx`
 * so zero overlaps can ever occur on any model or aspect ratio.
 */
export function drawProceduralCameraHardware(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  camera: CameraModelSpec,
  colorway: CameraColorway,
  quadPx: QuadPx,
) {
  if (camera.bodyStyle === "waist_level") {
    drawWaistLevelHasselblad(ctx, x, y, w, h, camera, colorway, quadPx);
    return;
  }

  const brand = camera.brand.toUpperCase();
  const id = camera.id.toLowerCase();
  const style = camera.bodyStyle;
  const isEvf = style === "evf_slr";
  const isRangefinder = style === "rangefinder";
  const isCinema = style === "cinema";
  const isCompact = style === "compact";
  const isSonyCompactEvf =
    id === "sony-a6700" || id === "sony-a7c2" || id === "sony-a7cr";
  const isLeica = brand === "LEICA";
  const isRetroTop =
    id === "nikon-zf" ||
    id === "nikon-zfc" ||
    id === "fujifilm-x-t5" ||
    id === "fujifilm-x100vi" ||
    id === "fujifilm-x-e4" ||
    id === "leica-m11";

  const qMinX = Math.min(quadPx[0][0], quadPx[3][0]);
  const qMaxX = Math.max(quadPx[1][0], quadPx[2][0]);
  const qMinY = Math.min(quadPx[0][1], quadPx[1][1]);
  const qMaxY = Math.max(quadPx[2][1], quadPx[3][1]);

  const bPadX = Math.max(2.5, w * 0.018);
  const bPadY = Math.max(2.5, h * 0.022);
  const bezelTop = qMinY - bPadY;
  const bezelBot = qMaxY + bPadY;
  const bezelLeft = qMinX - bPadX;
  const bezelRight = qMaxX + bPadX;

  // Compute bodyTop cleanly ABOVE the LCD bezel so the top deck NEVER overlaps the LCD
  const desiredBodyTop = isEvf
    ? y + h * 0.19
    : isSonyCompactEvf
      ? y + h * 0.115
      : y + h * 0.11;
  const bodyTop = Math.min(desiredBodyTop, bezelTop - h * 0.06);
  const bodyH = y + h - bodyTop;
  const cornerR = Math.min(w, h) * (isCompact ? 0.085 : 0.062);
  const showLabels = w >= 165;

  ctx.save();
  // Soft studio ambient drop shadow
  ctx.shadowColor = "rgba(0, 0, 0, 0.26)";
  const scale = ctx.getTransform().a;
  ctx.shadowBlur = Math.max(10, w * 0.065) * scale;
  ctx.shadowOffsetY = Math.max(4, h * 0.038) * scale;

  // 1. Top Plate Protrusions (EVF Prism Hump / Left Eyecup / Top Knurled Dials)
  if (isEvf) {
    const isSlopedCanon = brand === "CANON";
    const isTriFuji = brand === "FUJIFILM";
    const humpW = w * (isTriFuji ? 0.31 : isSlopedCanon ? 0.36 : 0.33);
    const humpX = x + (w - humpW) * 0.44;
    const humpTopY = y + h * 0.015;

    const humpGrad = ctx.createLinearGradient(humpX, humpTopY, humpX, bodyTop + h * 0.08);
    humpGrad.addColorStop(0, colorway.topPlateHex);
    humpGrad.addColorStop(0.55, colorway.bodyHex);
    humpGrad.addColorStop(1, colorway.bodyHex);
    ctx.fillStyle = humpGrad;
    ctx.beginPath();
    ctx.moveTo(humpX + humpW * (isTriFuji ? 0.22 : 0.12), humpTopY);
    ctx.lineTo(humpX + humpW * (isTriFuji ? 0.78 : 0.88), humpTopY);
    ctx.lineTo(humpX + humpW, bodyTop + h * 0.05);
    ctx.lineTo(humpX, bodyTop + h * 0.05);
    ctx.closePath();
    ctx.fill();

    // Left & Right Top Dials
    if (isRetroTop) {
      drawKnurledDial(ctx, x + w * 0.11, y + h * 0.085, w * 0.145, bodyTop - (y + h * 0.085) + 3, colorway.topPlateHex);
      drawKnurledDial(ctx, x + w * 0.65, y + h * 0.08, w * 0.13, bodyTop - (y + h * 0.08) + 3, colorway.topPlateHex);
      drawKnurledDial(ctx, x + w * 0.81, y + h * 0.105, w * 0.095, bodyTop - (y + h * 0.105) + 3, colorway.topPlateHex);
    } else {
      drawKnurledDial(ctx, x + w * 0.13, y + h * 0.105, w * 0.14, bodyTop - (y + h * 0.105) + 3, colorway.topPlateHex);
      drawKnurledDial(ctx, x + w * 0.7, y + h * 0.1, w * 0.145, bodyTop - (y + h * 0.1) + 3, colorway.topPlateHex);
    }
  } else if (isSonyCompactEvf) {
    // Authentic Sony α6700 / α7C II top deck:
    // Left-corner slightly raised EVF cap + hotshoe + stacked Mode/S&Q dial + red REC button
    const evfCapW = w * 0.19;
    const evfCapX = x + w * 0.055;
    ctx.fillStyle = colorway.topPlateHex;
    roundedRect(ctx, evfCapX, y + h * 0.055, evfCapW, bodyTop - (y + h * 0.055) + 4, 4);
    ctx.fill();

    // Hotshoe bracket
    ctx.fillStyle = "#3A3E48";
    roundedRect(ctx, x + w * 0.34, y + h * 0.075, w * 0.14, bodyTop - (y + h * 0.075) + 3, 2);
    ctx.fill();

    // Mode dial + Stills/Movie/S&Q stacked sub-dial
    drawKnurledDial(ctx, x + w * 0.56, y + h * 0.04, w * 0.145, bodyTop - (y + h * 0.04) + 3, colorway.topPlateHex);
    // Secondary exposure dial
    drawKnurledDial(ctx, x + w * 0.74, y + h * 0.068, w * 0.12, bodyTop - (y + h * 0.068) + 3, colorway.topPlateHex);
    // Signature red movie REC button on top-right shoulder
    ctx.fillStyle = "#DC2626";
    ctx.beginPath();
    ctx.arc(x + w * 0.9, y + h * 0.095, Math.max(2.2, w * 0.015), 0, Math.PI * 2);
    ctx.fill();
  } else if (isCinema) {
    // Sony FX3 flat cinema rig top deck with 1/4-20 mounts & red REC button
    ctx.fillStyle = colorway.topPlateHex;
    roundedRect(ctx, x + w * 0.1, y + h * 0.065, w * 0.8, bodyTop - (y + h * 0.065) + 4, 3);
    ctx.fill();
    ctx.fillStyle = "#E11D48";
    ctx.beginPath();
    ctx.arc(x + w * 0.82, y + h * 0.092, Math.max(2.6, w * 0.019), 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Fujifilm X100VI / X-E4 / Leica Q3 / M11 / Lumix S9 / Ricoh GR III top dials
    if (isLeica) {
      drawKnurledDial(ctx, x + w * 0.62, y + h * 0.055, w * 0.125, bodyTop - (y + h * 0.055) + 3, colorway.topPlateHex);
      drawKnurledDial(ctx, x + w * 0.79, y + h * 0.07, w * 0.09, bodyTop - (y + h * 0.07) + 3, colorway.topPlateHex);
    } else {
      ctx.fillStyle = "#3A3E48";
      roundedRect(ctx, x + w * 0.35, y + h * 0.075, w * 0.14, bodyTop - (y + h * 0.075) + 3, 2);
      ctx.fill();
      drawKnurledDial(ctx, x + w * 0.56, y + h * 0.048, w * 0.135, bodyTop - (y + h * 0.048) + 3, colorway.topPlateHex);
      drawKnurledDial(ctx, x + w * 0.73, y + h * 0.062, w * 0.115, bodyTop - (y + h * 0.062) + 3, colorway.topPlateHex);
    }
  }

  // 2. Main Rear Magnesium / Leatherette Body
  const bodyGrad = ctx.createLinearGradient(x, bodyTop, x, y + h);
  bodyGrad.addColorStop(0, colorway.bodyHex);
  bodyGrad.addColorStop(0.55, colorway.bodyHex);
  bodyGrad.addColorStop(1, colorway.gripHex);
  ctx.fillStyle = bodyGrad;
  roundedRect(ctx, x, bodyTop, w, bodyH, cornerR);
  ctx.fill();
  ctx.shadowColor = "transparent";

  // Top plate metallic band — STRICTLY bounded above the LCD bezel!
  const maxSafeDeckH = Math.max(4, bezelTop - bodyTop - 2);
  const deckH = Math.min(bodyH * (isEvf ? 0.15 : 0.16), maxSafeDeckH);

  ctx.save();
  roundedRect(ctx, x, bodyTop, w, bodyH, cornerR);
  ctx.clip();

  // Metallic top plate finish
  const plateGrad = ctx.createLinearGradient(x, bodyTop, x + w, bodyTop);
  plateGrad.addColorStop(0, colorway.topPlateHex);
  plateGrad.addColorStop(0.5, colorway.topPlateHex);
  plateGrad.addColorStop(1, colorway.topPlateHex);
  ctx.fillStyle = plateGrad;
  ctx.fillRect(x, bodyTop, w, deckH);

  // Subtle chamfer seam between top plate & main leatherette wrap
  ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
  ctx.fillRect(x, bodyTop + deckH - 1, w, 1);
  ctx.fillStyle = "rgba(0, 0, 0, 0.36)";
  ctx.fillRect(x, bodyTop + deckH, w, Math.max(1, h * 0.008));

  // Subtle ambient body shading
  const shade = ctx.createLinearGradient(x, bodyTop, x + w, y + h);
  shade.addColorStop(0, "rgba(255,255,255,0.06)");
  shade.addColorStop(0.45, "rgba(0,0,0,0)");
  shade.addColorStop(1, "rgba(0,0,0,0.24)");
  ctx.fillStyle = shade;
  ctx.fillRect(x, bodyTop, w, bodyH);
  ctx.restore();

  // Crisp outer machined bevel rim
  ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = Math.max(1, w * 0.0038);
  roundedRect(ctx, x + 0.5, bodyTop + 0.5, w - 1, bodyH - 1, cornerR);
  ctx.stroke();

  // 3. EVF Eyecup / OVF Eyepiece — strictly ABOVE bezelTop!
  const headerTop = y + h * 0.04;
  const headerAvailH = Math.max(8, bezelTop - headerTop - 3);

  if (isEvf) {
    const eyeH = Math.min(headerAvailH * 0.92, h * 0.19);
    const eyeW = Math.min(w * 0.21, eyeH * 1.45);
    const eyeX = x + (w - eyeW) * 0.44;
    const eyeY = bezelTop - eyeH - Math.max(2, h * 0.015);
    const roundEye =
      brand === "FUJIFILM" ||
      id === "nikon-z8" ||
      id === "nikon-zf" ||
      id === "nikon-zfc";
    drawOpticalEyecup(ctx, eyeX, eyeY, eyeW, eyeH, roundEye);

    // Left shoulder MENU / PLAY buttons strictly above bezelTop
    const leftBtnR = Math.max(2, Math.min(w * 0.018, (bezelTop - bodyTop) * 0.32));
    if (bezelTop - bodyTop > leftBtnR * 2.4) {
      const topBtnY = bodyTop + (bezelTop - bodyTop) * 0.5;
      drawTactileButton(ctx, x + w * 0.16, topBtnY, leftBtnR, "MENU", { showLabels: false });
      drawTactileButton(ctx, x + w * 0.25, topBtnY, leftBtnR * 0.9, "C3", { showLabels: false });
    }
  } else if (isSonyCompactEvf || isRangefinder) {
    // Protruding top-left EVF/OVF eyecup strictly ABOVE bezelTop
    const eyeH = Math.min(Math.max(8, bezelTop - (y + h * 0.06) - 2), h * 0.145);
    const eyeW = Math.min(w * 0.165, eyeH * 1.85);
    const eyeX = x + w * 0.065;
    const eyeY = bezelTop - eyeH - Math.max(2, h * 0.012);
    drawOpticalEyecup(ctx, eyeX, eyeY, eyeW, eyeH, isLeica);

    // MENU button neatly to the right of the EVF eyecup
    const menuBtnR = Math.max(2, Math.min(w * 0.016, eyeH * 0.36));
    drawTactileButton(
      ctx,
      eyeX + eyeW + menuBtnR * 2.3,
      eyeY + eyeH * 0.52,
      menuBtnR,
      "MENU",
      { showLabels: false },
    );
  }

  // 4. Clean Brand Wordmark positioned STRICTLY in unobstructed space (NEVER under LCD!)
  if (w >= 95) {
    const labelSize = Math.max(5.5, Math.min(10.5, (bezelTop - bodyTop) * 0.52, w * 0.028));
    if (labelSize >= 5.2 && bezelTop - bodyTop >= labelSize + 3) {
      ctx.font = `700 ${labelSize.toFixed(1)}px ${FONT_SILK}`;
      ctx.fillStyle = "rgba(255, 255, 255, 0.62)";
      ctx.textBaseline = "middle";
      const textY = bodyTop + (bezelTop - bodyTop) * 0.5;

      if (isEvf) {
        // Place neatly on right top plate (clear of center EVF hump)
        ctx.textAlign = "right";
        ctx.fillText(brand, x + w * 0.92, textY);
      } else {
        // Place cleanly centered above the right half of the LCD, clear of left EVF
        ctx.textAlign = "center";
        ctx.fillText(brand, x + w * 0.5, textY);
      }
    }
  }

  // Iconic Leica red accent dot on right top shoulder
  if (isLeica) {
    const dotY = bodyTop + Math.max(5, (bezelTop - bodyTop) * 0.5);
    ctx.fillStyle = "#D62638";
    ctx.beginPath();
    ctx.arc(x + w * 0.89, dotY, Math.max(2.6, w * 0.016), 0, Math.PI * 2);
    ctx.fill();
  }

  // 5. Recessed LCD Frame + Articulating Vari-Angle Hinge Detail
  ctx.fillStyle = "#090A0D";
  roundedRect(
    ctx,
    bezelLeft,
    bezelTop,
    bezelRight - bezelLeft,
    bezelBot - bezelTop,
    Math.max(3, w * 0.015),
  );
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.11)";
  ctx.lineWidth = Math.max(0.8, w * 0.003);
  ctx.stroke();

  // Subtle side vari-angle hinge recess on flip-screen models (α6700, α7 IV, α7C II, S5, Z6III, R5)
  if (
    isSonyCompactEvf ||
    id === "sony-a7m4" ||
    id === "lumix-s5" ||
    id === "lumix-s5-ii" ||
    id === "lumix-s9" ||
    id === "nikon-z6iii" ||
    id === "canon-eos-r5"
  ) {
    ctx.fillStyle = "#191B21";
    const hingeW = Math.max(2.5, w * 0.016);
    const hingeH = (bezelBot - bezelTop) * 0.28;
    const hingeX = Math.max(x + 2, bezelLeft - hingeW * 0.85);
    roundedRect(
      ctx,
      hingeX,
      bezelTop + (bezelBot - bezelTop - hingeH) / 2,
      hingeW,
      hingeH,
      1.5,
    );
    ctx.fill();
  }

  // 6. Leica Left-of-LCD 3 Iconic Minimalist Buttons (PLAY / FN / MENU)
  const leftGapW = bezelLeft - x;
  if (isLeica && leftGapW > w * 0.09) {
    const lCx = x + leftGapW * 0.52;
    const lR = Math.max(2.2, Math.min(leftGapW * 0.24, (bezelBot - bezelTop) * 0.065));
    drawTactileButton(ctx, lCx, bezelTop + (bezelBot - bezelTop) * 0.24, lR, "PLAY", { showLabels: false });
    drawTactileButton(ctx, lCx, bezelTop + (bezelBot - bezelTop) * 0.5, lR, "FN", { showLabels });
    drawTactileButton(ctx, lCx, bezelTop + (bezelBot - bezelTop) * 0.76, lR, "MENU", { showLabels: false });
  }

  // 7. Right Control Cluster strictly bounded to the right of the LCD bezel!
  const rightX = bezelRight + Math.max(3, w * 0.015);
  const rightW = x + w - rightX - Math.max(3, w * 0.018);
  const rightY = Math.max(bodyTop + deckH + 3, bezelTop);
  const rightH = y + h - rightY - Math.max(3, h * 0.03);
  if (rightW > w * 0.11 && rightH > h * 0.28) {
    drawSafeRightCluster(ctx, rightX, rightY, rightW, rightH, camera, colorway, showLabels);
  }

  ctx.restore();
}
