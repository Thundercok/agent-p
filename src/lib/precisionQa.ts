import type {
  DirectAnswerFact,
  ExtractedPdfTable,
  IndexedPage,
  OutlineItem,
} from "../types";
import { foldText, getPageProfile } from "./documentCorpus";
import { contentTerms, sectionTitleForPage } from "./extractiveAnswer";
import type { SemanticSentenceScorer } from "./microBrain";
import { t } from "./i18n";

/**
 * Precision Fact Extraction, Table-Cell QA, Structured List Reconstruction &
 * Zero-Download Late-Interaction Passage Reranking.
 *
 * Bridges the gap between "found the right page" and "actually answered the question":
 *  1. Direct Table-Cell QA: matches row labels × column headers inside extracted PDF tables
 *     to pinpoint exact cells ("Transformer (big) · EN-DE BLEU = 28.4").
 *  2. Structured List / Enumeration Reconstructor: captures complete numbered, bulleted,
 *     or inline colon lists intact ("4 conditions for deadlock" -> all 4 conditions cleanly).
 *  3. Exact Formula / Complexity / Metric Pinpointer: extracts exact O(...) bounds, equations,
 *     and quantified measurements (%, layers, parameters, scores, timings) straight from text.
 *  4. Late-Interaction Passage Reranker: scores overlapping 2-sentence passages across top
 *     candidate pages using MaxSim term coverage, span tightness, answer-type alignment, and
 *     optional 2.2 MB semantic similarity so the single best paragraph wins.
 */

export type ExpectedAnswerType = "list" | "formula" | "table_metric" | "general";

const LIST_QUERY_RE =
  /\b(?:list|what\s+are\s+(?:the\s+)?(?:\d+\s+)?(?:main\s+|key\s+|primary\s+|necessary\s+|four\s+|three\s+|five\s+|two\s+)?(?:conditions?|steps?|stages?|phases?|types?|kinds?|categories?|advantages?|disadvantages?|benefits?|drawbacks?|limitations?|requirements?|properties?|components?|causes?|reasons?|rules?|criteria|methods?|principles?|features?|characteristics?)|name\s+(?:the\s+)?(?:\d+\s+)?|enumerate|steps?\s+(?:to|for|of)|conditions?\s+(?:for|of)|types?\s+of|liet\s+ke|cac\s+(?:buoc|dieu\s+kien|loai|uu\s+diem|nhuoc\s+diem|nguyen\s+nhan|yeu\s+cau|thanh\s+phan))\b/i;

const FORMULA_QUERY_RE =
  /\b(?:time\s+complexity|space\s+complexity|worst[- ]case|best[- ]case|average[- ]case|asymptotic|big[- ]?o|runtime|running\s+time|formula|equation|expression\s+for|how\s+fast|do\s+phuc\s+tap|cong\s+thuc|phuong\s+trinh)\b/i;

const METRIC_QUERY_RE =
  /\b(?:how\s+many|how\s+much|what\s+(?:is\s+the\s+)?(?:score|bleu|f1|accuracy|perplexity|latency|speed|rate|percentage|percent|ratio|cost|price|size|length|width|height|depth|dimension|layers?|heads?|parameters?|epochs?|batch\s+size|learning\s+rate|dropout|memory|budget|limit|threshold|maximum|minimum|max|min|total|number\s+of|value\s+of)|bao\s+nhieu|ty\s+le|diem\s+so|kich\s+thuoc|so\s+luong)\b/i;

const BIG_O_RE = /\b[OΘΩ]\s*\([^)\n]{1,34}\)/;
const EQUATION_EXPR_RE =
  /(?:[A-Za-z][A-Za-z0-9_]{0,16}(?:\([^)\n]{1,20}\))?)\s*=\s*[^.,;\n]{3,68}/;
