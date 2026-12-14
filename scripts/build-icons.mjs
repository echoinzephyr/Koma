// Rebuild web and Windows resources from the same optical variants as the UI.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const work = ".cache/brand-icons";
mkdirSync(work, { recursive: true });
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: "custom",
});
const icons = new Map();
try {
  const { BrandIcon } = await server.ssrLoadModule(
    "/src/components/BrandIcon.tsx",
  );
  for (const [variant, sizes] of Object.entries({
    small: [16, 24, 30, 32],
    medium: [44, 48, 50, 64],
    large: [71, 89, 107, 128, 142, 150, 256, 284, 310, 512],
  })) {
    const svg = renderToStaticMarkup(
      createElement(BrandIcon, { variant, followTheme: false }),
    )
      .replace(/ class="[^"]*"/g, "")
      .replace("<svg ", '<svg width="1024" height="1024" ');
    const input = work + "/" + variant + ".svg";
    writeFileSync(input, svg);
    if (variant === "small")
      writeFileSync(
        "public/favicon.svg",
        svg.replace('width="1024" height="1024" ', "") + "\n",
      );
    execFileSync(process.execPath, [
      "node_modules/@tauri-apps/cli/tauri.js",
      "icon",
      input,
      "-o",
      work,
      ...sizes.flatMap((n) => ["-p", String(n)]),
    ]);
    for (const n of sizes)
      icons.set(n, readFileSync(work + "/" + n + "x" + n + ".png"));
  }
} finally {
  await server.close();
}

const dir = "src-tauri/icons/";
for (const n of [16, 24, 32, 48, 128])
  writeFileSync(dir + n + "x" + n + ".png", icons.get(n));
for (const n of [30, 44, 71, 89, 107, 142, 150, 284, 310])
  writeFileSync(dir + "Square" + n + "x" + n + "Logo.png", icons.get(n));
writeFileSync(dir + "StoreLogo.png", icons.get(50));
writeFileSync(dir + "128x128@2x.png", icons.get(256));
writeFileSync(dir + "icon.png", icons.get(512));
writeFileSync("public/icon.png", icons.get(512));

// An ICO directory can reference PNG payloads at each native Windows size.
const sizes = [16, 24, 32, 48, 64, 256];
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
for (const [i, n] of sizes.entries()) {
  const entry = 6 + i * 16;
  const png = icons.get(n);
  header[entry] = header[entry + 1] = n === 256 ? 0 : n;
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(png.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += png.length;
}
writeFileSync(
  dir + "icon.ico",
  Buffer.concat([header, ...sizes.map((n) => icons.get(n))]),
);
