import { test } from "node:test";
import assert from "node:assert/strict";
import { readPdfBody } from "../src/lib/remotePdf";

const pdfBytes = (n: number) => {
  const b = new Uint8Array(n);
  b.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
  return b;
};

test("an HTML page served instead of a PDF gets a clear error", async () => {
  const res = new Response("<!doctype html><title>Sign in</title>", { headers: { "content-type": "text/html" } });
  await assert.rejects(readPdfBody(res, { maxBytes: 1000 }), /not a PDF/i);
});
