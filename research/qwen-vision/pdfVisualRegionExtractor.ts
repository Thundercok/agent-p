/**
 * Isolated Research Proof of Concept — Deterministic-First Scientific Visual Region Extractor.
 *
 * Keeps native PDF text and X/Y coordinate geometry as Stage 1 so Agent-P NEVER sends every page
 * through a heavy vision model. Only genuine visual-only regions (charts, architecture diagrams,
 * methodology flowcharts, scanned/broken tables) are escalated with full provenance metadata.
 *
 * NOT wired into Agent-P's production PDF indexing path.
 */

import { snapQwen35Dimensions } from "./qwenVisionSpec";

export type ScientificVisualKind =
  | "table"
  | "chart"
  | "architecture_diagram"
  | "methodology_flowchart"
  | "math_figure"
  | "scientific_illustration";

export type RegionValidationStatus =
  | "validated_native"
  | "needs_vision_fallback"
  | "low_confidence";

export interface PdfTextSpan {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize?: number;
}

export interface PdfGraphicBox {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Distinguishes embedded raster images from vector drawing clusters (charts/diagrams). */
  source: "raster_image" | "vector_cluster";
  /** Optional raw RGBA pixels if rendered from a canvas crop. */
  imageRgba?: Uint8Array;
  imageWidth?: number;
  imageHeight?: number;
}

export interface ExtractedTableData {
  headers: string[][];
  rows: string[][];
  numericCells: { row: number; col: number; header: string; raw: string; value: number }[];
  hasMathNotation: boolean;
  isBorderless: boolean;
  columnCount: number;
}

export interface ScientificVisualRegion {
  id: string;
  page: number;
  kind: ScientificVisualKind;
  bbox: { x: number; y: number; width: number; height: number };
  caption: string;
  surroundingText: string;
  /** Native deterministic extraction (populated when PDF text geometry already solves the region). */
  nativeTable?: ExtractedTableData;
  nativeText?: string;
  /** True only when deterministic PDF geometry is insufficient and a vision pass is warranted. */
  requiresVisionModel: boolean;
  escalationReason: string;
  confidence: number;
  validationStatus: RegionValidationStatus;
  /** Preserved image reference / crop specification ready for Qwen3.5 (snapped to multiples of 32). */
  cropSpec: {
    renderWidth: number;
    renderHeight: number;
    qwenVisualTokens: number;
    hasOriginalImage: boolean;
  };
}

export interface ScientificPageInput {
  page: number;
  pageWidth: number;
  pageHeight: number;
  spans: PdfTextSpan[];
  graphics: PdfGraphicBox[];
  /** Set true if the page contains horizontal/vertical ruling lines inside table areas. */
  hasTableRules?: boolean;
}

const CAPTION_RE = /^(Table|Tab\.|Figure|Fig\.|Chart|Diagram)\s*(\d+[A-Za-z0-9.]*)\s*[:.—–\-]\s*(.+)$/i;
const MATH_RE = /[=∑∏∫√≈≠≤≥∈∀∃∞±×÷αβγδεθλμσπτφω]|O\([^)]+\)|\^|\b(?:log|exp|min|max)\b/;
const NUMBER_RE = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?(?:\s*[±]\s*\d+(?:\.\d+)?)?$/;

interface GroupedLine {
  y: number;
  xMin: number;
  xMax: number;
  height: number;
  spans: PdfTextSpan[];
  text: string;
}

function groupSpansIntoLines(spans: PdfTextSpan[], yTolerance = 4): GroupedLine[] {
  const nonEmpty = spans.filter((s) => s.str.trim().length > 0);
  if (nonEmpty.length === 0) return [];
  // PDF coordinate convention: higher Y is higher on the page (top-to-bottom = descending Y)
  const sorted = [...nonEmpty].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: GroupedLine[] = [];

  for (const sp of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - sp.y) <= yTolerance) {
      last.spans.push(sp);
      last.xMin = Math.min(last.xMin, sp.x);
      last.xMax = Math.max(last.xMax, sp.x + sp.width);
      last.height = Math.max(last.height, sp.height);
    } else {
      lines.push({
        y: sp.y,
        xMin: sp.x,
        xMax: sp.x + sp.width,
        height: sp.height || 10,
        spans: [sp],
        text: "",
      });
    }
  }

  for (const line of lines) {
    line.spans.sort((a, b) => a.x - b.x);
    line.text = line.spans.map((s) => s.str.trim()).join(" ").replace(/\s+/g, " ").trim();
  }
  return lines;
}

