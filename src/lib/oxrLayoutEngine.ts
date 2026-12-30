import type {
  ExtractedPdfTable,
  LayoutElementType,
  LayoutRegion,
  NormalizedBBox,
  PageLayoutSnapshot,
} from "../types";
import type { RawTextItem } from "./pdfColumnLayout";
import { foldIndexTerm } from "./searchIndexCache";

/**
 * OXR-Inspired Decoupled Layout Engine & XY-Cut++ Reading-Order Recovery (100% Local, Zero-Download).
 *
 * Implements three core techniques from modern document parsing research:
 *  1. Hierarchical Masking & Adaptive XY-Cut++ (pre-masking running headers/footers and full-width
 *     spanning elements, recursively slicing 1/2/3-column & asymmetric sidebar regions using an
 *     adaptive whitespace projection ratio, then re-injecting spanning blocks in reading flow).
 *  2. 13-Element Region Classification producing compact normalized JSON `[x0, y0, x1, y1]` bboxes
 *     and `readingOrder` independent of zoom or DPR.
 *  3. Cross-Page Running Header/Footer Denoising (`denoiseRepeatedHeadersFooters`) so repeated
 *     page chrome never pollutes searchable body text or snippets.
 */

interface SpanBox {
  str: string;
  x0: number;
  y0: number; // top-down coordinate
  x1: number;
  y1: number;
  fontSize: number;
  fontName: string;
}

interface LineBox {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  fontSize: number;
  isMonospace: boolean;
  spans: SpanBox[];
  maskedRole?: "header_footer" | "spanning";
}

const CAPTION_RE = /^(?:table|tab\.|figure|fig\.|algorithm|listing|bang|hinh)\s*\d+[\.:—–\-\s]/i;
const NUMBERED_HEADING_RE = /^\d+(?:\.\d+){0,3}\.?\s+\p{Lu}/u;
const STANDALONE_HEADING_RE =
  /^(?:abstract|introduction|background|related work|methodology|methods?|architecture|experiments?|results?|evaluation|discussion|limitations?|future work|conclusions?|acknowledg?ments?|references|bibliography|appendix|summary|ket luan|tong ket|mo dau|gioi thieu|phuong phap|ket qua|tai lieu tham khao|phu luc)\b/i;
