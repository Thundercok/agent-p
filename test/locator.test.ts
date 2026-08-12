import { test } from "node:test";
import assert from "node:assert/strict";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import type { OutlineItem } from "../src/types";
import { filler, page } from "./helpers";

function book() {
  const pages = Array.from({ length: 12 }, (_, i) => page(i + 1, filler(i + 1)));
  pages[1] = page(2, "1.3 Background. Earlier systems stored notes in flat files.", ["1.3 Background"]);
  pages[3] = page(4, "Figure 3 shows the overall pipeline of the reader.", [], ["Figure 3: Overall pipeline"]);
  pages[4] = page(5, "Our research question is how readers find a page from a vague description. This research drives every later design choice.", ["2 Research question"]);
  pages[8] = page(9, "3 Methods. We index every page and score it.", ["3 Methods"]);
  const outline: OutlineItem[] = [
    { title: "1.3 Background", page: 2, level: 1 },
    { title: "2 Research question", page: 5, level: 0 },
    { title: "3 Methods", page: 9, level: 0 },
  ];
  return { pages, outline };
}

test("'chapter 3' goes to chapter 3, not to section 1.3 or Figure 3", () => {
  const { pages, outline } = book();
  const res = locatePagesLocally("chapter 3", pages, outline, pages.length);
  assert.equal(res[0]?.page, 9, `top hit was ${JSON.stringify(res.slice(0, 3))}`);
  assert.ok(!res.some((m) => m.page === 2), "section 1.3 must not match chapter 3");
});

test("a word ending in 'ch' before a number is not read as a chapter request", () => {
  const { pages, outline } = book();
  const res = locatePagesLocally("research 3", pages, outline, pages.length);
  assert.equal(res[0]?.page, 5, `top hit was ${JSON.stringify(res.slice(0, 3))}`);
});

test("'section 3' and 'ch. 3' still reach chapter 3", () => {
  const { pages, outline } = book();
  assert.equal(locatePagesLocally("section 3", pages, outline, pages.length)[0]?.page, 9);
  assert.equal(locatePagesLocally("ch. 3", pages, outline, pages.length)[0]?.page, 9);
  assert.equal(locatePagesLocally("chuong 3", pages, outline, pages.length)[0]?.page, 9);
});

test("section numbers match whole headings only", async () => {
  const { titleStartsWithSectionNumber: t } = await import("../src/lib/localPageLocator");
  assert.equal(t("3 methods", "3"), true);
  assert.equal(t("3. methods", "3"), true);
  assert.equal(t("chapter 3: methods", "3"), true);
  assert.equal(t("chuong 3 phuong phap", "3"), true);
  assert.equal(t("3.2 setup", "3.2"), true);
  assert.equal(t("1.3 background", "3"), false);
  assert.equal(t("figure 3 pipeline", "3"), false);
  assert.equal(t("3.2 setup", "3"), false);
  assert.equal(t("13 appendix", "3"), false);
  assert.equal(t("3.21 extra", "3.2"), false);
});