function classifyFigureKind(caption: string, surroundingText: string): ScientificVisualKind {
  const combined = `${caption} ${surroundingText}`.toLowerCase();
  if (/^(?:table|tab\.)\b/i.test(caption)) return "table";
  if (
    /\b(?:chart|plot|curve|bar\s+chart|line\s+graph|scatter|accuracy\s+vs|latency\s+vs|ablation|benchmark|comparison|scaling|loss\s+curve|perplexity|throughput)\b/.test(
      combined
    )
  ) {
    return "chart";
  }
  if (
    /\b(?:architecture|encoder|decoder|transformer|block\s+diagram|system\s+overview|network\s+diagram|attention\s+head|layer\s+layout)\b/.test(
      combined
    )
  ) {
    return "architecture_diagram";
  }
  if (
    /\b(?:flowchart|workflow|pipeline|methodology|stage\s+\d|procedure|decision\s+tree|routing\s+flow|algorithm\s+flow)\b/.test(
      combined
    )
  ) {
    return "methodology_flowchart";
  }
  if (
    /\b(?:geometric|manifold|simplex|convex|graph\s+embedding|function\s+plot|theorem|proof\s+illustration|equation)\b/.test(
      combined
    )
  ) {
    return "math_figure";
  }
  return "scientific_illustration";
}

/**
 * Reconstructs a native scientific table (including borderless & multi-level header tables)
 * purely from PDF X/Y span coordinates.
 */
function reconstructNativeTable(
  tableLines: GroupedLine[],
  hasTableRules: boolean
): ExtractedTableData | null {
  if (tableLines.length < 2) return null;

  // Identify column anchors from data-rich lines (the mode of span count >= 2)
  const multiSpanLines = tableLines.filter((l) => l.spans.length >= 2);
  if (multiSpanLines.length < 2) return null;

  const colCountFreq = new Map<number, number>();
  for (const l of multiSpanLines) {
    colCountFreq.set(l.spans.length, (colCountFreq.get(l.spans.length) || 0) + 1);
  }
  let targetCols = 0;
  let bestFreq = -1;
  for (const [cols, freq] of colCountFreq.entries()) {
    if (freq > bestFreq || (freq === bestFreq && cols > targetCols)) {
      bestFreq = freq;
      targetCols = cols;
    }
  }
  if (targetCols < 2) return null;

  // Build sorted X-center anchors from lines matching `targetCols`
  const anchorSums = new Array<number>(targetCols).fill(0);
  let anchorSamples = 0;
  for (const l of multiSpanLines) {
    if (l.spans.length !== targetCols) continue;
    for (let c = 0; c < targetCols; c++) {
      const sp = l.spans[c];
      anchorSums[c] += sp.x + sp.width * 0.5;
    }
    anchorSamples++;
  }
  const colCenters = anchorSums.map((s) => s / Math.max(1, anchorSamples));

  // Separate header rows (top 1–2 non-numeric rows, including multi-level spanned group headers)
  // from body data rows.
  const isDataRow = (line: GroupedLine): boolean => {
    let numericHits = 0;
    for (const sp of line.spans) {
      if (NUMBER_RE.test(sp.str.trim())) numericHits++;
    }
    return numericHits >= 1 && line.spans.length >= Math.max(2, targetCols - 1);
  };

  let firstDataIdx = tableLines.findIndex(isDataRow);
  if (firstDataIdx <= 0) firstDataIdx = 1;
  const headerLines = tableLines.slice(0, Math.min(firstDataIdx, 3));
  const bodyLines = tableLines.slice(headerLines.length);
  if (bodyLines.length === 0) return null;

  // Map a multi-level or leaf header line onto targetCols by X-span overlap / nearest center
  const mapLineToGrid = (line: GroupedLine, allowGroupSpan: boolean): string[] => {
    const row = new Array<string>(targetCols).fill("");
    if (allowGroupSpan && line.spans.length < targetCols) {
      // Multi-level super-header (e.g. "Accuracy (%)" spanning columns 1..2)
      for (const sp of line.spans) {
        const left = sp.x - 10;
        const right = sp.x + sp.width + 10;
        let matchedAny = false;
        for (let c = 0; c < targetCols; c++) {
          if (colCenters[c] >= left && colCenters[c] <= right) {
            row[c] = row[c] ? `${row[c]} ${sp.str.trim()}` : sp.str.trim();
            matchedAny = true;
          }
        }
        if (!matchedAny) {
          // Nearest center fallback
          const cx = sp.x + sp.width * 0.5;
          let bestC = 0;
          let bestDist = Infinity;
          for (let c = 0; c < targetCols; c++) {
            const d = Math.abs(colCenters[c] - cx);
            if (d < bestDist) {
              bestDist = d;
              bestC = c;
            }
          }
          row[bestC] = row[bestC] ? `${row[bestC]} ${sp.str.trim()}` : sp.str.trim();
        }
      }
      return row;
    }

    for (const sp of line.spans) {
      const cx = sp.x + sp.width * 0.5;
      let bestC = 0;
      let bestDist = Infinity;
      for (let c = 0; c < targetCols; c++) {
        const d = Math.abs(colCenters[c] - cx);
        if (d < bestDist) {
          bestDist = d;
          bestC = c;
        }
      }
      row[bestC] = row[bestC] ? `${row[bestC]} ${sp.str.trim()}` : sp.str.trim();
    }
    return row;
  };

  const headers = headerLines.map((l, idx) =>
    mapLineToGrid(l, idx < headerLines.length - 1 || l.spans.length < targetCols)
  );
  const rows = bodyLines.map((l) => mapLineToGrid(l, false));

  // Build composite multi-level column header names ("Group / Subheader")
  const compositeHeaders = new Array<string>(targetCols).fill("");
  for (let c = 0; c < targetCols; c++) {
    const parts = headers.map((h) => h[c]).filter(Boolean);
    compositeHeaders[c] = parts.join(" / ") || `col_${c + 1}`;
  }

  const numericCells: ExtractedTableData["numericCells"] = [];
  let hasMathNotation = false;

  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < targetCols; c++) {
      const raw = rows[r][c];
      if (MATH_RE.test(raw)) hasMathNotation = true;
      const numMatch = raw.match(/^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/);
      if (numMatch && NUMBER_RE.test(raw)) {
        const value = Number(numMatch[0].replace(/,/g, ""));
        if (Number.isFinite(value)) {
          numericCells.push({
            row: r,
            col: c,
            header: compositeHeaders[c],
            raw,
            value,
          });
        }
      }
    }
  }
  for (const hRow of headers) {
    if (hRow.some((cell) => MATH_RE.test(cell))) hasMathNotation = true;
  }

  return {
    headers,
    rows,
    numericCells,
    hasMathNotation,
    isBorderless: !hasTableRules,
    columnCount: targetCols,
  };
}

