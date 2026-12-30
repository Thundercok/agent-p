import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { persistOpenedPdf, type PersistOpenedDeps } from "../src/lib/openFlow";
import type { StoredPdfMeta } from "../src/types";

const meta = { id: "doc-1", fileName: "big.pdf", fileSize: 10, lastPage: 1, openedAt: 1 } as StoredPdfMeta;
const bytes = new Uint8Array(10);

function deps(overrides: Partial<PersistOpenedDeps> = {}): PersistOpenedDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    fitsInStorage: async (n) => {
      calls.push(`fits:${n}`);
      return { fits: true, freeBytes: 1_000_000 };
    },
    savePdf: async (m) => {
      calls.push(`save:${m.id}`);
    },
    updateMeta: async (m) => {
      calls.push(`update:${m.id}`);
      return true;
    },
    ...overrides,
  };
}

test("the reader shows a PDF before it is written to browser storage", () => {
  const src = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const mount = src.slice(src.indexOf("const mountPdf = useCallback("));
  const opened = mount.indexOf("const normalizedMeta: StoredPdfMeta");
  const shown = mount.indexOf("setPdfProxy(proxy);");
  assert.ok(opened > 0 && shown > opened, "mountPdf keeps its shape");
  const between = mount.slice(opened, shown);
  assert.doesNotMatch(between, /\bawait\b/, "nothing between opening and showing the PDF may wait");
  assert.match(between, /persistOpenedPdf\(/, "saving starts there, without being awaited");
});

test("a new PDF is size-checked, then saved", async () => {
  const d = deps();
  assert.deepEqual(await persistOpenedPdf(meta, bytes, true, d), { kind: "saved" });
  assert.deepEqual(d.calls, ["fits:10", "save:doc-1"]);
});

test("a PDF already in Recent only has its record updated", async () => {
  const d = deps();
  assert.deepEqual(await persistOpenedPdf(meta, bytes, false, d), { kind: "updated" });
  assert.deepEqual(d.calls, ["update:doc-1"]);
  const refused = deps({ updateMeta: async () => false });
  assert.deepEqual(await persistOpenedPdf(meta, bytes, false, refused), { kind: "updateFailed" });
});

test("a PDF bigger than the free space is not written and says how much space is left", async () => {
  const d = deps({ fitsInStorage: async () => ({ fits: false, freeBytes: 4 }) });
  const out = await persistOpenedPdf(meta, bytes, true, d);
  assert.equal(out.kind, "saveFailed");
  assert.equal(out.kind === "saveFailed" && out.freeBytes, 4);
  assert.equal(out.kind === "saveFailed" && (out.error as Error).name, "QuotaExceededError");
  assert.ok(!d.calls.some((c) => c.startsWith("save:")));
});

test("storage errors never reject, so reading is never interrupted", async () => {
  const blocked = Object.assign(new Error("blocked"), { name: "BlockedError" });
  const out = await persistOpenedPdf(meta, bytes, true, deps({ savePdf: async () => Promise.reject(blocked) }));
  assert.deepEqual(out, { kind: "saveFailed", error: blocked, freeBytes: null });
  const est = await persistOpenedPdf(meta, bytes, true, deps({ fitsInStorage: async () => Promise.reject(new Error("x")) }));
  assert.equal(est.kind, "saveFailed");
  const upd = await persistOpenedPdf(meta, bytes, false, deps({ updateMeta: async () => Promise.reject(new Error("x")) }));
  assert.deepEqual(upd, { kind: "updateFailed" });
});
