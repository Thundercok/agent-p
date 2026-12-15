import { readFileSync } from "node:fs";
// @ts-ignore
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { extractIndexedPage } from "../src/lib/pdfEngine";
import { TinyLmClient } from "../src/lib/tinyLmClient";
import { parseStaticModel } from "../src/lib/staticEmbedder";

const [file, ...queries] = process.argv.slice(2);
const dir = new URL("../public/models/potion-base-2M/", import.meta.url);
const bin = readFileSync(new URL("model.bin", dir));
const model = parseStaticModel(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer, readFileSync(new URL("vocab.txt", dir), "utf8"));
const lm = new TinyLmClient({}, { loadSearchModel: async () => model });
const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(file)), useSystemFonts: true, verbosity: 0 }).promise;
const pages = [];
for (let i = 1; i <= doc.numPages; i++) pages.push(await extractIndexedPage(doc as any, i));
const vectors = await lm.embedDocument(pages, []);
console.log("pages", doc.numPages, "vectors", vectors.length);
for (const q of queries) {
  const r = await lm.searchHybrid(q, pages, [], doc.numPages, vectors);
  console.log(`\n? ${q}`);
  for (const m of r.slice(0, +(process.env.TOPN || 3))) console.log(`  p.${m.page} (${m.score.toFixed(0)}) ${m.reason.slice(0, 80)}`);
  if (!r.length) console.log("  (nothing)");
}
