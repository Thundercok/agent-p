import { test } from "node:test";
import assert from "node:assert/strict";
import { installMemoryIndexedDb } from "./fakeIdb";

function installBlockedIndexedDb() {
  (globalThis as Record<string, unknown>).indexedDB = {
    open() {
      const req: Record<string, any> = {};
      setTimeout(() => req.onblocked?.(), 0);
      return req;
    },
  };
}

function installBrokenIndexedDb() {
  (globalThis as Record<string, unknown>).indexedDB = {
    open() {
      const req: Record<string, any> = { error: Object.assign(new Error("denied"), { name: "InvalidStateError" }) };
      setTimeout(() => req.onerror?.(), 0);
      return req;
    },
  };
}

test("a blocked database is reported as blocked, not as an empty Recent list", async () => {
  installBlockedIndexedDb();
  const { listStoredPdfsChecked } = await import("../src/lib/pdfStorage");
  const listed = await listStoredPdfsChecked();
  assert.deepEqual(listed, { items: [], problem: "blocked" });
});

test("opening a saved PDF while storage is unreadable rejects instead of saying it was deleted", async () => {
  installBlockedIndexedDb();
  const { loadStoredPdf, StorageUnavailableError, storageProblemMessage } = await import("../src/lib/pdfStorage");
  await assert.rejects(loadStoredPdf("pdf-1"), (err: unknown) => {
    assert.ok(err instanceof StorageUnavailableError);
    assert.equal((err as InstanceType<typeof StorageUnavailableError>).problem, "blocked");
    return true;
  });
  assert.match(storageProblemMessage("blocked"), /another tab/);
  installBrokenIndexedDb();
  await assert.rejects(loadStoredPdf("pdf-1"), (err: unknown) => (err as { problem?: string }).problem === "unavailable");
});

test("a PDF that is really missing still resolves null", async () => {
  installMemoryIndexedDb();
  const { loadStoredPdf, loadStoredPdfOrNull, listStoredPdfsChecked } = await import("../src/lib/pdfStorage");
  assert.equal(await loadStoredPdf("nope"), null);
  assert.equal(await loadStoredPdfOrNull("nope"), null);
  assert.deepEqual(await listStoredPdfsChecked(), { items: [], problem: null });
});

test("quota errors are told apart from other failures", async () => {
  const { storageProblemOf } = await import("../src/lib/pdfStorage");
  assert.equal(storageProblemOf(Object.assign(new Error("x"), { name: "QuotaExceededError" })), "quota");
  assert.equal(storageProblemOf(Object.assign(new Error("x"), { name: "BlockedError" })), "blocked");
  assert.equal(storageProblemOf(new Error("x")), "unavailable");
});
