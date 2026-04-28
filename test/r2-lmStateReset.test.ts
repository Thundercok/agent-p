import { test } from "node:test";
import assert from "node:assert/strict";
import { lmStateForNewDocument } from "../src/lib/lmState";

test("opening another PDF clears the previous document's model progress", () => {
  const next = lmStateForNewDocument({ phase: "ready", downloadPct: 100, embeddedPages: 1048, totalPages: 1048, rerankerReady: true });
  assert.equal(next.phase, "idle");
  assert.equal(next.embeddedPages, 0);
  assert.equal(next.totalPages, 0);
  assert.equal(next.rerankerReady, true, "loaded models stay loaded");
  assert.equal(next.downloadPct, 100);
});

test("an error from the previous document does not carry over", () => {
  const next = lmStateForNewDocument({ phase: "error", downloadPct: 40, embeddedPages: 3, totalPages: 9, rerankerReady: false, error: "boom" });
  assert.equal(next.phase, "idle");
  assert.equal(next.error, undefined);
});
