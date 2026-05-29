import { test } from "node:test";
import assert from "node:assert/strict";
import { clampBarX, pinchStep, selectionVerdict, shouldApplyFit } from "../src/lib/touchUi";

test("the selection bar stays fully on a 360 px phone screen", () => {
  // Old code used a fixed 195 px margin, so on a 360 px screen a 420 px bar spilled off both sides.
  const x = clampBarX(20, 300, 360);
  assert.equal(x - 150 >= 8, true, "left edge inside");
  assert.equal(clampBarX(350, 300, 360) + 150 <= 352, true, "right edge inside");
  assert.equal(clampBarX(180, 500, 360), 180, "a bar wider than the screen is centred");
  assert.equal(clampBarX(600, 300, 1280), 600, "on a wide screen the bar sits over the text");
});

test("a long selection is reported as too long instead of silently showing nothing", () => {
  assert.equal(selectionVerdict("ab"), "tooShort");
  assert.equal(selectionVerdict("neural network"), "ok");
  assert.equal(selectionVerdict("x".repeat(751)), "tooLong");
});

test("two-finger pinch zooms in steps once the fingers move apart or together enough", () => {
  assert.equal(pinchStep(100, 105), 0);
  assert.equal(pinchStep(100, 115), 0.1);
  assert.equal(pinchStep(100, 85), -0.1);
  assert.equal(pinchStep(0, 50), 0);
});

test("automatic fit to width ignores tiny differences", () => {
  assert.equal(shouldApplyFit(1.1, 1.11), false);
  assert.equal(shouldApplyFit(1.1, 0.62), true);
  assert.equal(shouldApplyFit(1.1, Number.NaN), false);
});
