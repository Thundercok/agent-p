import { test } from "node:test";
import assert from "node:assert/strict";
import { releasePageBitmaps } from "../src/lib/canvasMemory";

test("a page that left the screen gives back its canvas memory", () => {
  const page = { width: 2400, height: 3100, isConnected: false };
  releasePageBitmaps(page, null);
  assert.deepEqual([page.width, page.height], [0, 0]);
});

test("a zoom repaint keeps the visible page canvas but frees the half-drawn buffer", () => {
  const page = { width: 2400, height: 3100, isConnected: true };
  const scratch = { width: 3000, height: 3900 };
  releasePageBitmaps(page, scratch);
  assert.deepEqual([page.width, page.height], [2400, 3100]);
  assert.deepEqual([scratch.width, scratch.height], [0, 0]);
});
