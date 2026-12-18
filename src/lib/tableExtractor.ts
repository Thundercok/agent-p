import type { ExtractedPdfTable } from "../types";

export interface RawSpanGeometry {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
}

interface VisualCell {
  text: string;
  x: number;
  endX: number;
  y: number;
  height: number;
  fontSize: number;
}

interface VisualRow {
  y: number;
  height: number;
  minX: number;
  maxX: number;
  cells: VisualCell[];
  fullText: string;
}

const NUMERIC_OR_METRIC_RE =
  /(?:^|[\s(])(?:[+-]?\d+(?:[.,]\d+)?(?:\s*[±+-]\s*\d+(?:[.,]\d+)?)?(?:\s*(?:%|ms|s|kb|mb|gb|tb|hz|khz|mhz|ghz|nm|mm|cm|m|kg|g|k|m|b|x|×|°c|°f|k|ev|mev|gev|db|fps|tok\/s|w|mw|v|mv|a|ma))?|10\s*[ˆ^]?\s*[-+]?\d+|n\/a|—|–|-)(?:$|[\s),;])/i;

const TABLE_CAPTION_RE = /^(?:table|tab\.|bảng|bang)\s*\d+[\.:—–\-\s]/i;

function normalizeSpaces(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function isNumericOrUnitCell(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  if (/^[+-]?\d[\d.,\s±×x^eE/%()\-–—a-zA-Z]{0,18}$/.test(clean) && /\d/.test(clean)) {
    return true;
  }
  return NUMERIC_OR_METRIC_RE.test(clean);
}

/**
 * Groups raw PDF text items into top-to-bottom visual rows and merges horizontally adjacent
 * fragments within the same cell (preserving wide column gaps as distinct cells).
 */
function buildVisualRows(spans: RawSpanGeometry[]): VisualRow[] {
  const valid = spans
    .filter((s) => s.str.trim().length > 0 && Number.isFinite(s.x) && Number.isFinite(s.y))
    .map((s) => ({
      ...s,
      width: Math.max(s.width || 0, s.str.length * Math.max(3, s.fontSize * 0.45)),
      height: Math.max(s.height || 0, s.fontSize || 9),
    }));

  if (valid.length === 0) return [];

  // PDF Y coordinates run bottom-to-top: sort descending by Y, then ascending by X.
  valid.sort((a, b) => b.y - a.y || a.x - b.x);

  const rowBuckets: RawSpanGeometry[][] = [];
  for (const sp of valid) {
    const lastBucket = rowBuckets[rowBuckets.length - 1];
    if (lastBucket) {
      const refY = lastBucket[0].y;
      const tol = Math.max(3.2, Math.min(lastBucket[0].fontSize, sp.fontSize) * 0.45);
      if (Math.abs(sp.y - refY) <= tol) {
        lastBucket.push(sp);
        continue;
      }
    }
    rowBuckets.push([sp]);
  }

  const rows: VisualRow[] = [];
  for (const bucket of rowBuckets) {
    bucket.sort((a, b) => a.x - b.x);
    const cells: VisualCell[] = [];

    for (const sp of bucket) {
      const text = sp.str.trim();
      if (!text) continue;
      const endX = sp.x + sp.width;
      const prev = cells[cells.length - 1];
      // A gap > 1.35x fontSize (minimum 11pt) indicates a distinct column cell, not a word space.
      const colGapThreshold = Math.max(11, Math.max(prev?.fontSize ?? 9, sp.fontSize) * 1.35);
      if (prev && sp.x - prev.endX < colGapThreshold) {
        const needsSpace =
          sp.x - prev.endX > Math.max(1.2, sp.fontSize * 0.14) &&
          !prev.text.endsWith("-") &&
          !/^[,.;:)\]}]/.test(text);
        prev.text = needsSpace ? `${prev.text} ${text}` : `${prev.text}${text}`;
        prev.endX = Math.max(prev.endX, endX);
        prev.height = Math.max(prev.height, sp.height);
        prev.fontSize = Math.max(prev.fontSize, sp.fontSize);
      } else {
        cells.push({
          text,
          x: sp.x,
          endX,
          y: sp.y,
          height: sp.height,
          fontSize: sp.fontSize,
        });
      }
    }

    if (cells.length === 0) continue;
    const minX = cells[0].x;
    const maxX = Math.max(...cells.map((c) => c.endX));
    const maxHeight = Math.max(...cells.map((c) => c.height));
    const avgY = cells.reduce((sum, c) => sum + c.y, 0) / cells.length;
    rows.push({
      y: avgY,
      height: maxHeight,
      minX,
      maxX,
      cells,
      fullText: cells.map((c) => c.text).join(" "),
    });
  }

  return rows;
}

