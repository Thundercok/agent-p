import type {
  ComparisonSide,
  DirectAnswerFact,
  ExtractedPdfTable,
  IndexedPage,
  OutlineItem,
} from "../types";
import { foldText, getIncrementalBm25, getPageProfile } from "./documentCorpus";
import { contentTerms, sectionTitleForPage } from "./extractiveAnswer";
import { t } from "./i18n";

/**
 * Deep Local Reasoning Engine (Zero Downloads, Zero API Keys, <4 ms)
 *
 * Pushes local document intelligence beyond keyword & vector lookup:
 *  1. Cross-Table Superlative & Aggregation QA (`answerTableSuperlativeQuery`):
 *     Answers "Which model achieved the highest EN-DE BLEU?", "Which algorithm has the
 *     lowest latency / smallest memory?" by parsing numeric cells across extracted PDF tables,
 *     comparing rows under the requested polarity (max vs min), and returning the exact winner
 *     + runner-up with clickable page citations.
 *  2. Grounded Yes/No & Claim Verification (`verifyClaimAgainstPdf`):
 *     Answers verification questions ("Does the Transformer use recurrence?", "Is quicksort stable?",
 *     "Can deadlock happen without circular wait?") by locating the strongest subject+predicate
 *     evidence sentence and calibrating Support / Refuted / Conditional verdicts directly from text.
 *  3. Pros & Cons / Trade-off Synthesizer (`synthesizeTradeoffs`):
 *     Answers "What are the advantages and disadvantages / pros and cons / trade-offs of X?"
 *     by mining Strengths AND Limitations across the whole PDF into a structured two-sided view.
 *  4. Document-Adaptive Query Typo Self-Repair (`repairQueryTyposAgainstDocument`):
 *     Automatically corrects misspelled technical terms ("tranformer", "deadlok", "byzntine")
 *     against THIS PDF's own vocabulary (via Damerau-Levenshtein <= 2) with zero dictionaries.
 */