const QUANTIFIED_VALUE_RE =
  /\b\d+(?:[.,]\d+)?\s*(?:%|percent|bleu|f1|ms|sec|seconds?|minutes?|hours?|days?|years?|kb|mb|gb|tb|hz|khz|mhz|ghz|k|m|b|million|billion|layers?|heads?|dimensions?|dim|tokens?|parameters?|epochs?|steps?|bits?|bytes?|usd|\$|€|vnd|w|mw|v|mv|a|ma)\b/i;

export function classifyExpectedAnswerType(rawQuery: string): ExpectedAnswerType {
  const f = foldText(rawQuery.trim());
  if (!f) return "general";
  if (LIST_QUERY_RE.test(f)) return "list";
  if (FORMULA_QUERY_RE.test(f)) return "formula";
  if (METRIC_QUERY_RE.test(f)) return "table_metric";
  return "general";
}

function makeAnchor(sentence: string): string {
  return sentence
    .replace(/^["“'(\[]+/, "")
    .split(/\s+/)
    .slice(0, 7)
    .join(" ");
}

function tokenizeSimple(text: string): string[] {
  return foldText(text)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2);
}

function tokenMatchScore(queryTokens: string[], cellTokens: Set<string>, cellFold: string): number {
  let score = 0;
  for (const qt of queryTokens) {
    if (cellTokens.has(qt)) {
      score += qt.length >= 4 ? 4 : 2.5;
    } else if (qt.length >= 4 && cellFold.includes(qt)) {
      score += 2.2;
    }
  }
  return score;
}

/**
 * Direct Table-Cell QA:
 * Matches query entities against extracted PDF table row labels and column headers to return
 * the exact intersecting cell value (e.g. "Transformer (big) · EN-DE BLEU = 28.4").
 */
export function extractDirectTableCellAnswer(
  rawQuery: string,
  pages: IndexedPage[],
  outline: OutlineItem[],
  extraTerms: string[] = []
): { fact: DirectAnswerFact; table: ExtractedPdfTable } | null {
  const baseTerms = Array.from(new Set([...contentTerms(rawQuery), ...extraTerms.map(foldText)]));
  if (baseTerms.length < 2) return null;

  const answerType = classifyExpectedAnswerType(rawQuery);
  const queryFold = foldText(rawQuery);
  const wantsSpecificValue =
    answerType === "table_metric" ||
    answerType === "formula" ||
    /\b(?:table|score|bleu|accuracy|complexity|value|row|column|compare|which|what|how|bao\s+nhieu|bang)\b/.test(
      queryFold
    );
  if (!wantsSpecificValue) return null;

  let best: {
    score: number;
    fact: DirectAnswerFact;
    table: ExtractedPdfTable;
  } | null = null;

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const p = pages[pIdx];
    if (!p?.tables || p.tables.length === 0) continue;

    for (const tbl of p.tables) {
      if (tbl.headers.length < 2 || tbl.rows.length === 0) continue;
      const capFold = foldText(tbl.caption || "");
      const capScore = tokenMatchScore(baseTerms, new Set(tokenizeSimple(capFold)), capFold) * 0.4;

      // Score each column header (skip col 0 which is typically the row entity label)
      const colScores = tbl.headers.map((h) => {
        const hf = foldText(h);
        const hToks = new Set(tokenizeSimple(hf));
        return tokenMatchScore(baseTerms, hToks, hf);
      });

      // Score each row by its leading label cell(s)
      for (const row of tbl.rows) {
        if (row.length < 2) continue;
        const rowLabel = row[0]?.trim() || "";
        if (!rowLabel) continue;
        const rf = foldText(rowLabel);
        const rToks = new Set(tokenizeSimple(rf));
        const rowScore = tokenMatchScore(baseTerms, rToks, rf);
        if (rowScore < 2.5) continue;

        // Find the best column intersecting this row
        let bestCol = -1;
        let bestColSc = 0;
        for (let c = 1; c < Math.min(row.length, tbl.headers.length); c++) {
          const val = row[c]?.trim() || "";
          if (!val || val === "-" || val === "—") continue;
          let cSc = colScores[c] || 0;
          // Slight boost for numeric / Big-O cells when asking for metrics or complexity
          if (answerType === "formula" && BIG_O_RE.test(val)) cSc += 3.5;
          if (answerType === "table_metric" && /\d/.test(val)) cSc += 1.8;
          if (cSc > bestColSc) {
            bestColSc = cSc;
            bestCol = c;
          }
        }

        // Require genuine signal on BOTH the row entity AND the column header (or caption)
        if (bestCol === -1 || (colScores[bestCol] < 2 && capScore < 2)) continue;

        // Guard against cross-entity table mismatches: require at least half of specific query terms
        // (excluding generic table/metric request words) to appear in the matched caption/row/headers.
        const tableGenericStop = new Set([
          "table", "score", "value", "number", "total", "metric", "result", "results",
          "model", "models", "method", "methods", "system", "paper", "report", "reported",
          "achieve", "achieved", "produce", "produced", "what", "which", "how", "many",
          "much", "compare", "comparison", "row", "column", "best", "highest", "lowest",
          "performance", "benchmark", "dataset", "cost", "rate", "time", "size",
        ]);
        const specificQueryTerms = baseTerms.filter(
          (w) => w.length >= 3 && !tableGenericStop.has(w)
        );
        if (specificQueryTerms.length >= 2) {
          const tableContextFold = foldText(
            `${tbl.caption || ""} ${rowLabel} ${tbl.headers[bestCol] || ""} ${tbl.headers.join(" ")}`
          );
          let matchedSpec = 0;
          for (const st of specificQueryTerms) {
            if (
              tableContextFold.includes(st) ||
              (st.length >= 6 && tableContextFold.includes(st.slice(0, st.length - 1)))
            ) {
              matchedSpec++;
            }
          }
          if (matchedSpec / specificQueryTerms.length < 0.5) continue;
        }

        const total = rowScore + bestColSc + capScore + (tbl.confidence >= 0.6 ? 1.5 : 0);
        if (!best || total > best.score) {
          const colHeader = tbl.headers[bestCol]?.trim() || "";
          const cellValue = row[bestCol].trim();
          const label = colHeader ? `${rowLabel} · ${colHeader}` : rowLabel;
          best = {
            score: total,
            table: tbl,
            fact: {
              kind: "table_cell",
              label,
              value: cellValue,
              page: p.page,
              highlight: rowLabel.slice(0, 56),
              section: sectionTitleForPage(p.page, outline, p) || undefined,
            },
          };
        }
      }
    }
  }

  return best && best.score >= 7 ? { fact: best.fact, table: best.table } : null;
}