/**
 * Checks whether a single row looks like prose split across a 2-column academic page
 * rather than a table row (two very wide prose chunks with long words and no tabular structure).
 */
function looksLikeTwoColumnProseRow(row: VisualRow): boolean {
  if (row.cells.length !== 2) return false;
  const [c0, c1] = row.cells;
  const w0 = c0.text.split(/\s+/).length;
  const w1 = c1.text.split(/\s+/).length;
  const hasSentencePunct = /[.!?]$/.test(c0.text) || /[.!?]$/.test(c1.text);
  return (
    (c0.text.length >= 34 && c1.text.length >= 34) ||
    (w0 >= 6 && w1 >= 6 && !isNumericOrUnitCell(c1.text)) ||
    (w0 >= 5 && w1 >= 5 && hasSentencePunct && !isNumericOrUnitCell(c0.text) && !isNumericOrUnitCell(c1.text))
  );
}

interface ColumnCluster {
  xMin: number;
  xMax: number;
  center: number;
  count: number;
}

function clusterColumns(rows: VisualRow[]): ColumnCluster[] {
  // Seed column geometry from rows having the full leaf column count so wide spanning
  // multi-level super-headers (e.g. "Latency (ms)" spanning Mean + P99) never merge leaf columns.
  const maxCols = Math.max(...rows.map((r) => r.cells.length));
  const fullRows = rows.filter((r) => r.cells.length === maxCols);
  const seedRows =
    fullRows.length >= 2
      ? fullRows
      : rows.filter((r) => r.cells.length >= Math.max(2, maxCols - 1));
  const allCells = (seedRows.length > 0 ? seedRows : rows).flatMap((r) => r.cells);
  allCells.sort((a, b) => a.x - b.x);

  const clusters: ColumnCluster[] = [];
  for (const cell of allCells) {
    const cellMid = (cell.x + cell.endX) * 0.5;
    let bestIdx = -1;
    let bestDist = Infinity;

    for (let i = 0; i < clusters.length; i++) {
      const cl = clusters[i];
      const overlaps = cell.x <= cl.xMax + 8 && cell.endX >= cl.xMin - 8;
      const dist = Math.min(Math.abs(cell.x - cl.xMin), Math.abs(cellMid - cl.center));
      if ((overlaps || dist <= 22) && dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      const cl = clusters[bestIdx];
      cl.xMin = Math.min(cl.xMin, cell.x);
      cl.xMax = Math.max(cl.xMax, cell.endX);
      cl.center = (cl.center * cl.count + cellMid) / (cl.count + 1);
      cl.count++;
    } else {
      clusters.push({
        xMin: cell.x,
        xMax: cell.endX,
        center: cellMid,
        count: 1,
      });
    }
  }

  clusters.sort((a, b) => a.xMin - b.xMin);
  return clusters;
}

function mapCellToColumns(cell: VisualCell, cols: ColumnCluster[]): number[] {
  const overlapped: number[] = [];
  for (let i = 0; i < cols.length; i++) {
    const col = cols[i];
    const overlap = Math.min(cell.endX, col.xMax) - Math.max(cell.x, col.xMin);
    if (overlap > 2) overlapped.push(i);
  }
  if (overlapped.length > 0) return overlapped;

  const cellMid = (cell.x + cell.endX) * 0.5;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < cols.length; i++) {
    const dist = Math.min(Math.abs(cell.x - cols[i].xMin), Math.abs(cellMid - cols[i].center));
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return [bestIdx];
}

function buildTableFromBand(
  bandRows: VisualRow[],
  allRows: VisualRow[],
  bandStartIdx: number,
  bandEndIdx: number,
  pageNumber: number,
  tableIndex: number
): ExtractedPdfTable | null {
  const cols = clusterColumns(bandRows);
  if (cols.length < 2 || cols.length > 14) return null;

  // Map every row in the band onto the discovered column grid, detecting multi-column spanning headers
  const grid: string[][] = [];
  const rowMeta: Array<{ isSpanningHeader: boolean; numericCount: number; nonEmptyCount: number; y: number; height: number }> = [];

  for (let rIdx = 0; rIdx < bandRows.length; rIdx++) {
    const row = bandRows[rIdx];
    const values = new Array<string>(cols.length).fill("");
    let spansMultiple = false;

    for (const cell of row.cells) {
      const targetCols = mapCellToColumns(cell, cols);
      if (targetCols.length > 1) spansMultiple = true;
      for (const cIdx of targetCols) {
        values[cIdx] = values[cIdx] ? `${values[cIdx]} ${cell.text}` : cell.text;
      }
    }

    const nonEmptyCount = values.filter(Boolean).length;
    const numericCount = values.filter((v) => isNumericOrUnitCell(v)).length;

    // Detect multi-line wrapped cell continuation (sparse row closely following a data row)
    const prevRow = bandRows[rIdx - 1];
    const verticalGap = prevRow ? Math.abs(prevRow.y - row.y) : Infinity;
    const isContinuation =
      rIdx >= 2 &&
      grid.length >= 2 &&
      nonEmptyCount <= Math.max(1, Math.floor(cols.length / 2)) &&
      numericCount === 0 &&
      verticalGap <= Math.max(15, row.height * 1.45) &&
      !spansMultiple;

    if (isContinuation) {
      const prevValues = grid[grid.length - 1];
      for (let c = 0; c < cols.length; c++) {
        if (values[c]) {
          prevValues[c] = prevValues[c] ? `${prevValues[c]} ${values[c]}` : values[c];
        }
      }
      continue;
    }

    grid.push(values.map(normalizeSpaces));
    rowMeta.push({
      isSpanningHeader: spansMultiple,
      numericCount,
      nonEmptyCount,
      y: row.y,
      height: row.height,
    });
  }

  if (grid.length < 3) return null;

  // Identify multi-level header rows (top 1 or 2 rows with zero numeric values or spanning group labels)
  let headerRowCount = 1;
  if (
    grid.length >= 4 &&
    rowMeta[0].numericCount === 0 &&
    rowMeta[1].numericCount === 0 &&
    (rowMeta[0].isSpanningHeader || rowMeta[0].nonEmptyCount < cols.length)
  ) {
    headerRowCount = 2;
  }

  const headers: string[] = [];
  for (let c = 0; c < cols.length; c++) {
    const parts: string[] = [];
    for (let h = 0; h < headerRowCount; h++) {
      const val = grid[h][c];
      if (val && !parts.includes(val)) parts.push(val);
    }
    headers.push(parts.join(" / ") || `Col ${c + 1}`);
  }

  const dataRows = grid.slice(headerRowCount).filter((r) => r.some((cell) => cell.length > 0));
  if (dataRows.length < 2) return null;

  const totalCells = dataRows.length * cols.length;
  const filledCells = dataRows.reduce((acc, r) => acc + r.filter(Boolean).length, 0);
  const numericCellCount = dataRows.reduce(
    (acc, r) => acc + r.filter((c) => isNumericOrUnitCell(c)).length,
    0
  );
  const avgCellLen =
    filledCells > 0
      ? dataRows.reduce((acc, r) => acc + r.reduce((s, c) => s + c.length, 0), 0) / filledCells
      : 0;

  // Locate nearest Table caption directly above (within 3 rows) or below (within 2 rows)
  let caption: string | undefined;
  for (let i = bandStartIdx - 1; i >= Math.max(0, bandStartIdx - 3); i--) {
    const txt = normalizeSpaces(allRows[i].fullText);
    if (TABLE_CAPTION_RE.test(txt)) {
      caption = txt.slice(0, 220);
      break;
    }
  }
  if (!caption) {
    for (let i = bandEndIdx + 1; i <= Math.min(allRows.length - 1, bandEndIdx + 2); i++) {
      const txt = normalizeSpaces(allRows[i].fullText);
      if (TABLE_CAPTION_RE.test(txt)) {
        caption = txt.slice(0, 220);
        break;
      }
    }
  }

  // Guard against false positives (2-column prose, bullet lists, or aligned multi-line math derivations)
  const fillRatio = filledCells / Math.max(1, totalCells);
  const numericRatio = numericCellCount / Math.max(1, filledCells);
  const isCompactTabular = avgCellLen <= 36;

  if (!caption) {
    if (cols.length === 2 && numericRatio < 0.2 && avgCellLen > 24) return null;
    if (fillRatio < 0.55 || (!isCompactTabular && numericRatio < 0.25)) return null;

    // Filter out aligned math equations, derivations, and right-aligned equation numbers like "(3.12)"
    // while keeping ± error bars and × scientific notation intact in real data tables.
    const MATH_DERIVATION_RE =
      /[=≤≥≠≈≡∑∫∂∇∈∉⊂⊆∪∩→⇒⇔‖∀∃∞√α-ωΑ-Ω]|\b(?:arg\s*min|arg\s*max|s\.t\.|lim|iff|inf|sup)\b/i;
    const EQ_TAG_RE = /^\(\d+(?:\.\d+)*[a-z]?\)$/;

    const allNonEmpty = grid.flat().filter(Boolean);
    if (allNonEmpty.length > 0) {
      let mathCells = 0;
      let tinyMathTokens = 0;
      for (const cell of allNonEmpty) {
        if (MATH_DERIVATION_RE.test(cell)) mathCells++;
        if (cell.length <= 3 && !/^\d+$/.test(cell) && /[a-zA-Z=+\-<>()[\]{}|]/.test(cell)) {
          tinyMathTokens++;
        }
      }
      const mathRatio = mathCells / allNonEmpty.length;
      if (mathRatio >= 0.28) return null;

      const rightColCells = grid.map((r) => r[r.length - 1]).filter(Boolean);
      const eqTagCount = rightColCells.filter((c) => EQ_TAG_RE.test(c)).length;
      if (eqTagCount >= 2 && eqTagCount / Math.max(1, rightColCells.length) >= 0.4) {
        return null;
      }

      if (
        cols.length <= 3 &&
        headers.some((h) => /[=≤≥∑∫∂∇→]/.test(h)) &&
        mathCells >= 2
      ) {
        return null;
      }

      // Reject pure single-symbol matrix/derivation layouts (e.g. rows of `x`, `y`, `A`, `+`, `=`)
      if (tinyMathTokens / allNonEmpty.length >= 0.48 && numericRatio < 0.35) {
        return null;
      }
    }
  }

  const minX = Math.min(...bandRows.map((r) => r.minX));
  const maxX = Math.max(...bandRows.map((r) => r.maxX));
  const minY = Math.min(...bandRows.map((r) => r.y));
  const maxY = Math.max(...bandRows.map((r) => r.y + r.height));

  // Capture brief surrounding context sentence (1–2 non-caption lines adjacent to table)
  const contextLines: string[] = [];
  for (let i = Math.max(0, bandStartIdx - 4); i < bandStartIdx; i++) {
    const t = normalizeSpaces(allRows[i].fullText);
    if (t.length >= 24 && t !== caption) contextLines.push(t);
  }
  const surroundingText = contextLines.slice(-2).join(" ").slice(0, 280) || undefined;

  let confidence = 0.58;
  if (caption) confidence += 0.2;
  if (numericRatio >= 0.25) confidence += 0.12;
  if (fillRatio >= 0.78) confidence += 0.08;
  if (cols.length >= 3) confidence += 0.06;
  confidence = Math.min(0.98, Math.round(confidence * 100) / 100);

  return {
    id: `p${pageNumber}-t${tableIndex + 1}`,
    page: pageNumber,
    caption,
    headers,
    rows: dataRows,
    bbox: {
      x: Math.round(minX),
      y: Math.round(minY),
      width: Math.round(Math.max(1, maxX - minX)),
      height: Math.round(Math.max(1, maxY - minY)),
    },
    confidence,
    numericCellCount,
    surroundingText,
  };
}

/**
 * Deterministically reconstructs structured tables from native PDF text-span geometry.
 * Handles borderless academic tables, multi-level column headers, wrapped cells,
 * and scientific units/notation in <2 ms per page with zero OCR or model downloads.
 */
export function extractTablesFromSpans(
  spans: RawSpanGeometry[],
  pageNumber: number
): ExtractedPdfTable[] {
  const rows = buildVisualRows(spans);
  if (rows.length < 3) return [];

  const tables: ExtractedPdfTable[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i];
    const isTableCandidate = row.cells.length >= 2 && !looksLikeTwoColumnProseRow(row);
    if (!isTableCandidate) {
      i++;
      continue;
    }

    // Grow contiguous tabular band while rows stay vertically close and tabular
    let end = i;
    while (end + 1 < rows.length) {
      const curr = rows[end];
      const next = rows[end + 1];
      const gap = Math.abs(curr.y - next.y);
      const maxAllowedGap = Math.max(26, curr.height * 2.75);
      if (gap > maxAllowedGap) break;
      if (TABLE_CAPTION_RE.test(normalizeSpaces(next.fullText))) break;
      if (looksLikeTwoColumnProseRow(next)) break;

      // Allow a 1-cell wrapped continuation row inside the table if tightly spaced
      const isTightContinuation =
        next.cells.length === 1 &&
        next.cells[0].text.length <= 42 &&
        gap <= Math.max(15, curr.height * 1.45);
      if (next.cells.length >= 2 || isTightContinuation) {
        end++;
      } else {
        break;
      }
    }

    const band = rows.slice(i, end + 1);
    const multiColCount = band.filter((r) => r.cells.length >= 2).length;
    if (band.length >= 3 && multiColCount >= 3) {
      const extracted = buildTableFromBand(band, rows, i, end, pageNumber, tables.length);
      if (extracted) {
        tables.push(extracted);
      }
    }

    i = end + 1;
  }

  return tables.slice(0, 6);
}

/**
 * Formats an extracted native PDF table as a clean compact pipe-delimited Markdown table
 * for prompt packing, clipboard copying, or note saving.
 */
export function formatTableAsMarkdown(table: ExtractedPdfTable, maxRows = 12): string {
  const lines: string[] = [];
  if (table.caption) lines.push(table.caption);
  const safeCell = (s: string) => s.replace(/\|/g, "/").replace(/\s+/g, " ").trim();
  lines.push(`| ${table.headers.map(safeCell).join(" | ")} |`);
  lines.push(`| ${table.headers.map(() => "---").join(" | ")} |`);
  const shown = table.rows.slice(0, maxRows);
  for (const row of shown) {
    const padded = table.headers.map((_, idx) => safeCell(row[idx] ?? ""));
    lines.push(`| ${padded.join(" | ")} |`);
  }
  if (table.rows.length > maxRows) {
    lines.push(`… (+${table.rows.length - maxRows} more rows)`);
  }
  return lines.join("\n");
}
