import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFullText, type PageRead } from "../src/lib/fullTextExport";
import { joinPageLines } from "../src/lib/pageText";
import { reconstructLinesWithColumnOrder, type RawTextItem } from "../src/lib/pdfColumnLayout";
import type { IndexedPage } from "../src/types";

function item(str: string, x: number, y: number, width: number, fontSize = 10): RawTextItem {
  return { str, transform: [fontSize, 0, 0, fontSize, x, y], width };
}

function twoColumnItems(extra: RawTextItem[] = []): RawTextItem[] {
  const items: RawTextItem[] = [item("A Two Column Paper Title Goes Here", 100, 740, 410, 16)];
  for (let i = 0; i < 7; i++) {
    items.push(item(`Left column line ${i + 1} has body text.`, 60, 680 - i * 14, 220));
    items.push(item(`Right column line ${i + 1} has body text.`, 330, 680 - i * 14, 220));
  }
  return [...items, ...extra];
}

const rotatedItem: RawTextItem = {
  str: "arXiv:2301.00001v1 [cs.CL] 1 Jan 2023",
  transform: [0, 10, -10, 0, 20, 300],
  width: 200,
};

test("pdfColumnLayout returns rotated text apart and leaves the page lines unchanged", () => {
  const plain = reconstructLinesWithColumnOrder(twoColumnItems());
  const withRotated = reconstructLinesWithColumnOrder(twoColumnItems([rotatedItem]));
  assert.equal(withRotated.isTwoColumn, true);
  assert.deepEqual(withRotated.rotatedLines, ["arXiv:2301.00001v1 [cs.CL] 1 Jan 2023"]);
  assert.deepEqual(
    withRotated.lines.map((l) => l.text),
    plain.lines.map((l) => l.text)
  );
  assert.deepEqual(plain.rotatedLines, []);
});

test("on a single-column page rotated text is already in the lines, so it is not repeated", () => {
  const { lines, rotatedLines, isTwoColumn } = reconstructLinesWithColumnOrder([
    item("Just a short page.", 72, 700, 100),
    rotatedItem,
  ]);
  assert.equal(isTwoColumn, false);
  assert.deepEqual(rotatedLines, []);
  assert.ok(lines.some((l) => l.text.includes("arXiv:2301")));
});

test("joinPageLines keeps the hyphen after an acronym", () => {
  assert.equal(joinPageLines(["an LLM-", "driven agent"]), "an LLM-driven agent");
  assert.equal(joinPageLines(["The trans-", "formers model"]), "The transformers model");
});

test("joinPageLines keeps the hyphen when the hyphenated form appears elsewhere in the document", () => {
  const known = new Set(["data-driven"]);
  assert.equal(joinPageLines(["it is data-", "driven today"], known), "it is data-driven today");
  assert.equal(joinPageLines(["it is data-", "driven today"]), "it is datadriven today");
  assert.equal(joinPageLines(["The trans-", "formers model"], known), "The transformers model");
});

const reader =
  (pages: Record<number, PageRead | Error>) =>
  async (n: number): Promise<PageRead> => {
    const p = pages[n];
    if (p instanceof Error) throw p;
    return p ?? { lines: [], rotated: [] };
  };

test("every page comes out in order under a ===== Page N ===== header", async () => {
  const { text, failedPages } = await buildFullText({
    pageCount: 3,
    indexedPages: [],
    read: reader({
      1: { lines: ["first"], rotated: [] },
      2: { lines: ["second"], rotated: [] },
      3: { lines: ["third"], rotated: [] },
    }),
  });
  assert.deepEqual(failedPages, []);
  const heads = [...text.matchAll(/^===== Page (\d+) =====$/gm)].map((m) => Number(m[1]));
  assert.deepEqual(heads, [1, 2, 3]);
  assert.ok(text.indexOf("first") < text.indexOf("second") && text.indexOf("second") < text.indexOf("third"));
});

