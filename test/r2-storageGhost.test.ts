import { test } from "node:test";
import assert from "node:assert/strict";
import { installMemoryIndexedDb } from "./fakeIdb";
import type { StoredPdfMeta } from "../src/types";
import { page } from "./helpers";

const { stores } = installMemoryIndexedDb();
const storage = await import("../src/lib/pdfStorage");

const meta = (id: string): StoredPdfMeta => ({
  id, fileName: `${id}.pdf`, fileSize: 10, pageCount: 1, lastPage: 1, zoom: 1, pinnedPages: [], openedAt: 1,
});

test("saving reading position for a PDF whose bytes were never stored does not create an empty Recent entry", async () => {
  // e.g. saveStoredPdf failed with a full quota, then the reader kept saving position/index/vectors
  await storage.updateStoredMeta(meta("big"));
  await storage.saveStoredPageIndex("big", [page(1, "x")]);
  await storage.saveStoredVectors("big", []);
  assert.deepEqual((await storage.listStoredPdfs()).map((m) => m.id), []);
  assert.equal(stores.get("page_index_v2")!.size, 0, "orphan page index left behind");
  assert.equal(stores.get("page_vectors_v1")!.size, 0, "orphan vectors left behind");
});

test("a late index checkpoint after deleting a PDF does not bring its data back", async () => {
  await storage.saveStoredPdf(meta("gone"), new Uint8Array([1, 2, 3]));
  await storage.deleteStoredPdf("gone");
  await storage.saveStoredPageIndex("gone", [page(1, "late")]);
  await storage.updateStoredMeta(meta("gone"));
  assert.equal(stores.get("page_index_v2")!.has("gone"), false);
  assert.deepEqual((await storage.listStoredPdfs()).map((m) => m.id), []);
});

test("normal saves still work", async () => {
  await storage.saveStoredPdf(meta("ok"), new Uint8Array([1]));
  await storage.updateStoredMeta({ ...meta("ok"), lastPage: 5 });
  await storage.saveStoredPageIndex("ok", [page(1, "x")]);
  const rec = await storage.loadStoredPdf("ok");
  assert.equal(rec?.meta.lastPage, 5);
  assert.equal(rec?.indexedPages?.length, 1);
});
