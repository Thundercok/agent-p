import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStudyMarkdown } from "../src/lib/studyExporter";
import type { StoredPdfMeta } from "../src/types";
import { page } from "./helpers";

test("a multi-line highlight note stays inside its highlight in the Markdown export", () => {
  const meta = {
    id: "x",
    fileName: "notes.pdf",
    fileSize: 1,
    pageCount: 1,
    lastPage: 1,
    zoom: 1,
    pinnedPages: [],
    openedAt: 0,
    highlights: [
      { id: "h", page: 1, text: "Key sentence", color: "yellow", note: "first line\nsecond line", createdAt: 0 },
    ],
  } as unknown as StoredPdfMeta;
  const md = buildStudyMarkdown(meta, [], [page(1, "Key sentence here.")], [], {
    includePinned: true,
    includeHighlights: true,
    includeNotes: true,
    includePageExcerpts: false,
  });
  const lines = md.split("\n");
  const second = lines.find((l) => l.includes("second line"));
  assert.ok(second, md);
  assert.match(second!, /^\s{4,}second line$/, `continuation line escaped the list item:\n${md}`);
});