/**
 * Reconstructs a complete numbered, bulleted, or inline enumerated list from a page
 * when the reader asks for conditions, steps, types, advantages, or requirements.
 */
export function extractEnumeratedListAnswer(
  rawQuery: string,
  candidatePages: IndexedPage[],
  outline: OutlineItem[],
  extraTerms: string[] = []
): DirectAnswerFact | null {
  if (classifyExpectedAnswerType(rawQuery) !== "list") return null;

  const listRoleStop = new Set([
    "list", "main", "key", "primary", "necessary", "conditions", "condition", "steps", "step",
    "stages", "phases", "types", "kinds", "categories", "advantages", "disadvantages", "benefits",
    "drawbacks", "limitations", "requirements", "properties", "components", "causes", "reasons",
    "rules", "criteria", "methods", "principles", "features", "characteristics", "enumerate",
    "four", "three", "five", "two", "six", "liet", "ke", "cac", "buoc", "dieu", "kien", "loai",
  ]);

  const allTerms = Array.from(new Set([...contentTerms(rawQuery), ...extraTerms.map(foldText)]));
  const topicTerms = allTerms.filter((w) => !listRoleStop.has(w) && !/^\d+$/.test(w));
  const checkTerms = topicTerms.length > 0 ? topicTerms : allTerms;
  if (checkTerms.length === 0) return null;

  let best: { score: number; fact: DirectAnswerFact } | null = null;

  for (let pIdx = 0; pIdx < Math.min(6, candidatePages.length); pIdx++) {
    const p = candidatePages[pIdx];
    if (!p || !p.text.trim()) continue;
    const prof = getPageProfile(p);
    const topicHitOnPage = checkTerms.some((term) => prof.foldedText.includes(term));
    if (!topicHitOnPage) continue;

    // Strategy A: Line-based numbered / bulleted / lettered list near a matching lead-in line
    const rawLines = p.text
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter((l) => l.length > 0);

    const itemLineRe = /^(?:(?:\d{1,2}[.)]|\([a-z0-9]{1,2}\)|[a-z][.)]|[•●▪◦\-–—*])\s+)(.+)$/i;

    for (let i = 0; i < rawLines.length; i++) {
      const lineFold = foldText(rawLines[i]);
      let leadHits = 0;
      for (const term of checkTerms) {
        if (lineFold.includes(term)) leadHits++;
      }
      if (leadHits === 0) continue;

      // Collect consecutive list items starting at i+1 (or starting at i if line itself is item 1)
      const items: string[] = [];
      let scanIdx = i;
      let nonItemGap = 0;
      while (scanIdx < rawLines.length && items.length < 7) {
        const l = rawLines[scanIdx];
        const im = itemLineRe.exec(l);
        if (im && im[1].trim().length >= 3) {
          const itemClean = im[1].trim();
          items.push(itemClean.length > 150 ? itemClean.slice(0, 147).trimEnd() + "…" : itemClean);
          nonItemGap = 0;
        } else if (items.length > 0) {
          // Stop if we hit a non-list line after already collecting >= 2 items
          if (items.length >= 2 || nonItemGap >= 1) break;
          nonItemGap++;
        } else if (scanIdx > i + 2) {
          break;
        }
        scanIdx++;
      }

      if (items.length >= 2) {
        const sc = leadHits * 8 + Math.min(5, items.length) * 2.5 - pIdx * 1.2;
        if (!best || sc > best.score) {
          const leadTitle = rawLines[i].replace(/[:;]+$/, "").trim();
          best = {
            score: sc,
            fact: {
              kind: "list",
              label: leadTitle.length > 88 ? leadTitle.slice(0, 85).trimEnd() + "…" : leadTitle,
              items,
              page: p.page,
              highlight: makeAnchor(rawLines[i]),
              section: sectionTitleForPage(p.page, outline, p) || undefined,
            },
          };
        }
      }
    }

    // Strategy B: Inline enumerated prose ("four conditions: (1) mutual exclusion, (2) hold and wait, ...")
    // or ("three steps: tokenize, embed, and index.")
    const sents = prof.denoisedSentences;
    for (let sIdx = 0; sIdx < sents.length; sIdx++) {
      const sent = sents[sIdx];
      const sf = prof.denoisedSentencesFolded[sIdx];
      let hits = 0;
      for (const term of checkTerms) {
        if (sf.includes(term)) hits++;
      }
      if (hits === 0) continue;

      // Inline (1) ... (2) ... (3) ... OR colon-separated comma/semicolon list
      const numberedSplit = sent.match(/\(\d+\)\s*[^();.]+|\b\d+[.)]\s*[^;.\n]+/g);
      let inlineItems: string[] = [];
      let leadLabel = "";

      if (numberedSplit && numberedSplit.length >= 2) {
        const firstIdx = sent.indexOf(numberedSplit[0]);
        leadLabel = sent.slice(0, Math.max(0, firstIdx)).replace(/[:;,\-\s]+$/, "").trim();
        inlineItems = numberedSplit
          .slice(0, 7)
          .map((seg) =>
            seg
              .replace(/^(?:\(\d+\)|\d+[.)])\s*/, "")
              .replace(/[,;.\s]+$/, "")
              .replace(/^(?:and|và)\s+/i, "")
              .trim()
          )
          .filter((x) => x.length >= 3);
      } else {
        const colonIdx = sent.indexOf(":");
        if (colonIdx > 10 && colonIdx < sent.length - 12) {
          const head = sent.slice(0, colonIdx).trim();
          const tail = sent.slice(colonIdx + 1).replace(/\.$/, "").trim();
          const splitSep = tail.includes(";") ? /;\s*(?:and\s+|và\s+)?/i : /,\s*(?:and\s+|và\s+)?|\s+(?:and|và)\s+/i;
          const parts = tail
            .split(splitSep)
            .map((x) => x.replace(/^\(\d+\)\s*|\b\d+[.)]\s*/, "").trim())
            .filter((x) => x.length >= 3 && x.length <= 120);
          if (parts.length >= 2 && parts.length <= 7) {
            leadLabel = head;
            inlineItems = parts.map((x) => x[0].toUpperCase() + x.slice(1));
          }
        }
      }

      if (inlineItems.length >= 2) {
        const sc = hits * 8 + Math.min(5, inlineItems.length) * 2.2 - pIdx * 1.2;
        if (!best || sc > best.score) {
          best = {
            score: sc,
            fact: {
              kind: "list",
              label:
                leadLabel.length > 88
                  ? leadLabel.slice(0, 85).trimEnd() + "…"
                  : leadLabel || t("Key points"),
              items: inlineItems,
              page: p.page,
              highlight: makeAnchor(sent),
              section: sectionTitleForPage(p.page, outline, p) || undefined,
            },
          };
        }
      }
    }
  }

  return best?.fact ?? null;
}