const LIST_ITEM_RE = /^(?:[•●▪◦‣\-–—*]|\d{1,2}[.)]|[a-zA-Z][.)]|\([a-zA-Z0-9]{1,2}\))\s+/;
const REF_ENTRY_RE = /^\[\d{1,4}\]\s+[A-ZÀ-Ỹ]/;
const FOOTNOTE_RE = /^(?:[*†‡§¶]|[1-9]\s+[A-Z]|https?:\/\/|Equal\s+contribution|Work\s+done|Corresponding\s+author|Preprint\.)/i;
const PAGE_NUM_ONLY_RE = /^(?:page\s*)?\d{1,4}(?:\s*(?:\/|of)\s*\d{1,4})?$|^[ivxlcdm]{1,6}$/i;
const MATH_OP_RE = /[=∑∏∫√≈≠≤≥∈∀∃∞∂∇αβγδεθλμσπτφω×·÷±→←↔⇒⇔]/g;
const EQ_TAG_RE = /\(\d{1,3}[a-z]?\)\s*$/;
const CODE_KW_RE =
  /\b(?:def |class |return |import |from |function |const |let |var |for\s*\(|while\s*\(|if\s*\(|else\s*[:{]|print\(|torch\.|nn\.|np\.|self\.|BEGIN|END|ALGORITHM|PROCEDURE|INPUT:|OUTPUT:)\b/;
const CHEM_RE = /(?:->|→|⇌|⟶|\b(?:H2O|CO2|NaCl|CH4|O2|N2|H2SO4|NH3|CaCO3|pH|mol\/L|SMILES)\b)/;
const MONO_FONT_RE = /(?:mono|courier|consolas|cmtt|txtt|lmtt|inconsolata|menlo|code|fira)/i;

function round3(n: number): number {
  return Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;
}

function normBBox(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  pageW: number,
  pageH: number
): NormalizedBBox {
  const w = Math.max(1, pageW);
  const h = Math.max(1, pageH);
  return [round3(x0 / w), round3(y0 / h), round3(x1 / w), round3(y1 / h)];
}

function unionBBox(a: NormalizedBBox, b: NormalizedBBox): NormalizedBBox {
  return [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[2], b[2]),
    Math.max(a[3], b[3]),
  ];
}

function normalizeMarginKey(text: string): string {
  return foldIndexTerm(text)
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

function buildSpans(
  items: RawTextItem[],
  explicitW?: number,
  explicitH?: number
): { spans: SpanBox[]; pageW: number; pageH: number } {
  const raw: SpanBox[] = [];
  let maxX = 0;
  let maxY = 0;
  let minY = Infinity;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (typeof it.str !== "string" || !it.str.trim()) continue;
    const tr = Array.isArray(it.transform) ? it.transform : null;
    if (!tr) continue;
    // Skip strongly rotated text for layout box geometry
    if (Math.abs(tr[1] || 0) > 1e-4 || Math.abs(tr[2] || 0) > 1e-4) continue;
    const fontSize = Math.hypot(tr[0] || 0, tr[1] || 0) || Math.abs(tr[3] || 0) || 10;
    const x0 = tr[4] || 0;
    const baselineY = tr[5] || 0;
    const w = typeof it.width === "number" && it.width > 0 ? it.width : Math.max(fontSize * 0.45 * it.str.length, 2);
    const x1 = x0 + w;
    if (x1 > maxX) maxX = x1;
    if (baselineY + fontSize > maxY) maxY = baselineY + fontSize;
    if (baselineY < minY) minY = baselineY;
    raw.push({
      str: it.str,
      x0,
      y0: baselineY, // temporarily PDF bottom-up; flip right below
      x1,
      y1: baselineY + fontSize,
      fontSize,
      fontName: typeof it.fontName === "string" ? it.fontName : "",
    });
  }

  const pageW = explicitW && explicitW > 10 ? explicitW : Math.max(595, maxX + 24);
  const pageH = explicitH && explicitH > 10 ? explicitH : Math.max(792, maxY + 24);

  // Convert PDF bottom-up baseline coords to top-down [y0, y1]
  const spans = new Array<SpanBox>(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i];
    const top = Math.max(0, pageH - s.y0 - s.fontSize * 0.85);
    const bottom = Math.min(pageH, Math.max(top + Math.max(2, s.fontSize), pageH - s.y0 + s.fontSize * 0.15));
    spans[i] = { ...s, y0: top, y1: bottom };
  }
  return { spans, pageW, pageH };
}

function joinSpanTexts(spans: SpanBox[]): string {
  const ordered = spans.length > 1 ? [...spans].sort((a, b) => a.x0 - b.x0) : spans;
  let text = "";
  let prevX1: number | null = null;
  for (let i = 0; i < ordered.length; i++) {
    const s = ordered[i];
    const touches = prevX1 !== null && Math.abs(s.x0 - prevX1) <= Math.max(0.8, s.fontSize * 0.16);
    if (text && !text.endsWith(" ") && !s.str.startsWith(" ") && !touches) {
      text += " " + s.str;
    } else {
      text += s.str;
    }
    if (s.x1 > (prevX1 ?? -Infinity)) prevX1 = s.x1;
  }
  return text.replace(/[ \t]{2,}/g, " ").trim();
}

/**
 * Groups spans into horizontal line segments, automatically splitting two-column / three-column
 * lines across large horizontal whitespace gutters so columns never merge into one line!
 */
function buildLineBoxes(spans: SpanBox[], pageW: number): LineBox[] {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const rows: SpanBox[][] = [];

  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i];
    const cy = (s.y0 + s.y1) * 0.5;
    let placed = false;
    // Check last few rows to tolerate slight superscript/subscript baseline shifts
    for (let r = rows.length - 1; r >= Math.max(0, rows.length - 3); r--) {
      const ref = rows[r][0];
      const refCy = (ref.y0 + ref.y1) * 0.5;
      const tol = Math.max(3.5, Math.min(ref.fontSize, s.fontSize) * 0.52);
      if (Math.abs(cy - refCy) <= tol) {
        rows[r].push(s);
        placed = true;
        break;
      }
    }
    if (!placed) rows.push([s]);
  }

  const lines: LineBox[] = [];
  const gutterSplitThreshold = Math.max(18, pageW * 0.032);

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r].sort((a, b) => a.x0 - b.x0);
    let seg: SpanBox[] = [row[0]];
    const flushSeg = (arr: SpanBox[]) => {
      const text = joinSpanTexts(arr);
      if (!text) return;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      let maxFont = 0;
      let monoCount = 0;
      for (let k = 0; k < arr.length; k++) {
        const sp = arr[k];
        if (sp.x0 < x0) x0 = sp.x0;
        if (sp.y0 < y0) y0 = sp.y0;
        if (sp.x1 > x1) x1 = sp.x1;
        if (sp.y1 > y1) y1 = sp.y1;
        if (sp.fontSize > maxFont) maxFont = sp.fontSize;
        if (sp.fontName && MONO_FONT_RE.test(sp.fontName)) monoCount++;
      }
      lines.push({
        text,
        x0,
        y0,
        x1,
        y1,
        fontSize: maxFont || 10,
        isMonospace: monoCount > 0 && monoCount >= arr.length * 0.6,
        spans: arr,
      });
    };

    for (let i = 1; i < row.length; i++) {
      const prev = seg[seg.length - 1];
      const cur = row[i];
      const gap = cur.x0 - prev.x1;
      const isTableLikeSpacing = gap > Math.max(10, cur.fontSize * 1.3);
      // Split across wide horizontal gutters (column breaks) unless line spans tightly
      if (gap > gutterSplitThreshold || (isTableLikeSpacing && arrSpanWidth(seg) > pageW * 0.14 && cur.x0 > pageW * 0.46 && prev.x1 < pageW * 0.54)) {
        flushSeg(seg);
        seg = [cur];
      } else {
        seg.push(cur);
      }
    }
    flushSeg(seg);
  }
  return lines;
}

