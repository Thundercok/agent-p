import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldRetryPendingSearch } from "../src/lib/searchRetry";

test("a search that waited for indexing runs again when indexing finishes, even while the model still downloads", () => {
  assert.equal(shouldRetryPendingSearch({ reason: "indexing", indexDone: true, lmPhase: "loading" }), true);
});

test("a search that waited for the model waits for the model", () => {
  assert.equal(shouldRetryPendingSearch({ reason: "model", indexDone: true, lmPhase: "loading" }), false);
  assert.equal(shouldRetryPendingSearch({ reason: "model", indexDone: true, lmPhase: "ready" }), true);
  assert.equal(shouldRetryPendingSearch({ reason: "model", indexDone: true, lmPhase: "error" }), true);
});

test("nothing runs before indexing is done", () => {
  assert.equal(shouldRetryPendingSearch({ reason: "indexing", indexDone: false, lmPhase: "ready" }), false);
});
