import type { RawSpanGeometry } from "./tableExtractor";

export interface RawTextItem {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
  fontName?: string;
  width?: number;
}

export interface ReconstructedLine {
  text: string;
  fontSize: number;
  y: number;
}

interface PositionedSpan {
  str: string;
  x: number;
  endX: number;
  y: number;
  fontSize: number;
}

function joinSpansIntoLine(spans: PositionedSpan[]): ReconstructedLine | null {
  if (spans.length === 0) return null;
  const ordered = spans.length > 1 ? [...spans].sort((a, b) => a.x - b.x) : spans;
  let text = "";
  let maxFont = 0;
  let prevEndX: number | null = null;
  let ySum = 0;
  for (let i = 0; i < ordered.length; i++) {
    const sp = ordered[i];
    const touchesPrevious =
      prevEndX !== null && Math.abs(sp.x - prevEndX) <= Math.max(0.6, sp.fontSize * 0.14);
    if (
      text &&
      sp.str &&
      !text.endsWith(" ") &&
      !sp.str.startsWith(" ") &&
      !touchesPrevious
    ) {
      text += " " + sp.str;
    } else {
      text += sp.str;
    }
    if (sp.endX > sp.x) prevEndX = sp.endX;
    if (sp.fontSize > maxFont && sp.str.trim()) maxFont = sp.fontSize;
    ySum += sp.y;
  }
  const clean = text.replace(/[ \t]{2,}/g, " ").trim();
  if (!clean) return null;
  return {
    text: clean,
    fontSize: maxFont || 10,
    y: Math.round(ySum / ordered.length),
  };
}

/**
 * Reconstructs reading-order lines from pdf.js text items, automatically detecting
 * two-column academic layouts via central gutter consistency and de-interleaving left
 * column before right column inside each two-column vertical region (while keeping
 * full-width titles, abstracts, wide tables, and footnotes intact).
 */
