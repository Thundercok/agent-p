import { test } from "node:test";
import assert from "node:assert/strict";
import { scrubberKeyTarget } from "../src/lib/readerKeys";

test("the reading progress bar can be moved with the keyboard", () => {
  assert.equal(scrubberKeyTarget("ArrowRight", 5, 100), 6);
  assert.equal(scrubberKeyTarget("ArrowUp", 5, 100), 6);
  assert.equal(scrubberKeyTarget("ArrowLeft", 5, 100), 4);
  assert.equal(scrubberKeyTarget("PageDown", 5, 100), 15);
  assert.equal(scrubberKeyTarget("PageUp", 5, 100), 1);
  assert.equal(scrubberKeyTarget("Home", 50, 100), 1);
  assert.equal(scrubberKeyTarget("End", 50, 100), 100);
});

test("keys that would not move or are unrelated return null", () => {
  assert.equal(scrubberKeyTarget("ArrowLeft", 1, 100), null);
  assert.equal(scrubberKeyTarget("End", 100, 100), null);
  assert.equal(scrubberKeyTarget("a", 5, 100), null);
});