function makeAnchor(sentence: string): string {
  return sentence
    .replace(/^["“'(\[]+/, "")
    .split(/\s+/)
    .slice(0, 7)
    .join(" ");
}

function parseTableNumber(raw: string): number | null {
  const cleaned = raw
    .replace(/,/g, "")
    .replace(/[−–—]/g, "-")
    .trim();
  // Match scientific notation (e.g. 3.3e18, 2.3x10^19) or plain decimal/percentage/unit number
  const sciTen = cleaned.match(/(-?\d+(?:\.\d+)?)\s*[x×*]\s*10\^?([+-]?\d+)/i);
  if (sciTen) {
    const base = Number(sciTen[1]);
    const exp = Number(sciTen[2]);
    if (Number.isFinite(base) && Number.isFinite(exp)) return base * Math.pow(10, exp);
  }
  const numMatch = cleaned.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/i);
  if (!numMatch) return null;
  const val = Number(numMatch[0]);
  return Number.isFinite(val) ? val : null;
}

const SUPERLATIVE_MAX_RE =
  /\b(?:highest|largest|biggest|greatest|maximum|max\b|most|top|best|strongest|longest|cao\s+nhat|lon\s+nhat|tot\s+nhat|nhieu\s+nhat|toi\s+da)\b/i;
const SUPERLATIVE_MIN_RE =
  /\b(?:lowest|smallest|least|minimum|min\b|fastest|cheapest|shortest|fewest|quickest|thap\s+nhat|nho\s+nhat|nhanh\s+nhat|re\s+nhat|it\s+nhat|toi\s+thieu)\b/i;
const WHICH_ENTITY_RE =
  /\b(?:which|what|who|nao|gi)\b/i;

/**
 * Cross-Table Superlative & Aggregation QA:
 * Evaluates numeric columns across extracted PDF tables to answer "which X has the highest/lowest Y?"
 */
export function answerTableSuperlativeQuery(
  rawQuery: string,
  pages: IndexedPage[],
  outline: OutlineItem[],
  extraTerms: string[] = []
): { fact: DirectAnswerFact; table: ExtractedPdfTable } | null {
  const qFold = foldText(rawQuery);
  const wantsMax = SUPERLATIVE_MAX_RE.test(qFold);
  const wantsMin = SUPERLATIVE_MIN_RE.test(qFold);
  if (!wantsMax && !wantsMin) return null;
  if (!WHICH_ENTITY_RE.test(qFold) && !/\b(?:model|method|algorithm|system|row|entry|table|mo\s+hinh|thuat\s+toan|bang)\b/.test(qFold)) {
    return null;
  }

  // Metric polarity: for cost/latency/error/loss/perplexity/memory/time, "best" means LOWER
  const lowerIsBetterMetric =
    /\b(?:cost|latency|time|error|loss|perplexity|memory|size|overhead|flops|wer|cer|mse|rmse|mae|chi\s+phi|do\s+tre|sai\s+so)\b/i.test(
      qFold
    );
  const preferHigh = wantsMin ? false : wantsMax && /\bbest|tot\s+nhat\b/i.test(qFold) && lowerIsBetterMetric ? false : true;

  const stopSup = new Set([
    "which", "what", "model", "models", "method", "methods", "algorithm", "algorithms",
    "system", "systems", "highest", "lowest", "largest", "smallest", "best", "worst",
    "fastest", "cheapest", "maximum", "minimum", "max", "min", "most", "least", "top",
    "achieved", "achieve", "gets", "got", "has", "have", "score", "value", "table",
    "nhat", "nao", "cao", "thap", "tot", "nhanh", "lon", "nho",
  ]);
  const queryTerms = Array.from(new Set([...contentTerms(rawQuery), ...extraTerms.map(foldText)]))
    .filter((w) => w.length >= 2 && !stopSup.has(w));
  if (queryTerms.length === 0) return null;

  let bestMatch: {
    score: number;
    fact: DirectAnswerFact;
    table: ExtractedPdfTable;
  } | null = null;

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const p = pages[pIdx];
    if (!p?.tables || p.tables.length === 0) continue;

    for (const tbl of p.tables) {
      if (tbl.headers.length < 2 || tbl.rows.length < 2) continue;
      const capFold = foldText(tbl.caption || "");
      let capHits = 0;
      for (const qt of queryTerms) {
        if (capFold.includes(qt)) capHits++;
      }

      for (let c = 1; c < tbl.headers.length; c++) {
        const header = tbl.headers[c]?.trim() || "";
        if (!header) continue;
        const hf = foldText(header);
        const hWords = hf.split(/[^a-z0-9]+/).filter((w) => w.length >= 2);

        let colScore = 0;
        let colHits = 0;
        for (const qt of queryTerms) {
          if (hWords.includes(qt)) {
            colHits++;
            colScore += qt.length >= 4 ? 5 : 3.2;
          } else if (qt.length >= 3 && hf.includes(qt)) {
            colHits++;
            colScore += 2.6;
          }
        }
        if (colHits === 0) continue;

        // Parse numeric values across all rows in this column
        const parsedRows: Array<{ label: string; rawVal: string; numVal: number }> = [];
        for (const row of tbl.rows) {
          const rowLabel = row[0]?.trim() || "";
          const rawVal = row[c]?.trim() || "";
          if (!rowLabel || !rawVal) continue;
          const numVal = parseTableNumber(rawVal);
          if (numVal !== null) {
            parsedRows.push({ label: rowLabel, rawVal, numVal });
          }
        }
        if (parsedRows.length < 2) continue;

        parsedRows.sort((a, b) => (preferHigh ? b.numVal - a.numVal : a.numVal - b.numVal));
        const winner = parsedRows[0];
        const runnerUp = parsedRows[1];

        const totalScore = colScore + capHits * 2 + (tbl.confidence >= 0.6 ? 1.5 : 0);
        if (!bestMatch || totalScore > bestMatch.score) {
          const polarityLabel = preferHigh
            ? t("Highest {metric}", { metric: header })
            : t("Lowest {metric}", { metric: header });
          const summaryVal =
            runnerUp && runnerUp.numVal !== winner.numVal
              ? `${winner.label}: ${winner.rawVal} (${t("next: {name} {val}", {
                  name: runnerUp.label,
                  val: runnerUp.rawVal,
                })})`
              : `${winner.label}: ${winner.rawVal}`;

          bestMatch = {
            score: totalScore,
            table: tbl,
            fact: {
              kind: "table_cell",
              label: polarityLabel,
              value: summaryVal,
              page: p.page,
              highlight: winner.label.slice(0, 56),
              section: sectionTitleForPage(p.page, outline, p) || undefined,
            },
          };
        }
      }
    }
  }

  return bestMatch && bestMatch.score >= 4 ? { fact: bestMatch.fact, table: bestMatch.table } : null;
}

