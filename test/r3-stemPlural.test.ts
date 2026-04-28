import { test } from "node:test";
import assert from "node:assert/strict";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { filler, page } from "./helpers";

function book() {
  const pages = Array.from({ length: 10 }, (_, i) => page(i + 1, filler(i + 1)));
  pages[2] = page(3, "During warmup the training losses dropped quickly and then stayed flat.");
  pages[3] = page(4, "Each rule fires once per token in the stream.");
  pages[6] = page(7, "The parser accepts one type of input stream.");
  pages[8] = page(9, "The new process starts inside a sandbox.");
  pages[9] = page(10, "Each class owns a separate decoder head.");
  return pages;
}

const cases: [string, number][] = [
  ["loss", 3],
  ["rules", 4],
  ["types", 7],
  ["processes", 9],
  ["classes", 10],
];

for (const [q, want] of cases) {
  test(`one-word query '${q}' finds the page that uses the other number form`, () => {
    const pages = book();
    const res = locatePagesLocally(q, pages, [], pages.length);
    assert.equal(res[0]?.page, want, JSON.stringify(res.slice(0, 3)));
  });
}

