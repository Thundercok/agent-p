import type { IndexedPage } from "../types";
import { reconstructLinesWithColumnOrder, type RawTextItem } from "./pdfColumnLayout";
import { joinPageLines } from "./pageText";
import { extractTablesFromSpans } from "./tableExtractor";
import { computePageSignals } from "./pageSignals";
import { foldIndexTerm } from "./searchIndexCache";
import { buildPageLayoutSnapshot } from "./oxrLayoutEngine";

const NUMBERED_HEADING_RE = /^\d+(?:\.\d+){0,3}\.?\s+\p{Lu}/u;
const KEYWORD_HEADING_RE =
  /^(?:chapter|chuong|part|section|appendix|phan|muc)\s+(?:\d+(?:\.\d+)*|[A-Z]|[IVXLC]+)\.?(?:\s|:|$)/;
const STANDALONE_HEADING_RE =
  /^(?:abstract|introduction|background|related work|methodology|methods?|architecture|experiments?|results?|evaluation|discussion|limitations?|future work|conclusions?|acknowledg?ments?|references|bibliography|appendix|summary|ket luan|tong ket|mo dau|gioi thieu|phuong phap|ket qua|tai lieu tham khao|phu luc)\b/i;
const CAPTION_RE = /^(?:table|tab\.|figure|fig\.|algorithm|listing|bang|hinh)\s*\d+[\.:—–\-\s]/i;

function looksLikeNumberedHeading(t: string): boolean {
  if (NUMBERED_HEADING_RE.test(t)) return true;
  const first = t.split(/\s+/)[0] || "";
  return KEYWORD_HEADING_RE.test(foldIndexTerm(first) + t.slice(first.length));
}

/**
 * Pure, worker-safe conversion from raw pdf.js text items to an `IndexedPage`.
 * Performs OXR-inspired decoupled layout analysis (XY-Cut++ ordering, 13-element regions,
 * normalized bboxes, running header/footer separation), table extraction, and signal scoring.
 */
export function extractIndexedPageFromItems(
  pageNumber: number,
  items: RawTextItem[],
  pageHeight?: number,
  pageWidth?: number
): IndexedPage {
  const { lines, rawSpans, fontSizes } = reconstructLinesWithColumnOrder(items);

  let medianFont = 10;
  if (fontSizes.length > 0) {
    const sorted = [...fontSizes].sort((a, b) => a - b);
    medianFont = sorted[Math.floor(sorted.length / 2)] || 10;
  }

  const headings: string[] = [];
  const captions: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.text;
    if (CAPTION_RE.test(foldIndexTerm(t)) && t.length <= 260) {
      captions.push(t);
    }

    const isShort = t.length >= 3 && t.length <= 120;
    const isLargerFont = line.fontSize >= medianFont * 1.14;
    const looksNumbered = looksLikeNumberedHeading(t) && t.length <= 105;
    const looksStandalone = STANDALONE_HEADING_RE.test(foldIndexTerm(t)) && t.length <= 65;

    if (isShort && (isLargerFont || looksNumbered || looksStandalone) && !/^\d+$/.test(t)) {
      headings.push(t);
    }
  }

  const tables = extractTablesFromSpans(rawSpans, pageNumber);
  const layout = buildPageLayoutSnapshot(pageNumber, items, tables, pageWidth, pageHeight);

  // Prefer XY-Cut++ header/footer-denoised reading-order text when layout detected body regions
  const bodyRegions = layout.regions.filter((r) => r.type !== "header_footer");
  const text =
    bodyRegions.length > 0
      ? joinPageLines(bodyRegions.flatMap((r) => r.text.split("\n")))
      : joinPageLines(lines.map((l) => l.text));

  const signals = computePageSignals(headings, captions, text);
  if (tables.length > signals.tableCount) {
    signals.tableCount = tables.length;
  }
  const formulaRegionCount = layout.regions.filter((r) => r.type === "formula").length;
  if (formulaRegionCount > 0 && signals.equationScore < formulaRegionCount * 2) {
    signals.equationScore = Math.max(signals.equationScore, formulaRegionCount * 2);
  }

  return {
    page: pageNumber,
    text,
    headings: headings.slice(0, 14),
    captions: captions.slice(0, 10),
    signals,
    ...(tables.length > 0 ? { tables } : {}),
    ...(layout.regions.length > 0 ? { layout } : {}),
  };
}