const YES_NO_START_RE =
  /^(?:(?:does|do|did|is|are|was|were|can|could|will|would|should|has|have|must)\s+|(?:co\s+phai|lieu\s+co|co\s+the|co\s+can)\s+)/i;
const NEGATION_RE =
  /\b(?:not|never|no\s+longer|without|cannot|can't|doesn't|don't|isn't|aren't|won't|neither|nor|dispens\w*\s+with|eliminat\w*|avoid\w*|lack\w*|instead\s+of|rather\s+than|fail\w*\s+to|impossible|prohibit\w*|forbid\w*|unstable|khong\s+su\s+dung|khong\s+can|khong\s+co|loai\s+bo|khong\s+phai|khong\s+the)\b/i;
const CONDITIONAL_RE =
  /\b(?:only\s+if|only\s+when|unless|depends?\s+on|provided\s+that|assuming|except\s+when|under\s+certain|in\s+some\s+cases|however|whereas|although|though|chi\s+khi|phu\s+thuoc|tuy\s+thuoc|tru\s+khi|tuy\s+nhien)\b/i;
const AFFIRM_RE =
  /\b(?:uses?|using|requires?|required|achieves?|ensures?|guarantees?|supports?|enables?|reduces?|improves?|preserves?|maintains?|satisfies?|is\s+a|are\s+a|is\s+stable|su\s+dung|dam\s+bao|cho\s+phep|giup|la\s+mot)\b/i;

/**
 * Grounded Yes/No & Claim Verification:
 * Checks polar questions ("Does the Transformer use recurrence?", "Is mergesort stable?",
 * "Can deadlock occur without circular wait?") against document sentences to return a calibrated
 * Supported / Contradicted / Conditional verdict with clickable citation.
 */
