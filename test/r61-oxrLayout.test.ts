import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPageLayoutSnapshot,
  denoiseRepeatedHeadersFooters,
  findBestRegionForPhrase,
} from "../src/lib/oxrLayoutEngine.ts";
import {
  clearRegionParseCache,
  parseRegionOnDemand,
} from "../src/lib/agenticRegionParser.ts";
import type { RawTextItem } from "../src/lib/pdfColumnLayout.ts";
import type { ExtractedPdfTable, LayoutRegion } from "../src/types.ts";

function item(
  str: string,
  x: number,
  y: number,
  fontSize = 10,
  width?: number,
  fontName = "Helvetica"
): RawTextItem {
  return {
    str,
    hasEOL: true,
    transform: [fontSize, 0, 0, fontSize, x, y],
    width: width ?? Math.max(8, str.length * fontSize * 0.48),
    fontName,
  };
}

test("r61: XY-Cut++ orders spanning title before left column before right column", () => {
  const pageW = 612;
  const pageH = 792;
  const items: RawTextItem[] = [
    // Running header in top 6.8% band (PDF y near top = 770)
    item("Preprint. Under review.", 240, 768, 8, 120),
    // Spanning title (wide, centered)
    item("Attention Is All You Need for Structured Parsing", 90, 690, 18, 430),
    // Left column (x: 50..275)
    item("1 Introduction", 50, 620, 12, 120),
    item("Left paragraph line one explains the layout engine clearly.", 50, 600, 10, 220),
    item("Left paragraph line two continues reading downward nicely.", 50, 585, 10, 220),
    // Right column (x: 330..560) — placed BEFORE left column y slightly higher to test column slicing
    item("2 Methodology", 330, 622, 12, 120),
    item("Right column starts after the left column finishes.", 330, 602, 10, 220),
    item("Right column ends here with a clean conclusion line.", 330, 587, 10, 220),
    // Running page number footer in bottom band
    item("1", 302, 24, 9, 10),
  ];

  const snap = buildPageLayoutSnapshot(1, items, [], pageW, pageH);
  assert.equal(snap.width, pageW);
  assert.equal(snap.height, pageH);
  assert.ok(snap.regions.length >= 4);

  const body = snap.regions.filter((r) => r.type !== "header_footer");
  const joined = body.map((r) => r.text).join("\n");
  const titleIdx = joined.indexOf("Attention Is All You Need");
  const leftIdx = joined.indexOf("Left paragraph line two");
  const rightIdx = joined.indexOf("2 Methodology");
  assert.ok(titleIdx >= 0 && leftIdx > titleIdx && rightIdx > leftIdx, `bad order:\n${joined}`);

  // All bboxes normalized within [0, 1]
  for (const r of snap.regions) {
    assert.ok(r.bbox[0] >= 0 && r.bbox[1] >= 0 && r.bbox[2] <= 1 && r.bbox[3] <= 1);
    assert.ok(r.bbox[2] >= r.bbox[0] && r.bbox[3] >= r.bbox[1]);
  }
});

test("r61: 13-element classifier identifies formula, code, caption, footnote, list, reference, chemical", () => {
  const pageW = 612;
  const pageH = 792;
  const items: RawTextItem[] = [
    item("Table 1: Benchmark results across three real PDFs.", 50, 700, 9, 260),
    item("Attention(Q, K, V) = softmax(QK^T / sqrt(d_k)) V  (1)", 80, 640, 10, 320),
    item("def forward(self, x): return torch.matmul(x, self.w)", 50, 570, 9, 290, "CourierMono"),
    item("H2O + CO2 -> H2CO3 at pH 7.0 in 1 mol/L solution", 50, 510, 10, 260),
    item("• First bullet point describing local privacy.", 50, 460, 10, 220),
    item("[1] Vaswani et al. Attention is all you need. 2017.", 50, 380, 9, 250),
    item("* Equal contribution. Corresponding author.", 50, 100, 8, 220),
  ];

  const snap = buildPageLayoutSnapshot(1, items, [], pageW, pageH);
  const types = new Set(snap.regions.map((r) => r.type));
  assert.ok(types.has("caption"), `expected caption, got ${[...types]}`);
  assert.ok(types.has("formula"), `expected formula, got ${[...types]}`);
  assert.ok(types.has("code"), `expected code, got ${[...types]}`);
  assert.ok(types.has("chemical"), `expected chemical, got ${[...types]}`);
  assert.ok(types.has("list"), `expected list, got ${[...types]}`);
  assert.ok(types.has("reference"), `expected reference, got ${[...types]}`);
  assert.ok(types.has("footnote"), `expected footnote, got ${[...types]}`);
});

