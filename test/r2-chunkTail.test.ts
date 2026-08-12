import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPageChunks } from "../src/lib/chunker";
import { page } from "./helpers";

const denseBody =
  Array.from({ length: 60 }, (_, i) => `Sentence number ${i} talks about ordinary matters in a measured way.`).join(" ") +
  " The last fact on this page is zebracorn.";

test("the end of a dense page is still in the semantic index (short document)", () => {
  const chunks = buildPageChunks([page(1, denseBody)], []);
  assert.ok(chunks.some((c) => c.text.includes("zebracorn")), `${chunks.length} chunks, none with the page's last sentence`);
});

test("the end of a dense page is still in the semantic index (300-page book)", () => {
  const pages = Array.from({ length: 300 }, (_, i) => page(i + 1, denseBody));
  const chunks = buildPageChunks(pages, []);
  const pagesWithTail = new Set(chunks.filter((c) => c.text.includes("zebracorn")).map((c) => c.page));
  assert.equal(pagesWithTail.size, 300);
});
