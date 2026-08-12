import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { pdfAssetBase, pdfDocumentParams } from "../src/lib/pdfAssets";

const root = path.resolve(import.meta.dirname, "..");

test("pdf.js asset URLs follow the app base path", () => {
  assert.equal(pdfAssetBase("/"), "/pdfjs/");
  assert.equal(pdfAssetBase("/agent-p/"), "/agent-p/pdfjs/");
  const p = pdfDocumentParams(new Uint8Array([1]), "/agent-p/");
  assert.equal(p.cMapUrl, "/agent-p/pdfjs/cmaps/");
  assert.equal(p.standardFontDataUrl, "/agent-p/pdfjs/standard_fonts/");
  assert.equal(p.cMapPacked, true);
});

test("text drawn with a non-embedded CJK font is extracted with the app's document params", async () => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const bytes = new Uint8Array(fs.readFileSync(path.join(root, "test/fixtures/cjk-nonembedded.pdf")));
  // In Node pdf.js reads CMaps from the file system, so point the same params at pdfjs-dist.
  const params = pdfDocumentParams(bytes, path.join(root, "node_modules/pdfjs-dist") + "/");
  params.cMapUrl = params.cMapUrl.replace("/pdfjs/", "/");
  params.standardFontDataUrl = params.standardFontDataUrl.replace("/pdfjs/", "/");
  const doc = await getDocument({ ...params, verbosity: 0 }).promise;
  const text = (await (await doc.getPage(1)).getTextContent()).items.map((i: any) => i.str).join("");
  assert.equal(text, "日本語の見出し 研究方法");
});

test("the production build ships the CMaps and standard fonts it points to", { skip: !fs.existsSync(path.join(root, "dist/index.html")) && "run `vite build` first" }, () => {
  assert.ok(fs.existsSync(path.join(root, "dist/pdfjs/cmaps/UniJIS-UCS2-H.bcmap")));
  assert.ok(fs.existsSync(path.join(root, "dist/pdfjs/standard_fonts/FoxitSerif.pfb")));
});
