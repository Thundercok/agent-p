import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { buildStudyMarkdown } from "../src/lib/studyExporter";
import type { StoredPdfMeta } from "../src/types";

test("the export date is the reader's local date, not the UTC date", () => {
  const prevTz = process.env.TZ;
  process.env.TZ = "Asia/Ho_Chi_Minh";
  // 01:30 on 17 Dec in Vietnam is still 16 Dec in UTC.
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-16T18:30:00Z") });
  try {
    const meta = { id: "x", fileName: "a.pdf", fileSize: 1, pageCount: 1, lastPage: 1, zoom: 1, pinnedPages: [1], openedAt: 0 } as unknown as StoredPdfMeta;
    const md = buildStudyMarkdown(meta, [], [], [], {
      includePinned: true,
      includeHighlights: true,
      includeNotes: true,
      includePageExcerpts: false,
    });
    assert.match(md, /\*\*Exported:\*\* 2026-12-17/, md.split("\n").slice(0, 6).join("\n"));
  } finally {
    mock.timers.reset();
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  }
});
