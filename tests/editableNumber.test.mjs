import test from "node:test";
import assert from "node:assert/strict";
import {
  formatEditableNumber,
  inferDecimals,
  parseAndClampEditableNumber,
} from "../src/lib/editableNumber.ts";

test("parseAndClampEditableNumber parses plain numbers and strips units", () => {
  assert.equal(
    parseAndClampEditableNumber("88%", { min: 60, max: 100, step: 1 }),
    88,
  );
  assert.equal(
    parseAndClampEditableNumber(" 3200px ", { min: 640, max: 12000, step: 1 }),
    3200,
  );
  assert.equal(
    parseAndClampEditableNumber("+1.25 EV", { min: -3, max: 3, step: 0.05, decimals: 2 }),
    1.25,
  );
  assert.equal(
    parseAndClampEditableNumber("-2.4°", { min: -15, max: 15, step: 0.1, decimals: 1 }),
    -2.4,
  );
  assert.equal(
    parseAndClampEditableNumber("９５％", { min: 60, max: 100, step: 1 }),
    95,
  );
});

test("parseAndClampEditableNumber clamps bounds, handles displayScale, and rejects invalid input", () => {
  assert.equal(
    parseAndClampEditableNumber("150", { min: 60, max: 100, step: 1 }),
    100,
  );
  assert.equal(
    parseAndClampEditableNumber("10", { min: 60, max: 100, step: 1 }),
    60,
  );
  assert.equal(
    parseAndClampEditableNumber("75%", { min: 0.05, max: 1, step: 0.01, displayScale: 100, decimals: 0 }),
    0.75,
  );
  assert.equal(
    parseAndClampEditableNumber("250", { min: 0.5, max: 2, step: 0.01, displayScale: 100, decimals: 0 }),
    2,
  );
  assert.equal(
    parseAndClampEditableNumber("abc", { min: 0, max: 100, step: 1 }),
    null,
  );
  assert.equal(
    parseAndClampEditableNumber("", { min: 0, max: 100, step: 1 }),
    null,
  );
});

test("formatEditableNumber and inferDecimals format signs and suffixes cleanly", () => {
  assert.equal(inferDecimals(0.05, 1), 2);
  assert.equal(inferDecimals(0.01, 100), 0);
  assert.equal(
    formatEditableNumber(0.5, { decimals: 2, suffix: " EV", showSign: true }),
    "+0.50 EV",
  );
  assert.equal(
    formatEditableNumber(0, { decimals: 2, suffix: " EV", showSign: true }),
    "0.00 EV",
  );
  assert.equal(
    formatEditableNumber(0.85, { displayScale: 100, decimals: 0, suffix: "%" }),
    "85%",
  );
});
