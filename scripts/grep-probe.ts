import { readFileSync } from "node:fs";
// @ts-ignore
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { extractIndexedPage } from "../src/lib/pdfEngine";
const [file, pat] = process.argv.slice(2);
const re = new RegExp(pat, "i");
const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(file)), useSystemFonts: true, verbosity: 0 }).promise;
for (let i = 1; i <= doc.numPages; i++) {
  const p = await extractIndexedPage(doc as any, i);
  const m = p.text.match(re);
  if (m) console.log(i, JSON.stringify(m[0]), "| H:", p.headings.slice(0, 3).join(" / ").slice(0, 70));
}
