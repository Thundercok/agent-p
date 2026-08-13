import { test } from "node:test";
import assert from "node:assert/strict";
import { resolvePageInput } from "../src/lib/pageInput";

test("typing junk after a page number does not jump to a page", () => {
  assert.equal(resolvePageInput("12abc", 50, []), null);
  assert.equal(resolvePageInput("1e3", 50, []), null);
  assert.equal(resolvePageInput("4.7", 50, []), null);
});

test("plain numbers, p-prefixed numbers and printed labels still work", () => {
  assert.equal(resolvePageInput(" 12 ", 50, []), 12);
  assert.equal(resolvePageInput("p. 12", 50, []), 12);
  assert.equal(resolvePageInput("0", 50, []), null);
  assert.equal(resolvePageInput("51", 50, []), null);
  const labels = ["i", "ii", "iii", "iv", ...Array.from({ length: 46 }, (_, i) => String(i + 1))];
  assert.equal(resolvePageInput("IV", 50, labels), 4);
});
