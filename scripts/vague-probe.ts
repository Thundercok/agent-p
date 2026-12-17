import { readFileSync } from "node:fs";
// @ts-ignore
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { extractIndexedPage } from "../src/lib/pdfEngine";
import { locatePagesLocally } from "../src/lib/localPageLocator";

const [file, ...queries] = process.argv.slice(2);
const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(file)), useSystemFonts: true, verbosity: 0 }).promise;
const pages = [];
for (let i = 1; i <= doc.numPages; i++) pages.push(await extractIndexedPage(doc as any, i));
console.log("pages", doc.numPages);
for (const q of queries) {
  const r = locatePagesLocally(q, pages, [], doc.numPages);
  console.log(`\n? ${q}`);
  for (const m of r.slice(0, +(process.env.TOPN||3))) console.log(`  p.${m.page} (${m.score.toFixed(0)}) ${m.reason.slice(0, 80)}`);
  if (!r.length) console.log("  (nothing)");
}