function arrSpanWidth(arr: SpanBox[]): number {
  return arr[arr.length - 1].x1 - arr[0].x0;
}

/**
 * Finds the widest clean vertical whitespace valley (gutter) dividing `lines` into >=2 columns.
 * Returns split X coordinate in page units, or `null` if region behaves as single-column.
 */
function findBestVerticalCut(lines: LineBox[], minX: number, maxX: number): number | null {
  const spanW = maxX - minX;
  if (spanW < 180 || lines.length < 6) return null;

  const bins = 80;
  const occ = new Uint16Array(bins);
  const invW = bins / spanW;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const b0 = Math.max(0, Math.floor((l.x0 - minX) * invW));
    const b1 = Math.min(bins - 1, Math.ceil((l.x1 - minX) * invW));
    for (let b = b0; b <= b1; b++) occ[b]++;
  }

  // Only inspect interior valleys (20%..80% of region width)
  const startBin = Math.floor(bins * 0.2);
  const endBin = Math.ceil(bins * 0.8);
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;

  for (let b = startBin; b <= endBin; b++) {
    if (occ[b] <= 0) {
      if (curStart === -1) curStart = b;
      curLen++;
      if (curLen > bestLen) {
        bestLen = curLen;
        bestStart = curStart;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  // Gutter must be at least ~2.5% of region width and have meaningful content on both sides
  if (bestStart === -1 || bestLen < 2) return null;
  const cutX = minX + ((bestStart + bestLen * 0.5) / bins) * spanW;
  let leftCount = 0;
  let rightCount = 0;
  for (let i = 0; i < lines.length; i++) {
    const cx = (lines[i].x0 + lines[i].x1) * 0.5;
    if (cx < cutX) leftCount++;
    else rightCount++;
  }
  if (leftCount < 3 || rightCount < 3) return null;
  return cutX;
}

/**
 * Finds the best horizontal gap separating stacked bands (e.g., top section vs bottom section).
 */
function findBestHorizontalCut(lines: LineBox[], medianGap: number): number | null {
  if (lines.length < 4) return null;
  const sorted = [...lines].sort((a, b) => a.y0 - b.y0);
  let maxBottom = sorted[0].y1;
  let bestGap = 0;
  let bestCutY: number | null = null;
  const threshold = Math.max(medianGap * 2.1, 18);

  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i].y0 - maxBottom;
    if (gap > threshold && gap > bestGap) {
      bestGap = gap;
      bestCutY = maxBottom + gap * 0.5;
    }
    if (sorted[i].y1 > maxBottom) maxBottom = sorted[i].y1;
  }
  return bestCutY;
}

function estimateMedianLineGap(lines: LineBox[]): number {
  if (lines.length < 2) return 12;
  const sorted = [...lines].sort((a, b) => a.y0 - b.y0);
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const g = sorted[i].y0 - sorted[i - 1].y1;
    if (g > 0 && g < 30) gaps.push(g);
  }
  if (gaps.length === 0) return 10;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length * 0.5)];
}