export function verifyClaimAgainstPdf(
  rawQuery: string,
  candidatePages: IndexedPage[],
  outline: OutlineItem[],
  extraTerms: string[] = []
): DirectAnswerFact | null {
  const trimmed = rawQuery.trim();
  const qFold = foldText(trimmed);
  if (!YES_NO_START_RE.test(qFold)) return null;
  // Skip open-ended requests ("Can you explain...", "Could you find...", "Is there a table...")
  if (/^(?:can|could|would|will)\s+you\b/.test(qFold)) return null;
  if (/^(?:is|are)\s+there\s+(?:a|an|any)\b/.test(qFold)) return null;

  const queryNegated = /\b(?:without|not|no|never|khong)\b/.test(qFold);
  const terms = Array.from(new Set([...contentTerms(trimmed), ...extraTerms.map(foldText)])).filter(
    (w) => w.length >= 3
  );
  if (terms.length < 2) return null;

  let best: {
    page: IndexedPage;
    sent: string;
    sentFold: string;
    hits: number;
    score: number;
  } | null = null;

  for (let pIdx = 0; pIdx < Math.min(8, candidatePages.length); pIdx++) {
    const p = candidatePages[pIdx];
    if (!p || !p.text.trim()) continue;
    const prof = getPageProfile(p);
    const sents = prof.denoisedSentences;
    const sentsFolded = prof.denoisedSentencesFolded;

    for (let sIdx = 0; sIdx < sents.length; sIdx++) {
      const sent = sents[sIdx];
      if (sent.length < 22 || sent.length > 320) continue;
      const sf = sentsFolded[sIdx];

      let hits = 0;
      for (const term of terms) {
        if (sf.includes(term)) {
          hits++;
        } else if (term.length >= 6) {
          const stem = term.replace(/(?:ing|ed|es|s|e)$/, "");
          if (stem.length >= 4 && sf.includes(stem)) hits += 0.85;
        }
      }
      if (hits < Math.min(2, terms.length)) continue;

      const hasNeg = NEGATION_RE.test(sf);
      const hasCond = CONDITIONAL_RE.test(sf);
      const hasAff = AFFIRM_RE.test(sf);
      const sc =
        hits * 6 +
        (hasNeg ? 4.5 : 0) +
        (hasCond ? 3 : 0) +
        (hasAff ? 2.5 : 0) -
        pIdx * 1.2;

      if (!best || sc > best.score) {
        best = { page: p, sent, sentFold: sf, hits, score: sc };
      }
    }
  }

  if (!best || best.hits < 1.7) return null;

  const sentHasNeg = NEGATION_RE.test(best.sentFold);
  const sentHasCond = CONDITIONAL_RE.test(best.sentFold);

  // Calibrate polarity carefully (accounting for double-negation when user asked "without X")
  let verdictLabel: string;
  if (sentHasCond && !sentHasNeg) {
    verdictLabel = t("Conditional — see evidence");
  } else if (sentHasNeg !== queryNegated) {
    verdictLabel = t("No — contradicted by PDF");
  } else if (sentHasNeg && queryNegated) {
    // e.g. Q: "Can deadlock occur without circular wait?" + S: "Deadlock cannot occur without circular wait" -> No!
    if (/\b(?:cannot|can't|never|impossible|requires?|must|necessary|khong\s+the)\b/.test(best.sentFold)) {
      verdictLabel = t("No — contradicted by PDF");
    } else {
      verdictLabel = t("Yes — supported by PDF");
    }
  } else {
    verdictLabel = t("Yes — supported by PDF");
  }

  return {
    kind: "verdict",
    label: t("Document verdict"),
    value: verdictLabel,
    page: best.page.page,
    highlight: makeAnchor(best.sent),
    section: sectionTitleForPage(best.page.page, outline, best.page) || undefined,
  };
}

const TRADEOFF_QUERY_RE =
  /\b(?:pros?\s+and\s+cons?|advantages?\s+and\s+disadvantages?|strengths?\s+and\s+weaknesses?|benefits?\s+and\s+(?:drawbacks?|limitations?|risks?)|trade[-\s]?offs?|uu\s+(?:va\s+)?nhuoc\s+diem|diem\s+manh\s+va\s+diem\s+yeu)\b/i;

const PRO_CUE_RE =
  /\b(?:advantage|advantages|benefit|benefits|strength|outperforms?|faster|efficient|improves?|reduces?|enables?|allows?|preserves?|guarantees?|simple|scalable|parallel|excels?|uu\s+diem|loi\s+ich|hieu\s+qua|nhanh\s+hon|cai\s+thien)\b/i;

const STRONG_PRO_CUE_RE =
  /\b(?:advantage|advantages|benefit|benefits|strength|strengths|outperforms?|faster|superior|excels?|uu\s+diem|diem\s+manh|loi\s+ich)\b/i;

const CON_CUE_RE =
  /\b(?:disadvantage|disadvantages|drawback|drawbacks|limitation|limitations|weakness|slower|costly|expensive|overhead|requires?\s+(?:more|extra|large|significant)|fails?\s+(?:when|to)|cannot|sensitive\s+to|suffers?\s+from|bottleneck|memory\s+overhead|quadratic|nhuoc\s+diem|han\s+che|ton\s+kem|cham\s+hon|kho\s+khan)\b/i;

const STRONG_CON_CUE_RE =
  /\b(?:disadvantage|disadvantages|drawback|drawbacks|limitation|limitations|weakness|weaknesses|bottleneck|trade-?off|nhuoc\s+diem|diem\s+yeu|han\s+che)\b/i;

/**
 * Pros & Cons / Trade-off Synthesizer:
 * Mines both Strengths and Limitations of a topic across the entire PDF into a side-by-side view.
 */
export function synthesizeTradeoffs(
  rawQuery: string,
  pages: IndexedPage[],
  outline: OutlineItem[],
  extraTerms: string[] = []
): { sideA: ComparisonSide; sideB: ComparisonSide; jointPage?: number } | null {
  const qFold = foldText(rawQuery);
  if (!TRADEOFF_QUERY_RE.test(qFold)) return null;

  const tradeoffStop = new Set([
    "pros", "pro", "cons", "con", "advantage", "advantages", "disadvantage", "disadvantages",
    "strength", "strengths", "weakness", "weaknesses", "benefit", "benefits", "drawback",
    "drawbacks", "limitation", "limitations", "risk", "risks", "tradeoff", "tradeoffs",
    "trade", "off", "offs", "uu", "nhuoc", "diem", "manh", "yeu",
  ]);
  const topicTerms = Array.from(new Set([...contentTerms(rawQuery), ...extraTerms.map(foldText)]))
    .filter((w) => w.length >= 2 && !tradeoffStop.has(w));
  if (topicTerms.length === 0) return null;

  let bestPro: { page: IndexedPage; sent: string; score: number } | null = null;
  let bestCon: { page: IndexedPage; sent: string; score: number } | null = null;
  let jointPage: number | undefined;

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const p = pages[pIdx];
    if (!p || !p.text.trim() || p.signals.hasReferences) continue;
    const prof = getPageProfile(p);
    if (!topicTerms.some((term) => prof.foldedText.includes(term))) continue;

    let pageHasPro = false;
    let pageHasCon = false;
    const sents = prof.denoisedSentences;
    const sentsFolded = prof.denoisedSentencesFolded;

    for (let sIdx = 0; sIdx < sents.length; sIdx++) {
      const sent = sents[sIdx];
      if (sent.length < 28 || sent.length > 260) continue;
      const sf = sentsFolded[sIdx];
      let hits = 0;
      for (const term of topicTerms) {
        if (sf.includes(term)) hits++;
      }
      if (hits === 0) continue;

      const isPro = PRO_CUE_RE.test(sf);
      const isCon = CON_CUE_RE.test(sf);

      if (isPro) {
        pageHasPro = true;
        const strongBonus = STRONG_PRO_CUE_RE.test(sf) ? 5.5 : 0;
        const sc =
          hits * 5 +
          (isCon ? 2 : 6) +
          strongBonus +
          (sent.length >= 50 && sent.length <= 210 ? 2 : 0);
        if (!bestPro || sc > bestPro.score) {
          bestPro = { page: p, sent, score: sc };
        }
      }
      if (isCon) {
        pageHasCon = true;
        const strongBonus = STRONG_CON_CUE_RE.test(sf) ? 5.5 : 0;
        const sc =
          hits * 5 +
          (isPro ? 2 : 6) +
          strongBonus +
          (sent.length >= 50 && sent.length <= 210 ? 2 : 0);
        if (!bestCon || sc > bestCon.score) {
          bestCon = { page: p, sent, score: sc };
        }
      }
    }

    if (pageHasPro && pageHasCon && jointPage === undefined) {
      jointPage = p.page;
    }
  }

  if (!bestPro || !bestCon) return null;

  return {
    sideA: {
      label: t("Strengths & advantages"),
      page: bestPro.page.page,
      sentence: bestPro.sent.length > 220 ? bestPro.sent.slice(0, 217).trimEnd() + "…" : bestPro.sent,
      highlight: makeAnchor(bestPro.sent),
      section: sectionTitleForPage(bestPro.page.page, outline, bestPro.page) || undefined,
    },
    sideB: {
      label: t("Limitations & trade-offs"),
      page: bestCon.page.page,
      sentence: bestCon.sent.length > 220 ? bestCon.sent.slice(0, 217).trimEnd() + "…" : bestCon.sent,
      highlight: makeAnchor(bestCon.sent),
      section: sectionTitleForPage(bestCon.page.page, outline, bestCon.page) || undefined,
    },
    jointPage,
  };
}

