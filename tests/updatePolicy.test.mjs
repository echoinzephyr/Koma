import test from "node:test";
import assert from "node:assert/strict";
import { shouldDownload, willInstallOnExit } from "../src/lib/updatePolicy.ts";

const settings = { autoCheckUpdates: true, autoDownloadUpdates: true, autoInstallOnExit: true };
const check = { hasUpdate: true, recommendedAsset: {}, latestVersion: "0.2.0" };
const ready = { version: "0.2.0", silent: true };
test("silent check downloads once, preserves deferral and honors opt-out", () => {
  assert.ok(shouldDownload(settings, check, null));
  assert.ok(!shouldDownload(settings, check, { ...ready, deferred: true }));
  assert.ok(!shouldDownload(settings, { ...check, prerelease: true }, null));
  assert.ok(!shouldDownload(settings, { ...check, issue: "signature" }, null));
  assert.ok(!shouldDownload({ ...settings, autoCheckUpdates: false }, check, null));
  assert.ok(!shouldDownload({ ...settings, autoDownloadUpdates: false }, check, null));
});
test("only silent, approved updates install on exit", () => {
  assert.ok(willInstallOnExit(settings, ready));
  for (const update of [{ deferred: true }, { prerelease: true }, { silent: false }]) {
    assert.ok(!willInstallOnExit(settings, { ...ready, ...update }));
  }
  for (const pref of ["autoCheckUpdates", "autoInstallOnExit"]) {
    assert.ok(!willInstallOnExit({ ...settings, [pref]: false }, ready));
  }
});