/**
 * Stage-1 Deterministic Scientific Visual Region Extractor.
 *
 * Inspects a PDF page's native text geometry and graphic bounding boxes, detects scientific
 * tables and figures, solves native tables deterministically without a vision model, and emits
 * calibrated region specs for any chart/diagram/flowchart/scanned region that genuinely needs VLM.
 */
export function extractScientificVisualRegions(
  input: ScientificPageInput
): ScientificVisualRegion[] {
  const lines = groupSpansIntoLines(input.spans);
  const regions: ScientificVisualRegion[] = [];
  const fullPageText = lines.map((l) => l.text).join("\n");

  const findSurroundingMentions = (label: string): string => {
    const re = new RegExp(`[^.\\n]*\\b${label.replace(/\./g, "\\.")}\\b[^.\\n]*\\.?`, "i");
    const nonCaption = lines.filter((l) => !CAPTION_RE.test(l.text)).map((l) => l.text).join(" ");
    const m = nonCaption.match(re);
    return m ? m[0].trim() : fullPageText.slice(0, 200).trim();
  };

  // 1. Detect captions and pair with either native table geometry or graphic boxes
  const usedGraphics = new Set<number>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const capMatch = line.text.match(CAPTION_RE);
    if (!capMatch) continue;

    const labelKind = capMatch[1];
    const labelNum = capMatch[2];
    const shortRef = `${labelKind} ${labelNum}`;
    const caption = line.text;
    const surroundingText = findSurroundingMentions(shortRef);
    const kind = classifyFigureKind(caption, surroundingText);

    if (kind === "table") {
      // Gather tabular lines immediately below the table caption (within 240pt) until prose resumes
      const candidateLines: GroupedLine[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j];
        if (CAPTION_RE.test(next.text)) break;
        const gap = (candidateLines.length === 0 ? line.y : candidateLines[candidateLines.length - 1].y) - next.y;
        if (gap > 42 && candidateLines.length >= 2) break;
        // Stop when a long single-span prose paragraph appears after table rows
        if (next.spans.length === 1 && next.text.length > 75 && candidateLines.length >= 2) break;
        candidateLines.push(next);
      }

      const nativeTable = reconstructNativeTable(candidateLines, Boolean(input.hasTableRules));
      const boxLines = candidateLines.length > 0 ? [line, ...candidateLines] : [line];
      const xMin = Math.min(...boxLines.map((l) => l.xMin));
      const xMax = Math.max(...boxLines.map((l) => l.xMax));
      const yMin = Math.min(...boxLines.map((l) => l.y));
      const yMax = Math.max(...boxLines.map((l) => l.y + l.height));
      const bbox = {
        x: xMin,
        y: yMin,
        width: Math.max(32, xMax - xMin),
        height: Math.max(32, yMax - yMin),
      };
      const crop = snapQwen35Dimensions(bbox.width * 1.5, bbox.height * 1.5);

      const solvedNatively = Boolean(
        nativeTable && nativeTable.rows.length >= 1 && nativeTable.columnCount >= 2
      );
      const confidence = solvedNatively
        ? nativeTable!.numericCells.length > 0
          ? 0.94
          : 0.86
        : 0.25;

      regions.push({
        id: `p${input.page}-table-${labelNum}`,
        page: input.page,
        kind: "table",
        bbox,
        caption,
        surroundingText,
        nativeTable: nativeTable ?? undefined,
        nativeText: candidateLines.map((l) => l.text).join("\n"),
        requiresVisionModel: !solvedNatively,
        escalationReason: solvedNatively
          ? "Solved deterministically from native PDF X/Y span geometry (0 vision tokens needed)."
          : "No structured PDF text grid found under table caption (likely rasterized/scanned table).",
        confidence,
        validationStatus: solvedNatively ? "validated_native" : "needs_vision_fallback",
        cropSpec: {
          renderWidth: crop.width,
          renderHeight: crop.height,
          qwenVisualTokens: crop.numVisualTokens,
          hasOriginalImage: false,
        },
      });
      continue;
    }

    // Figure / chart / architecture diagram / methodology flowchart: match nearest graphic box above caption
    let bestGIdx = -1;
    let bestDist = Infinity;
    for (let g = 0; g < input.graphics.length; g++) {
      if (usedGraphics.has(g)) continue;
      const box = input.graphics[g];
      // Standard paper layout: graphic sits immediately above caption (box.y >= line.y - 16)
      const dist = Math.abs(box.y - (line.y + line.height));
      if (dist < bestDist) {
        bestDist = dist;
        bestGIdx = g;
      }
    }

    const gBox = bestGIdx >= 0 ? input.graphics[bestGIdx] : null;
    if (bestGIdx >= 0) usedGraphics.add(bestGIdx);

    const bbox = gBox
      ? { x: gBox.x, y: gBox.y, width: gBox.width, height: gBox.height }
      : {
          x: line.xMin,
          y: line.y + line.height,
          width: Math.max(256, line.xMax - line.xMin),
          height: 220,
        };

    // Collect any native PDF text labels drawn INSIDE the figure bbox (axis labels, node names!)
    const interiorLabels = input.spans
      .filter(
        (sp) =>
          sp.str.trim().length > 0 &&
          sp.x >= bbox.x - 6 &&
          sp.x <= bbox.x + bbox.width + 6 &&
          sp.y >= bbox.y - 6 &&
          sp.y <= bbox.y + bbox.height + 6
      )
      .map((sp) => sp.str.trim());

    // Render scientific figure crops at ~1.5x PDF pt (~108–144 DPI) capped to 512x512–672x448
    const crop = snapQwen35Dimensions(
      Math.max(384, bbox.width * 1.4),
      Math.max(256, bbox.height * 1.4),
      65_536,
      301_056 // max ~672x448 => <= 294 visual tokens
    );

    regions.push({
      id: `p${input.page}-${kind}-${labelNum}`,
      page: input.page,
      kind,
      bbox,
      caption,
      surroundingText,
      nativeText: interiorLabels.length > 0 ? interiorLabels.join(" | ") : undefined,
      requiresVisionModel: true,
      escalationReason:
        kind === "chart"
          ? "Visual quantitative encoding (bars/curves/legend colors) cannot be recovered reliably from PDF text spans alone."
          : "Spatial topology (arrows, boxes, containment, visual hierarchy) requires visual perception beyond flat text spans.",
      confidence: interiorLabels.length > 0 ? 0.45 : 0.15,
      validationStatus: "needs_vision_fallback",
      cropSpec: {
        renderWidth: crop.width,
        renderHeight: crop.height,
        qwenVisualTokens: crop.numVisualTokens,
        hasOriginalImage: Boolean(gBox?.imageRgba),
      },
    });
  }

  // 2. Catch uncaptioned raster images (e.g., scanned pages with zero selectable text)
  for (let g = 0; g < input.graphics.length; g++) {
    if (usedGraphics.has(g)) continue;
    const box = input.graphics[g];
    if (box.width * box.height < 12_000) continue; // ignore tiny logos/icons
    const crop = snapQwen35Dimensions(box.width * 1.3, box.height * 1.3, 65_536, 301_056);
    regions.push({
      id: `p${input.page}-uncaptioned-${g + 1}`,
      page: input.page,
      kind: "scientific_illustration",
      bbox: { x: box.x, y: box.y, width: box.width, height: box.height },
      caption: "",
      surroundingText: fullPageText.slice(0, 180).trim(),
      requiresVisionModel: true,
      escalationReason: "Uncaptioned graphic/scanned region with no native text representation.",
      confidence: 0.1,
      validationStatus: "needs_vision_fallback",
      cropSpec: {
        renderWidth: crop.width,
        renderHeight: crop.height,
        qwenVisualTokens: crop.numVisualTokens,
        hasOriginalImage: Boolean(box.imageRgba),
      },
    });
  }

  return regions;
}