/**
 * Adaptive XY-Cut++ recursive slicing:
 * Alternates between horizontal band cuts and vertical column cuts (handling 1/2/3-column
 * and L-shaped asymmetric regions cleanly) with a bounded recursion depth.
 */
function xyCutPlusPlus(lines: LineBox[], medianGap: number, depth = 0): LineBox[][] {
  if (lines.length === 0) return [];
  if (lines.length <= 2 || depth >= 6) {
    return [[...lines].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)];
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.x0 < minX) minX = l.x0;
    if (l.x1 > maxX) maxX = l.x1;
    if (l.y0 < minY) minY = l.y0;
    if (l.y1 > maxY) maxY = l.y1;
  }

  // Phase A: check horizontal band cut first if a clear section/figure break exists
  const hCut = findBestHorizontalCut(lines, medianGap);
  const vCut = findBestVerticalCut(lines, minX, maxX);

  // Adaptive content-density ratio (XY-Cut++ τ_d intuition):
  // If region is strongly multi-column (vCut clean across tall vertical span), slice vertically first
  // unless an unmistakable large horizontal band break isolates top/bottom zones cleanly.
  const height = Math.max(1, maxY - minY);
  const preferVertical = vCut !== null && (hCut === null || height > 200);

  if (preferVertical && vCut !== null) {
    const left: LineBox[] = [];
    const right: LineBox[] = [];
    for (let i = 0; i < lines.length; i++) {
      if ((lines[i].x0 + lines[i].x1) * 0.5 < vCut) left.push(lines[i]);
      else right.push(lines[i]);
    }
    if (left.length > 0 && right.length > 0) {
      return [
        ...xyCutPlusPlus(left, medianGap, depth + 1),
        ...xyCutPlusPlus(right, medianGap, depth + 1),
      ];
    }
  }

  if (hCut !== null) {
    const top: LineBox[] = [];
    const bottom: LineBox[] = [];
    for (let i = 0; i < lines.length; i++) {
      if ((lines[i].y0 + lines[i].y1) * 0.5 < hCut) top.push(lines[i]);
      else bottom.push(lines[i]);
    }
    if (top.length > 0 && bottom.length > 0) {
      return [
        ...xyCutPlusPlus(top, medianGap, depth + 1),
        ...xyCutPlusPlus(bottom, medianGap, depth + 1),
      ];
    }
  }

  if (vCut !== null) {
    const left: LineBox[] = [];
    const right: LineBox[] = [];
    for (let i = 0; i < lines.length; i++) {
      if ((lines[i].x0 + lines[i].x1) * 0.5 < vCut) left.push(lines[i]);
      else right.push(lines[i]);
    }
    if (left.length > 0 && right.length > 0) {
      return [
        ...xyCutPlusPlus(left, medianGap, depth + 1),
        ...xyCutPlusPlus(right, medianGap, depth + 1),
      ];
    }
  }

  return [[...lines].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)];
}

