import { test } from "node:test";
import assert from "node:assert/strict";
import { countOccurrences, exactFind, exactFindLabel, quotedPhrase } from "../src/lib/exactFind";

test("only a query that is one quoted phrase runs an exact find", () => {
  assert.equal(quotedPhrase('"gradient clipping"'), "gradient clipping");
  assert.equal(quotedPhrase("“định lý  Bayes”"), "định lý Bayes");
  assert.equal(quotedPhrase('page about "gradient clipping"'), null);
  assert.equal(quotedPhrase("gradient clipping"), null);
});

test("exact find counts every occurrence and starts from the page being read", () => {
  const pages = [
    { page: 1, text: "Entropy is defined here. Entropy again." },
    { page: 2, text: "Nothing relevant." },
    { page: 3, text: "entropy\nonce more" },
    { page: 7, text: "ENTROPY, ENTROPY and entropy" },
  ];
  assert.equal(countOccurrences(pages[3].text, "entropy"), 3);
  const r = exactFind(pages, "entropy", 3);
  assert.equal(r.total, 6);
  assert.deepEqual(r.matches.map((m) => m.page), [1, 3, 7]);
  assert.equal(r.startIndex, 1, "next match at or after page 3");
  assert.equal(r.matches[2].reason, "Appears 3 times on this page");
  assert.equal(exactFindLabel(r), '"entropy" appears 6 times on 3 pages');
  assert.equal(exactFind(pages, "entropy", 9).startIndex, 0, "wraps to the start after the last match");
});
