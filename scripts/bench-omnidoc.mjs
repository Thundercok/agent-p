import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { extractIndexedPageFromItems } from "../src/lib/pageExtract.ts";
import {
  denoiseRepeatedHeadersFooters,
  findBestRegionForPhrase,
} from "../src/lib/oxrLayoutEngine.ts";
import {
  clearRegionParseCache,
  parseRegionOnDemand,
} from "../src/lib/agenticRegionParser.ts";

const PAPERS = [
  {
    name: "attention-is-all-you-need.pdf",
    queries: [
      "Scaled Dot-Product Attention",
      "Multi-Head Attention",
      "BLEU",
      "positional encoding",
      "Adam optimizer",
    ],
  },
  {
    name: "deepseek-v3-technical-report.pdf",
    queries: [
      "Multi-head Latent Attention",
      "Auxiliary-Loss-Free Load Balancing",
      "FP8 Mixed Precision",
      "MMLU",
      "Multi-Token Prediction",
    ],
  },
  {
    name: "gemini-1-5-report.pdf",
    queries: [
      "needle in a haystack",
      "Mixture-of-Experts",
      "multimodal",
      "long-context",
      "audio understanding",
    ],
  },
];

function isValidBBox(bbox) {
  return (
    Array.isArray(bbox) &&
    bbox.length === 4 &&
    bbox.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1) &&
    bbox[2] >= bbox[0] &&
    bbox[3] >= bbox[1] &&
    (bbox[2] - bbox[0] > 0 || bbox[3] - bbox[1] > 0)
  );
}

