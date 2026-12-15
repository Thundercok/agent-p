import { test } from "node:test";
import assert from "node:assert/strict";

test("an older tab blocking the storage upgrade does not leave the Recent list waiting forever", async () => {
  (globalThis as any).indexedDB = {
    open() {
      const req: any = {};
      setTimeout(() => req.onblocked?.(), 0); // another tab holds the old version open and never closes
      return req;
    },
  };
  const { listStoredPdfs } = await import("../src/lib/pdfStorage.ts");
  const result = await Promise.race([
    listStoredPdfs(),
    new Promise((r) => setTimeout(() => r("still waiting"), 300)),
  ]);
  assert.deepEqual(result, []);
});