/** Classifies a single clustered block into one of the 13 OXR-inspired element types. */
function classifyBlock(
  lines: LineBox[],
  bbox: NormalizedBBox,
  medianFont: number,
  isHeaderFooter: boolean,
  overlapsTable: boolean
): { type: LayoutElementType; confidence: number } {
  if (isHeaderFooter) return { type: "header_footer", confidence: 0.92 };
  if (overlapsTable) return { type: "table", confidence: 0.9 };

  const text = lines.map((l) => l.text).join(" ").trim();
  const firstText = lines[0]?.text.trim() || "";
  const maxFont = lines.reduce((m, l) => Math.max(m, l.fontSize), 0);
  const avgFont = lines.reduce((s, l) => s + l.fontSize, 0) / Math.max(1, lines.length);
  const foldedFirst = foldIndexTerm(firstText);

  if (!text) return { type: "annotation", confidence: 0.35 };

  // Caption (Figure / Table / Algorithm / Listing)
  if (CAPTION_RE.test(foldedFirst) && text.length <= 420) {
    return { type: "caption", confidence: 0.92 };
  }

  // Reference / Bibliography entry
  if (REF_ENTRY_RE.test(firstText) && text.length >= 25) {
    return { type: "reference", confidence: 0.88 };
  }

  // Title / Heading
  const isShortHeading = lines.length <= 3 && text.length <= 160;
  if (
    isShortHeading &&
    !PAGE_NUM_ONLY_RE.test(text) &&
    (maxFont >= medianFont * 1.15 ||
      (lines.length === 1 && (NUMBERED_HEADING_RE.test(firstText) || STANDALONE_HEADING_RE.test(foldedFirst))))
  ) {
    return { type: "title", confidence: maxFont >= medianFont * 1.25 ? 0.93 : 0.84 };
  }

  // Code / Pseudocode block
  const monoRatio = lines.filter((l) => l.isMonospace).length / Math.max(1, lines.length);
  const codeHits = (text.match(CODE_KW_RE) || []).length;
  if (monoRatio >= 0.5 || (lines.length >= 2 && codeHits >= 2 && !text.endsWith("."))) {
    return { type: "code", confidence: monoRatio >= 0.5 ? 0.9 : 0.72 };
  }

  // Chemical notation hint (lightweight zero-download marker)
  if (CHEM_RE.test(text) && text.length <= 220 && /[0-9]/.test(text)) {
    return { type: "chemical", confidence: 0.65 };
  }

  // Display Formula / Equation block
  const mathOps = (text.match(MATH_OP_RE) || []).length;
  const hasEqTag = lines.some((l) => EQ_TAG_RE.test(l.text));
  if (
    (hasEqTag && mathOps >= 1 && text.length <= 260) ||
    (mathOps >= 3 && mathOps / Math.max(1, text.length) >= 0.03)
  ) {
    return { type: "formula", confidence: hasEqTag ? 0.9 : 0.78 };
  }

  // Footnote (small font near bottom band)
  if (bbox[1] >= 0.78 && avgFont <= medianFont * 0.9 && (FOOTNOTE_RE.test(firstText) || bbox[1] >= 0.84)) {
    return { type: "footnote", confidence: 0.82 };
  }

  // List item / bulleted block
  const listLines = lines.filter((l) => LIST_ITEM_RE.test(l.text)).length;
  if (listLines >= 1 && (listLines >= lines.length * 0.4 || LIST_ITEM_RE.test(firstText))) {
    return { type: "list", confidence: 0.84 };
  }

  // Heuristic fallback for sparse graphic labels (potential figure label)
  if (lines.length === 1 && text.length <= 24 && /^[0-9.\-+%eE]+$/.test(text)) {
    return { type: "figure", confidence: 0.4 };
  }

  return { type: "text", confidence: 0.88 };
}

function bboxIoUOverlap(a: NormalizedBBox, b: NormalizedBBox): number {
  const ix0 = Math.max(a[0], b[0]);
  const iy0 = Math.max(a[1], b[1]);
  const ix1 = Math.min(a[2], b[2]);
  const iy1 = Math.min(a[3], b[3]);
  if (ix1 <= ix0 || iy1 <= iy0) return 0;
  const inter = (ix1 - ix0) * (iy1 - iy0);
  const areaA = Math.max(1e-6, (a[2] - a[0]) * (a[3] - a[1]));
  return inter / areaA;
}

/**
 * Splits a reading-ordered column slice into tight semantic paragraph/block clusters.
 */
function clusterColumnLines(lines: LineBox[], medianGap: number, medianFont: number): LineBox[][] {
  if (lines.length === 0) return [];
  const groups: LineBox[][] = [[lines[0]]];
  const paraBreak = Math.max(medianGap * 1.45, medianFont * 0.95);

  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1];
    const cur = lines[i];
    const vGap = cur.y0 - prev.y1;
    const fontJump = Math.abs(cur.fontSize - prev.fontSize) >= Math.max(1.4, medianFont * 0.14);
    const captionStart = CAPTION_RE.test(foldIndexTerm(cur.text));
    const listStart = LIST_ITEM_RE.test(cur.text) && !LIST_ITEM_RE.test(prev.text);
    const refStart = REF_ENTRY_RE.test(cur.text);
    const monoSwitch = cur.isMonospace !== prev.isMonospace;

    if (vGap > paraBreak || fontJump || captionStart || listStart || refStart || monoSwitch) {
      groups.push([cur]);
    } else {
      groups[groups.length - 1].push(cur);
    }
  }
  return groups;
}

/**
 * Main OXR-style decoupled layout pass for a single PDF page.
 * Returns normalized bounding-box regions sorted in XY-Cut++ reading order plus column count.
 */
