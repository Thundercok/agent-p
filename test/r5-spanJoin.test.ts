import { test } from "node:test";
import assert from "node:assert/strict";
import { findHighlightSpans, normalizeForMatch } from "../src/lib/spanMatch";

test("a search phrase is painted when a word is split across lines by a hyphen", () => {
  // The viewer strips the trailing hyphen of each span before matching.
  const spans = ["We train the trans-", "formers model on WMT data."].map((s) => normalizeForMatch(s.replace(/-\s*$/, "")).trim());
  assert.deepEqual(findHighlightSpans(spans, "transformers model"), { start: 0, end: 1 });
});

test("a Chinese phrase is painted when the page gives one character per span", () => {
  const glyphs = ["第", ...Array.from("注意力机制是一种重要的方法"), "下"].map(normalizeForMatch);
  assert.deepEqual(findHighlightSpans(glyphs, "注意力机制"), { start: 1, end: 5 });
});
