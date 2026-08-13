import { test } from "node:test";
import assert from "node:assert/strict";
import { exportRange } from "../src/lib/pageRangeInput";

test("clearing a page box to type a new number does not snap it to 1", () => {
  // While the box is empty the range falls back to the whole document; nothing is rewritten.
  assert.deepEqual(exportRange("", "40", 120), { from: 1, to: 40 });
  assert.deepEqual(exportRange("50", "", 120), { from: 50, to: 120 });
});

test("typed numbers are kept, clamped to the document and put in order", () => {
  assert.deepEqual(exportRange("50", "80", 120), { from: 50, to: 80 });
  assert.deepEqual(exportRange("80", "50", 120), { from: 50, to: 80 });
  assert.deepEqual(exportRange("0", "999", 120), { from: 1, to: 120 });
});
