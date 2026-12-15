import { test } from "node:test";
import assert from "node:assert/strict";
import { documentLooksVietnamese } from "../src/lib/aiText";

test("a Vietnamese textbook is recognised, so it isn't offered an English-only search model", () => {
  const vi = { text: "Chương 1. Giới thiệu về hệ điều hành. Tiến trình là một chương trình đang được thực thi trong bộ nhớ." };
  const en = { text: "Chapter 1. Introduction to operating systems. A process is a program in execution in memory." };
  assert.equal(documentLooksVietnamese([undefined, { text: "" }, vi, vi, en]), true);
  assert.equal(documentLooksVietnamese([en, en, vi]), false);
  assert.equal(documentLooksVietnamese([]), false);
});

test("the search offer is skipped for Vietnamese documents", async () => {
  const { readFileSync } = await import("node:fs");
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /pendingEmbedRef\.current && !documentLooksVietnamese\(indexedPagesRef\.current\)\) \{\s*setSearchOfferVisible\(true\)/);
});
