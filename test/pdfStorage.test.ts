import { test } from "node:test";
import assert from "node:assert/strict";
import type { StoredPdfMeta } from "../src/types";

// Minimal IndexedDB stand-in whose write transactions abort the way browsers do when the
// origin's storage quota is exceeded: the transaction fires "abort" (tx.error is a
// QuotaExceededError) and never fires "error" or "complete".
function installQuotaFullIndexedDb() {
  const quota = Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError" });
  const store = () => ({ put() {}, delete() {}, get: () => ({}), getAll: () => ({}) });
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore() {},
    transaction(_names: unknown, mode: string) {
      const tx: Record<string, unknown> = { error: null, objectStore: store };
      setTimeout(() => {
        if (mode === "readwrite") {
          tx.error = quota;
          (tx.onabort as (() => void) | undefined)?.();
        } else {
          (tx.oncomplete as (() => void) | undefined)?.();
        }
      }, 5);
      return tx;
    },
  };
  (globalThis as Record<string, unknown>).indexedDB = {
    open() {
      const req: Record<string, unknown> = { result: db };
      setTimeout(() => (req.onsuccess as () => void)(), 0);
      return req;
    },
  };
}

const meta: StoredPdfMeta = {
  id: "big",
  fileName: "big.pdf",
  fileSize: 900_000_000,
  pageCount: 1,
  lastPage: 1,
  zoom: 1,
  pinnedPages: [],
  openedAt: 0,
};

test("saving a PDF that does not fit in browser storage fails instead of hanging", async () => {
  installQuotaFullIndexedDb();
  const { saveStoredPdf } = await import("../src/lib/pdfStorage");
  const outcome = await Promise.race([
    saveStoredPdf(meta, new Uint8Array(4)).then(
      () => "resolved",
      (err: Error) => `rejected:${err?.name}`
    ),
    new Promise((r) => setTimeout(() => r("hung"), 500)),
  ]);
  assert.equal(outcome, "rejected:QuotaExceededError");
});
