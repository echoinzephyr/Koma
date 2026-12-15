// Generates bespoke Windows NSIS & WiX installer BMP artwork matching Koma's Optical Archive aesthetic.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const EDGE_CANDIDATES = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];

const edgeExe = EDGE_CANDIDATES.find((p) => {
  try {
    readFileSync(p, { flag: "r" });
    return true;
  } catch {
    return false;
  }
});

if (!edgeExe) {
  throw new Error("Microsoft Edge executable not found for headless asset rendering.");
}

const workDir = path.resolve(".cache/installer-art");
const outDir = path.resolve("src-tauri/installer");
mkdirSync(workDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

const photoDataUri = `data:image/webp;base64,${readFileSync("preview/photos/0134.webp").toString("base64")}`;
const iconDataUri = `data:image/png;base64,${readFileSync("src-tauri/icons/icon.png").toString("base64")}`;
const SWALLOW_PATH =
  "M52 48.5 C60.4 50.3 66.5 54.3 69.4 59 C72.3 58.5 73 55.3 77.3 55.7 Q78.6 55.7 80 56.7 L84 56.9 L80 58.7 C78.3 61.9 75.6 62.7 73.8 63.5 C72.7 70.5 65 77.1 58.2 79.4 Q65.1 71.7 64 66.2 Q61 66.5 58.4 67.5 Q52.8 72.1 45.5 75.6 L54.5 66.5 Q48.6 65.1 44.2 60.5 C49.3 63.1 54 63.6 58.7 62.5 L62 61 Q59.6 54 52 48.5Z";

function sidebarHtml(width, height, scale) {
  const s = (n) => `${(n * scale).toFixed(2)}px`;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: #14171a;
    color: #f4f3ee;
    font-family: "Microsoft YaHei UI", "Segoe UI", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .panel {
    position: relative;
    width: 100%;
    height: 100%;
    padding: ${s(16)} ${s(14)} ${s(16)};
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background:
      radial-gradient(circle at 82% 14%, rgba(184, 230, 46, 0.14), transparent 46%),
      linear-gradient(180deg, #1a1e23 0%, #121518 60%, #0e1013 100%);
  }
  .panel::before {
    content: "";
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgba(244, 243, 238, 0.04) 1px, transparent 1px),
      linear-gradient(90deg, rgba(244, 243, 238, 0.04) 1px, transparent 1px);
    background-size: ${s(18)} ${s(18)};
    pointer-events: none;
  }
  .top {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${s(6)};
  }
  .tag {
    font-family: "Cascadia Mono", "Consolas", monospace;
    font-size: ${s(8.5)};
    letter-spacing: ${s(1.3)};
    color: rgba(244, 243, 238, 0.66);
  }
  .swallow {
    width: ${s(16)};
    height: ${s(13)};
    color: #c5ec46;
  }
  .frame-wrap {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    gap: ${s(7)};
    margin: ${s(6)} 0;
  }
  .sprockets {
    display: flex;
    justify-content: space-between;
    padding: 0 ${s(4)};
  }
  .sprockets i {
    display: block;
    width: ${s(12)};
    height: ${s(4.5)};
    border-radius: ${s(1.5)};
    background: rgba(244, 243, 238, 0.14);
  }
  .sprockets i.hi {
    background: #c5ec46;
  }
  .photo-frame {
    position: relative;
    width: 100%;
    height: ${s(136)};
    padding: ${s(5)};
    background: #f4f3ee;
    box-shadow: 0 ${s(10)} ${s(24)} rgba(0, 0, 0, 0.45);
  }
  .photo-frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: 62% 52%;
    display: block;
  }
  .photo-cap {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-family: "Cascadia Mono", "Consolas", monospace;
    font-size: ${s(7.5)};
    letter-spacing: ${s(0.8)};
    color: rgba(244, 243, 238, 0.54);
  }
  .brand-block {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    gap: ${s(4)};
  }
  .wordmark {
    font-family: "Times New Roman", Georgia, serif;
    font-style: italic;
    font-weight: 700;
    font-size: ${s(34)};
    line-height: 0.92;
    letter-spacing: -0.06em;
    color: #f4f3ee;
  }
  .wordmark span {
    color: #e63b2e;
  }
  .rule {
    width: 100%;
    height: ${s(1)};
    background: rgba(244, 243, 238, 0.22);
    margin: ${s(3)} 0 ${s(2)};
  }
  .subtitle {
    font-family: "Times New Roman", Georgia, serif;
    font-style: italic;
    font-size: ${s(12)};
    color: rgba(244, 243, 238, 0.84);
  }
  .meta {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: ${s(3)};
    font-family: "Cascadia Mono", "Consolas", monospace;
    font-size: ${s(8)};
    letter-spacing: ${s(0.7)};
    color: rgba(244, 243, 238, 0.56);
  }
  .bottom-bar {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: ${s(3.5)};
    background: #c5ec46;
  }
</style>
</head>
<body>
  <div class="panel">
    <div class="top">
      <span class="tag">01 / SETUP</span>
      <svg class="swallow" viewBox="43 47.5 42 33"><path fill="currentColor" d="${SWALLOW_PATH}" /></svg>
    </div>

    <div class="frame-wrap">
      <div class="sprockets">
        <i></i><i class="hi"></i><i></i><i></i>
      </div>
      <div class="photo-frame">
        <img src="${photoDataUri}" alt="" />
      </div>
      <div class="photo-cap">
        <span>FIG. 04</span>
        <span>SHONAN</span>
      </div>
    </div>

    <div class="brand-block">
      <div class="wordmark">Koma<span>.</span></div>
      <div class="rule"></div>
      <div class="subtitle">Optical Archive</div>
      <div class="meta">
        <span>拾帧工作台</span>
        <span>v0.1.0</span>
      </div>
    </div>
    <div class="bottom-bar"></div>
  </div>
</body>
</html>`;
}

function headerHtml(width, height, scale, bgColor, alignRightOnly = false) {
  const s = (n) => `${(n * scale).toFixed(2)}px`;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: ${bgColor};
    font-family: "Microsoft YaHei UI", "Segoe UI", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .bar {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding-right: ${s(14)};
    gap: ${s(9)};
    ${alignRightOnly ? `border-bottom: ${s(1)} solid #e2e0d7;` : ""}
  }
  .text {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: ${s(2)};
  }
  .wordmark {
    font-family: "Times New Roman", Georgia, serif;
    font-style: italic;
    font-weight: 700;
    font-size: ${s(21)};
    line-height: 0.95;
    letter-spacing: -0.065em;
    color: #171919;
  }
  .wordmark span {
    color: #e63b2e;
  }
  .sub {
    font-family: "Cascadia Mono", "Consolas", monospace;
    font-size: ${s(7.5)};
    letter-spacing: ${s(1.1)};
    color: #6b6961;
  }
  .icon {
    width: ${s(34)};
    height: ${s(34)};
    display: block;
  }
  .accent {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: ${s(3.5)};
    background: #b8e62e;
  }
