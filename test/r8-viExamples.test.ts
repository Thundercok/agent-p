import { test } from "node:test";
import assert from "node:assert/strict";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { registerViDict, t } from "../src/lib/i18n";
import { VI } from "../src/lib/i18n.vi";
import { filler, page, signals } from "./helpers";

// The start screen suggests these searches. In Vietnamese they must still work on an English PDF,
// such as the demo textbook.
function book() {
  const pages = Array.from({ length: 30 }, (_, i) => page(i + 1, filler(i + 1)));
  pages[0] = {
    ...page(1, "1 Introduction. This book covers probability, coding and, later, entropy. Entropy appears again in chapter 4 and entropy bounds.", ["1 Introduction"]),
    signals: signals({ hasIntro: true }),
  };
  pages[9] = page(10, "Entropy of a coin flip example: the entropy is one bit. Entropy entropy table.");
  pages[17] = page(18, "Definition 4.2. The entropy of a random variable X is defined as the expected information content of X.");
  return pages;
}

test("the Vietnamese 'where entropy is defined' example finds the definition page", () => {
  registerViDict(VI);
  const pages = book();
  const q = t("where entropy is defined", undefined, "vi");
  assert.notEqual(q, "where entropy is defined");
  assert.equal(locatePagesLocally(q, pages, [], pages.length)[0]?.page, 18);
  assert.equal(locatePagesLocally("định nghĩa entropy ở đâu", pages, [], pages.length)[0]?.page, 18);
});

test("the Vietnamese exact-phrase example keeps the English phrase a reader must type as printed", () => {
  const vi = VI["\"proof by induction\" in quotes, to find those exact words and count them"];
  assert.match(vi, /"proof by induction"/);
});
