import { test } from "node:test";
import assert from "node:assert/strict";
import { readPdfBody } from "../src/lib/remotePdf";

const pdfBytes = (n: number) => {
  const b = new Uint8Array(n);
  b.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
  return b;
};

test("a direct download larger than the limit is stopped instead of filling memory", async () => {
  const res = new Response(pdfBytes(5000));
  await assert.rejects(readPdfBody(res, { maxBytes: 1000 }), /too large/i);
  const declared = new Response(pdfBytes(10), { headers: { "content-length": "999999999" } });
  await assert.rejects(readPdfBody(declared, { maxBytes: 1000 }), /too large/i);
});

test("a real PDF is read whole and progress is reported", async () => {
  const seen: number[] = [];
  const bytes = await readPdfBody(new Response(pdfBytes(300)), { maxBytes: 1000, onProgress: (n: number) => seen.push(n) });
  assert.equal(bytes.byteLength, 300);
  assert.equal(seen.at(-1), 300);
});
