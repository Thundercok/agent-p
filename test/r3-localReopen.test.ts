import { test } from "node:test";
import assert from "node:assert/strict";
import { planLocalReopen } from "../src/lib/openFlow";

const existing = { id: "pdf-1", fileName: "a.pdf", fileSize: 10, pageCount: 3, lastPage: 2, zoom: 1, pinnedPages: [2], openedAt: 0 } as any;

test("reopening a file whose saved copy was cleared by the browser saves it again", () => {
  const plan = planLocalReopen(existing, null);
  assert.equal(plan.persist, true);
  assert.equal(plan.meta.id, "pdf-1", "keeps the same record so pins and highlights stay");
});

test("reopening a file that is still saved does not write the bytes again", () => {
  const plan = planLocalReopen(existing, { meta: existing, bytes: new Uint8Array([1]), indexedPages: [], vectors: [] } as any);
  assert.equal(plan.persist, false);
});
