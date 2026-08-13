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

test("body sentences like '2 the result…' or 'Part of the data…' are not headings", async () => {
  const p = await indexFixture();
  assert.ok(!p.headings.some((h) => h.startsWith("2 the result")), JSON.stringify(p.headings));
  assert.ok(!p.headings.some((h) => h.startsWith("Part of the data")), JSON.stringify(p.headings));
  assert.ok(p.headings.includes("3 Results"), JSON.stringify(p.headings));
  assert.ok(p.headings.includes("Part II Applications"), JSON.stringify(p.headings));
});