async function benchPaper(entry) {
  const fullPath = resolve("public/samples", entry.name);
  const bytes = new Uint8Array(await readFile(fullPath));
  const pdf = await getDocument({
    data: bytes,
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
  }).promise;

  const t0 = performance.now();
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    pages.push(extractIndexedPageFromItems(p, content.items, vp.height, vp.width));
  }
  const extractMs = performance.now() - t0;

  const layouts = pages.map((p) => p.layout).filter(Boolean);
  const crossPageDenoised = denoiseRepeatedHeadersFooters(layouts);

  // 1. Reading Order Continuity: check inversions inside same-column body regions & valid order sequence
  let totalRegions = 0;
  let validOrderPages = 0;
  let colInversions = 0;
  let bodyRegionPairs = 0;
  let headerFooterRegions = 0;
  let totalTables = 0;
  let totalCells = 0;
  let filledCells = 0;
  const typeCounts = {};
  const sampleFormulaOrCode = [];
  const sampleTable = [];

  for (const page of pages) {
    const layout = page.layout;
    if (layout) {
      let orderOk = true;
      for (let i = 0; i < layout.regions.length; i++) {
        const r = layout.regions[i];
        totalRegions++;
        typeCounts[r.type] = (typeCounts[r.type] || 0) + 1;
        if (r.type === "header_footer") headerFooterRegions++;
        if (r.readingOrder !== i) orderOk = false;
        if (i > 0) {
          const prev = layout.regions[i - 1];
          if (prev.type !== "header_footer" && r.type !== "header_footer") {
            const xOverlap =
              Math.min(prev.bbox[2], r.bbox[2]) - Math.max(prev.bbox[0], r.bbox[0]);
            const minW = Math.max(0.01, Math.min(prev.bbox[2] - prev.bbox[0], r.bbox[2] - r.bbox[0]));
            if (xOverlap / minW > 0.65) {
              bodyRegionPairs++;
              if (r.bbox[1] + 0.015 < prev.bbox[1]) colInversions++;
            }
          }
        }
        if (sampleFormulaOrCode.length < 3 && (r.type === "formula" || r.type === "code")) {
          sampleFormulaOrCode.push({ page: page.page, region: r, layout });
        }
        if (sampleTable.length < 3 && r.type === "table") {
          sampleTable.push({ page: page.page, region: r, tables: page.tables || [], layout });
        }
      }
      if (orderOk) validOrderPages++;
    }

    if (page.tables && page.tables.length > 0) {
      for (const tb of page.tables) {
        totalTables++;
        const cols = Math.max(tb.headers.length, ...tb.rows.map((r) => r.length), 1);
        for (const r of tb.rows) {
          for (let c = 0; c < cols; c++) {
            totalCells++;
            if ((r[c] || "").trim().length > 0) filledCells++;
          }
        }
      }
    }
  }

  // 5. BBox Grounding Coverage + AgenticOCR on-demand deep-parse latency
  let groundedHits = 0;
  let validBboxHits = 0;
  for (const q of entry.queries) {
    const qNorm = q.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
    let best = null;
    for (const p of pages) {
      if (!p.layout) continue;
      const pNorm = p.text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ");
      if (!pNorm.includes(qNorm)) continue;
      const reg = findBestRegionForPhrase(p.layout, q);
      if (reg) {
        best = reg;
        break;
      }
    }
    if (best) {
      groundedHits++;
      if (isValidBBox(best.bbox)) validBboxHits++;
    }
  }

  clearRegionParseCache();
  const deepTargets = [...sampleTable, ...sampleFormulaOrCode];
  const tParse0 = performance.now();
  let mdOk = 0;
  for (const dt of deepTargets) {
    const parsed = parseRegionOnDemand(
      entry.name,
      dt.page,
      dt.region,
      dt.tables || [],
      dt.layout.width,
      dt.layout.height
    );
    if (parsed.markdown && parsed.markdown.trim().length > 0) mdOk++;
  }
  const parseColdMs = deepTargets.length > 0 ? (performance.now() - tParse0) / deepTargets.length : 0;

  const tWarm0 = performance.now();
  for (const dt of deepTargets) {
    parseRegionOnDemand(
      entry.name,
      dt.page,
      dt.region,
      dt.tables || [],
      dt.layout.width,
      dt.layout.height
    );
  }
  const parseWarmMs = deepTargets.length > 0 ? (performance.now() - tWarm0) / deepTargets.length : 0;

  const readingOrderScore =
    bodyRegionPairs > 0 ? (1 - colInversions / bodyRegionPairs) * 100 : 100;
  const cellFillPct = totalCells > 0 ? (filledCells / totalCells) * 100 : 0;
  const groundingPct = entry.queries.length > 0 ? (validBboxHits / entry.queries.length) * 100 : 0;

  console.log(`\n=== ${entry.name} (${pdf.numPages} pp) ===`);
  console.log(
    `Extract+OXR Layout: ${extractMs.toFixed(1)} ms (${(extractMs / pdf.numPages).toFixed(2)} ms/pp)`
  );
  console.log(
    `Regions: ${totalRegions} | Reading-Order Continuity: ${readingOrderScore.toFixed(1)}% (${colInversions}/${bodyRegionPairs} same-col inversions, ${validOrderPages}/${pdf.numPages} monotonic pages)`
  );
  console.log(
    `Header/Footer Denoised: ${headerFooterRegions} regions (${crossPageDenoised} cross-page chrome caught)`
  );
  console.log(
    `Tables: ${totalTables} extracted | Cell-fill fidelity: ${cellFillPct.toFixed(1)}% (${filledCells}/${totalCells})`
  );
  console.log(
    `BBox Grounding: ${validBboxHits}/${entry.queries.length} (${groundingPct.toFixed(0)}%, raw matches ${groundedHits}) | AgenticOCR deep-parse: ${mdOk}/${deepTargets.length} ok, cold ${parseColdMs.toFixed(3)} ms, warm ${parseWarmMs.toFixed(4)} ms`
  );
  const sortedTypes = Object.entries(typeCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}:${v}`)
    .join("  ");
  console.log(`13-Element Breakdown: ${sortedTypes}`);

  await pdf.destroy();
  return {
    name: entry.name,
    pages: pdf.numPages,
    extractMs,
    readingOrderScore,
    colInversions,
    headerFooterRegions,
    crossPageDenoised,
    totalTables,
    cellFillPct,
    formulaCount: typeCounts.formula || 0,
    codeCount: typeCounts.code || 0,
    groundingPct,
  };
}

const results = [];
for (const paper of PAPERS) {
  results.push(await benchPaper(paper));
}
const totalPages = results.reduce((s, r) => s + r.pages, 0);
const totalMs = results.reduce((s, r) => s + r.extractMs, 0);
const totalTables = results.reduce((s, r) => s + r.totalTables, 0);
const totalFormulas = results.reduce((s, r) => s + r.formulaCount, 0);
const totalCode = results.reduce((s, r) => s + r.codeCount, 0);
const avgOrder = results.reduce((s, r) => s + r.readingOrderScore, 0) / results.length;
const avgGround = results.reduce((s, r) => s + r.groundingPct, 0) / results.length;
console.log(`\n=== SUMMARY (${totalPages} pp across ${results.length} real arXiv PDFs) ===`);
console.log(
  `Avg Extraction+Layout: ${(totalMs / totalPages).toFixed(2)} ms/pp (${totalMs.toFixed(1)} ms total)`
);
console.log(
  `Avg Reading-Order Continuity: ${avgOrder.toFixed(1)}% | Tables: ${totalTables} | Formulas: ${totalFormulas} | Code: ${totalCode} | BBox Grounding: ${avgGround.toFixed(0)}%`
);
