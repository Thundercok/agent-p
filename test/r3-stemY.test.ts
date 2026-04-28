import { test } from "node:test";
import assert from "node:assert/strict";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { filler, page } from "./helpers";

function book() {
  const pages = Array.from({ length: 10 }, (_, i) => page(i + 1, filler(i + 1)));
  pages[2] = page(3, "The retry policy is evaluated once for every request.");
  pages[4] = page(5, "Students who studied the worked examples scored higher.");
  pages[5] = page(6, "Every query is logged together with its latency.");
  return pages;
}

const cases: [string, number][] = [
  ["policies", 3],
  ["study", 5],
  ["queries", 6],
];

for (const [q, want] of cases) {
  test(`one-word query '${q}' finds the page with the -y / -ies / -ied form`, () => {
    const pages = book();
    const res = locatePagesLocally(q, pages, [], pages.length);
    assert.equal(res[0]?.page, want, JSON.stringify(res.slice(0, 3)));
  });
}
