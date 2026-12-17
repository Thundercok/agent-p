import { test } from "node:test";
import assert from "node:assert/strict";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { filler, page } from "./helpers";

function book() {
  const pages = Array.from({ length: 12 }, (_, i) => page(i + 1, filler(i + 1)));
  pages[1] = page(2, "Answers to Odd-Numbered Exercises and Tests A75 " + filler(2), ["Answers to Odd-Numbered Exercises"]);
  pages[8] = page(9, "Section 4.2 (page 300) 1. x 3. y Section 4.1 (page 290) 1. z " + filler(9));
  pages[9] = page(10, "Section 4.3 (page 310) 1. 5 3. 7 5. 9 " + filler(10));
  pages[10] = page(11, "Section 4.4 (page 320) 1. 2 " + filler(11));
  return pages;
}

for (const q of ["odd number questions for 4.3", "answers 4.3", "đáp án 4.3", "solutions to section 4.3"]) {
  test(`'${q}' lands on the 4.3 answer block`, () => {
    const pages = book();
    const res = locatePagesLocally(q, pages, [], pages.length);
    assert.equal(res[0]?.page, 10, JSON.stringify(res.slice(0, 3)));
  });
}
