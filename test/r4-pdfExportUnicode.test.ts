import "./support/register.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { StoredPdfMeta } from "../src/types";
import { page } from "./helpers";

const root = path.resolve(import.meta.dirname, "..");
const VI = "Định lý Pitago: tổng bình phương hai cạnh góc vuông";
const MATH = "Mệnh đề ∀x ∈ ℝ, α ≤ β";

async function exportText(withFont: boolean): Promise<string> {
  const { buildStudyPdf } = await import("../src/lib/studyExporter.ts");
  const { jsPDF } = await import("jspdf");
  const font = (f: string) => fs.readFileSync(path.join(root, "public/fonts", f)).toString("base64");
  const fonts = withFont ? { regular: font("DejaVuSans.ttf"), bold: font("DejaVuSans-Bold.ttf") } : null;
  const meta = {
    id: "x",
    fileName: "Hình học.pdf",
    fileSize: 1,
    pageCount: 1,
    lastPage: 1,
    zoom: 1,
    pinnedPages: [],
    openedAt: 0,
    highlights: [{ id: "h", page: 1, text: VI, color: "yellow", note: MATH, createdAt: 0 }],
  } as unknown as StoredPdfMeta;
  const doc = buildStudyPdf(jsPDF, fonts, meta, [], [page(1, VI)], [], {
    includePinned: true,
    includeHighlights: true,
    includeNotes: true,
    includePageExcerpts: false,
  });
  const bytes = new Uint8Array(doc.output("arraybuffer"));
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await getDocument({ data: bytes, verbosity: 0 }).promise;
  const content = await (await pdf.getPage(1)).getTextContent();
  return content.items.map((i) => ("str" in i ? i.str : "")).join(" ").normalize("NFC").replace(/\s+/g, " ");
}

test("exported PDF keeps Vietnamese letters and math symbols with the bundled font", async () => {
  const text = await exportText(true);
  assert.ok(text.includes(VI), text);
  assert.ok(text.includes("∀x ∈ ℝ, α ≤ β"), text);
  assert.ok(text.includes("Hình học"), text);
});

test("without the font (download failed) export still works, using the ASCII fallback", async () => {
  const text = await exportText(false);
  assert.ok(text.includes("Dinh"), text);
});

test("characters the font lacks become one replacement mark instead of vanishing", async () => {
  const { pdfSafeText } = await import("../src/lib/studyExporter.ts");
  assert.equal(pdfSafeText("Tóm tắt 日本語 xong", true), "Tóm tắt � xong");
});
