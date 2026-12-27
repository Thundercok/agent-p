// Audit 2026-12-28: full-text export edge cases (AP-02, AP-03, AP-09). Same style as r31-fullTextExport.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFullText, OcrUnavailableError, IMAGE_TEXT_LABEL, type ImageOcr, type PageRead } from "../src/lib/fullTextExport";
import { isLikelyScannedPage } from "../src/lib/ocrEngine";
import type { IndexedPage } from "../src/types";

const read = (pages: Record<number, string[]>) => async (n: number): Promise<PageRead> => ({ lines: pages[n] ?? [], rotated: [] });

const CJK_LINE = "注意力机制通过查询与键的点积计算权重，再对值进行加权求和，从而在整个序列中建立长距离依赖关系。";
const RU_LINE = "Механизм внимания вычисляет веса через скалярное произведение запросов и ключей, затем взвешивает значения.";
const EL_LINE = "Ο μηχανισμός προσοχής υπολογίζει βάρη από το εσωτερικό γινόμενο ερωτημάτων και κλειδιών σε όλη την ακολουθία.";

function page(n: number, text: string): IndexedPage {
  return { page: n, text, headings: [], captions: [] } as unknown as IndexedPage;
}

test("AP-02: a long CJK / Cyrillic / Greek text layer is not judged a scanned page", () => {
  for (const [name, line] of [["cjk", CJK_LINE], ["cyrillic", RU_LINE], ["greek", EL_LINE]] as const) {
    assert.equal(isLikelyScannedPage(page(1, `${line} ${line}`)), false, `${name} text layer was classed as scanned`);
  }
  // Control: Latin text and an empty page keep their current verdicts.
  assert.equal(isLikelyScannedPage(page(1, "Scaled dot-product attention divides by the square root of the key size.")), false);
  assert.equal(isLikelyScannedPage(page(1, "  12  ")), true);
});

test("AP-02: with OCR ticked, a CJK page keeps its own text layer and is never sent to whole-page OCR", async () => {
  const scannedCalls: number[] = [];
  const ocr: ImageOcr = {
    async readScanned(n) { scannedCalls.push(n); return "LATIN GARBAGE FROM ENG OCR"; },
    async readImages() { return ""; },
  };
  const { text } = await buildFullText({ pageCount: 1, indexedPages: [], read: read({ 1: [CJK_LINE] }), ocr });
  assert.deepEqual(scannedCalls, [], "readScanned was called on a page that has a real CJK text layer");
  assert.match(text, /注意力机制/);
  assert.doesNotMatch(text, /LATIN GARBAGE/);
});

test("AP-03: a scanned page whose OCR failed says so instead of claiming there is no text", async () => {
  const ocr: ImageOcr = {
    async readScanned() { throw new Error("worker crashed"); },
    async readImages() { return ""; },
  };
  const res = await buildFullText({ pageCount: 2, indexedPages: [], read: read({ 1: [], 2: ["Body text on page two that is long enough to count as real text."] }), ocr });
  assert.deepEqual(res.ocrFailedPages, [1]);
  const page1 = res.text.split("===== Page 2 =====")[0];
  assert.doesNotMatch(page1, /\[No text found on this page\]/, "an OCR failure is written as 'no text found'");
  assert.match(page1, /OCR/i);
});

test("AP-09: cancelling during the text phase stops reading further pages", async () => {
  const abort = new AbortController();
  let reads = 0;
  const reader = async (n: number): Promise<PageRead> => {
    reads++;
    if (n === 1) abort.abort();
    return { lines: [`Page ${n} has some ordinary body text that is long enough.`], rotated: [] };
  };
  const ocr: ImageOcr = { signal: abort.signal, async readScanned() { return ""; }, async readImages() { return ""; } };
  await assert.rejects(buildFullText({ pageCount: 64, indexedPages: [], read: reader, ocr }), { name: "AbortError" });
  assert.ok(reads <= 8, `read ${reads} of 64 pages after cancel (expected at most one batch of 8)`);
});

test("AP-09: a text-only export (no OCR) also stops on its own signal", async () => {
  const abort = new AbortController();
  let reads = 0;
  const reader = async (n: number): Promise<PageRead> => {
    reads++;
    if (n === 1) abort.abort();
    return { lines: [`Page ${n} has some ordinary body text that is long enough.`], rotated: [] };
  };
  await assert.rejects(buildFullText({ pageCount: 64, indexedPages: [], read: reader, signal: abort.signal }), { name: "AbortError" });
  assert.ok(reads <= 8, `read ${reads} of 64 pages after cancel (expected at most one batch of 8)`);
});

test("AP-09: the export's signal also stops the OCR phase when the OCR handle has none", async () => {
  const abort = new AbortController();
  let ocrCalls = 0;
  const ocr: ImageOcr = {
    async readScanned() { return ""; },
    async readImages() { ocrCalls++; abort.abort(); return ""; },
  };
  const reader = async (n: number): Promise<PageRead> => ({ lines: [`Page ${n} has some ordinary body text that is long enough.`], rotated: [] });
  await assert.rejects(buildFullText({ pageCount: 16, indexedPages: [], read: reader, ocr, signal: abort.signal }), { name: "AbortError" });
  assert.equal(ocrCalls, 1, "OCR kept running after cancel");
});

test("mixed document: OCR-cached, text, image-text, unreadable and unavailable-OCR pages keep their order", async () => {
  const indexed: IndexedPage[] = [];
  indexed[1] = { ...page(2, "cached OCR text of page two"), ocrExtracted: true } as IndexedPage;
  let imageCalls = 0;
  const ocr: ImageOcr = {
    async readScanned() { throw new OcrUnavailableError("offline"); },
    async readImages(n) { imageCalls++; return n === 1 ? "Label inside a figure on page one" : ""; },
  };
  const reader = async (n: number): Promise<PageRead> => {
    if (n === 4) throw new Error("bad xref");
    if (n === 3) return { lines: [], rotated: [] };
    return { lines: [`Ordinary body text for page ${n}, long enough to be a real text layer.`], rotated: [] };
  };
  const res = await buildFullText({ pageCount: 5, indexedPages: indexed, read: reader, ocr });
  const heads = [...res.text.matchAll(/^===== Page (\d+) =====$/gm)].map((m) => Number(m[1]));
  assert.deepEqual(heads, [1, 2, 3, 4, 5]);
  assert.match(res.text, new RegExp(`${IMAGE_TEXT_LABEL.replace(/[[\]]/g, "\\$&")}\\nLabel inside a figure on page one`));
  assert.match(res.text, /===== Page 2 =====\ncached OCR text of page two/);
  assert.match(res.text, /\[Page 4 could not be read: bad xref\]/);
  assert.deepEqual(res.failedPages, [4]);
  assert.equal(res.ocrUnavailable, true);
  // After OCR became unavailable on page 3 no further OCR call is made (page 5 is not image-read).
  assert.equal(imageCalls, 1);
});

test("same input gives byte-identical output (no Date/locale in the full-text file)", async () => {
  const input = () => ({ pageCount: 3, indexedPages: [], read: read({ 1: ["alpha line one"], 2: ["beta-", "gamma"], 3: [] }) });
  const a = await buildFullText(input());
  const b = await buildFullText(input());
  assert.equal(a.text, b.text);
});
