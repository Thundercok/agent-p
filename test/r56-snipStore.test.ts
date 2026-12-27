import { test } from "node:test";
import assert from "node:assert/strict";
import { installMemoryIndexedDb } from "./fakeIdb";
import type { SavedSnip, StoredPdfMeta } from "../src/types";

const { stores } = installMemoryIndexedDb();
const storage = await import("../src/lib/pdfStorage");

function snip(i: number): SavedSnip {
  return { id: `s${i}`, page: 1, label: `Snip ${i}`, dataUrl: "data:image/png;base64," + "A".repeat(200_000), width: 10, height: 10, createdAt: i };
}

const base: StoredPdfMeta = {
  id: "doc-1",
  fileName: "a.pdf",
  fileSize: 10,
  pageCount: 9,
  lastPage: 1,
  zoom: 1,
  pinnedPages: [],
  openedAt: 1,
};

function byteSize(v: unknown): number {
  return JSON.stringify(v ?? null).length;
}

test("a page turn writes the small meta record, not the snip images", async () => {
  await storage.saveStoredPdf({ ...base, snips: [snip(1), snip(2)] }, new Uint8Array([37, 80, 68, 70]));
  const loaded = await storage.loadStoredPdf("doc-1");
  assert.ok(loaded);
  assert.equal(loaded.meta.snips?.length, 2);

  const writes: { store: string; bytes: number }[] = [];
  for (const [name, map] of stores) {
    const orig = map.set.bind(map);
    map.set = (k: unknown, v: unknown) => {
      writes.push({ store: name, bytes: byteSize(v) });
      return orig(k, v);
    };
  }
  const ok = await storage.updateStoredMeta({ ...loaded.meta, lastPage: 5 });
  assert.equal(ok, true);
  assert.deepEqual(writes.map((w) => w.store), ["meta"]);
  assert.ok(writes[0].bytes < 10_000, `meta write was ${writes[0].bytes} bytes`);

  // A changed snip list is written.
  writes.length = 0;
  await storage.updateStoredMeta({ ...loaded.meta, lastPage: 6, snips: [snip(1)] });
  assert.ok(writes.some((w) => w.store === "snips_v1"));
  const again = await storage.loadStoredPdf("doc-1");
  assert.equal(again?.meta.lastPage, 6);
  assert.deepEqual(again?.meta.snips?.map((s) => s.id), ["s1"]);
});

test("the Recent list carries no snip images; the backup list does", async () => {
  const recent = await storage.listStoredPdfs();
  assert.equal(recent.length, 1);
  assert.equal(recent[0].snips, undefined);
  assert.ok(byteSize(stores.get("meta")!.get("doc-1")) < 10_000);
  const full = await storage.listStoredPdfsChecked({ withSnips: true });
  assert.deepEqual(full.items[0].snips?.map((s) => s.id), ["s1"]);
});

test("snips saved inline by an older version are moved to their own store and survive", async () => {
  stores.get("meta")!.set("old", { ...base, id: "old", snips: [snip(7)] });
  stores.get("files")!.set("old", new Uint8Array([1]));
  const recent = await storage.listStoredPdfs();
  assert.ok(recent.every((m) => m.snips === undefined));
  assert.equal((stores.get("meta")!.get("old") as StoredPdfMeta).snips, undefined);
  const loaded = await storage.loadStoredPdf("old");
  assert.deepEqual(loaded?.meta.snips?.map((s) => s.id), ["s7"]);
});

test("deleting a PDF deletes its snips", async () => {
  await storage.deleteStoredPdf("doc-1");
  assert.equal(stores.get("snips_v1")!.has("doc-1"), false);
});

test("a meta without a snips field (from the Recent list) never deletes saved snips", async () => {
  await storage.saveStoredPdf({ ...base, id: "keep", snips: [snip(3)] }, new Uint8Array([1]));
  const [listed] = (await storage.listStoredPdfs()).filter((m) => m.id === "keep");
  assert.equal(listed.snips, undefined);
  await storage.updateStoredMeta({ ...listed, lastPage: 4 });
  await storage.saveStoredPdf({ ...listed, lastPage: 5 }, new Uint8Array([1]));
  const loaded = await storage.loadStoredPdf("keep");
  assert.deepEqual(loaded?.meta.snips?.map((s) => s.id), ["s3"]);
  assert.equal(loaded?.meta.lastPage, 5);
  // An explicit empty list does remove them.
  await storage.updateStoredMeta({ ...loaded!.meta, snips: [] });
  assert.equal((await storage.loadStoredPdf("keep"))?.meta.snips, undefined);
});