test("r61: cross-page denoiseRepeatedHeadersFooters marks repeated chrome across pages", () => {
  const layouts = [1, 2, 3, 4, 5].map((p) => {
    const items: RawTextItem[] = [
      // Sits slightly inside the 10% margin band (just below top 6.8% band)
      item(`DeepSeek-V3 Technical Report   ${p}`, 50, 730, 8, 220),
      item(`Unique body content on page ${p} discusses routing.`, 50, 500, 10, 250),
    ];
    return buildPageLayoutSnapshot(p, items, [], 612, 792);
  });
  const count = denoiseRepeatedHeadersFooters(layouts);
  assert.ok(count >= 5, `expected >=5 denoised headers, got ${count}`);
  for (const layout of layouts) {
    const hdr = layout.regions.find((r) => r.text.includes("DeepSeek-V3 Technical Report"));
    assert.equal(hdr?.type, "header_footer");
  }
});

test("r61: findBestRegionForPhrase ignores header_footer and grounds matching body region", () => {
  const items: RawTextItem[] = [
    item("Attention Is All You Need", 50, 768, 8, 150),
    item("Scaled Dot-Product Attention computes query-key similarity.", 50, 520, 10, 320),
    item("Other unrelated paragraph text on the page.", 50, 360, 10, 250),
  ];
  const snap = buildPageLayoutSnapshot(4, items, [], 612, 792);
  const hit = findBestRegionForPhrase(snap, "Scaled Dot-Product Attention");
  assert.ok(hit);
  assert.notEqual(hit.type, "header_footer");
  assert.ok(hit.text.includes("Scaled Dot-Product Attention"));
});

test("r61: parseRegionOnDemand formats table (Markdown+HTML), formula, code, and caches", () => {
  clearRegionParseCache();
  const tableRegion: LayoutRegion = {
    id: "p1-r0",
    type: "table",
    bbox: [0.1, 0.2, 0.9, 0.5],
    readingOrder: 0,
    text: "Model  MMLU\nSmall  70.2",
    confidence: 0.95,
  };
  const extractedTable: ExtractedPdfTable = {
    id: "p1-t0",
    page: 1,
    caption: "Table 1",
    headers: ["Model", "MMLU"],
    rows: [["Small", "70.2"], ["Large", "88.5"]],
    bbox: { x: 61, y: 396, width: 490, height: 237 },
    confidence: 0.92,
    numericCellCount: 2,
  };
  const parsedTable = parseRegionOnDemand("doc1", 1, tableRegion, [extractedTable], 612, 792);
  assert.ok(parsedTable.markdown.includes("| Model | MMLU |"));
  assert.ok(parsedTable.html?.includes("<table>"));
  // Cache hit returns exact same object reference
  const cachedTable = parseRegionOnDemand("doc1", 1, tableRegion, [extractedTable], 612, 792);
  assert.equal(cachedTable, parsedTable);

  const formulaRegion: LayoutRegion = {
    id: "p1-r1",
    type: "formula",
    bbox: [0.2, 0.6, 0.8, 0.68],
    readingOrder: 1,
    text: "E = mc^2",
    confidence: 0.88,
  };
  const parsedFormula = parseRegionOnDemand("doc1", 1, formulaRegion);
  assert.equal(parsedFormula.markdown, "$$\nE = mc^2\n$$");

  const codeRegion: LayoutRegion = {
    id: "p1-r2",
    type: "code",
    bbox: [0.1, 0.7, 0.9, 0.85],
    readingOrder: 2,
    text: "def add(a, b):\n  return a + b",
    confidence: 0.9,
  };
  const parsedCode = parseRegionOnDemand("doc1", 1, codeRegion);
  assert.ok(parsedCode.markdown.startsWith("```\ndef add"));
  assert.ok(parsedCode.markdown.endsWith("```"));
});
