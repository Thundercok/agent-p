import { test } from "node:test";
import assert from "node:assert/strict";
import { friendlyOpenError, normalizeLinkInput, openingLabel } from "../src/lib/openText";
import { DIRECT_DOWNLOAD_BLOCKED } from "../src/lib/remotePdf";

test("a pasted link without https:// still opens", () => {
  assert.equal(normalizeLinkInput("  arxiv.org/pdf/1706.03762 "), "https://arxiv.org/pdf/1706.03762");
  assert.equal(normalizeLinkInput("//example.com/a.pdf"), "https://example.com/a.pdf");
  assert.equal(normalizeLinkInput("https://example.com/a.pdf"), "https://example.com/a.pdf");
  assert.equal(normalizeLinkInput("http://example.com/a.pdf"), "http://example.com/a.pdf", "kept for the https check to explain");
  assert.equal(normalizeLinkInput("   "), "");
});

test("open errors use plain words", () => {
  const pw = Object.assign(new Error("No password given"), { name: "PasswordException" });
  assert.match(friendlyOpenError(pw), /locked with a password/);
  const bad = Object.assign(new Error("Invalid PDF structure."), { name: "InvalidPDFException" });
  assert.match(friendlyOpenError(bad), /isn't a readable PDF/);
  assert.match(friendlyOpenError(null), /valid, unencrypted PDF/);
});

test("the blocked-download message names the real button", () => {
  assert.match(DIRECT_DOWNLOAD_BLOCKED, /Open PDF button/);
  assert.doesNotMatch(DIRECT_DOWNLOAD_BLOCKED, /use Open file/);
});

test("the opening screen names the file and its size", () => {
  assert.equal(openingLabel("book.pdf", 124 * 1024 * 1024), "Opening book.pdf (124 MB)…");
  assert.equal(openingLabel("a.pdf", 1.5 * 1024 * 1024), "Opening a.pdf (1.5 MB)…");
  assert.equal(openingLabel("a.pdf", null), "Opening a.pdf…");
});
