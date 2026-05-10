import { test } from "node:test";
import assert from "node:assert/strict";
import { stepZoom, ZOOM_MIN, ZOOM_MAX } from "../src/lib/zoom";

test("zooming out from the smallest zoom never makes the page bigger", () => {
  assert.equal(stepZoom(ZOOM_MIN, -0.1), ZOOM_MIN);
  assert.equal(stepZoom(ZOOM_MIN, -0.15), ZOOM_MIN);
  assert.ok(stepZoom(0.55, -0.1) <= 0.55);
});

test("button, wheel and keyboard share one range", () => {
  assert.equal(stepZoom(ZOOM_MAX, 0.15), ZOOM_MAX);
  assert.equal(stepZoom(1, 0.15), 1.15);
  assert.equal(stepZoom(0.6, -0.1), 0.55);
});
