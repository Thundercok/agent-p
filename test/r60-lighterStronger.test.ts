import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installMemoryIndexedDb } from "./fakeIdb";
import type { StoredPdfMeta } from "../src/types";
import { page } from "./helpers";
import {
  buildPersistedSearchIndex,
  scorePersistedSearchIndex,
  searchAcrossLibraryIndexes,
  rankPagesFromPersistedIndex,
} from "../src/lib/searchIndexCache";
import { extractIndexedPageFromItems } from "../src/lib/pageExtract";
import { extractPageInWorker, buildSearchIndexInWorker } from "../src/lib/textIndexClient";

const { stores } = installMemoryIndexedDb();
const storage = await import("../src/lib/pdfStorage");

const meta = (id: string, fileName = `${id}.pdf`): StoredPdfMeta => ({
  id,
  fileName,
  fileSize: 100,
  pageCount: 2,
  lastPage: 1,
  zoom: 1,
  pinnedPages: [],
  openedAt: 1,
});

test("search index persists in IndexedDB v5, supports cross-library BM25 search, and cleans up on delete", async () => {
  await storage.saveStoredPdf(meta("book-a", "Linear Algebra.pdf"), new Uint8Array([1, 2]));
  await storage.saveStoredPdf(meta("book-b", "Giai Tich.pdf"), new Uint8Array([3, 4]));

  const idxA = buildPersistedSearchIndex("book-a", "Linear Algebra.pdf", [
    page(1, "Eigenvalues and eigenvectors: eigenvalues characterize linear transformations."),
    page(2, "Singular value decomposition factors any rectangular matrix."),
  ]);
  const idxB = buildPersistedSearchIndex("book-b", "Giai Tich.pdf", [
    page(1, "Định nghĩa đạo hàm và giới hạn của hàm số liên tục."),
    page(2, "Eigenvalues also appear in differential equation stability."),
  ]);

  assert.equal(await storage.saveStoredSearchIndex(idxA), true);
  assert.equal(await storage.saveStoredSearchIndex(idxB), true);

  // Ghost guard: refuses to write for a PDF whose bytes are missing
  const ghostIdx = buildPersistedSearchIndex("ghost-id", "Ghost.pdf", [page(1, "ghost text")]);
  assert.equal(await storage.saveStoredSearchIndex(ghostIdx), false);
  assert.equal(stores.get("search_index_v1")!.has("ghost-id"), false);

  const loaded = await storage.loadStoredSearchIndex("book-a");
  assert.ok(loaded);
  assert.equal(loaded.fileName, "Linear Algebra.pdf");

  // Single-book instant rank
  const ranked = rankPagesFromPersistedIndex(loaded, "singular decomposition");
  assert.equal(ranked[0]?.page, 2);

  // Cross-library English query ranks book-a above book-b (stronger eigenvalue tf + length)
  const all = await storage.listStoredSearchIndexes();
  const eigenHits = searchAcrossLibraryIndexes(all, "eigenvalues");
  assert.equal(eigenHits.length, 2);
  assert.equal(eigenHits[0]?.id, "book-a");

  // Cross-library unaccented Vietnamese query matches accented Vietnamese text
  const viHits = searchAcrossLibraryIndexes(all, "dinh nghia dao ham");
  assert.equal(viHits.length, 1);
  assert.equal(viHits[0]?.id, "book-b");
  assert.equal(viHits[0]?.hits[0]?.page, 1);

  // Deletion removes persisted search index cleanly
  await storage.deleteStoredPdf("book-a");
  assert.equal(await storage.loadStoredSearchIndex("book-a"), null);
  assert.equal(stores.get("search_index_v1")!.has("book-a"), false);
});

test("extractIndexedPageFromItems and worker fallback produce identical IndexedPage output", async () => {
  const sampleItems = [
    { str: "1 Introduction", transform: [14, 0, 0, 14, 72, 720], width: 120, hasEOL: true },
    { str: "Transformers rely on self-attention mechanisms.", transform: [10, 0, 0, 10, 72, 695], width: 240, hasEOL: true },
    { str: "Figure 1: Attention architecture overview.", transform: [9, 0, 0, 9, 72, 670], width: 200, hasEOL: true },
  ];
  const syncPage = extractIndexedPageFromItems(1, sampleItems);
  const workerPage = await extractPageInWorker(1, sampleItems);
  assert.deepEqual(workerPage, syncPage);
  assert.ok(syncPage.headings.includes("1 Introduction"));
  assert.ok(syncPage.captions.some((c) => c.startsWith("Figure 1:")));

  const built = await buildSearchIndexInWorker("w1", "Sample.pdf", [workerPage]);
  assert.equal(scorePersistedSearchIndex(built, "attention")?.hits[0]?.page, 1);
});

test("ReaderLens starts slim and collapsed by default on search triggers", () => {
  const lens = readFileSync(new URL("../src/components/ReaderLens.tsx", import.meta.url), "utf8");
  assert.match(lens, /useState\(true\);/);
  assert.match(lens, /const shouldExpand = Boolean\(isStreaming \|\| modelAsk\);/);
  assert.match(lens, /setMinimized\(!shouldExpand\);/);
});