/**
 * Extracts a pinpointed exact formula / Big-O complexity OR quantified numeric metric
 * from the top matched pages when the user asks a specific factual/quantitative question.
 */
export function extractFormulaOrMetricAnswer(
  rawQuery: string,
  candidatePages: IndexedPage[],
  outline: OutlineItem[],
  extraTerms: string[] = []
): DirectAnswerFact | null {
  const answerType = classifyExpectedAnswerType(rawQuery);
  if (answerType !== "formula" && answerType !== "table_metric") return null;

  const queryTerms = Array.from(new Set([...contentTerms(rawQuery), ...extraTerms.map(foldText)]));
  if (queryTerms.length === 0) return null;

  let best: { score: number; fact: DirectAnswerFact } | null = null;

  for (let pIdx = 0; pIdx < Math.min(5, candidatePages.length); pIdx++) {
    const p = candidatePages[pIdx];
    if (!p || !p.text.trim()) continue;
    const prof = getPageProfile(p);
    const sents = prof.denoisedSentences;
    const sentsFolded = prof.denoisedSentencesFolded;

    for (let sIdx = 0; sIdx < sents.length; sIdx++) {
      const sent = sents[sIdx];
      const sf = sentsFolded[sIdx];
      let hits = 0;
      for (const term of queryTerms) {
        if (sf.includes(term)) hits++;
      }
      if (hits === 0) continue;

      if (answerType === "formula") {
        const bigO = BIG_O_RE.exec(sent);
        const eq = !bigO ? EQUATION_EXPR_RE.exec(sent) : null;
        const matchedVal = bigO?.[0] || eq?.[0]?.trim();
        if (!matchedVal) continue;
        const sc = hits * 6 + (bigO ? 9 : 6) - pIdx * 1.5;
        if (!best || sc > best.score) {
          best = {
            score: sc,
            fact: {
              kind: "formula",
              label: bigO ? t("Complexity") : t("Formula"),
              value: matchedVal,
              page: p.page,
              highlight: makeAnchor(sent),
              section: sectionTitleForPage(p.page, outline, p) || undefined,
            },
          };
        }
      } else if (answerType === "table_metric") {
        const qVal = QUANTIFIED_VALUE_RE.exec(sent);
        if (!qVal) continue;
        // Require at least 2 matching query terms (or 1 strong term + exact metric match) to avoid random numbers
        if (hits < 2 && queryTerms.length >= 2) continue;
        const sc = hits * 6 + 6 - pIdx * 1.5;
        if (!best || sc > best.score) {
          best = {
            score: sc,
            fact: {
              kind: "metric",
              label: t("Key value"),
              value: qVal[0].trim(),
              page: p.page,
              highlight: makeAnchor(sent),
              section: sectionTitleForPage(p.page, outline, p) || undefined,
            },
          };
        }
      }
    }
  }

  return best?.fact ?? null;
}