export function reconstructLinesWithColumnOrder(items: RawTextItem[]): {
  lines: ReconstructedLine[];
  rawSpans: RawSpanGeometry[];
  fontSizes: number[];
  isTwoColumn: boolean;
  /** Rotated text that a two-column page leaves out of `lines`; empty otherwise. For export only. */
  rotatedLines: string[];
} {
  const linearLines: ReconstructedLine[] = [];
  const fontSizes: number[] = [];
  const rawSpans: RawSpanGeometry[] = [];
  const positionedSpans: PositionedSpan[] = [];
  const rotatedLines: string[] = [];
  let rotatedText = "";
  const flushRotated = () => {
    const clean = rotatedText.replace(/\s+/g, " ").trim();
    if (clean) rotatedLines.push(clean);
    rotatedText = "";
  };

  let currentText = "";
  let currentY: number | null = null;
  let currentMaxFont = 0;
  let prevEndX: number | null = null;

  const flushLine = () => {
    const clean = currentText.replace(/[ \t]{2,}/g, " ").trim();
    if (clean) {
      linearLines.push({
        text: clean,
        fontSize: currentMaxFont || 10,
        y: currentY ?? 0,
      });
    }
    currentText = "";
    currentMaxFont = 0;
  };

  for (const item of items) {
    if (typeof item.str !== "string") continue;
    const tr = Array.isArray(item.transform) ? item.transform : null;
    const fontSize = tr ? Math.hypot(tr[0] || 0, tr[1] || 0) || Math.abs(tr[3] || 0) : 10;
    const y = tr ? Math.round(tr[5] || 0) : null;

    if (item.str.trim().length > 0 && fontSize > 3) {
      fontSizes.push(Math.round(fontSize * 10) / 10);
    }

    if (currentY !== null && y !== null && Math.abs(y - currentY) > 4) {
      flushLine();
      prevEndX = null;
    }

    const horizontal = tr !== null && Math.abs(tr[1] || 0) < 1e-6 && Math.abs(tr[2] || 0) < 1e-6;
    if (tr !== null && !horizontal) {
      rotatedText += item.str;
      if (item.hasEOL) flushRotated();
    }
    const x = horizontal ? tr![4] || 0 : null;
    const width = typeof item.width === "number" && item.width > 0 ? item.width : 0;
    if (horizontal && x !== null && y !== null && item.str.trim().length > 0) {
      const exactY = tr![5] || y;
      rawSpans.push({
        str: item.str,
        x,
        y: exactY,
        width,
        height: fontSize,
        fontSize,
      });
      const estWidth = width > 0 ? width : Math.max(fontSize * 0.45 * item.str.length, 2);
      positionedSpans.push({
        str: item.str,
        x,
        endX: x + estWidth,
        y: exactY,
        fontSize,
      });
    }

    const touchesPrevious =
      x !== null && prevEndX !== null && Math.abs(x - prevEndX) <= Math.max(0.5, fontSize * 0.12);

    if (
      currentText &&
      item.str &&
      !currentText.endsWith(" ") &&
      !item.str.startsWith(" ") &&
      !touchesPrevious
    ) {
      currentText += " " + item.str;
    } else {
      currentText += item.str;
    }
    prevEndX = x !== null && width > 0 ? x + width : null;
    if (fontSize > currentMaxFont && item.str.trim()) {
      currentMaxFont = fontSize;
    }

    if (item.hasEOL) {
      flushLine();
      prevEndX = null;
      currentY = null;
    } else if (y !== null) {
      currentY = y;
    }
  }
  flushLine();
  flushRotated();

  if (positionedSpans.length < 14) {
    return { lines: linearLines, rawSpans, fontSizes, isTwoColumn: false, rotatedLines: [] };
  }

  let medianFont = 10;
  if (fontSizes.length > 0) {
    const sorted = [...fontSizes].sort((a, b) => a - b);
    medianFont = sorted[Math.floor(sorted.length / 2)] || 10;
  }

  // Group horizontal spans into Y-bands (descending Y = top-to-bottom in PDF space)
  const ySorted = [...positionedSpans].sort((a, b) => b.y - a.y || a.x - b.x);
  interface YBand {
    y: number;
    spans: PositionedSpan[];
    minX: number;
    maxX: number;
  }
  const bands: YBand[] = [];
  for (let i = 0; i < ySorted.length; i++) {
    const sp = ySorted[i];
    const last = bands[bands.length - 1];
    if (last && Math.abs(last.y - sp.y) <= Math.max(3.5, medianFont * 0.42)) {
      last.spans.push(sp);
      if (sp.x < last.minX) last.minX = sp.x;
      if (sp.endX > last.maxX) last.maxX = sp.endX;
    } else {
      bands.push({ y: sp.y, spans: [sp], minX: sp.x, maxX: sp.endX });
    }
  }

  // Robust page horizontal span (8th to 92nd percentile so marginalia don't skew center)
  const allMinX = bands.map((b) => b.minX).sort((a, b) => a - b);
  const allMaxX = bands.map((b) => b.maxX).sort((a, b) => a - b);
  const pageLeft = allMinX[Math.floor(allMinX.length * 0.08)] ?? 0;
  const pageRight = allMaxX[Math.floor(allMaxX.length * 0.92)] ?? 0;
  const pageWidth = pageRight - pageLeft;
  if (pageWidth < 260) {
    return { lines: linearLines, rawSpans, fontSizes, isTwoColumn: false, rotatedLines: [] };
  }

  const centerLow = pageLeft + pageWidth * 0.36;
  const centerHigh = pageLeft + pageWidth * 0.64;
  const minGutter = Math.max(10, medianFont * 1.25);

  // Vote on a consistent central gutter X coordinate across wide Y-bands
  const gutterVotes = new Map<number, number>();
  let wideBandCount = 0;
  const bandBestGap: Array<{ mid: number; gap: number; leftChars: number; rightChars: number } | null> =
    new Array(bands.length).fill(null);

  for (let bIdx = 0; bIdx < bands.length; bIdx++) {
    const band = bands[bIdx];
    const widthFrac = (band.maxX - band.minX) / pageWidth;
    if (widthFrac < 0.55) continue;
    wideBandCount++;

    const xs = [...band.spans].sort((a, b) => a.x - b.x);
    let bestGap = 0;
    let bestMid = 0;
    let bestSplitIdx = -1;
    let largeGapCount = 0;

    for (let i = 0; i + 1 < xs.length; i++) {
      const gap = xs[i + 1].x - xs[i].endX;
      if (gap >= minGutter) {
        largeGapCount++;
        const mid = (xs[i].endX + xs[i + 1].x) * 0.5;
        if (mid >= centerLow && mid <= centerHigh && gap > bestGap) {
          bestGap = gap;
          bestMid = mid;
          bestSplitIdx = i;
        }
      }
    }

    // Reject multi-column tables (3+ large horizontal gaps on the same row)
    if (bestSplitIdx >= 0 && largeGapCount <= 2) {
      let leftChars = 0;
      let rightChars = 0;
      for (let i = 0; i <= bestSplitIdx; i++) leftChars += xs[i].str.trim().length;
      for (let i = bestSplitIdx + 1; i < xs.length; i++) rightChars += xs[i].str.trim().length;
      if (leftChars >= 8 && rightChars >= 8) {
        bandBestGap[bIdx] = { mid: bestMid, gap: bestGap, leftChars, rightChars };
        const bucket = Math.round(bestMid / 6) * 6;
        gutterVotes.set(bucket, (gutterVotes.get(bucket) ?? 0) + 1);
      }
    }
  }

  let winningBucket = 0;
  let winningCount = 0;
  gutterVotes.forEach((cnt, bucket) => {
    const neighborhood =
      cnt + (gutterVotes.get(bucket - 6) ?? 0) + (gutterVotes.get(bucket + 6) ?? 0);
    if (neighborhood > winningCount) {
      winningCount = neighborhood;
      winningBucket = bucket;
    }
  });

  // Require >= 6 wide lines AND >= 38% of wide lines sharing the same central gutter
  const isTwoColumn =
    winningCount >= 6 && wideBandCount >= 7 && winningCount / wideBandCount >= 0.38;
  if (!isTwoColumn) {
    return { lines: linearLines, rawSpans, fontSizes, isTwoColumn: false, rotatedLines: [] };
  }

  // Refine exact gutter X as median of contributing split midpoints
  const agreeingMids: number[] = [];
  for (let i = 0; i < bandBestGap.length; i++) {
    const g = bandBestGap[i];
    if (g && Math.abs(g.mid - winningBucket) <= 14) {
      agreeingMids.push(g.mid);
    }
  }
  agreeingMids.sort((a, b) => a - b);
  const gutterX = agreeingMids[Math.floor(agreeingMids.length / 2)] ?? winningBucket;

  // Partition bands into contiguous vertical regions: full-width (title/abstract/wide-table)
  // vs two-column body regions (left column top-to-bottom, then right column top-to-bottom).
  const deinterleaved: ReconstructedLine[] = [];
  let leftCol: ReconstructedLine[] = [];
  let rightCol: ReconstructedLine[] = [];

  const flushTwoColRegion = () => {
    if (leftCol.length > 0) {
      deinterleaved.push(...leftCol);
      leftCol = [];
    }
    if (rightCol.length > 0) {
      deinterleaved.push(...rightCol);
      rightCol = [];
    }
  };

  for (let bIdx = 0; bIdx < bands.length; bIdx++) {
    const band = bands[bIdx];
    const xs = [...band.spans].sort((a, b) => a.x - b.x);
    const spansCrossGutter = xs.some((sp) => sp.x < gutterX - 8 && sp.endX > gutterX + 8);
    const leftSpans: PositionedSpan[] = [];
    const rightSpans: PositionedSpan[] = [];

    if (!spansCrossGutter) {
      for (const sp of xs) {
        const spMid = (sp.x + sp.endX) * 0.5;
        if (spMid < gutterX) leftSpans.push(sp);
        else rightSpans.push(sp);
      }
    }

    const leftMaxEnd = leftSpans.length > 0 ? Math.max(...leftSpans.map((s) => s.endX)) : 0;
    const rightMinStart = rightSpans.length > 0 ? Math.min(...rightSpans.map((s) => s.x)) : Infinity;
    const hasCleanGutterSplit =
      !spansCrossGutter &&
      (leftSpans.length === 0 ||
        rightSpans.length === 0 ||
        rightMinStart - leftMaxEnd >= Math.max(8, minGutter * 0.75));

    if (!hasCleanGutterSplit) {
      // Genuine full-width line (title, author block, abstract, wide figure/table caption)
      flushTwoColRegion();
      const fullLine = joinSpansIntoLine(xs);
      if (fullLine) deinterleaved.push(fullLine);
      continue;
    }

    // Single-side or cleanly split two-column band
    if (leftSpans.length > 0) {
      const lLine = joinSpansIntoLine(leftSpans);
      if (lLine) leftCol.push(lLine);
    }
    if (rightSpans.length > 0) {
      const rLine = joinSpansIntoLine(rightSpans);
      if (rLine) rightCol.push(rLine);
    }
  }
  flushTwoColRegion();

  return {
    lines: deinterleaved.length > 0 ? deinterleaved : linearLines,
    rawSpans,
    fontSizes,
    isTwoColumn: true,
    rotatedLines,
  };
}
