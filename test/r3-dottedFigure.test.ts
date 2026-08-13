import { test } from "node:test";
import assert from "node:assert/strict";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { filler, page } from "./helpers";

function book() {
  const pages = Array.from({ length: 10 }, (_, i) => page(i + 1, filler(i + 1)));
  pages[2] = page(3, "Figure 3.1: Encoder block. " + filler(3), [], ["Figure 3.1: Encoder block"]);
  pages[6] = page(7, "Figure 3.2: Decoder block. " + filler(7), [], ["Figure 3.2: Decoder block"]);
  pages[4] = page(5, "Table 2.1: Hyperparameters. " + filler(5), [], ["Table 2.1: Hyperparameters"]);
  pages[8] = page(9, "Table 2.4: Results per dataset. " + filler(9), [], ["Table 2.4: Results per dataset"]);
  return pages;
}

for (const [q, want] of [["fig 3.2", 7], ["fig. 3.2", 7], ["tab 2.4", 9], ["hinh 3.2", 7]] as [string, number][]) {
  test(`'${q}' goes to that exact numbered caption, not its neighbour`, () => {
    const pages = book();
    const res = locatePagesLocally(q, pages, [], pages.length);
    assert.equal(res[0]?.page, want, JSON.stringify(res.slice(0, 3)));
    assert.ok(!res[1] || res[1].score < res[0].score, `tie: ${JSON.stringify(res.slice(0, 2))}`);
  });
}
