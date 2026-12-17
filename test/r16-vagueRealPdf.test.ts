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
