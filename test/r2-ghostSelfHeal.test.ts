import { test } from "node:test";
import assert from "node:assert/strict";
import { installMemoryIndexedDb } from "./fakeIdb";

const { stores } = installMemoryIndexedDb();
const storage = await import("../src/lib/pdfStorage");

test("opening a Recent entry whose file bytes are missing removes the dead entry", async () => {
  await storage.listStoredPdfs(); // creates the stores
  // A ghost left behind by an older version: metadata and index, but no file bytes.
  stores.get("meta")!.set("ghost", { id: "ghost", fileName: "ghost.pdf", fileSize: 1, pageCount: 1, lastPage: 1, zoom: 1, pinnedPages: [], openedAt: 1 });
  stores.get("page_index_v2")!.set("ghost", []);
  assert.equal(await storage.loadStoredPdf("ghost"), null);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual((await storage.listStoredPdfs()).map((m) => m.id), []);
  assert.equal(stores.get("page_index_v2")!.has("ghost"), false);
});
