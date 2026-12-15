import "./support/register.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Real PDFs in ~/Downloads (no fabricated pages). Each suite is skipped when its file is missing.
const dl = path.join(os.homedir(), "Downloads");
const VI_PDF = path.join(dl, "on-tap-trac-nghiem-hanh-vi-to-chuc-hvtchvtc.pdf");
const MATH_PDF = path.join(dl, "openstax-precalc", "precalculus-2e.pdf");

async function load(file: string) {
  const { extractIndexedPage } = await import("../src/lib/pdfEngine.ts");
  const { locatePagesLocally } = await import("../src/lib/localPageLocator.ts");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await getDocument({ data: new Uint8Array(fs.readFileSync(file)), useSystemFonts: true, verbosity: 0 }).promise;
  const pages: Parameters<typeof locatePagesLocally>[1] = [];
  for (let i = 1; i <= doc.numPages; i++) pages.push(await extractIndexedPage(doc as never, i));
  const top = (q: string, n = 5) => locatePagesLocally(q, pages, [], doc.numPages).slice(0, n).map((m) => m.page);
  return top;
}

const viOpts = { skip: !fs.existsSync(VI_PDF) && "Vietnamese quiz PDF not in ~/Downloads", timeout: 120_000 };
const mathOpts = { skip: !fs.existsSync(MATH_PDF) && "OpenStax Precalculus PDF not in ~/Downloads", timeout: 300_000 };

test("vague Vietnamese queries land on the right chapter", viOpts, async () => {
  const top = await load(VI_PDF);
  assert.equal(top("cách nói chuyện với đồng nghiệp", 1)[0], 137); // Chương 8 Giao tiếp
  assert.equal(top("cách ra quyết định", 1)[0], 42); // Chương 4
  assert.equal(top("nhân viên có hài lòng không", 1)[0], 23); // Chương 2
  assert.equal(top("văn hóa công ty", 1)[0], 161); // Chương 10
  assert.ok(top("mấy câu trắc nghiệm về cãi nhau xung đột", 3).some((p) => p >= 128 && p <= 135));
  assert.ok(!top("chuyện thay đổi trong tổ chức", 3).includes(2), "chapter 1 title must not win on the book's own topic word");
});

test("OpenStax Precalculus: answer-key sections and topics", mathOpts, async () => {
  const top = await load(MATH_PDF);
  assert.equal(top("odd number questions for 4.3", 1)[0], 1306);
  assert.equal(top("answers 7.2", 1)[0], 1340);
  assert.equal(top("formulas for compound interest", 1)[0], 417);
  assert.ok(top("where do they explain logarithms", 2).every((p) => p >= 465 && p <= 485));
});

// HELD-OUT: this book was never used to tune the locator. Expected pages were written from the slides BEFORE running.
// Uses the app's real path (word locator + static embedding model), not the word locator alone.
const NUS_PDF = path.join(dl, "MA1521Chap6-2.pdf");
const nusOpts = { skip: !fs.existsSync(NUS_PDF) && "MA1521Chap6-2.pdf not in ~/Downloads", timeout: 120_000 };

async function loadHybrid(file: string) {
  const { extractIndexedPage } = await import("../src/lib/pdfEngine.ts");
  const { TinyLmClient } = await import("../src/lib/tinyLmClient.ts");
  const { parseStaticModel } = await import("../src/lib/staticEmbedder.ts");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const dir = new URL("../public/models/potion-base-2M/", import.meta.url);
  const bin = fs.readFileSync(new URL("model.bin", dir));
  const model = parseStaticModel(
    bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer,
    fs.readFileSync(new URL("vocab.txt", dir), "utf8")
  );
  const lm = new TinyLmClient({}, { loadSearchModel: async () => model });
  const doc = await getDocument({ data: new Uint8Array(fs.readFileSync(file)), useSystemFonts: true, verbosity: 0 }).promise;
  const pages: Parameters<typeof lm.embedDocument>[0] = [];
  for (let i = 1; i <= doc.numPages; i++) pages.push(await extractIndexedPage(doc as never, i));
  const vectors = await lm.embedDocument(pages, []);
  return async (q: string, n = 1) => (await lm.searchHybrid(q, pages, [], doc.numPages, vectors)).slice(0, n).map((m) => m.page);
}

test("held-out NUS calculus slides: vague queries land on the right slides", nusOpts, async () => {
  const top = await loadHybrid(NUS_PDF);
  const cases: [string, number, number][] = [
    ["how do I find the space between two curves", 2, 3], // area
    ["how much does a 3D solid hold when spun around an axis", 4, 8], // volumes
    ["how long is a curvy line", 9, 10], // arc length
    ["how much skin does a rotated shape have", 11, 13], // surface area
    ["who teaches this course", 1, 1], // title slide
    ["what topics does this chapter cover", 1, 1], // contents on slide 1
    ["shell method", 7, 8],
    ["volume of a sphere", 4, 4],
    ["exercises where you rotate a region about the y-axis", 6, 8],
    ["exercises where you use the shell method", 8, 8],
    ["exercises where you find the area of a surface", 13, 13],
    ["exercises where a region is bounded above by a curve", 3, 3],
  ];
  const misses: string[] = [];
  for (const [q, lo, hi] of cases) {
    const got = await top(q, 1);
    if (!(got.length > 0 && got[0] >= lo && got[0] <= hi)) misses.push(`"${q}" -> ${got[0] ?? "nothing"} (want ${lo}-${hi})`);
  }
  // Floor, not a goal: 9/12 today. Raise it when search improves; never lower it.
  assert.ok(misses.length <= 3, `${cases.length - misses.length}/${cases.length} right (floor 9). Misses:\n  ${misses.join("\n  ")}`);
});

test("front-matter questions go to the title page, topic questions do not", async () => {
  const { isFrontMatterQuery } = await import("../src/lib/localPageLocator.ts");
  for (const q of ["who teaches this course", "who wrote this book", "author", "ai viết sách này", "tác giả"]) {
    assert.equal(isFrontMatterQuery(q), true, q);
  }
  for (const q of ["who wrote the arc length formula", "author bias in surveys", "edition of the quiz", "volume of a sphere"]) {
    assert.equal(isFrontMatterQuery(q), false, q);
  }
});