</style>
</head>
<body>
  <div class="bar">
    <div class="text">
      <div class="wordmark">Koma<span>.</span></div>
      <div class="sub">拾帧工作台</div>
    </div>
    <img class="icon" src="${iconDataUri}" alt="" />
    <div class="accent"></div>
  </div>
</body>
</html>`;
}

function wixDialogHtml(width, height) {
  const sidebarBody = sidebarHtml(164, height, 1);
  // Wrap the 164px darkroom panel on the left and clean white canvas on the right (329px)
  return sidebarBody
    .replace(
      `width: 164px;\n    height: ${height}px;`,
      `width: ${width}px;\n    height: ${height}px;\n    background: #ffffff;`,
    )
    .replace(
      `background: #14171a;`,
      `background: #ffffff;`,
    )
    .replace(
      `width: 100%;\n    height: 100%;`,
      `width: 164px;\n    height: 100%;\n    border-right: 1px solid #e2e0d7;`,
    );
}

const specs = [
  {
    name: "nsis-sidebar",
    w: 328,
    h: 628,
    html: sidebarHtml(328, 628, 2),
  },
  {
    name: "nsis-header",
    w: 300,
    h: 114,
    html: headerHtml(300, 114, 2, "#f4f3ee", false),
  },
  {
    name: "wix-dialog",
    w: 493,
    h: 312,
    html: wixDialogHtml(493, 312),
  },
  {
    name: "wix-banner",
    w: 493,
    h: 58,
    html: headerHtml(493, 58, 1, "#ffffff", true),
  },
];

for (const spec of specs) {
  const htmlPath = path.join(workDir, `${spec.name}.html`);
  const pngPath = path.join(workDir, `${spec.name}.png`);
  const bmpPath = path.join(outDir, `${spec.name}.bmp`);
  writeFileSync(htmlPath, spec.html, "utf8");

  const profileDir = path.join(workDir, `edge-profile-${spec.name}`);
  mkdirSync(profileDir, { recursive: true });
  execFileSync(
    edgeExe,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      `--user-data-dir=${profileDir}`,
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      `--window-size=${spec.w},${spec.h}`,
      `--screenshot=${pngPath}`,
      pathToFileURL(htmlPath).href,
    ],
    { stdio: "pipe", timeout: 25000 },
  );

  // Convert PNG -> strict 24-bit uncompressed RGB Windows BMP for NSIS & WiX compatibility
  const psScript = `
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Bitmap]::FromFile('${pngPath.replace(/'/g, "''")}')
$dst = New-Object System.Drawing.Bitmap(${spec.w}, ${spec.h}, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g = [System.Drawing.Graphics]::FromImage($dst)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.DrawImage($src, 0, 0, ${spec.w}, ${spec.h})
$g.Dispose()
$src.Dispose()
$dst.Save('${bmpPath.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Bmp)
$dst.Dispose()
`;
  execFileSync("powershell", ["-NoProfile", "-Command", psScript], {
    stdio: "pipe",
  });
  console.log(`Generated ${bmpPath} (${spec.w}x${spec.h} 24-bit BMP)`);
}
