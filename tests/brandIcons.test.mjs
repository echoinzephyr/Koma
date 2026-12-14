import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("favicon and desktop icon resources follow the approved swallow", () => {
  const path = readFileSync("src/components/BrandIcon.tsx", "utf8").match(
    /export const SWALLOW_PATH\s*=\s*"([^"]+)"/,
  )[1];
  assert.ok(readFileSync("public/favicon.svg", "utf8").includes(path));
  assert.deepEqual(
    readFileSync("public/icon.png"),
    readFileSync("src-tauri/icons/icon.png"),
  );

  const ico = readFileSync("src-tauri/icons/icon.ico");
  const entries = new Map();
  for (let i = 0; i < ico.readUInt16LE(4); i++) {
    const start = 6 + 16 * i;
    const size = ico[start] || 256;
    const offset = ico.readUInt32LE(start + 12);
    const bytes = ico.subarray(offset, offset + ico.readUInt32LE(start + 8));
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
    entries.set(size, bytes);
  }
  assert.deepEqual([...entries.keys()], [16, 24, 32, 48, 64, 256]);
  for (const n of [16, 24, 32, 48]) {
    assert.deepEqual(
      entries.get(n),
      readFileSync("src-tauri/icons/" + n + "x" + n + ".png"),
    );
  }
});
