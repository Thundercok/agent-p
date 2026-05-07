import { test } from "node:test";
import assert from "node:assert/strict";
import { downloadStudyMarkdown } from "../src/lib/studyExporter";
import type { StoredPdfMeta } from "../src/types";

function captureDownloadName(fileName: string): string {
  let name = "";
  const g = globalThis as Record<string, any>;
  const saved = { document: g.document, window: g.window };
  g.window = { setTimeout: () => 0 };
  g.document = {
    createElement: () => {
      const a: Record<string, any> = { click() {} };
      Object.defineProperty(a, "download", { set: (v: string) => (name = v), get: () => name });
      return a;
    },
    body: { appendChild() {}, removeChild() {} },
  };
  try {
    const meta = { id: "x", fileName, fileSize: 1, pageCount: 1, lastPage: 1, zoom: 1, pinnedPages: [], openedAt: 0 } as unknown as StoredPdfMeta;
    downloadStudyMarkdown(meta, [], [], [], { includePinned: true, includeHighlights: true, includeNotes: true, includePageExcerpts: false });
  } finally {
    g.document = saved.document;
    g.window = saved.window;
  }
  return name;
}

test("a Vietnamese file name keeps its words in the export file name", () => {
  assert.equal(captureDownloadName("Giáo trình Giải tích 1.pdf"), "Giáo_trình_Giải_tích_1-summary.md");
});

test("a Japanese file name is not replaced by a generic name", () => {
  assert.equal(captureDownloadName("機械学習入門.pdf"), "機械学習入門-summary.md");
});

test("characters that are unsafe in file names are still removed", () => {
  assert.equal(captureDownloadName('a/b\\c:d*e?"f<g>h|i.pdf'), "a_b_c_d_e_f_g_h_i-summary.md");
});
