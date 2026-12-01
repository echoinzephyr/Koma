import test from "node:test";
import assert from "node:assert/strict";
import { computeMarqueeRect } from "../src/lib/marquee.ts";

test("tracks pointer accurately in container-relative coords when header offsets container top", () => {
  // Simulate TitleBar (44px) + FilterStrip (40px) => containerTop = 84px
  const rect = computeMarqueeRect({
    containerLeft: 0,
    containerTop: 84,
    containerClientWidth: 1200,
    containerClientHeight: 700,
    scrollTop: 0,
    anchorContentX: 120,
    anchorContentY: 96, // started at clientY = 180
    currentClientX: 340,
    currentClientY: 310, // relY = 310 - 84 = 226
  });

  assert.deepEqual(rect, {
    left: 120,
    top: 96,
    width: 220,
    height: 130,
  });
});

test("accounts for container scrollTop and reverse drag direction", () => {
  const rect = computeMarqueeRect({
    containerLeft: 16,
    containerTop: 84,
    containerClientWidth: 1000,
    containerClientHeight: 600,
    scrollTop: 500,
    anchorContentX: 400,
    anchorContentY: 800, // visible startRelY = 800 - 500 = 300
    currentClientX: 216, // curRelX = 200
    currentClientY: 234, // curRelY = 150
  });

  assert.deepEqual(rect, {
    left: 200,
    top: 150,
    width: 200,
    height: 150,
  });
});

test("clamps marquee box cleanly to visible scroll viewport boundaries", () => {
  const rect = computeMarqueeRect({
    containerLeft: 0,
    containerTop: 84,
    containerClientWidth: 900,
    containerClientHeight: 500,
    scrollTop: 1200,
    anchorContentX: 100,
    anchorContentY: 1100, // scrolled above viewport (startRelY = -100)
    currentClientX: 1150, // beyond right edge
    currentClientY: 800, // beyond bottom edge (curRelY = 716)
  });

  assert.deepEqual(rect, {
    left: 100,
    top: 0,
    width: 800,
    height: 500,
  });
});
