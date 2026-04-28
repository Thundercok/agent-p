import { test } from "node:test";
import assert from "node:assert/strict";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { filler, page } from "./helpers";

const labels = ["i", "ii", "iii", "iv", "1", "2", "3", "4", "5", "6"];
function book() {
  const pages = Array.from({ length: 10 }, (_, i) => page(i + 1, filler(i + 1)));
  pages[7] = page(8, "The constant pi appears in the area of a circle and in many series expansions.");
  return pages;
}

test("searching for the word 'pi' finds the page about pi instead of jumping to printed page i", () => {
  const pages = book();
  const res = locatePagesLocally("pi", pages, [], pages.length, labels);
  assert.equal(res[0]?.page, 8, JSON.stringify(res.slice(0, 3)));
});

test("'p. iv', 'p iv' and 'page iv' still jump to printed page iv", () => {
  const pages = book();
  for (const q of ["p. iv", "p iv", "page iv", "trang iv"]) {
    const res = locatePagesLocally(q, pages, [], pages.length, labels);
    assert.equal(res[0]?.page, 4, `${q}: ${JSON.stringify(res.slice(0, 2))}`);
  }
});

test("'p5' and 'p. 5' still jump to PDF page 5", () => {
  const pages = book();
  for (const q of ["p5", "p. 5", "page 5"]) {
    const res = locatePagesLocally(q, pages, [], pages.length, labels);
    assert.ok(res.some((r) => r.page === 5) && res[0].score >= 100, `${q}: ${JSON.stringify(res.slice(0, 2))}`);
  }
});