/**
 * Unified Direct Fact Extractor: tries Table-Cell QA -> Enumerated List -> Formula/Metric
 * and returns the highest-precision structured fact when one cleanly answers the prompt.
 */
export function extractDirectAnswerFact(
  rawQuery: string,
  candidatePages: IndexedPage[],
  allPages: IndexedPage[],
  outline: OutlineItem[],
  extraTerms: string[] = []
): { fact: DirectAnswerFact; matchedTable?: ExtractedPdfTable } | null {
  const answerType = classifyExpectedAnswerType(rawQuery);

  // 1. Enumerated lists first when the reader explicitly asked for conditions / steps / types
  if (answerType === "list") {
    const listFact = extractEnumeratedListAnswer(rawQuery, candidatePages, outline, extraTerms);
    if (listFact) return { fact: listFact };
  }

  // 2. Direct table-cell lookup (checks matched pages first, then full doc tables)
  const tablePool = candidatePages.length > 0 ? [...candidatePages, ...allPages] : allPages;
  const seenPg = new Set<number>();
  const dedupTablePool = tablePool.filter((p) => {
    if (!p || seenPg.has(p.page)) return false;
    seenPg.add(p.page);
    return true;
  });
  const tableHit = extractDirectTableCellAnswer(rawQuery, dedupTablePool, outline, extraTerms);
  if (tableHit) {
    return { fact: tableHit.fact, matchedTable: tableHit.table };
  }

  // 3. Exact Big-O complexity, formula, or quantified metric from prose
  const proseFact = extractFormulaOrMetricAnswer(rawQuery, candidatePages, outline, extraTerms);
  if (proseFact) return { fact: proseFact };

  return null;
}