test("a page that fails says so instead of staying empty", async () => {
  const { text, failedPages } = await buildFullText({
    pageCount: 2,
    indexedPages: [],
    read: reader({ 1: new Error("bad page"), 2: { lines: ["ok"], rotated: [] } }),
  });
  assert.deepEqual(failedPages, [1]);
  assert.match(text, /===== Page 1 =====\n\[Page 1 could not be read: bad page\]/);
  assert.match(text, /===== Page 2 =====\nok/);
});

test("rotated text goes in a labelled block at the end of its page", async () => {
  const { text } = await buildFullText({
    pageCount: 2,
    indexedPages: [],
    read: reader({
      1: { lines: ["body"], rotated: ["arXiv:2301.00001"] },
      2: { lines: ["next"], rotated: [] },
    }),
  });
  const page1 = text.slice(text.indexOf("===== Page 1"), text.indexOf("===== Page 2"));
  assert.match(page1, /body\n+\[Rotated text\]\narXiv:2301\.00001\s*$/);
  assert.ok(!text.slice(text.indexOf("===== Page 2")).includes("[Rotated text]"));
});

test("a hyphenated form on another page keeps the hyphen across a line break", async () => {
  const { text } = await buildFullText({
    pageCount: 2,
    indexedPages: [],
    read: reader({
      1: { lines: ["a data-", "driven method"], rotated: [] },
      2: { lines: ["data-driven again"], rotated: [] },
    }),
  });
  assert.match(text, /a data-driven method/);
});

test("text recovered by OCR in the index is used as is", async () => {
  const ocr = { page: 1, text: "scanned words", ocrExtracted: true, extracted: true } as unknown as IndexedPage;
  const { text } = await buildFullText({
    pageCount: 1,
    indexedPages: [ocr],
    read: async () => {
      throw new Error("must not be read");
    },
  });
  assert.match(text, /===== Page 1 =====\nscanned words/);
});

test("an opening bracket before the broken word does not hide the known hyphenated form", () => {
  const known = new Set(["per-paper"]);
  assert.equal(joinPageLines(["(per-", "paper best)"], known), "(per-paper best)");
  assert.equal(joinPageLines(["(LLM-", "driven)"]), "(LLM-driven)");
  assert.equal(joinPageLines(["(trans-", "formers)"], known), "(transformers)");
});

test("a known compound is matched whole, and a longer unrelated one does not match", () => {
  const known = new Set(["notify-and-repair"]);
  assert.equal(joinPageLines(["a notify-", "and-repair loop"], known), "a notify-and-repair loop");
  assert.equal(
    joinPageLines(["a notify-", "and-repair loop"], new Set(["notify-and-repair-later"])),
    "a notifyand-repair loop"
  );
  assert.equal(joinPageLines(["a notify-", "and-repair loop"], new Set(["notify-and"])), "a notifyand-repair loop");
});

test("a page with no text says so", async () => {
  const ocr = { page: 3, text: "  ", ocrExtracted: true, extracted: true } as unknown as IndexedPage;
  const { text, failedPages } = await buildFullText({
    pageCount: 3,
    indexedPages: [undefined as unknown as IndexedPage, undefined as unknown as IndexedPage, ocr],
    read: reader({ 1: { lines: ["text"], rotated: [] }, 2: { lines: [" "], rotated: [] } }),
  });
  assert.deepEqual(failedPages, []);
  assert.match(text, /===== Page 2 =====\n\[No text found on this page\]/);
  assert.match(text, /===== Page 3 =====\n\[No text found on this page\]/);
  assert.ok(!text.slice(0, text.indexOf("===== Page 2")).includes("No text found"));
});

test("a page with only rotated text is not reported as empty", async () => {
  const { text } = await buildFullText({
    pageCount: 1,
    indexedPages: [],
    read: reader({ 1: { lines: [], rotated: ["side"] } }),
  });
  assert.ok(!text.includes("No text found"));
  assert.match(text, /\[Rotated text\]\nside/);
});
