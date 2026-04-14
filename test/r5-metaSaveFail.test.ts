import { test } from "node:test";
import assert from "node:assert/strict";

test("saving highlights and notes reports failure when the browser's storage is full", async () => {
  const quota = Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError" });
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore() {},
    transaction() {
      const tx: any = {
        error: null,
        objectStore: () => ({
          put() {},
          count() {
            const r: any = {};
            setTimeout(() => {
              r.result = 1;
              r.onsuccess?.();
            }, 0);
            return r;
          },
        }),
      };
      setTimeout(() => {
        tx.error = quota;
        tx.onabort?.();
      }, 5);
      return tx;
    },
  };
  (globalThis as any).indexedDB = {
    open() {
      const req: any = { result: db };
      setTimeout(() => req.onsuccess(), 0);
      return req;
    },
  };
  const { updateStoredMeta } = await import("../src/lib/pdfStorage.ts");
  const meta: any = { id: "a", fileName: "a.pdf", fileSize: 1, pageCount: 3, lastPage: 1, zoom: 1, pinnedPages: [], openedAt: 0 };
  assert.equal(await updateStoredMeta(meta), false);
});
