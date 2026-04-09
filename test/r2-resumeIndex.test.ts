import { test } from "node:test";
import assert from "node:assert/strict";
import { indexPagesProgressively } from "../src/lib/pageIndexer";
import { page } from "./helpers";

const never = new AbortController().signal;

test("an interrupted index of a 1,000-page book finishes the missing pages instead of calling it complete", async () => {
  const total = 1000;
  // Checkpoint saved at 960 pages, then the tab was closed: the last 40 are empty placeholders.
  const cached = Array.from({ length: total }, (_, i) => page(i + 1, i < 960 ? `text of page ${i + 1}` : ""));
  const extracted: number[] = [];
  const result = await indexPagesProgressively(
    total,
    cached,
    async (n) => {
      extracted.push(n);
      return { ...page(n, `text of page ${n}`), extracted: true };
    },
    () => undefined,
    never
  );
  assert.equal(extracted.length, 40, `extracted ${extracted.length} pages`);
  assert.equal(result.filter((p) => p.text.length > 0).length, total);
});

test("a finished index with genuinely blank pages is not re-extracted on every open", async () => {
  const total = 50;
  const cached = Array.from({ length: total }, (_, i) => ({
    ...page(i + 1, i % 10 === 0 ? "" : `text ${i + 1}`),
    extracted: true,
  }));
  let calls = 0;
  await indexPagesProgressively(total, cached, async (n) => {
    calls++;
    return page(n, "x");
  }, () => undefined, never);
  assert.equal(calls, 0);
});
