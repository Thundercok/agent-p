import type { IndexedPage, PageSignals } from "../types";
import { foldText } from "./documentCorpus";
import { joinPageLines } from "./pageText";

export function computePageSignals(
  headings: string[],
  captions: string[],
  text: string
): PageSignals {
  const hNorm = headings.map(foldText).join(" \n ");
  const textNorm = foldText(text);

  const testHeadingOrStart = (re: RegExp) =>
    re.test(hNorm) || re.test(textNorm.slice(0, 650));

  const tableMatches = textNorm.match(/\b(?:table|tab\.|bang)\s*\d+/gi) || [];
  const figMatches = textNorm.match(/\b(?:figure|fig\.|hinh|diagram)\s*\d+/gi) || [];
  const captionTables = captions.filter((c) => /^(?:table|tab\.|bang)\b/i.test(foldText(c))).length;
  const captionFigs = captions.filter((c) => /^(?:figure|fig\.|hinh)\b/i.test(foldText(c))).length;

  const mathSymbols =
    (text.match(/[=∑∏∫√≈≠≤≥∈∀∃∞αβγδεθλμσπτφω]|softmax|argmax|argmin|\(\d{1,2}\)\s*$/gm) || [])
      .length;
  const citationMatches = text.match(/\[\d+(?:\s*,\s*\d+)*\]/g) || [];

  return {
    hasAbstract: testHeadingOrStart(/\b(?:abstract|tom tat)\b/),
    hasIntro: testHeadingOrStart(
      /(?:^|\b)(?:1\.?\s+)?(?:introduction|overview|mo dau|gioi thieu)\b/
    ),
    hasMethod: testHeadingOrStart(
      /\b(?:method|methodology|model architecture|architecture|approach|proposed|algorithm|framework|phuong phap|kien truc|mo hinh)\b/
    ),
    hasExperiments: testHeadingOrStart(
      /\b(?:experiment|experiments|results|evaluation|training|benchmark|ablation|thuc nghiem|ket qua|danh gia)\b/
    ),
    hasConclusion:
      /\b(?:conclusion|conclusions|concluding|final remarks|summary and conclusion|ket luan|tong ket)\b/.test(
        hNorm
      ) ||
      /(?:^|\n)\s*(?:\d+\.?\s+)?(?:conclusion|conclusions|concluding remarks|ket luan|tong ket)\b/.test(
        textNorm
      ),
    hasLimitations: testHeadingOrStart(
      /\b(?:limitation|limitations|future work|discussion|weakness|broader impact|han che|thao luan)\b/
    ),
    hasRelatedWork: testHeadingOrStart(
      /\b(?:related work|background|prior work|literature review|previous work|nghien cuu lien quan)\b/
    ),
    hasReferences:
      /\b(?:references|bibliography|works cited|tai lieu tham khao)\b/.test(hNorm) ||
      /(?:^|\n)\s*(?:\d+\.?\s+)?(?:references|bibliography|tai lieu tham khao)\b/.test(textNorm),
    hasAppendix: testHeadingOrStart(/\b(?:appendix|appendices|supplementary|phu luc)\b/),
    tableCount: Math.max(captionTables, new Set(tableMatches.map((m) => m.toLowerCase())).size),
    figureCount: Math.max(captionFigs, new Set(figMatches.map((m) => m.toLowerCase())).size),
    equationScore: mathSymbols,
    citationCount: citationMatches.length,
  };
}

/**
 * Rebuilds an IndexedPage (with headings, captions, and structural signals) from plain OCR text
 * so scanned pages integrate seamlessly into local search, document zones, semantic vectors, and Q&A.
 */
export function buildIndexedPageFromRawText(
  pageNumber: number,
  rawText: string,
  ocrExtracted = true
): IndexedPage {
  const rawLines = rawText
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]{2,}/g, " ").trim())
    .filter((l) => l.length > 0);

  const numberedHeadingRe = /^\d+(?:\.\d+){0,3}\.?\s+\p{Lu}/u;
  const keywordHeadingRe =
    /^(?:chapter|chuong|part|section|appendix|phan|muc)\s+(?:\d+(?:\.\d+)*|[A-Z]|[IVXLC]+)\.?(?:\s|:|$)/i;
  const standaloneHeadingRe =
    /^(?:abstract|introduction|background|related work|methodology|methods?|architecture|experiments?|results?|evaluation|discussion|limitations?|future work|conclusions?|references|bibliography|appendix|summary|ket luan|tong ket|mo dau|gioi thieu|phuong phap|ket qua|tai lieu tham khao|phu luc)\b/i;
  const captionRe = /^(?:table|tab\.|figure|fig\.|algorithm|listing|bang|hinh)\s*\d+[\.:—–\-\s]/i;

  const headings: string[] = [];
  const captions: string[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const norm = foldText(line);
    if (captionRe.test(norm) && line.length <= 260) {
      captions.push(line);
    }
    const isShort = line.length >= 4 && line.length <= 100;
    const isAllCapsHeading =
      i < 6 &&
      line.length >= 5 &&
      line.length <= 72 &&
      /[A-Z]/.test(line) &&
      line === line.toUpperCase() &&
      !/^\d+$/.test(line);
    if (
      isShort &&
      (numberedHeadingRe.test(line) ||
        keywordHeadingRe.test(norm) ||
        standaloneHeadingRe.test(norm) ||
        isAllCapsHeading)
    ) {
      headings.push(line);
    }
  }

  const text = joinPageLines(rawLines);
  const signals = computePageSignals(headings, captions, text);

  return {
    page: pageNumber,
    text,
    headings: headings.slice(0, 14),
    captions: captions.slice(0, 10),
    signals,
    extracted: true,
    ocrExtracted,
  };
}
