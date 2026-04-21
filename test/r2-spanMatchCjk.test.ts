import { test } from "node:test";
import assert from "node:assert/strict";
import { findHighlightSpans, normalizeForMatch } from "../src/lib/spanMatch";

test("a saved Chinese highlight is found again on the page", () => {
  const spans = ["第三章", "注意力机制是", "一种重要的方法。", "下一节"].map(normalizeForMatch);
  const hit = findHighlightSpans(spans, "注意力机制是一种重要的方法");
  assert.deepEqual(hit, { start: 1, end: 2 });
});

test("short Latin and Vietnamese highlights still match as before", () => {
  const spans = ["Một ví dụ", "về định nghĩa", "khác"].map(normalizeForMatch);
  assert.deepEqual(findHighlightSpans(spans, "ví dụ về định nghĩa"), { start: 0, end: 1 });
});
