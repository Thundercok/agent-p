import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildLiveSearchPreview,
  buildPriorityPageOrder,
  estimateReadingMinutes,
  extractPastedPdfUrl,
  parseStoredHighlightColor,
  readingProgressPercent,
  shouldCommitIndexedSnapshot,
  stepDropdownIndex,
} from "../src/lib/seamlessUx";
import { indexPagesProgressively } from "../src/lib/pageIndexer";
import { page } from "./helpers";

const never = new AbortController().signal;

test("buildPriorityPageOrder radiates outward from priorityPage, preferring forward pages on ties", () => {
  const order = buildPriorityPageOrder([1, 2, 3, 4, 5, 6, 7], 4);
  assert.deepEqual(order, [4, 5, 3, 6, 2, 7, 1]);
  // Page 1 or omitted priorityPage preserves linear order
  assert.deepEqual(buildPriorityPageOrder([1, 2, 3, 4], 1), [1, 2, 3, 4]);
  assert.deepEqual(buildPriorityPageOrder([1, 2, 3, 4]), [1, 2, 3, 4]);
});

test("indexPagesProgressively extracts the reader's resumed chapter first when priorityPage is set", async () => {
  const extracted: number[] = [];
  await indexPagesProgressively(
    20,
    undefined,
    async (n) => {
      extracted.push(n);
      return { ...page(n, `page ${n}`), extracted: true };
    },
    () => undefined,
    never,
    undefined,
    12
  );
  // First batch of 12 pages must center around page 12 (starting with 12, 13, 11, 14, 10...)
  assert.equal(extracted[0], 12);
  assert.ok(extracted.slice(0, 6).every((p) => Math.abs(p - 12) <= 3));
  assert.equal(extracted.length, 20);
});

test("shouldCommitIndexedSnapshot throttles React state commits on large books", () => {
  // First warmup commit at 24 pages
  assert.equal(shouldCommitIndexedSnapshot(12, 1000, 0), false);
  assert.equal(shouldCommitIndexedSnapshot(24, 1000, 0), true);
  // Subsequent commits spaced by 120 pages
  assert.equal(shouldCommitIndexedSnapshot(60, 1000, 24), false);
  assert.equal(shouldCommitIndexedSnapshot(144, 1000, 24), true);
  // Final completion always commits
  assert.equal(shouldCommitIndexedSnapshot(1000, 1000, 960), true);
  // Short PDF commits immediately when done
  assert.equal(shouldCommitIndexedSnapshot(8, 8, 0), true);
});

test("buildLiveSearchPreview returns instant TOC + conceptual hits without duplicates", () => {
  const pages = [
    page(1, "Table of contents and course overview."),
    page(2, "Definition 2.1: Shannon entropy measures average uncertainty of a random variable."),
    page(3, "Graph coloring and chromatic number bounds."),
    page(4, "Entropy inequalities and mutual information in coding theory."),
  ];
  const outline = [
    { title: "1. Overview", page: 1, level: 0 },
    { title: "2. Entropy and Uncertainty", page: 2, level: 0 },
    { title: "3. Graph Theory", page: 3, level: 0 },
  ];

  // Short single-character query stays empty
  assert.deepEqual(buildLiveSearchPreview("e", pages, outline, 4), []);

  const hits = buildLiveSearchPreview("entropy", pages, outline, 4);
  assert.ok(hits.length >= 2);
  assert.equal(hits[0].kind, "toc");
  assert.equal(hits[0].page, 2);
  // Page 2 is not duplicated in local matches
  assert.equal(new Set(hits.map((h) => h.page)).size, hits.length);
  assert.ok(hits.some((h) => h.page === 4 && h.kind === "match"));
});

test("estimateReadingMinutes gives realistic textbook minutes and null at section end", () => {
  assert.equal(estimateReadingMinutes(null), null);
  assert.equal(estimateReadingMinutes(0), null);
  assert.equal(estimateReadingMinutes(1), 2);
  assert.equal(estimateReadingMinutes(10), 15);
});

test("extractPastedPdfUrl recognizes direct https PDF links and rejects non-PDF or http links", () => {
  assert.equal(
    extractPastedPdfUrl("  https://example.org/papers/book.pdf  "),
    "https://example.org/papers/book.pdf"
  );
  assert.equal(
    extractPastedPdfUrl("https://arxiv.org/pdf/2401.12345"),
    "https://arxiv.org/pdf/2401.12345"
  );
  assert.equal(
    extractPastedPdfUrl("https://openreview.net/pdf?id=abc123"),
    "https://openreview.net/pdf?id=abc123"
  );
  assert.equal(extractPastedPdfUrl("http://example.org/book.pdf"), null);
  assert.equal(extractPastedPdfUrl("https://example.org/article.html"), null);
  assert.equal(extractPastedPdfUrl("not a url at all"), null);
  assert.equal(extractPastedPdfUrl("https://example.org/a.pdf https://example.org/b.pdf"), null);
});

test("parseStoredHighlightColor falls back safely to yellow", () => {
  assert.equal(parseStoredHighlightColor("blue"), "blue");
  assert.equal(parseStoredHighlightColor("rose"), "rose");
  assert.equal(parseStoredHighlightColor("green"), "green");
  assert.equal(parseStoredHighlightColor("yellow"), "yellow");
  assert.equal(parseStoredHighlightColor("purple"), "yellow");
  assert.equal(parseStoredHighlightColor(null), "yellow");
});

test("stepDropdownIndex wraps cleanly for ArrowDown and ArrowUp", () => {
  assert.equal(stepDropdownIndex(-1, 1, 4), 0);
  assert.equal(stepDropdownIndex(-1, -1, 4), 3);
  assert.equal(stepDropdownIndex(3, 1, 4), 0);
  assert.equal(stepDropdownIndex(0, -1, 4), 3);
  assert.equal(stepDropdownIndex(0, 1, 0), -1);
});

test("readingProgressPercent computes clamped 0..100 percentages", () => {
  assert.equal(readingProgressPercent(1, 1), 100);
  assert.equal(readingProgressPercent(1, 101), 0);
  assert.equal(readingProgressPercent(51, 101), 50);
  assert.equal(readingProgressPercent(101, 101), 100);
  assert.equal(readingProgressPercent(500, 101), 100);
});