export function buildPageLayoutSnapshot(
  pageNumber: number,
  items: RawTextItem[],
  tables: ExtractedPdfTable[] = [],
  pageWidth?: number,
  pageHeight?: number
): PageLayoutSnapshot {
  const { spans, pageW, pageH } = buildSpans(items, pageWidth, pageHeight);
  if (spans.length === 0) {
    return {
      page: pageNumber,
      width: Math.round(pageW),
      height: Math.round(pageH),
      columnCount: 1,
      strippedHeaderFooterCount: 0,
      regions: [],
    };
  }

  const fontSizes = spans.map((s) => s.fontSize).filter((f) => f > 3).sort((a, b) => a - b);
  const medianFont = fontSizes.length > 0 ? fontSizes[Math.floor(fontSizes.length * 0.5)] : 10;

  const lines = buildLineBoxes(spans, pageW);
  const medianGap = estimateMedianLineGap(lines);

  // Convert extracted table bboxes to normalized top-down coords, skipping TOC-like 2-col index blocks
  const normTables: NormalizedBBox[] = tables
    .filter((t) => {
      const cols = Math.max(t.headers.length, ...t.rows.map((r) => r.length), 0);
      if (cols < 2) return false;
      if (cols === 2 && t.rows.length >= 4) {
        const numericRight = t.rows.filter((r) => /^\d{1,4}$/.test((r[1] || "").trim())).length;
        if (numericRight / t.rows.length >= 0.75) return false;
      }
      return true;
    })
    .map((t) => {
      const top = Math.max(0, pageH - t.bbox.y - t.bbox.height);
      const bot = Math.min(pageH, Math.max(top + 4, pageH - t.bbox.y));
      return normBBox(t.bbox.x, top, t.bbox.x + t.bbox.width, bot, pageW, pageH);
    });

  // Phase 1: XY-Cut++ Pre-Masking (running headers/footers + full-width spanning elements)
  const headerFooterLines: LineBox[] = [];
  const spanningLines: LineBox[] = [];
  const bodyLines: LineBox[] = [];

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const ny0 = l.y0 / pageH;
    const ny1 = l.y1 / pageH;
    const nw = (l.x1 - l.x0) / pageW;

    const inTopBand = ny1 <= 0.068;
    const inBottomBand = ny0 >= 0.932;
    const looksRunningHF =
      (inTopBand || inBottomBand) &&
      (PAGE_NUM_ONLY_RE.test(l.text) || l.fontSize <= medianFont * 0.96 || l.text.length <= 90);

    if (looksRunningHF) {
      l.maskedRole = "header_footer";
      headerFooterLines.push(l);
      continue;
    }

    // Mask wide spanning elements so they cannot break vertical column slicing (L-shape fix!)
    const isSpanning =
      nw >= 0.58 ||
      (l.fontSize >= medianFont * 1.25 && nw >= 0.36) ||
      (CAPTION_RE.test(foldIndexTerm(l.text)) && nw >= 0.5);
    if (isSpanning) {
      l.maskedRole = "spanning";
      spanningLines.push(l);
      continue;
    }

    bodyLines.push(l);
  }

  // Phase 2: Adaptive XY-Cut++ slicing on unmasked body lines
  const colSlices = xyCutPlusPlus(bodyLines, medianGap);

  // Estimate column count from distinct horizontal centers of sizable slices
  const sliceCenters: number[] = [];
  for (let i = 0; i < colSlices.length; i++) {
    const sl = colSlices[i];
    if (sl.length < 3) continue;
    const cx = sl.reduce((s, l) => s + (l.x0 + l.x1) * 0.5, 0) / sl.length / pageW;
    if (!sliceCenters.some((c) => Math.abs(c - cx) < 0.18)) {
      sliceCenters.push(cx);
    }
  }
  const columnCount = Math.max(1, Math.min(4, sliceCenters.length));

  // Cluster column slices + spanning elements into ordered blocks
  interface RawBlock {
    lines: LineBox[];
    bbox: NormalizedBBox;
    isHeaderFooter: boolean;
    yAnchor: number;
    sliceOrder: number;
  }

  const blocks: RawBlock[] = [];
  const makeRawBlock = (ls: LineBox[], isHF: boolean, sliceOrder: number): RawBlock => {
    let bb: NormalizedBBox = normBBox(ls[0].x0, ls[0].y0, ls[0].x1, ls[0].y1, pageW, pageH);
    for (let k = 1; k < ls.length; k++) {
      bb = unionBBox(bb, normBBox(ls[k].x0, ls[k].y0, ls[k].x1, ls[k].y1, pageW, pageH));
    }
    return { lines: ls, bbox: bb, isHeaderFooter: isHF, yAnchor: bb[1], sliceOrder };
  };

  for (let s = 0; s < colSlices.length; s++) {
    const groups = clusterColumnLines(colSlices[s], medianGap, medianFont);
    for (let g = 0; g < groups.length; g++) {
      blocks.push(makeRawBlock(groups[g], false, s));
    }
  }

  // Phase 3: Re-inject masked spanning elements in vertical reading flow
  const spanGroups = clusterColumnLines(
    [...spanningLines].sort((a, b) => a.y0 - b.y0),
    medianGap,
    medianFont
  );
  for (let g = 0; g < spanGroups.length; g++) {
    blocks.push(makeRawBlock(spanGroups[g], false, -1));
  }

  // Keep headers/footers tagged separately at end of order so body reading flow stays pure
  for (let h = 0; h < headerFooterLines.length; h++) {
    blocks.push(makeRawBlock([headerFooterLines[h]], true, 9999));
  }

  // Strict transitive reading-order sort: split body blocks into horizontal bands around spanning elements
  const sortedSpans = blocks
    .filter((b) => !b.isHeaderFooter && b.sliceOrder === -1)
    .sort((a, b) => a.yAnchor - b.yAnchor);
  const bodyBlocks = blocks.filter((b) => !b.isHeaderFooter && b.sliceOrder !== -1);
  const hfBlocks = blocks.filter((b) => b.isHeaderFooter).sort((a, b) => a.yAnchor - b.yAnchor);

  const orderedBody: RawBlock[] = [];
  if (sortedSpans.length === 0) {
    bodyBlocks.sort((a, b) => a.sliceOrder - b.sliceOrder || a.yAnchor - b.yAnchor);
    orderedBody.push(...bodyBlocks);
  } else {
    const bands: RawBlock[][] = Array.from({ length: sortedSpans.length + 1 }, () => []);
    for (let i = 0; i < bodyBlocks.length; i++) {
      const blk = bodyBlocks[i];
      let bandIdx = sortedSpans.length;
      for (let s = 0; s < sortedSpans.length; s++) {
        if (blk.yAnchor < sortedSpans[s].yAnchor - 0.005) {
          bandIdx = s;
          break;
        }
      }
      bands[bandIdx].push(blk);
    }
    for (let s = 0; s < sortedSpans.length; s++) {
      bands[s].sort((a, b) => a.sliceOrder - b.sliceOrder || a.yAnchor - b.yAnchor);
      orderedBody.push(...bands[s]);
      orderedBody.push(sortedSpans[s]);
    }
    bands[sortedSpans.length].sort((a, b) => a.sliceOrder - b.sliceOrder || a.yAnchor - b.yAnchor);
    orderedBody.push(...bands[sortedSpans.length]);
  }

  // Merge blocks belonging to the same extracted table into a single unified table region
  const rawRegions: Omit<LayoutRegion, "id" | "readingOrder">[] = [];
  const tableRegionIdx = new Map<number, number>();
  for (let i = 0; i < orderedBody.length; i++) {
    const blk = orderedBody[i];
    let matchedTableIdx = -1;
    let bestOverlap = 0;
    for (let ti = 0; ti < normTables.length; ti++) {
      const ov = bboxIoUOverlap(blk.bbox, normTables[ti]);
      if (ov >= 0.45 && ov > bestOverlap) {
        bestOverlap = ov;
        matchedTableIdx = ti;
      }
    }
    const blkText = blk.lines.map((l) => l.text).join("\n");
    if (matchedTableIdx >= 0) {
      const existingPos = tableRegionIdx.get(matchedTableIdx);
      if (existingPos !== undefined) {
        const prev = rawRegions[existingPos];
        prev.bbox = unionBBox(prev.bbox, blk.bbox);
        prev.text = `${prev.text}\n${blkText}`;
        continue;
      }
      // Don't swallow a figure/table caption into the table body region itself
      if (CAPTION_RE.test(foldIndexTerm(blk.lines[0]?.text || "")) && blk.lines.length <= 3) {
        rawRegions.push({ type: "caption", bbox: blk.bbox, text: blkText, confidence: 0.92 });
        continue;
      }
      tableRegionIdx.set(matchedTableIdx, rawRegions.length);
      rawRegions.push({
        type: "table",
        bbox: unionBBox(blk.bbox, normTables[matchedTableIdx]),
        text: blkText,
        confidence: 0.92,
      });
      continue;
    }

    const { type, confidence } = classifyBlock(blk.lines, blk.bbox, medianFont, false, false);
    rawRegions.push({ type, bbox: blk.bbox, text: blkText, confidence });
  }

  for (let h = 0; h < hfBlocks.length; h++) {
    const blk = hfBlocks[h];
    rawRegions.push({
      type: "header_footer",
      bbox: blk.bbox,
      text: blk.lines.map((l) => l.text).join("\n"),
      confidence: 0.92,
    });
  }

  const regions: LayoutRegion[] = rawRegions.map((reg, idx) => ({
    id: `p${pageNumber}-r${idx}`,
    readingOrder: idx,
    ...reg,
  }));

  return {
    page: pageNumber,
    width: Math.round(pageW),
    height: Math.round(pageH),
    columnCount,
    strippedHeaderFooterCount: headerFooterLines.length,
    regions,
  };
}

