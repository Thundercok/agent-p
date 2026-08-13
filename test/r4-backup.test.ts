import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adoptRemoteMeta,
  buildBackup,
  mergeBackup,
  parseBackup,
  readRecentQueries,
  recentQueriesKey,
  requestPersistentStorage,
} from "../src/lib/backup";
import type { StoredPdfMeta } from "../src/types";

const meta = (over: Partial<StoredPdfMeta> = {}): StoredPdfMeta => ({
  id: "doc-1",
  fileName: "Giải tích.pdf",
  fileSize: 1000,
  pageCount: 10,
  lastPage: 3,
  zoom: 1.1,
  pinnedPages: [2],
  highlights: [{ id: "h1", page: 2, text: "Định lý", color: "yellow", createdAt: 1 }],
  notes: [{ id: "n1", page: 2, content: "ghi chú", createdAt: 1, updatedAt: 1 }],
  openedAt: 0,
  ...over,
});

test("a backup round-trips highlights, notes and pins into an empty copy of the same PDF", () => {
  const file = JSON.stringify(buildBackup([meta()], new Date("2026-12-16T00:00:00Z")));
  const backup = parseBackup(file);
  // Same PDF on another device: different id, same name, size and page count.
  const fresh = meta({ id: "other-id", pinnedPages: [], highlights: [], notes: [] });
  const res = mergeBackup([fresh], backup);
  assert.deepEqual(res.added, { highlights: 1, notes: 1, pins: 1 });
  assert.equal(res.updated[0].id, "other-id");
  assert.equal(res.updated[0].highlights?.[0].text, "Định lý");
  assert.deepEqual(res.missing, []);
});

test("importing the same backup twice adds nothing and deletes nothing", () => {
  const backup = parseBackup(JSON.stringify(buildBackup([meta()])));
  const local = meta({ highlights: [...meta().highlights!, { id: "h2", page: 5, text: "x", color: "blue", createdAt: 2 }] });
  const res = mergeBackup([local], backup);
  assert.deepEqual(res.added, { highlights: 0, notes: 0, pins: 0 });
  assert.equal(res.updated.length, 0);
});

test("a newer note in the backup replaces the older local copy", () => {
  const backup = parseBackup(
    JSON.stringify(buildBackup([meta({ notes: [{ id: "n1", page: 2, content: "mới", createdAt: 1, updatedAt: 9 }] })]))
  );
  const res = mergeBackup([meta()], backup);
  assert.equal(res.updated[0].notes?.[0].content, "mới");
});

test("PDFs not on this device are listed by name instead of being dropped silently", () => {
  const backup = parseBackup(JSON.stringify(buildBackup([meta({ id: "x", fileName: "Other.pdf" })])));
  const res = mergeBackup([meta({ fileName: "Mine.pdf" })], backup);
  assert.deepEqual(res.missing, ["Other.pdf"]);
});

test("broken or foreign files give a plain error, and bad entries are skipped", () => {
  assert.throws(() => parseBackup("not json"), /isn't an agent-p backup/);
  assert.throws(() => parseBackup(JSON.stringify({ app: "other", documents: [] })), /isn't an agent-p backup/);
  assert.throws(() => parseBackup(JSON.stringify({ app: "agent-p", version: 99, documents: [] })), /newer version/);
  const raw = JSON.parse(JSON.stringify(buildBackup([meta()])));
  raw.documents[0].highlights.push({ id: "bad", page: 999, text: "x", color: "yellow" });
  raw.documents[0].highlights.push({ id: "bad2", page: 1, text: "x", color: "purple" });
  const parsed = parseBackup(JSON.stringify(raw));
  assert.equal(parsed.documents[0].highlights.length, 1);
});

test("a save from another tab brings its highlights and keeps this tab's page and zoom", () => {
  const here = meta({ lastPage: 7, zoom: 1.5, rotation: 90, highlights: [] });
  const there = meta({ lastPage: 1, zoom: 1, highlights: [{ id: "h9", page: 4, text: "t", color: "green", createdAt: 3 }] });
  const merged = adoptRemoteMeta(here, there);
  assert.equal(merged.lastPage, 7);
  assert.equal(merged.zoom, 1.5);
  assert.equal(merged.rotation, 90);
  assert.equal(merged.highlights?.[0].id, "h9");
  assert.equal(adoptRemoteMeta(here, meta({ id: "doc-2" })), here, "another PDF's save is ignored");
});

test("recent searches are kept per PDF", () => {
  assert.notEqual(recentQueriesKey("a"), recentQueriesKey("b"));
  assert.deepEqual(readRecentQueries(JSON.stringify(["x", 3, "y"])), ["x", "y"]);
  assert.deepEqual(readRecentQueries("{broken"), []);
});

test("the app asks the browser to keep its storage and reports the outcome", async () => {
  assert.equal(await requestPersistentStorage(undefined), "unsupported");
  assert.equal(await requestPersistentStorage({ persisted: async () => true, persist: async () => false }), "granted");
  assert.equal(await requestPersistentStorage({ persisted: async () => false, persist: async () => true }), "granted");
  assert.equal(await requestPersistentStorage({ persisted: async () => false, persist: async () => false }), "denied");
});