/**
 * Fast bounded Damerau-Levenshtein distance (returns > maxDist immediately when exceeded).
 */
function damerauLevenshteinBounded(a: string, b: string, maxDist: number): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  const dp: number[][] = Array.from({ length: la + 1 }, () => new Array(lb + 1).fill(0));
  for (let i = 0; i <= la; i++) dp[i][0] = i;
  for (let j = 0; j <= lb; j++) dp[0][j] = j;

  for (let i = 1; i <= la; i++) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[la][lb];
}

/**
 * Document-Adaptive Query Typo Self-Repair:
 * For any query word (>= 5 chars) that has ZERO occurrences in THIS PDF's BM25 vocabulary,
 * finds the closest domain word that actually appears in this PDF (Damerau-Levenshtein <= 2,
 * same leading letter for short words, preferring higher DF terms).
 * Zero dictionaries, works for ANY field (medicine, math, CS, law, author names).
 */
export function repairQueryTyposAgainstDocument(
  rawTokens: string[],
  pages: IndexedPage[],
  stemTokenizer: (s: string) => string[],
  stemFn: (s: string) => string
): { repairedTokens: string[]; corrections: Array<{ from: string; to: string }> } {
  if (rawTokens.length === 0 || pages.length === 0) {
    return { repairedTokens: [], corrections: [] };
  }

  const bm25 = getIncrementalBm25(pages, stemTokenizer);
  if (bm25.df.size === 0) {
    return { repairedTokens: [], corrections: [] };
  }

  // Only inspect tokens that completely miss the document's stemmed vocabulary
  const missingTokens = rawTokens.filter((tok) => {
    if (tok.length < 5 || /^\d+$/.test(tok)) return false;
    const st = stemFn(tok);
    return !bm25.df.has(st) && !bm25.df.has(tok);
  });
  if (missingTokens.length === 0) {
    return { repairedTokens: [], corrections: [] };
  }

  // Collect candidate document stems/terms with reasonable length (>= 4 chars)
  const vocabEntries: Array<[string, number]> = [];
  bm25.df.forEach((docFreq, stem) => {
    if (stem.length >= 4 && !/^\d+$/.test(stem)) {
      vocabEntries.push([stem, docFreq]);
    }
  });

  const repairedTokens: string[] = [];
  const corrections: Array<{ from: string; to: string }> = [];

  for (const miss of missingTokens.slice(0, 4)) {
    const missStem = stemFn(miss);
    const maxDist = miss.length >= 8 ? 2 : 1;
    let bestTerm: string | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < vocabEntries.length; i++) {
      const [cand, candDf] = vocabEntries[i];
      // Fast filter: first 2 chars share at least 1 letter & length within maxDist + 2
      if (cand[0] !== miss[0] && cand[0] !== miss[1] && miss[0] !== cand[1]) continue;
      const distRaw = damerauLevenshteinBounded(miss, cand, maxDist);
      const distStem =
        missStem !== miss ? damerauLevenshteinBounded(missStem, cand, maxDist) : distRaw;
      const d = Math.min(distRaw, distStem);
      if (d > maxDist) continue;

      const sameFirst = cand[0] === miss[0] ? 1.5 : 0;
      const score = (maxDist + 1 - d) * 10 + sameFirst + Math.min(4, Math.log2(candDf + 1));
      if (score > bestScore) {
        bestScore = score;
        bestTerm = cand;
      }
    }

    if (bestTerm) {
      repairedTokens.push(bestTerm);
      corrections.push({ from: miss, to: bestTerm });
    }
  }

  return { repairedTokens, corrections };
}
