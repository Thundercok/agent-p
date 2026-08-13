import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeBackup, parseBackup } from "../src/lib/backup";

test("two backup entries that match the same local PDF keep both sets of highlights", () => {
  const local = [{ id: "pdf-local", fileName: "paper.pdf", fileSize: 1000, pageCount: 10, lastPage: 1, zoom: 1, pinnedPages: [], openedAt: 0 }] as any[];
  const hl = (id: string) => ({ id, page: 2, text: id, color: "yellow", createdAt: 1 });
  const backup = parseBackup(
    JSON.stringify({
      app: "agent-p",
      version: 1,
      exportedAt: "",
      documents: [
        { id: "pdf-A", fileName: "paper.pdf", fileSize: 1000, pageCount: 10, lastPage: 1, pinnedPages: [3], highlights: [hl("h-from-A")], notes: [] },
        { id: "url-B", fileName: "paper.pdf", fileSize: 1000, pageCount: 10, lastPage: 1, pinnedPages: [4], highlights: [hl("h-from-B")], notes: [] },
      ],
    })
  );
  const r = mergeBackup(local, backup);
  assert.equal(r.updated.length, 1, "one saved record per local PDF, so a later save can't overwrite an earlier one");
  assert.deepEqual(r.updated[0].highlights!.map((h) => h.id), ["h-from-A", "h-from-B"]);
  assert.deepEqual(r.updated[0].pinnedPages, [3, 4]);
  assert.equal(r.added.highlights, 2);
});