/**
 * Cross-page running header/footer denoiser:
 * Detects short text lines repeating in the top 10% or bottom 10% margin bands across >= 3 pages
 * (with digits normalized so "Page 12 of 53" matches "Page 13 of 53") and reclassifies them to
 * `"header_footer"`.
 */
export function denoiseRepeatedHeadersFooters(layouts: PageLayoutSnapshot[]): number {
  if (layouts.length < 3) return 0;
  const keyPages = new Map<string, Set<number>>();

  for (let i = 0; i < layouts.length; i++) {
    const lay = layouts[i];
    for (let r = 0; r < lay.regions.length; r++) {
      const reg = lay.regions[r];
      if (reg.type === "header_footer") continue;
      if (reg.text.length > 100) continue;
      const inMargin = reg.bbox[3] <= 0.1 || reg.bbox[1] >= 0.9;
      if (!inMargin) continue;
      const key = normalizeMarginKey(reg.text);
      if (!key) continue;
      let set = keyPages.get(key);
      if (!set) {
        set = new Set<number>();
        keyPages.set(key, set);
      }
      set.add(lay.page);
    }
  }

  let stripped = 0;
  const minPages = Math.max(3, Math.floor(layouts.length * 0.25));
  for (let i = 0; i < layouts.length; i++) {
    const lay = layouts[i];
    for (let r = 0; r < lay.regions.length; r++) {
      const reg = lay.regions[r];
      if (reg.type === "header_footer" || reg.text.length > 100) continue;
      const inMargin = reg.bbox[3] <= 0.1 || reg.bbox[1] >= 0.9;
      if (!inMargin) continue;
      const key = normalizeMarginKey(reg.text);
      if ((keyPages.get(key)?.size ?? 0) >= minPages) {
        reg.type = "header_footer";
        reg.confidence = 0.95;
        lay.strippedHeaderFooterCount++;
        stripped++;
      }
    }
  }
  return stripped;
}