export interface PassageRerankResult {
  page: number;
  passageScore: number;
  bestPassage: string;
  bestHighlight: string;
}

/**
 * Zero-Download Late-Interaction Passage Reranker (ColBERT-inspired):
 * Splits each top candidate page into overlapping 2-sentence passages and scores every passage by:
 *  - MaxSim term coverage (exact + prefix stem + alias terms)
 *  - Proximity span tightness (all query terms appearing inside the same 2-sentence window)
 *  - Answer-type structural match (list / Big-O / equation / quantified metric)
 *  - Optional 2.2 MB potion-base-2M semantic cosine score
 */
export function rerankCandidatePagesByPassage(
  rawQuery: string,
  candidatePages: IndexedPage[],
  coreTerms: string[],
  expandedTerms: string[],
  semanticScorer?: SemanticSentenceScorer
): Map<number, PassageRerankResult> {
  const results = new Map<number, PassageRerankResult>();
  if (candidatePages.length === 0 || (coreTerms.length === 0 && expandedTerms.length === 0)) {
    return results;
  }

  const answerType = classifyExpectedAnswerType(rawQuery);
  const uniqueCore = Array.from(new Set(coreTerms.map(foldText).filter((w) => w.length >= 2)));
  const uniqueExpanded = Array.from(
    new Set(expandedTerms.map(foldText).filter((w) => w.length >= 3 && !uniqueCore.includes(w)))
  );

  for (let pIdx = 0; pIdx < candidatePages.length; pIdx++) {
    const p = candidatePages[pIdx];
    if (!p || !p.text.trim()) continue;
    const prof = getPageProfile(p);
    const sents = prof.denoisedSentences;
    const sentsFolded = prof.denoisedSentencesFolded;
    if (sents.length === 0) continue;

    let bestScore = -1;
    let bestPassage = sents[0];
    let bestAnchorSent = sents[0];

    const windowCount = Math.min(sents.length, 32);
    for (let i = 0; i < windowCount; i++) {
      const s1 = sents[i];
      const s2 = i + 1 < windowCount ? sents[i + 1] : "";
      const winText = s2 ? `${s1} ${s2}` : s1;
      const winFold = s2 ? `${sentsFolded[i]} ${sentsFolded[i + 1]}` : sentsFolded[i];
      if (winFold.length < 18) continue;

      let coreMatched = 0;
      let sc = 0;
      const hitOffsets: number[] = [];

      for (const term of uniqueCore) {
        const idx = winFold.indexOf(term);
        if (idx !== -1) {
          coreMatched++;
          hitOffsets.push(idx);
          sc += term.length >= 5 ? 5.2 : 3.6;
        } else if (term.length >= 6) {
          const stem = term.slice(0, term.length - 2);
          const sIdx = winFold.indexOf(stem);
          if (sIdx !== -1) {
            coreMatched += 0.75;
            hitOffsets.push(sIdx);
            sc += 3.2;
          }
        }
      }

      for (const exp of uniqueExpanded) {
        if (winFold.includes(exp)) {
          sc += 2.2;
        }
      }

      if (sc <= 0 && !semanticScorer) continue;

      // MaxSim coverage completeness bonus: passage covering ALL/most core concepts wins decisively
      if (uniqueCore.length >= 2) {
        const coverage = coreMatched / uniqueCore.length;
        if (coverage >= 0.95) sc += 9.5;
        else if (coverage >= 0.65) sc += 4.5;
      }

      // Tight span proximity bonus within the 2-sentence window
      if (hitOffsets.length >= 2) {
        hitOffsets.sort((a, b) => a - b);
        const span = hitOffsets[hitOffsets.length - 1] - hitOffsets[0];
        if (span <= 55) sc += 5.5;
        else if (span <= 120) sc += 2.5;
      }

      // Answer-type structural alignment bonus
      if (answerType === "formula" && (BIG_O_RE.test(winText) || EQUATION_EXPR_RE.test(winText))) {
        sc += 6.5;
      } else if (answerType === "table_metric" && QUANTIFIED_VALUE_RE.test(winText)) {
        sc += 5.5;
      } else if (
        answerType === "list" &&
        (/(?:\(\d+\)|\b\d+[.)]\s|[•●▪]\s)/.test(winText) || winText.includes(":"))
      ) {
        sc += 4.5;
      }

      // Optional 2.2 MB potion-base-2M semantic passage similarity
      if (semanticScorer && (coreMatched > 0 || windowCount <= 12)) {
        sc += Math.max(0, semanticScorer(rawQuery, winText.slice(0, 260))) * 11;
      }

      if (sc > bestScore) {
        bestScore = sc;
        bestPassage = winText;
        // Pick whichever of the 2 sentences in the winning window has the higher lexical hit density as anchor
        const h1 = uniqueCore.filter((t) => sentsFolded[i].includes(t)).length;
        const h2 = s2 ? uniqueCore.filter((t) => sentsFolded[i + 1].includes(t)).length : -1;
        bestAnchorSent = h2 > h1 && s2 ? s2 : s1;
      }
    }

    if (bestScore > 0) {
      results.set(p.page, {
        page: p.page,
        passageScore: bestScore,
        bestPassage,
        bestHighlight: makeAnchor(bestAnchorSent),
      });
    }
  }

  return results;
}
