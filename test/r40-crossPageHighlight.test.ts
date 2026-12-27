import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStudyMarkdown } from "../src/lib/studyExporter";
import { buildBackup, parseBackup } from "../src/lib/backup";
import type { SavedHighlight, StoredPdfMeta } from "../src/types";
import { page } from "./helpers";

// A selection dragged from the bottom of p.4 onto p.5 is saved with page 4 and endPage 5.
const crossPage: SavedHighlight = {
  id: "hx",
  page: 4,
  endPage: 5,
  text: "sentence that starts on page four and ends on page five",
  color: "green",
  createdAt: 1,
};

const meta = (highlights: SavedHighlight[]): StoredPdfMeta =>
  ({
    id: "d",
    fileName: "book.pdf",
    fileSize: 1,
    pageCount: 10,
    lastPage: 1,
    zoom: 1,
    pinnedPages: [],
    openedAt: 0,
    highlights,
  }) as unknown as StoredPdfMeta;

const pages = Array.from({ length: 10 }, (_, i) => page(i + 1, `Page ${i + 1} text.`));
const opts = (pageFrom: number, pageTo: number) => ({
  includePinned: true,
  includeHighlights: true,
  includeNotes: true,
  includePageExcerpts: false,
  pageFrom,
  pageTo,
});

test("a highlight that runs onto the first page of an export range is exported", () => {
  const md = buildStudyMarkdown(meta([crossPage]), [], pages, [], opts(5, 10));
  assert.ok(md.includes("starts on page four"), md);
});

test("a cross-page highlight is still exported once from a range that holds its first page", () => {
  const md = buildStudyMarkdown(meta([crossPage]), [], pages, [], opts(1, 4));
  assert.equal(md.split("starts on page four").length - 1, 1, md);
});

test("a single-page highlight outside the range stays out", () => {
  const single = { ...crossPage, endPage: undefined, page: 3 };
  const md = buildStudyMarkdown(meta([single]), [], pages, [], opts(5, 10));
  assert.ok(!md.includes("starts on page four"), md);
});

test("a backup keeps a highlight's last page, and drops one that is not after its first page or past the end", () => {
  const bad1 = { ...crossPage, id: "b1", endPage: 4 };
  const bad2 = { ...crossPage, id: "b2", endPage: 11 };
  const back = parseBackup(JSON.stringify(buildBackup([meta([crossPage, bad1, bad2])])));
  const hs = back.documents[0].highlights;
  assert.equal(hs.find((h) => h.id === "hx")?.endPage, 5);
  assert.equal(hs.find((h) => h.id === "b1")?.endPage, undefined);
  assert.equal(hs.find((h) => h.id === "b2")?.endPage, undefined);
});

test("the export dialog's highlight count uses the same page-range rule as the export", async () => {
  const { highlightInPageRange } = await import("../src/lib/studyExporter");
  assert.equal(highlightInPageRange(crossPage, 5, 10), true);
  assert.equal(highlightInPageRange(crossPage, 1, 4), true);
  assert.equal(highlightInPageRange(crossPage, 6, 10), false);
  assert.equal(highlightInPageRange({ page: 3 }, 4, 10), false);
});
