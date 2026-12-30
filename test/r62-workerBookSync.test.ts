import { test } from "node:test";
import assert from "node:assert/strict";
import type { IndexedPage } from "../src/types";
import { page, filler } from "./helpers";

type Listener = (ev: { data: unknown }) => void;

// Runs the real text index worker module in this process: the fake Worker hands each message to
// the worker's own listener (structured-cloned, as postMessage would) and routes replies back.
const workerListeners: Listener[] = [];
const clientListeners: Record<string, Listener[]> = {};
const setBookCalls: number[] = [];

// Libraries read globals through `self` too, so the fake falls back to the real global object.
(globalThis as Record<string, unknown>).self = Object.assign(Object.create(globalThis), {
  addEventListener: (_type: string, fn: Listener) => workerListeners.push(fn),
  postMessage: (msg: unknown) => {
    const data = structuredClone(msg);
    queueMicrotask(() => {
      for (const fn of clientListeners.message || []) fn({ data });
    });
  },
});

class FakeWorker {
  addEventListener(type: string, fn: Listener) {
    (clientListeners[type] ||= []).push(fn);
  }
  postMessage(msg: { type: string; pages?: unknown[] }) {
    if (msg.type === "setBook") setBookCalls.push(msg.pages?.length ?? 0);
    const data = structuredClone(msg);
    queueMicrotask(() => {
      for (const fn of workerListeners) fn({ data });
    });
  }
  terminate() {}
}
(globalThis as Record<string, unknown>).Worker = FakeWorker;

function book(): IndexedPage[] {
  return Array.from({ length: 6 }, (_, i) => ({ ...page(i + 1, filler(i + 1)), extracted: true }));
}

test("search sees text that OCR put on a page after the book was sent to the worker", async () => {
  await import("../src/workers/textIndexWorker");
  const { locatePagesInWorker, syncBookToWorker } = await import("../src/lib/textIndexClient");

  const pages = book();
  await syncBookToWorker("doc-ocr", pages, [], pages.length, undefined, true);
  const before = await locatePagesInWorker("doc-ocr", "photosynthesis chlorophyll", pages, [], pages.length);
  assert.ok(!before.some((m) => m.page === 4), "page 4 has no such words yet");

  // OCR replaces page 4 the way the reader does: new array, new page object, same page count.
  const next = [...pages];
  next[3] = {
    ...page(4, "Photosynthesis uses chlorophyll to turn light into chemical energy in the leaf."),
    extracted: true,
    ocrExtracted: true,
  };
  const after = await locatePagesInWorker("doc-ocr", "photosynthesis chlorophyll", next, [], next.length);
  assert.equal(after[0]?.page, 4, "the OCR text must be searchable straight away");
});

test("a page swapped in place in the same array also reaches the worker", async () => {
  const { locatePagesInWorker, syncBookToWorker } = await import("../src/lib/textIndexClient");
  const pages = book();
  await syncBookToWorker("doc-inplace", pages, [], pages.length, undefined, false);
  pages[1] = { ...page(2, "Mitochondria are the powerhouse of the cell and make ATP."), extracted: true };
  const hits = await locatePagesInWorker("doc-inplace", "mitochondria ATP", pages, [], pages.length);
  assert.equal(hits[0]?.page, 2);
});

test("an unchanged book is not posted to the worker a second time", async () => {
  const { locatePagesInWorker, syncBookToWorker } = await import("../src/lib/textIndexClient");
  const pages = book();
  const outline: never[] = [];
  await syncBookToWorker("doc-same", pages, outline, pages.length, undefined, false);
  const sent = setBookCalls.length;
  await locatePagesInWorker("doc-same", "filler paragraph", pages, outline, pages.length);
  await locatePagesInWorker("doc-same", "particular body text", [...pages], outline, pages.length);
  assert.equal(setBookCalls.length, sent, "same page objects must not be cloned to the worker again");
});

test("the sync key changes with any replaced page, outline or labels, and not otherwise", async () => {
  const { bookSyncKey } = await import("../src/lib/textIndexClient");
  const pages = book();
  const outline: never[] = [];
  const k = bookSyncKey("d", pages, outline, 6);
  assert.equal(bookSyncKey("d", [...pages], outline, 6), k);
  const swapped = [...pages];
  swapped[5] = { ...pages[5] };
  assert.notEqual(bookSyncKey("d", swapped, outline, 6), k);
  assert.notEqual(bookSyncKey("d", pages, [], 6), k, "a new outline array means a new outline");
  assert.notEqual(bookSyncKey("d", pages, outline, 6, ["i", "ii"]), k);
  assert.notEqual(bookSyncKey("other", pages, outline, 6), k);
});
