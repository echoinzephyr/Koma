// Anonymous fixtures for Windows acceptance. Requires local FFmpeg and the reference matrix.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const root = path.resolve(".cache/studio-tests");
const dir = path.join(root, "mixed");
fs.mkdirSync(dir, { recursive: true });
const write = (name, data) => fs.writeFileSync(path.join(dir, name), data);
const src = path.resolve(".cache/studio-reference/source.png");
const generate = (args) =>
  execFileSync(
    "ffmpeg",
    ["-loglevel", "error", "-threads", "1", "-i", src, "-frames:v", "1", ...args],
    { windowsHide: true },
  );
const landscape = generate([
  "-vf",
  "scale=800:-2",
  "-q:v",
  "2",
  "-vcodec",
  "mjpeg",
  "-f",
  "image2pipe",
  "-",
]);
const portrait = generate([
  "-vf",
  "scale=720:-2,transpose=1",
  "-q:v",
  "2",
  "-vcodec",
  "mjpeg",
  "-f",
  "image2pipe",
  "-",
]);
function tiff(tags) {
  const bytes = Buffer.alloc(256);
  bytes.write("II");
  bytes.writeUInt16LE(42, 2);
  bytes.writeUInt32LE(8, 4);
  bytes.writeUInt16LE(tags.length, 8);
  tags.forEach(([tag, type, value], i) => {
    const j = 10 + i * 12;
    bytes.writeUInt16LE(tag, j);
    bytes.writeUInt16LE(type, j + 2);
    bytes.writeUInt32LE(1, j + 4);
    bytes.writeUInt32LE(value, j + 8);
  });
  return bytes;
}
const raw = Buffer.concat([
  tiff([
    [0x112, 3, 6],
    [0x201, 4, 256],
    [0x202, 4, landscape.length],
  ]),
  landscape,
]);
const exif = tiff([[0x112, 3, 6]]);
const marker = Buffer.from([255, 225, 1, 8, 69, 120, 105, 102, 0, 0]);
const rotated = Buffer.concat([landscape.subarray(0, 2), marker, exif, landscape.subarray(2)]);
for (let n = 0; n < 19; n++) {
  const stem = "anon" + String(n).padStart(2, "0");
  write(stem + ".JPG", [landscape, portrait, rotated][n % 3]);
  if (n % 4 === 0) write(stem + ".ARW", raw);
}
write("preview.ARW", raw);
write("bad.JPG", Buffer.from("not jpeg"));
// 10-bit AV1 in an ISO BMFF still-image container exercises the FFmpeg HIF path.
const hif = path.join(dir, "synthetic.HIF");
if (!fs.existsSync(hif))
  generate([
    "-vf",
    "scale=720:-2",
    "-pix_fmt",
    "yuv420p10le",
    "-c:v",
    "libaom-av1",
    "-cpu-used",
    "8",
    "-threads",
    "2",
    "-still-picture",
    "1",
    "-f",
    "avif",
    hif,
  ]);
const twin = path.join(root, "fixtures/twin.jpg");
if (!fs.existsSync(twin)) fs.copyFileSync(path.join(root, "fixtures/source.jpg"), twin);
const stamp = fs.statSync(path.join(root, "fixtures/source.jpg")).mtime;
fs.utimesSync(twin, stamp, stamp);
