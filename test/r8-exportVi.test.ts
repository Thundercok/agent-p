import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStudyMarkdown } from "../src/lib/studyExporter";
import { getLang, setLang } from "../src/lib/i18n";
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
  highlights: [{ id: "h", page: 1, text: "Câu quan trọng", color: "yellow", note: "ghi nhớ", createdAt: 0 }],
} as unknown as StoredPdfMeta;
const opts = { includePinned: true, includeHighlights: true, includeNotes: true, includePageExcerpts: false };

test("a reader using the Vietnamese interface gets a Vietnamese study summary", async () => {
  const { ensureLangLoaded } = await import("../src/lib/i18n");
  await ensureLangLoaded("vi");
  const start = getLang();
  setLang("vi");
  try {
    const md = buildStudyMarkdown(meta, [], [page(1, "Câu quan trọng ở đây.")], [], opts);
    assert.match(md, /Tóm tắt học tập/);
    assert.match(md, /Trang 1/);
    assert.match(md, /Tô vàng/);
    assert.match(md, /Ghi chú: ghi nhớ/);
    assert.doesNotMatch(md, /Study Summary|highlight\*|Note:/);
  } finally {
    setLang(start);
  }
});

test("the English study summary keeps its English wording", () => {
  const start = getLang();
  setLang("en");
  try {
    const md = buildStudyMarkdown(meta, [], [page(1, "x")], [], opts);
    assert.match(md, /Study Summary/);
    assert.match(md, /3 pages/);
    assert.match(md, /Yellow highlight/);
  } finally {
    setLang(start);
  }
});
