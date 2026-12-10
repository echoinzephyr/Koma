import test from "node:test";
import assert from "node:assert/strict";
import { normalizeUiLanguage, translate } from "../src/i18n/index.ts";

test("translate resolves zh-CN and English dictionaries with parameter interpolation", () => {
  assert.equal(normalizeUiLanguage("en"), "en");
  assert.equal(normalizeUiLanguage("zh-CN"), "zh-CN");
  assert.equal(normalizeUiLanguage(undefined), "zh-CN");

  assert.equal(translate("zh-CN", "nav.grid"), "画廊");
  assert.equal(translate("en", "nav.grid"), "Gallery");
  assert.equal(
    translate("en", "toast.trashed", { count: 3, files: 6 }),
    "Moved 3 group(s) (6 file(s)) to Trash",
  );
  assert.equal(
    translate("zh-CN", "toast.undone", { label: "标为入选" }),
    "已撤销：标为入选",
  );
});