/** Finds the best matching layout region on a page for a search query or highlight phrase. */
export function findBestRegionForPhrase(
  layout: PageLayoutSnapshot | undefined,
  phraseOrQuery: string
): LayoutRegion | undefined {
  if (!layout || layout.regions.length === 0) return undefined;
  const folded = foldIndexTerm(phraseOrQuery).replace(/[^a-z0-9\s]/g, " ").trim();
  const terms = folded.split(/\s+/).filter((w) => w.length >= 2);
  if (terms.length === 0) return undefined;

  let best: LayoutRegion | undefined;
  let bestScore = 0;

  for (let i = 0; i < layout.regions.length; i++) {
    const reg = layout.regions[i];
    if (reg.type === "header_footer") continue;
    const rFold = foldIndexTerm(reg.text).replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ");
    let score = 0;
    if (folded.length >= 5 && rFold.includes(folded)) score += 6;
    for (let t = 0; t < terms.length; t++) {
      if (rFold.includes(terms[t])) score += 1.5;
    }
    if (reg.type === "title" || reg.type === "table" || reg.type === "formula" || reg.type === "caption") {
      score *= 1.12;
    }
    if (score > bestScore) {
      bestScore = score;
      best = reg;
    }
  }
  return bestScore > 0 ? best : undefined;
}
