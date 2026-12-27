import { test } from "node:test";
import assert from "node:assert/strict";
import {
  downloadStudyPdf,
  exportFontCanDraw,
  ExportFontUnavailableError,
  needsUnicodeFont,
  pdfSafeText,
} from "../src/lib/studyExporter";
import { EXPORT_FONT_RANGES } from "../src/lib/exportFontCoverage";
import { exportFontRanges } from "../scripts/gen-export-font-coverage.mjs";
import type { StoredPdfMeta } from "../src/types";
import { page } from "./helpers";

const meta = {
  id: "x",
  fileName: "giao-trinh.pdf",
  fileSize: 1,
  pageCount: 3,
  lastPage: 1,
  zoom: 1,
  pinnedPages: [],
  openedAt: 0,
  highlights: [{ id: "h", page: 1, text: "Tiếng Việt quan trọng", color: "yellow", createdAt: 0 }],
} as unknown as StoredPdfMeta;
const opts = { includePinned: true, includeHighlights: true, includeNotes: true, includePageExcerpts: false };

test("when the export font can't load, a Vietnamese summary is refused instead of losing its marks", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  try {
    await assert.rejects(
      downloadStudyPdf(meta, [], [page(1, "Tiếng Việt quan trọng")], [], opts),
      ExportFontUnavailableError
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("only text Helvetica would change needs the Unicode font", () => {
  assert.equal(needsUnicodeFont("Tiếng Việt"), true);
  assert.equal(needsUnicodeFont("đường"), true);
  assert.equal(needsUnicodeFont("Café — “quoted” → done…"), false);
  assert.equal(pdfSafeText("Tiếng Việt"), "Tieng Viet");
});

test("the font coverage list matches the glyphs the bundled fonts really have", () => {
  assert.deepEqual(
    EXPORT_FONT_RANGES.map(([a, b]) => [a, b]),
    exportFontRanges()
  );
  for (const ch of "ăâđêôơưếệữỹ") assert.ok(exportFontCanDraw(ch), ch);
  // U+02EA is inside the old hand-written range but has no glyph in the subset.
  assert.equal(exportFontCanDraw("\u02EA"), false);
  assert.equal(exportFontCanDraw("中"), false);
});
