import { test } from "node:test";
import assert from "node:assert/strict";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { definitionQuery } from "../src/lib/searchQueries";
import { filler, page, signals } from "./helpers";

test("'find definition' goes to the page that defines the term, not to the Introduction", () => {
  const pages = Array.from({ length: 30 }, (_, i) => page(i + 1, filler(i + 1)));
  pages[0] = {
    ...page(1, "1 Introduction. This book covers probability, coding and, later, entropy.", ["1 Introduction"]),
    signals: signals({ hasIntro: true }),
  };
  pages[17] = page(18, "Definition 4.2. The entropy of a random variable X is defined as the expected information content of X.");
  const res = locatePagesLocally(definitionQuery("entropy"), pages, [], pages.length);
  assert.equal(res[0]?.page, 18, JSON.stringify(res.slice(0, 3)));
});

test("the query keeps quotes and long selections under control", () => {
  const q = definitionQuery('the "softmax" function ' + "x".repeat(300));
  assert.ok(q.length <= 140, `query is ${q.length} chars`);
  assert.equal((q.match(/"/g) || []).length, 2, q);
});
