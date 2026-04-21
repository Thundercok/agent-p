import { test } from "node:test";
import assert from "node:assert/strict";
import { findHighlightSpans, normalizeForMatch } from "../src/lib/spanMatch";

test("a long highlight is painted to its last line, not cut after ~14 words", () => {
  const words = Array.from({ length: 60 }, (_, i) => `word${i}x`);
  // 30 text-layer spans of two words each, plus unrelated spans around them
  const spans = ["header text", ...Array.from({ length: 30 }, (_, i) => `${words[2 * i]} ${words[2 * i + 1]}`), "footer"].map(normalizeForMatch);
  const hit = findHighlightSpans(spans, words.join(" "));
  assert.deepEqual(hit, { start: 1, end: 30 });
});
