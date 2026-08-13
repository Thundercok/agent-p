import "./support/register.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

async function indexFixture() {
  const { extractIndexedPage } = await import("../src/lib/pdfEngine.ts");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const data = new Uint8Array(fs.readFileSync(path.join(root, "test/fixtures/text-joins.pdf")));
  const doc = await getDocument({
    data,
    verbosity: 0,
    standardFontDataUrl: path.join(root, "node_modules/pdfjs-dist/standard_fonts") + "/",
  }).promise;
  return extractIndexedPage(doc, 1);
}

test("a word drawn in two pieces (font change mid-word) is indexed as one word", async () => {
  const p = await indexFixture();
  assert.match(p.text, /\bIntroduction to the method\b/, p.text);
});

test("separate words drawn as separate pieces keep their space", async () => {
  const p = await indexFixture();
  assert.match(p.text, /\bDeep learning\b/, p.text);
});
