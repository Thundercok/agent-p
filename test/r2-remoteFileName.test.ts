import { test } from "node:test";
import assert from "node:assert/strict";
import { fileNameFromUrl } from "../src/lib/remotePdf";

test("a PDF link with spaces or accents gets a readable name in Recent", () => {
  assert.equal(fileNameFromUrl("https://x.org/papers/Attention%20Is%20All%20You%20Need.pdf"), "Attention Is All You Need.pdf");
  assert.equal(fileNameFromUrl("https://x.org/t%C3%A0i%20li%E1%BB%87u.pdf"), "tài liệu.pdf");
});

test("names without .pdf, broken escapes and empty paths still give a safe name", () => {
  assert.equal(fileNameFromUrl("https://arxiv.org/pdf/1706.03762"), "1706.03762.pdf");
  assert.equal(fileNameFromUrl("https://x.org/bad%E0%A4%A.pdf"), "bad%E0%A4%A.pdf");
  assert.equal(fileNameFromUrl("https://x.org/"), "document.pdf");
  assert.equal(fileNameFromUrl("https://x.org/a%2F..%2Fb.pdf"), "a_.._b.pdf");
  assert.equal(fileNameFromUrl("not a url"), "document.pdf");
});
