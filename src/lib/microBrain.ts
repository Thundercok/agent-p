import type {
  ClosestPageHint,
  ConfidenceBand,
  ExtractedPdfTable,
  ExtractiveCitation,
  IndexedPage,
  MatchRole,
  MicroBrief,
  OutlineItem,
  PrerequisiteRef,
  QuizCard,
} from "../types";
import {
  classifyMatchRole,
  classifyQueryIntent,
  contentTerms,
  sectionTitleForPage,
} from "./extractiveAnswer";
import { documentLooksVietnamese, trimToSentence } from "./aiText";
import { expandCrossLingualQuery } from "./crossLingual";
import { t } from "./i18n";
import { locatePagesLocally } from "./localPageLocator";
import {
  denoisePdfProse,
  foldText,
  getIncrementalDefinitions,
  getPageProfile,
  hasWholeConcept,
  splitSmartSentences,
} from "./documentCorpus";
import { formatTableAsMarkdown } from "./tableExtractor";
import {
  expandVagueConceptBridge,
  parseRelationalPrompt,
  type RelationalPrompt,
} from "./queryIntelligence";
import { findConceptBridgePath, resolveQueryAliases } from "./documentGraph";
import { extractDirectAnswerFact } from "./precisionQa";
import { answerTableSuperlativeQuery, verifyClaimAgainstPdf } from "./deepReasoning";

export { denoisePdfProse };

/**
 * Zero-Wait On-Device Micro-Brain:
 * Pushes tiny client-side models (zero-download TextRank + 2.2 MB potion-base-2M + 135M SmolLM2)
 * to deliver instant page takeaways, jargon prerequisite linking, interactive study flashcards,
 * selection breakdowns, follow-up QA, and surgical RAG context packing for 135M generation.
 */

export type SemanticSentenceScorer = (query: string, sentence: string) => number;

function fold(str: string): string {
  return foldText(str);
}

const COMMON_GLUE = new Set([
  "the", "and", "for", "that", "this", "with", "from", "are", "was", "were", "have", "has",
  "had", "not", "but", "can", "will", "would", "could", "should", "may", "might", "must",
  "all", "any", "each", "some", "such", "than", "then", "them", "they", "their", "there",
  "these", "those", "into", "onto", "over", "under", "between", "through", "during", "before",
  "after", "above", "below", "about", "because", "while", "where", "which", "when", "what",
  "who", "how", "why", "also", "only", "other", "more", "most", "much", "many", "very",
  "just", "even", "still", "both", "first", "second", "third", "next", "last", "same",
  "different", "using", "used", "make", "makes", "show", "shows", "shown", "given", "note",
  "thus", "hence", "therefore", "however", "since", "page", "section", "chapter", "figure",
  "table", "example", "problem", "case", "form", "value", "values", "number", "numbers",
  "result", "results", "following", "called", "known", "every", "another", "consider",
  "suppose", "assume", "true", "false", "equal", "equals", "definition", "theorem", "lemma",
  "proof", "corollary", "proposition",
  // Vietnamese common words
  "cua", "trong", "cho", "nhung", "khi", "thi", "den", "mot", "cac", "vao", "nay", "voi",
  "khong", "duoc", "nhieu", "hon", "cung", "nhau", "theo", "bang", "hinh", "trang", "chuong",
  "phan", "bai", "sach", "tai", "lieu", "dinh", "nghia", "chung", "minh",
]);

export function splitMicroSentences(text: string): string[] {
  return splitSmartSentences(text, true);
}

function makeHighlightAnchor(sentence: string): string {
  // Keep up to 24 clean words so spanMatch.ts can pulse-highlight the entire exact cited sentence
  // (contiguous match for <=14 words, head+tail edge match for longer sentences).
  return sentence
    .replace(/^["“'(\[]+/, "")
    .replace(/…+$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .split(/\s+/)
    .slice(0, 24)
    .join(" ");
}

export function bandForConfidence(conf: number): ConfidenceBand {
  if (conf >= 0.72) return "high";
  if (conf >= 0.48) return "medium";
  return "low";
}

function termSet(text: string): Set<string> {
  return new Set(
    fold(text)
      .split(/[^a-z0-9\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/u)
      .filter((w) => w.length >= 3 && !COMMON_GLUE.has(w))
  );
}

function jaccardOverlap(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  a.forEach((w) => {
    if (b.has(w)) inter++;
  });
  return inter / Math.min(a.size, b.size);
}

/**
 * Runs fast TextRank sentence centrality over a page's sentences (O(S^2) with S <= 40, <1ms),
 * optionally boosted by semantic cohesion and structural signals (definitions, theorems, conclusions).
 */
function rankPageSentences(
  page: IndexedPage,
  sentences: string[],
  semanticScore?: SemanticSentenceScorer
): number[] {
  const n = Math.min(sentences.length, 48);
  if (n === 0) return [];
  const sets = sentences.slice(0, n).map(termSet);
  const headingNorm = fold(page.headings.join(" "));
  const headingTerms = termSet(headingNorm);

  // Pairwise similarity graph
  const weights: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  const rowSums = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const sim = jaccardOverlap(sets[i], sets[j]);
      if (sim > 0.08) {
        weights[i][j] = sim;
        weights[j][i] = sim;
        rowSums[i] += sim;
        rowSums[j] += sim;
      }
    }
  }

  // 8 power-iteration steps of damped TextRank (d = 0.85)
  let scores = new Float64Array(n).fill(1 / n);
  for (let iter = 0; iter < 8; iter++) {
    const next = new Float64Array(n).fill(0.15 / n);
    for (let i = 0; i < n; i++) {
      if (rowSums[i] <= 0) continue;
      const share = (0.85 * scores[i]) / rowSums[i];
      for (let j = 0; j < n; j++) {
        if (weights[i][j] > 0) next[j] += share * weights[i][j];
      }
    }
    scores = next;
  }

  // Normalize TextRank to [0, 1] and fuse with structural + heading + optional semantic signals
  const maxRank = Math.max(1e-6, ...scores);
  const headingQuery = page.headings[0] || "";
  const out = new Array<number>(sentences.length).fill(0);

  for (let i = 0; i < n; i++) {
    const s = sentences[i];
    const norm = fold(s);
    let sc = (scores[i] / maxRank) * 10;

    // Position prior: opening thesis & closing takeaway sentences carry high signal
    if (i === 0) sc += 2.6;
    else if (i === 1) sc += 1.4;
    else if (i === n - 1 && n >= 4) sc += 1.2;

    // Heading alignment
    if (headingTerms.size > 0) {
      let hHits = 0;
      headingTerms.forEach((w) => {
        if (sets[i].has(w)) hHits++;
      });
      sc += Math.min(4.5, hHits * 1.8);
    }

    // Structural pedagogy signals (definitions, theorems, conclusions, key mechanisms)
    if (/\b(definition\s*\d*|is\s+defined\s+(?:as|to\s+be)|we\s+define|means\s+that|denoted\s+by|dinh\s*nghia)\b/.test(norm)) {
      sc += 6.5;
    }
    if (/\b(theorem|lemma|corollary|proposition|dinh\s*ly|bo\s*de)\b/.test(norm)) {
      sc += 5.5;
    }
    if (/\b(in\s+conclusion|we\s+conclude|key\s+takeaway|main\s+result|importantly|crucially|ket\s*luan|tom\s+lai)\b/.test(norm)) {
      sc += 4.5;
    }
    if (/\b(because|therefore|thus|converges|guarantees|implies|works\s+by|vi\s+vay|do\s+do)\b/.test(norm)) {
      sc += 2.4;
    }

    // Sweet-spot readability length
    if (s.length >= 55 && s.length <= 220) sc += 1.8;

    // Optional 2.2 MB potion-base-2M boost toward the section heading
    if (semanticScore && headingQuery.length >= 4) {
      sc += Math.max(0, semanticScore(headingQuery, s)) * 5;
    }

    out[i] = sc;
  }

  return out;
}

/**
 * Automatically finds earlier pages in the same PDF that formally define or first introduce
 * key technical terms appearing on the current page (or inside a highlighted selection).
 *
 * Uses the incremental book-level formal definition registry FIRST (<0.2ms even on 1,048p books,
 * preserving multi-word English & Vietnamese concepts like "Khóa chết" and "Shannon entropy"),
 * falling back to cached per-page profiles only on pages with definitional/heading markers.
 */
export function findEarlierPrerequisites(
  sourceText: string,
  currentPage: number,
  allPages: IndexedPage[],
  outline: OutlineItem[],
  limit = 4
): PrerequisiteRef[] {
  if (currentPage <= 1 || allPages.length < 2) return [];

  const srcFolded = fold(sourceText);
  if (srcFolded.length < 3) return [];

  const pageByNum = new Map<number, IndexedPage>();
  for (let i = 0; i < allPages.length; i++) {
    const p = allPages[i];
    if (p) pageByNum.set(p.page, p);
  }

  const found: (PrerequisiteRef & { key: string; score: number })[] = [];
  const usedTerms = new Set<string>();
  const matchedPageSnippets = new Set<string>();

  // Pass 1: O(D) lookup against incremental book-level formal definition registry
  const bookDefs = getIncrementalDefinitions(allPages);
  for (let i = 0; i < bookDefs.length; i++) {
    const def = bookDefs[i];
    if (def.page >= currentPage) break;
    if (def.key.length < 2 || !hasWholeConcept(srcFolded, def.key)) continue;

    // Avoid duplicate aliases pointing to the exact same definition sentence on the same page
    const sentKey = `${def.page}:${def.highlight}`;
    if (matchedPageSnippets.has(sentKey)) {
      // If a longer multi-word label matches the same sentence, upgrade the displayed term
      const existing = found.find(
        (f) => f.page === def.page && f.highlight === def.highlight
      );
      if (existing && def.key.length > existing.key.length) {
        existing.term = def.term;
        existing.key = def.key;
        existing.score += 1.5;
      }
      continue;
    }

    matchedPageSnippets.add(sentKey);
    usedTerms.add(def.key);
    const ep = pageByNum.get(def.page);
    const wordBonus = Math.min(4, def.key.split(/\s+/).length * 1.6);
    const earlyBonus = Math.max(0, 3 - (def.page / Math.max(1, currentPage)) * 3);
    found.push({
      key: def.key,
      term: def.term,
      page: def.page,
      snippet: def.snippet,
      highlight: def.highlight,
      section: sectionTitleForPage(def.page, outline, ep) || undefined,
      score: 16 + wordBonus + earlyBonus,
    });
  }

  // Pass 2: Fallback scan only if formal definition registry didn't fill `limit`
  if (found.length < limit) {
    const rawTokens = sourceText
      .normalize("NFC")
      .split(/[^A-Za-zÀ-Ỹà-ỹ0-9-]+/)
      .filter((w) => w.length >= 5);

    const freq = new Map<string, { display: string; count: number; isCapitalized: boolean }>();
    for (let i = 0; i < rawTokens.length; i++) {
      const tok = rawTokens[i];
      const key = fold(tok);
      if (key.length < 5 || /^\d+$/.test(key) || COMMON_GLUE.has(key) || usedTerms.has(key)) continue;
      const prev = freq.get(key);
      const isCap = /^[A-ZÀ-Ỹ]/.test(tok);
      if (prev) {
        prev.count++;
        if (isCap) prev.isCapitalized = true;
      } else {
        freq.set(key, { display: tok, count: 1, isCapitalized: isCap });
      }
    }

    const candidateTerms = Array.from(freq.entries())
      .sort(
        (a, b) =>
          b[1].count * 2 +
          (b[1].isCapitalized ? 1 : 0) -
          (a[1].count * 2 + (a[1].isCapitalized ? 1 : 0))
      )
      .slice(0, 12);

    if (candidateTerms.length > 0) {
      const defPattern =
        /\b(definition\s*\d*|is\s+defined\s+(?:as|to\s+be)|we\s+define|means\s+that|measures\s+the|refers\s+to|is\s+called|denoted\s+by|dinh\s*nghia|la\s+mot)\b/i;

      // Pre-filter to earlier pages that actually contain definitional or heading structure
      const candidatePages: IndexedPage[] = [];
      for (let i = 0; i < allPages.length; i++) {
        const ep = allPages[i];
        if (!ep || ep.page >= currentPage || ep.text.length <= 30 || ep.signals.hasReferences) continue;
        const prof = getPageProfile(ep);
        if (prof.flags.hasDefMarker || prof.flags.hasInlineDef || ep.headings.length > 0) {
          candidatePages.push(ep);
        }
      }

      for (let tIdx = 0; tIdx < candidateTerms.length; tIdx++) {
        if (found.length >= limit * 2) break;
        const [termKey, info] = candidateTerms[tIdx];
        if (usedTerms.has(termKey)) continue;
        let best: (PrerequisiteRef & { key: string; score: number }) | null = null;

        for (let pIdx = 0; pIdx < candidatePages.length; pIdx++) {
          const ep = candidatePages[pIdx];
          const prof = getPageProfile(ep);
          if (!prof.foldedText.includes(termKey)) continue;

          const sents = prof.denoisedSentences;
          const sentsFolded = prof.denoisedSentencesFolded;
          const headingHit = prof.headingsFolded.includes(termKey);

          for (let sIdx = 0; sIdx < sents.length; sIdx++) {
            const sNorm = sentsFolded[sIdx];
            if (!sNorm.includes(termKey)) continue;

            let sc = 0;
            if (defPattern.test(sNorm)) sc += 12;
            if (headingHit) sc += 5;
            sc += Math.max(0, 3 - (ep.page / Math.max(1, currentPage)) * 3);
            if (sc < 10) continue;

            const sent = sents[sIdx];
            const sentKey = `${ep.page}:${makeHighlightAnchor(sent)}`;
            if (matchedPageSnippets.has(sentKey)) continue;

            if (!best || sc > best.score) {
              const cleanDisplay =
                info.display.charAt(0).toUpperCase() + info.display.slice(1).toLowerCase();
              best = {
                key: termKey,
                term: cleanDisplay,
                page: ep.page,
                snippet: sent.length > 180 ? sent.slice(0, 177).trimEnd() + "…" : sent,
                highlight: makeHighlightAnchor(sent),
                section: sectionTitleForPage(ep.page, outline, ep) || undefined,
                score: sc,
              };
            }
          }
          if (best && best.score >= 14) break;
        }

        if (best) {
          usedTerms.add(termKey);
          matchedPageSnippets.add(`${best.page}:${best.highlight}`);
          found.push(best);
        }
      }
    }
  }

  found.sort((a, b) => b.score - a.score || a.page - b.page);
  const dedup: PrerequisiteRef[] = [];
  const usedPages = new Set<number>();
  for (let i = 0; i < found.length; i++) {
    if (dedup.length >= limit) break;
    const item = found[i];
    const pageCount = dedup.filter((d) => d.page === item.page).length;
    if (pageCount >= 2 || usedPages.size >= limit) continue;
    usedPages.add(item.page);
    dedup.push({
      term: item.term,
      page: item.page,
      snippet: item.snippet,
      highlight: item.highlight,
      section: item.section,
    });
  }
  return dedup;
}

/**
 * Generates 2–3 instant, zero-download interactive study flashcards straight from a page's
 * formal definitions, theorems, cause-effect mechanisms, and key takeaways.
 */
export function generateQuizCards(
  page: IndexedPage,
  sentences: string[],
  rankedIndices: number[]
): QuizCard[] {
  const cards: QuizCard[] = [];
  const usedSentences = new Set<string>();

  const pushCard = (card: QuizCard, rawSentence: string) => {
    if (cards.length >= 3 || usedSentences.has(rawSentence)) return;
    usedSentences.add(rawSentence);
    cards.push(card);
  };

  for (const idx of rankedIndices) {
    if (cards.length >= 3) break;
    const s = sentences[idx];
    if (!s || s.length < 32) continue;

    // 1. Formal Definition pattern: "Definition 2.1: Shannon entropy measures ..." or "X is defined as ..."
    const defLabelMatch = s.match(
      /^(?:Definition|Def\.|Định\s*nghĩa)\s*[\dA-Z.]*\s*[:.—–\-]\s*([A-Za-zÀ-Ỹà-ỹ0-9\s-]{3,42}?)\s+(?:is|are|measures|refers|denotes|means|describes|là|đo)/i
    );
    if (defLabelMatch) {
      const subject = defLabelMatch[1].trim();
      pushCard(
        {
          question: t("What is {term}?", { term: subject }),
          answer: s,
          page: page.page,
          highlight: makeHighlightAnchor(s),
          kind: "definition",
        },
        s
      );
      continue;
    }

    const inlineDefMatch = s.match(
      /^(?:A|An|The|In\s+[\w\s]+,\s+(?:a|an|the)?)?\s*([A-Za-zÀ-Ỹà-ỹ][A-Za-zÀ-Ỹà-ỹ0-9\s-]{2,38}?)\s+(?:is\s+defined\s+(?:as|to\s+be)|refers\s+to|means\s+that|is\s+called|được\s+định\s+nghĩa\s+là)\s+(.+)/i
    );
    if (inlineDefMatch && inlineDefMatch[1].split(/\s+/).length <= 5) {
      const subject = inlineDefMatch[1].trim();
      pushCard(
        {
          question: t("How is {term} defined on p. {n}?", { term: subject, n: page.page }),
          answer: s,
          page: page.page,
          highlight: makeHighlightAnchor(s),
          kind: "definition",
        },
        s
      );
      continue;
    }

    // 2. Theorem / Lemma / Corollary pattern
    const thmMatch = s.match(
      /^((?:Theorem|Lemma|Corollary|Proposition|Định\s*lý|Bổ\s*đề)\s*[\dA-Z.]*)\s*(?:\([^)]+\))?\s*[:.—–\-]\s*(.+)/i
    );
    if (thmMatch) {
      const label = thmMatch[1].trim();
      pushCard(
        {
          question: t("What does {label} state?", { label }),
          answer: s,
          page: page.page,
          highlight: makeHighlightAnchor(s),
          kind: "concept",
        },
        s
      );
      continue;
    }

    // 3. Mechanism / Condition pattern ("... converges ... when ...", "... works by ...", "... because ...")
    const mechMatch = s.match(
      /^(?:A|An|The)?\s*([A-Za-zÀ-Ỹà-ỹ][A-Za-zÀ-Ỹà-ỹ0-9\s-]{3,40}?)\s+(?:converges|solves|works\s+by|achieves|guarantees|uses|reduces|prevents|hoạt\s+động|giải\s+quyết)\b/i
    );
    if (mechMatch && mechMatch[1].split(/\s+/).length <= 5) {
      const subject = mechMatch[1].trim();
      pushCard(
        {
          question: t("How does {term} work according to p. {n}?", { term: subject, n: page.page }),
          answer: s,
          page: page.page,
          highlight: makeHighlightAnchor(s),
          kind: "mechanism",
        },
        s
      );
      continue;
    }
  }

  // Ensure at least 1 crisp concept-check card on substantive prose pages
  if (cards.length === 0 && rankedIndices.length > 0) {
    const top = sentences[rankedIndices[0]];
    const topic = page.headings[0] || t("Page {n}", { n: page.page });
    if (top) {
      pushCard(
        {
          question: t("What is the core takeaway of “{topic}”?", { topic: topic.slice(0, 56) }),
          answer: top,
          page: page.page,
          highlight: makeHighlightAnchor(top),
          kind: "concept",
        },
        top
      );
    }
  }

  return cards;
}

const pageBriefCache = new Map<string, MicroBrief | null>();
const MAX_PAGE_BRIEF_CACHE = 32;

function stripFlattenedTablePrefix(sent: string, tables: ExtractedPdfTable[] | undefined): string {
  if (!tables || tables.length === 0) return sent;
  let cleaned = sent;
  for (const tbl of tables) {
    const headerSeq = tbl.headers.join(" ").trim();
    const lastRow = tbl.rows[tbl.rows.length - 1];
    const lastCell = lastRow ? lastRow.filter(Boolean).slice(-1)[0]?.trim() : "";
    if (headerSeq.length >= 8 && cleaned.includes(headerSeq)) {
      const lastCellIdx = lastCell ? cleaned.lastIndexOf(lastCell) : -1;
      if (lastCellIdx >= 0) {
        const afterTable = cleaned.slice(lastCellIdx + lastCell.length).trim();
        cleaned = afterTable.length >= 24 ? afterTable : "";
      } else {
        cleaned = "";
      }
    }
  }
  return cleaned;
}

/**
 * Instant Zero-Wait Page Brief: TextRank takeaways + earlier-page prerequisites + quiz flashcards.
 * Memoized in a bounded 32-entry LRU keyed on page content hash & book fingerprint.
 */
export function synthesizePageBrief(
  page: IndexedPage,
  allPages: IndexedPage[],
  outline: OutlineItem[],
  semanticScore?: SemanticSentenceScorer
): MicroBrief | null {
  const profile = getPageProfile(page);
  const firstHash = allPages[0] ? getPageProfile(allPages[0]).contentHash : "";
  const cacheKey = `${page.page}:${profile.contentHash}:${allPages.length}:${firstHash}:${outline.length}:${semanticScore ? 1 : 0}`;
  if (pageBriefCache.has(cacheKey)) {
    const cached = pageBriefCache.get(cacheKey)!;
    pageBriefCache.delete(cacheKey);
    pageBriefCache.set(cacheKey, cached);
    return cached;
  }

  const sentences = profile.denoisedSentences;
  if (sentences.length === 0) {
    pageBriefCache.set(cacheKey, null);
    return null;
  }

  const scores = rankPageSentences(page, sentences, semanticScore);
  const rankedIndices = sentences
    .map((_, idx) => idx)
    .sort((a, b) => scores[b] - scores[a] || a - b);

  const section = sectionTitleForPage(page.page, outline, page) || undefined;
  const chosenIndices: number[] = [];
  const chosenSets: Set<string>[] = [];

  for (const idx of rankedIndices) {
    if (chosenIndices.length >= 4) break;
    const sSet = termSet(sentences[idx]);
    if (chosenSets.some((prev) => jaccardOverlap(prev, sSet) >= 0.58)) continue;
    chosenIndices.push(idx);
    chosenSets.push(sSet);
  }

  const headlineIdx = chosenIndices[0] ?? 0;
  const headlineRaw = sentences[headlineIdx] || sentences[0];
  const headline = headlineRaw.length > 240 ? headlineRaw.slice(0, 237).trimEnd() + "…" : headlineRaw;

  // Present bullet takeaways in natural reading order
  const orderedIndices = [...chosenIndices].sort((a, b) => a - b);
  const bullets: ExtractiveCitation[] = [];
  for (const idx of orderedIndices) {
    const sent = stripFlattenedTablePrefix(sentences[idx], page.tables);
    if (sent.length < 18) continue;
    bullets.push({
      page: page.page,
      sentence: sent.length > 230 ? sent.slice(0, 227).trimEnd() + "…" : sent,
      highlight: makeHighlightAnchor(sent),
      role: classifyMatchRole(page, "explore", sent),
      section,
    });
  }

  const prerequisites = findEarlierPrerequisites(page.text, page.page, allPages, outline, 4);
  const quizCards = generateQuizCards(page, sentences, rankedIndices);

  const brief: MicroBrief = {
    kind: "page",
    headline,
    bullets,
    prerequisites,
    quizCards,
    ...(page.tables && page.tables.length > 0 ? { tables: page.tables } : {}),
    scope: "page",
  };
  if (pageBriefCache.size >= MAX_PAGE_BRIEF_CACHE) {
    const oldest = pageBriefCache.keys().next().value;
    if (oldest !== undefined) pageBriefCache.delete(oldest);
  }
  pageBriefCache.set(cacheKey, brief);
  return brief;
}

/**
 * Instant Zero-Wait Selection Explainer: unpacks any highlighted passage using surrounding page
 * elaborations + earlier-page definitions of technical terms inside the selection.
 */
export function explainSelectionInstantly(
  selectedText: string,
  page: IndexedPage,
  allPages: IndexedPage[],
  outline: OutlineItem[],
  semanticScore?: SemanticSentenceScorer
): MicroBrief | null {
  const cleanSel = denoisePdfProse(selectedText);
  if (!cleanSel) return null;

  const selNorm = fold(cleanSel);
  const selTerms = termSet(cleanSel);
  const pageProfile = getPageProfile(page);
  const sentences = pageProfile.denoisedSentences;
  const sentencesFolded = pageProfile.denoisedSentencesFolded;
  const section = sectionTitleForPage(page.page, outline, page) || undefined;

  const scored = sentences
    .map((sent, idx) => {
      const sNorm = sentencesFolded[idx];
      // Avoid merely echoing the exact selected substring verbatim when other context exists
      const isExactEcho = sNorm === selNorm || (selNorm.length >= 28 && sNorm.includes(selNorm) && sent.length <= cleanSel.length + 24);
      const sTerms = termSet(sent);
      let sc = jaccardOverlap(selTerms, sTerms) * 14;
      if (semanticScore) {
        sc += Math.max(0, semanticScore(cleanSel, sent)) * 10;
      }
      if (/\b(for\s+example|that\s+is|in\s+other\s+words|means\s+that|because|therefore|this\s+means|specifically|vi\s+du|nghia\s+la)\b/.test(sNorm)) {
        sc += 4;
      }
      if (isExactEcho) sc -= 8;
      return { sent, idx, sc, sTerms };
    })
    .filter((item) => item.sc > 1.2)
    .sort((a, b) => b.sc - a.sc || a.idx - b.idx);

  const bullets: ExtractiveCitation[] = [];
  const chosenSets: Set<string>[] = [];
  for (const item of scored) {
    if (bullets.length >= 3) break;
    if (chosenSets.some((prev) => jaccardOverlap(prev, item.sTerms) >= 0.65)) continue;
    chosenSets.push(item.sTerms);
    bullets.push({
      page: page.page,
      sentence: item.sent.length > 230 ? item.sent.slice(0, 227).trimEnd() + "…" : item.sent,
      highlight: makeHighlightAnchor(item.sent),
      role: classifyMatchRole(page, "definition", item.sent),
      section,
    });
  }

  const prerequisites = findEarlierPrerequisites(cleanSel, page.page, allPages, outline, 4);

  // If the page had no separate context sentence, still show the passage's own enclosing sentence or prerequisites
  if (bullets.length === 0 && prerequisites.length === 0) {
    const enclosing = sentences.find((s) => fold(s).includes(selNorm.slice(0, 24)));
    if (enclosing) {
      bullets.push({
        page: page.page,
        sentence: enclosing.length > 230 ? enclosing.slice(0, 227).trimEnd() + "…" : enclosing,
        highlight: makeHighlightAnchor(enclosing),
        role: classifyMatchRole(page, "explore", enclosing),
        section,
      });
    } else {
      return null;
    }
  }

  const headline =
    bullets[0]?.sentence ||
    (prerequisites[0]
      ? `${prerequisites[0].term}: ${prerequisites[0].snippet}`
      : cleanSel);

  return {
    kind: "selection",
    headline,
    bullets,
    prerequisites,
    quizCards: [],
  };
}

export interface FollowUpOptions {
  /** Previous follow-up question in the session for seamless pronoun / topic continuity. */
  previousQuestion?: string;
  /** Rolling history of recent follow-up questions (newest last) for multi-turn continuity. */
  previousQuestions?: string[];
  /** Top page numbers from dense semantic embeddings (potion-base-2M) to enable semantic book-wide QA. */
  semanticPageHints?: number[];
  /** Automatically expand beyond active page ± 1 when the answer lives elsewhere in the PDF. */
  allowBookFallback?: boolean;
}

interface DetectedCrossRef {
  kind: "table" | "figure" | "theorem" | "equation" | "section";
  number: string;
  label: string;
  captionRe: RegExp;
  mentionRe: RegExp;
}

const CROSS_REF_RE =
  /\b(table|tab\.?|bảng|bang|figure|fig\.?|hình|hinh|theorem|định\s*lý|dinh\s*ly|lemma|equation|eq\.?|section|sec\.?|mục|muc)\s*(\d+(?:\.\d+)*)\b/i;

const PRONOUN_FOLLOWUP_RE =
  /\b(it|its|this|that|these|those|they|them|their|same|above|previous|nó|cái này|điều này|phương pháp này)\b/i;

const BROAD_BOOK_QUERY_RE =
  /\b(whole\s+(?:book|pdf|paper|document)|across\s+(?:the\s+)?(?:paper|book|chapters|sections)|where\s+else|elsewhere|throughout|all\s+tables|all\s+figures|compare\s+with|overall|toàn\s+bộ|ở\s+đâu\s+khác)\b/i;

function detectCrossReference(question: string): DetectedCrossRef | null {
  const m = CROSS_REF_RE.exec(question);
  if (!m) return null;
  const rawKind = fold(m[1]).replace(/\.$/, "");
  const num = m[2];
  const escapedNum = num.replace(/\./g, "\\.");

  if (/^(?:table|tab|bang)$/.test(rawKind)) {
    return {
      kind: "table",
      number: num,
      label: `Table ${num}`,
      captionRe: new RegExp(`^(?:table|tab\\.?|bang)\\s*${escapedNum}\\b`, "i"),
      mentionRe: new RegExp(`\\b(?:table|tab\\.?|bang)\\s*${escapedNum}\\b`, "i"),
    };
  }
  if (/^(?:figure|fig|hinh)$/.test(rawKind)) {
    return {
      kind: "figure",
      number: num,
      label: `Figure ${num}`,
      captionRe: new RegExp(`^(?:figure|fig\\.?|hinh)\\s*${escapedNum}\\b`, "i"),
      mentionRe: new RegExp(`\\b(?:figure|fig\\.?|hinh)\\s*${escapedNum}\\b`, "i"),
    };
  }
  if (/^(?:theorem|dinh\s*ly|lemma)$/.test(rawKind)) {
    return {
      kind: "theorem",
      number: num,
      label: `${m[1].charAt(0).toUpperCase()}${m[1].slice(1)} ${num}`,
      captionRe: new RegExp(`^(?:theorem|lemma|dinh\\s*ly)\\s*${escapedNum}\\b`, "i"),
      mentionRe: new RegExp(`\\b(?:theorem|lemma|dinh\\s*ly)\\s*${escapedNum}\\b`, "i"),
    };
  }
  if (/^(?:equation|eq)$/.test(rawKind)) {
    return {
      kind: "equation",
      number: num,
      label: `Equation ${num}`,
      captionRe: new RegExp(`(?:^|\\()\\s*(?:equation|eq\\.?)?\\s*${escapedNum}\\s*(?:\\)|:)`, "i"),
      mentionRe: new RegExp(`\\b(?:equation|eq\\.?)\\s*\\(?${escapedNum}\\)?\\b`, "i"),
    };
  }
  return {
    kind: "section",
    number: num,
    label: `Section ${num}`,
    captionRe: new RegExp(`^(?:section\\s+|sec\\.?\\s+|muc\\s+)?${escapedNum}\\b`, "i"),
    mentionRe: new RegExp(`\\b(?:section|sec\\.?|muc)\\s*${escapedNum}\\b`, "i"),
  };
}

function summarizeTableOneLine(table: ExtractedPdfTable): string {
  const colSummary = table.headers.slice(0, 5).join(", ");
  const sampleRow = table.rows[0]
    ? table.headers
        .slice(0, 4)
        .map((h, i) => `${h}: ${table.rows[0][i] ?? ""}`)
        .filter((pair) => !pair.endsWith(": "))
        .join("; ")
    : "";
  const prefix = table.caption ? `${table.caption} — ` : "";
  const body = sampleRow
    ? `${table.rows.length} rows (${colSummary}); e.g. ${sampleRow}.`
    : `${table.rows.length} rows across ${table.headers.length} columns (${colSummary}).`;
  const combined = `${prefix}${body}`;
  return combined.length > 235 ? combined.slice(0, 232).trimEnd() + "…" : combined;
}

function matchTablesForQuery(
  pages: IndexedPage[],
  terms: string[],
  crossRef: DetectedCrossRef | null,
  explicitTableIntent = false
): ExtractedPdfTable[] {
  const scored: { table: ExtractedPdfTable; score: number }[] = [];
  for (const p of pages) {
    if (!p?.tables || p.tables.length === 0) continue;
    for (const tbl of p.tables) {
      const capFold = fold(tbl.caption || "");
      const headFold = fold(`${tbl.caption || ""} ${tbl.headers.join(" ")}`);
      const bodyFold = fold(
        `${tbl.caption || ""} ${tbl.headers.join(" ")} ${tbl.rows
          .slice(0, 8)
          .map((r) => r.join(" "))
          .join(" ")}`
      );
      let sc = 0;
      if (crossRef?.kind === "table") {
        if (crossRef.captionRe.test(capFold)) sc += 60;
        else if (crossRef.mentionRe.test(capFold)) sc += 45;
      }
      let termHits = 0;
      let headHits = 0;
      for (const term of terms) {
        if (bodyFold.includes(term)) {
          termHits++;
          if (headFold.includes(term)) {
            headHits++;
            sc += capFold.includes(term) ? 10 : 7;
          } else {
            sc += 4;
          }
        }
      }
      const minRequiredHits = Math.max(2, Math.min(3, Math.ceil(terms.length * 0.5)));
      const strongMatch =
        sc >= 45 ||
        (explicitTableIntent && termHits >= 2) ||
        (termHits >= minRequiredHits && (headHits >= 1 || termHits >= 3)) ||
        (explicitTableIntent && termHits >= 1 && terms.length <= 2);
      if (strongMatch) {
        scored.push({ table: tbl, score: sc });
      }
    }
  }
  scored.sort((a, b) => b.score - a.score || a.table.page - b.table.page);
  return scored.slice(0, 2).map((s) => s.table);
}

/**
 * Resolves an explicit reference ("Table 2", "Figure 1", "Theorem 3", "Section 4")
 * across the entire indexed document so readers never have to flip manually or change scope.
 */
function resolveCrossReferenceAnswer(
  ref: DetectedCrossRef,
  question: string,
  allPages: IndexedPage[],
  outline: OutlineItem[],
  semanticScore?: SemanticSentenceScorer
): MicroBrief | null {
  const validPages = allPages.filter((p) => p && p.text.trim().length > 0);
  if (validPages.length === 0) return null;

  const qTerms = contentTerms(question);
  const matchedTables: ExtractedPdfTable[] = [];
  let ownerPage: IndexedPage | null = null;
  let ownerScore = -1;
  let ownerCaption = "";

  for (const p of validPages) {
    let sc = 0;
    let cap = "";

    if (ref.kind === "table" && p.tables) {
      for (const tbl of p.tables) {
        if (tbl.caption && ref.captionRe.test(fold(tbl.caption))) {
          sc = Math.max(sc, 100);
          cap = tbl.caption;
          matchedTables.push(tbl);
        }
      }
    }

    for (const c of p.captions) {
      if (ref.captionRe.test(fold(c))) {
        sc = Math.max(sc, 90);
        if (!cap) cap = c;
      }
    }

    for (const h of p.headings) {
      if (ref.captionRe.test(fold(h))) {
        sc = Math.max(sc, ref.kind === "section" ? 95 : 75);
        if (!cap) cap = h;
      }
    }

    if (sc === 0) {
      const prof = getPageProfile(p);
      if (ref.mentionRe.test(prof.foldedText)) {
        sc = 35;
      }
    }

    if (sc > ownerScore) {
      ownerScore = sc;
      ownerPage = p;
      ownerCaption = cap;
    }
  }

  if (!ownerPage || ownerScore <= 0) return null;

  const bullets: ExtractiveCitation[] = [];
  const section = sectionTitleForPage(ownerPage.page, outline, ownerPage) || undefined;
  const roleForRef =
    ref.kind === "table"
      ? "table"
      : ref.kind === "figure"
      ? "figure"
      : ref.kind === "theorem"
      ? "proof"
      : "section";

  // Pull matching tables from the owning page if none matched by caption regex directly
  if (ref.kind === "table" && matchedTables.length === 0 && ownerPage.tables?.length) {
    matchedTables.push(ownerPage.tables[0]);
  }

  if (ownerCaption) {
    bullets.push({
      page: ownerPage.page,
      sentence:
        ownerCaption.length > 235 ? ownerCaption.slice(0, 232).trimEnd() + "…" : ownerCaption,
      highlight: makeHighlightAnchor(ownerCaption),
      role: roleForRef,
      section,
    });
  } else if (matchedTables[0]) {
    const summary = summarizeTableOneLine(matchedTables[0]);
    bullets.push({
      page: matchedTables[0].page,
      sentence: summary,
      highlight: makeHighlightAnchor(matchedTables[0].caption || matchedTables[0].headers.join(" ")),
      role: "table",
      section,
    });
  }

  // Pull supporting sentences on the owning page (and any page mentioning the reference with discussion)
  const candPages = [ownerPage];
  for (const p of validPages) {
    if (p.page === ownerPage.page) continue;
    if (ref.mentionRe.test(getPageProfile(p).foldedText)) {
      candPages.push(p);
      if (candPages.length >= 4) break;
    }
  }

  const scoredSents: { page: IndexedPage; sent: string; sc: number; sSet: Set<string> }[] = [];
  for (const p of candPages) {
    const prof = getPageProfile(p);
    for (let i = 0; i < prof.denoisedSentences.length; i++) {
      const rawSent = prof.denoisedSentences[i];
      const sent = stripFlattenedTablePrefix(rawSent, p.tables);
      if (sent.length < 20) continue;
      const sFold = fold(sent);
      if (ownerCaption && sFold === fold(ownerCaption)) continue;
      let sc = 0;
      if (ref.mentionRe.test(sFold)) sc += 12;
      if (p.page === ownerPage.page) sc += 4;
      for (const term of qTerms) {
        if (sFold.includes(term)) sc += 3.5;
      }
      if (semanticScore) {
        sc += Math.max(0, semanticScore(question, sent)) * 10;
      }
      if (sc >= 6) {
        scoredSents.push({ page: p, sent, sc, sSet: termSet(sent) });
      }
    }
  }

  scoredSents.sort((a, b) => b.sc - a.sc || a.page.page - b.page.page);
  const chosenSets: Set<string>[] = bullets.map((b) => termSet(b.sentence));
  for (const item of scoredSents) {
    if (bullets.length >= 3) break;
    if (chosenSets.some((prev) => jaccardOverlap(prev, item.sSet) >= 0.58)) continue;
    chosenSets.push(item.sSet);
    bullets.push({
      page: item.page.page,
      sentence: item.sent.length > 235 ? item.sent.slice(0, 232).trimEnd() + "…" : item.sent,
      highlight: makeHighlightAnchor(item.sent),
      role: roleForRef,
      section: sectionTitleForPage(item.page.page, outline, item.page) || undefined,
    });
  }

  if (bullets.length === 0 && matchedTables.length === 0) return null;

  const refConf = ownerScore >= 80 ? 0.9 : 0.82;
  return {
    kind: "followup",
    headline: bullets[0]?.sentence || summarizeTableOneLine(matchedTables[0]),
    bullets,
    prerequisites: [],
    quizCards: [],
    ...(matchedTables.length > 0 ? { tables: matchedTables.slice(0, 2) } : {}),
    scope: "crossref",
    referencedLabel: ref.label,
    confidence: refConf,
    confidenceBand: bandForConfidence(refConf),
  };
}

interface RelativeOrOrdinalQuery {
  mode: "previous" | "next" | "current" | "ordinal";
  ordinalIndex?: number; // 0-based, or -1 for last
  kind: "table" | "figure" | "theorem" | "equation" | "section" | "experiment";
}

const ORDINAL_MAP: Record<string, number> = {
  first: 0,
  "1st": 0,
  "dau tien": 0,
  "thu nhat": 0,
  second: 1,
  "2nd": 1,
  "thu hai": 1,
  third: 2,
  "3rd": 2,
  "thu ba": 2,
  fourth: 3,
  "4th": 3,
  "thu tu": 3,
  fifth: 4,
  "5th": 4,
  "thu nam": 4,
  final: -1,
  last: -1,
  "cuoi cung": -1,
};

function normalizeRefKind(raw: string): RelativeOrOrdinalQuery["kind"] | null {
  const k = fold(raw).replace(/\.$/, "").trim();
  if (/^(?:table|tab|bang)$/.test(k)) return "table";
  if (/^(?:figure|fig|hinh)$/.test(k)) return "figure";
  if (/^(?:theorem|lemma|proposition|corollary|dinh\s*ly)$/.test(k)) return "theorem";
  if (/^(?:equation|eq|formula|phuong\s*trinh|cong\s*thuc)$/.test(k)) return "equation";
  if (/^(?:experiment|exp|ablation|thi\s*nghiem)$/.test(k)) return "experiment";
  if (/^(?:section|sec|chapter|muc|chuong)$/.test(k)) return "section";
  return null;
}

const EN_KIND_PATTERN =
  "(table|tab\\.?|figure|fig\\.?|theorem|lemma|proposition|corollary|equation|eq\\.?|formula|experiment|exp\\.?|ablation|section|sec\\.?|chapter)";
const VI_KIND_PATTERN =
  "(bang|hinh|dinh\\s*ly|phuong\\s*trinh|cong\\s*thuc|thi\\s*nghiem|muc|chuong)";

const PREV_EN_A_RE = new RegExp(`\\b(?:the\\s+)?(?:previous|earlier|preceding|prior|above)\\s+${EN_KIND_PATTERN}\\b`, "i");
const PREV_EN_B_RE = new RegExp(`\\b${EN_KIND_PATTERN}\\s+(?:above|before|earlier|on\\s+the\\s+previous\\s+page)\\b`, "i");
const NEXT_EN_RE = new RegExp(`\\b(?:the\\s+)?(?:next|following|upcoming)\\s+${EN_KIND_PATTERN}\\b`, "i");
const CURR_EN_RE = new RegExp(`\\b(?:this|the\\s+current)\\s+${EN_KIND_PATTERN}\\b`, "i");
const ORD_EN_RE = new RegExp(
  `\\b(?:the\\s+)?(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|final|last)\\s+${EN_KIND_PATTERN}\\b`,
  "i"
);

const PREV_VI_RE = new RegExp(`\\b${VI_KIND_PATTERN}\\s+(?:truoc|phia\\s+truoc|o\\s+tren|vua\\s+roi)\\b`, "i");
const NEXT_VI_RE = new RegExp(`\\b${VI_KIND_PATTERN}\\s+(?:tiep\\s+theo|ke\\s+tiep|sau)\\b`, "i");
const CURR_VI_RE = new RegExp(`\\b${VI_KIND_PATTERN}\\s+nay\\b`, "i");
const ORD_VI_RE = new RegExp(
  `\\b${VI_KIND_PATTERN}\\s+(dau\\s+tien|thu\\s+nhat|thu\\s+hai|thu\\s+ba|thu\\s+tu|thu\\s+nam|cuoi\\s+cung)\\b`,
  "i"
);

function detectRelativeOrOrdinalReference(question: string): RelativeOrOrdinalQuery | null {
  const f = fold(question);

  let m = PREV_EN_A_RE.exec(f) || PREV_EN_B_RE.exec(f) || PREV_VI_RE.exec(f);
  if (m) {
    const kind = normalizeRefKind(m[1]);
    if (kind) return { mode: "previous", kind };
  }

  m = NEXT_EN_RE.exec(f) || NEXT_VI_RE.exec(f);
  if (m) {
    const kind = normalizeRefKind(m[1]);
    if (kind) return { mode: "next", kind };
  }

  m = CURR_EN_RE.exec(f) || CURR_VI_RE.exec(f);
  if (m) {
    const kind = normalizeRefKind(m[1]);
    if (kind) return { mode: "current", kind };
  }

  m = ORD_EN_RE.exec(f);
  if (m) {
    const kind = normalizeRefKind(m[2]);
    const ordinalIndex = ORDINAL_MAP[m[1].toLowerCase()];
    if (kind && ordinalIndex !== undefined) {
      return { mode: "ordinal", ordinalIndex, kind };
    }
  }

  m = ORD_VI_RE.exec(f);
  if (m) {
    const kind = normalizeRefKind(m[1]);
    const ordinalIndex = ORDINAL_MAP[m[2].replace(/\s+/g, " ").toLowerCase()];
    if (kind && ordinalIndex !== undefined) {
      return { mode: "ordinal", ordinalIndex, kind };
    }
  }

  return null;
}

interface RefOccurrence {
  page: IndexedPage;
  label: string;
  sentence: string;
  highlight: string;
  role: MatchRole;
  table?: ExtractedPdfTable;
}

const EQUATION_SENTENCE_RE =
  /(?:[a-zα-ωλσμθ]\s*\([^)]{1,24}\)\s*=|\b[a-zα-ω]{1,4}\s*=\s*[^,\s]|∑|∫|√|≈|≤|≥|\b(?:equation|eq\.?)\s*\(?\d+\)?|\(\d+(?:\.\d+)?\)\s*$)/i;

function collectKindOccurrences(
  kind: RelativeOrOrdinalQuery["kind"],
  allPages: IndexedPage[],
  outline: OutlineItem[]
): RefOccurrence[] {
  const validPages = allPages
    .filter((p) => p && p.text.trim().length > 0)
    .slice()
    .sort((a, b) => a.page - b.page);
  const out: RefOccurrence[] = [];

  if (kind === "section" && outline.length > 0) {
    const pageByNum = new Map(validPages.map((p) => [p.page, p]));
    for (const item of outline) {
      const p = pageByNum.get(item.page);
      if (!p) continue;
      const prof = getPageProfile(p);
      const lead =
        prof.denoisedSentences.find((s) => s.length >= 25 && fold(s) !== fold(item.title)) ||
        item.title;
      out.push({
        page: p,
        label: item.title,
        sentence: lead.length > 235 ? lead.slice(0, 232).trimEnd() + "…" : lead,
        highlight: makeHighlightAnchor(item.title),
        role: "section",
      });
    }
    if (out.length > 0) return out;
  }

  for (const p of validPages) {
    const prof = getPageProfile(p);

    if (kind === "table") {
      if (p.tables && p.tables.length > 0) {
        for (const tbl of p.tables) {
          out.push({
            page: p,
            label: tbl.caption || `Table on p. ${p.page}`,
            sentence: summarizeTableOneLine(tbl),
            highlight: makeHighlightAnchor(tbl.caption || tbl.headers.join(" ")),
            role: "table",
            table: tbl,
          });
        }
      } else {
        for (const c of p.captions) {
          if (/^(?:table|tab\.?|bang)\b/i.test(fold(c))) {
            out.push({
              page: p,
              label: c.length > 52 ? c.slice(0, 49).trimEnd() + "…" : c,
              sentence: c.length > 235 ? c.slice(0, 232).trimEnd() + "…" : c,
              highlight: makeHighlightAnchor(c),
              role: "table",
            });
          }
        }
      }
      continue;
    }

    if (kind === "figure") {
      for (const c of p.captions) {
        if (/^(?:figure|fig\.?|hinh)\b/i.test(fold(c))) {
          out.push({
            page: p,
            label: c.length > 52 ? c.slice(0, 49).trimEnd() + "…" : c,
            sentence: c.length > 235 ? c.slice(0, 232).trimEnd() + "…" : c,
            highlight: makeHighlightAnchor(c),
            role: "figure",
          });
        }
      }
      continue;
    }

    if (kind === "theorem") {
      const hit =
        p.headings.find((h) => /^(?:theorem|lemma|proposition|corollary|dinh\s*ly)\b/i.test(fold(h))) ||
        prof.denoisedSentences.find((s) =>
          /^(?:theorem|lemma|proposition|corollary|dinh\s*ly)\b/i.test(fold(s))
        );
      if (hit) {
        out.push({
          page: p,
          label: hit.length > 48 ? hit.slice(0, 45).trimEnd() + "…" : hit,
          sentence: hit.length > 235 ? hit.slice(0, 232).trimEnd() + "…" : hit,
          highlight: makeHighlightAnchor(hit),
          role: "proof",
        });
      }
      continue;
    }

    if (kind === "equation") {
      const eqSent = prof.denoisedSentences.find((s) => EQUATION_SENTENCE_RE.test(s));
      if (eqSent || p.signals.equationScore >= 1.5) {
        const chosen = eqSent || prof.denoisedSentences[0] || p.text.slice(0, 180);
        const eqNum = /\b(?:equation|eq\.?)\s*\(?(\d+(?:\.\d+)?)\)?/i.exec(chosen);
        out.push({
          page: p,
          label: eqNum ? `Equation ${eqNum[1]}` : `Equation on p. ${p.page}`,
          sentence: chosen.length > 235 ? chosen.slice(0, 232).trimEnd() + "…" : chosen,
          highlight: makeHighlightAnchor(chosen),
          role: "proof",
        });
      }
      continue;
    }

    if (kind === "experiment") {
      const expHeading = p.headings.find((h) =>
        /\b(?:experiment|exp\.?|ablation|evaluation|thi\s*nghiem)\b/i.test(fold(h))
      );
      const expSent = prof.denoisedSentences.find((s) =>
        /\b(?:experiment\s*\d+|experiment\s+[a-z]\b|thi\s*nghiem\s*\d+)/i.test(fold(s))
      );
      if (expHeading || expSent) {
        const lead = expSent || prof.denoisedSentences.find((s) => s.length >= 25 && fold(s) !== fold(expHeading || "")) || expHeading!;
        const title = expHeading || (/\bexperiment\s*\d+/i.exec(expSent!)?.[0] ?? `Experiment on p. ${p.page}`);
        out.push({
          page: p,
          label: title.length > 48 ? title.slice(0, 45).trimEnd() + "…" : title,
          sentence: lead.length > 235 ? lead.slice(0, 232).trimEnd() + "…" : lead,
          highlight: makeHighlightAnchor(lead),
          role: "section",
        });
      }
      continue;
    }

    if (kind === "section") {
      for (const h of p.headings) {
        if (h.length < 3 || h.length > 100) continue;
        const lead =
          prof.denoisedSentences.find((s) => s.length >= 25 && fold(s) !== fold(h)) || h;
        out.push({
          page: p,
          label: h,
          sentence: lead.length > 235 ? lead.slice(0, 232).trimEnd() + "…" : lead,
          highlight: makeHighlightAnchor(h),
          role: "section",
        });
      }
    }
  }

  return out;
}

function resolveRelativeOrOrdinalReference(
  question: string,
  currentPage: IndexedPage | undefined,
  allPages: IndexedPage[],
  outline: OutlineItem[],
  semanticScore?: SemanticSentenceScorer
): MicroBrief | null {
  const rel = detectRelativeOrOrdinalReference(question);
  if (!rel) return null;

  const items = collectKindOccurrences(rel.kind, allPages, outline);
  if (items.length === 0) return null;

  const activeNum = currentPage?.page ?? 1;
  let chosen: RefOccurrence | null = null;

  if (rel.mode === "current") {
    chosen =
      items.find((it) => it.page.page === activeNum) ||
      items.filter((it) => it.page.page <= activeNum).slice(-1)[0] ||
      items[0];
  } else if (rel.mode === "previous") {
    const earlier = items.filter((it) => it.page.page < activeNum);
    chosen = earlier.length > 0 ? earlier[earlier.length - 1] : items.find((it) => it.page.page === activeNum) || null;
  } else if (rel.mode === "next") {
    const later = items.filter((it) => it.page.page > activeNum);
    chosen = later.length > 0 ? later[0] : null;
  } else if (rel.mode === "ordinal") {
    const idx = rel.ordinalIndex === -1 ? items.length - 1 : (rel.ordinalIndex ?? 0);
    if (idx >= 0 && idx < items.length) {
      chosen = items[idx];
    }
  }

  if (!chosen) return null;

  const ownerPage = chosen.page;
  const section = sectionTitleForPage(ownerPage.page, outline, ownerPage) || undefined;
  const bullets: ExtractiveCitation[] = [
    {
      page: ownerPage.page,
      sentence: chosen.sentence,
      highlight: chosen.highlight,
      role: chosen.role,
      section,
    },
  ];

  // Add up to 2 supporting sentences from the target page
  const prof = getPageProfile(ownerPage);
  const qTerms = contentTerms(question);
  const chosenSets: Set<string>[] = [termSet(chosen.sentence)];
  const scored: { sent: string; sc: number; sSet: Set<string> }[] = [];
  for (const rawSent of prof.denoisedSentences) {
    const sent = stripFlattenedTablePrefix(rawSent, ownerPage.tables);
    if (sent.length < 22) continue;
    const sSet = termSet(sent);
    if (chosenSets.some((prev) => jaccardOverlap(prev, sSet) >= 0.58)) continue;
    const sFold = fold(sent);
    let sc = 1;
    for (const term of qTerms) {
      if (sFold.includes(term)) sc += 3;
    }
    if (semanticScore) sc += Math.max(0, semanticScore(question, sent)) * 8;
    scored.push({ sent, sc, sSet });
  }
  scored.sort((a, b) => b.sc - a.sc);
  for (const s of scored) {
    if (bullets.length >= 3) break;
    if (chosenSets.some((prev) => jaccardOverlap(prev, s.sSet) >= 0.58)) continue;
    chosenSets.push(s.sSet);
    bullets.push({
      page: ownerPage.page,
      sentence: s.sent.length > 235 ? s.sent.slice(0, 232).trimEnd() + "…" : s.sent,
      highlight: makeHighlightAnchor(s.sent),
      role: chosen.role,
      section,
    });
  }

  const matchedTables = chosen.table
    ? [chosen.table]
    : rel.kind === "table" && ownerPage.tables?.length
    ? [ownerPage.tables[0]]
    : [];

  return {
    kind: "followup",
    headline: bullets[0].sentence,
    bullets,
    prerequisites: [],
    quizCards: [],
    ...(matchedTables.length > 0 ? { tables: matchedTables } : {}),
    scope: "crossref",
    referencedLabel: chosen.label,
  };
}

/**
 * Resolves explicit ("Table 2", "Figure 1", "Section 3"), relative ("the previous equation",
 * "this table", "the next figure"), and ordinal ("the second experiment", "the first table",
 * "the last section") document references across the entire PDF.
 * Shared by both the main top search bar and the follow-up box.
 */
export function resolveDocumentReference(
  question: string,
  currentPage: IndexedPage | undefined,
  allPages: IndexedPage[],
  outline: OutlineItem[],
  semanticScore?: SemanticSentenceScorer
): MicroBrief | null {
  const q = question.trim();
  if (!q) return null;

  const crossRef = detectCrossReference(q);
  if (crossRef) {
    const explicit = resolveCrossReferenceAnswer(crossRef, q, allPages, outline, semanticScore);
    if (explicit) return explicit;
  }

  return resolveRelativeOrOrdinalReference(q, currentPage, allPages, outline, semanticScore);
}

/**
 * Multi-hop relational & causal synthesis across the PDF:
 * Handles hard cross-concept prompts like "how does deadlock relate to circular wait?",
 * "why does overfitting hurt generalization?", or "mối liên hệ giữa X và Y" by finding:
 *  1. Direct bridge sentences connecting both concepts (if any), and
 *  2. Grounded evidence for each concept across separate pages with clickable citations.
 * Returns null honestly if one or both concepts lack genuine grounding in the document.
 */
function synthesizeRelationalAnswer(
  rel: RelationalPrompt,
  currentPage: IndexedPage,
  allPages: IndexedPage[],
  outline: OutlineItem[],
  semanticScore?: SemanticSentenceScorer
): MicroBrief | null {
  const pagesToScan = allPages.length > 0 ? allPages : [currentPage];
  const aliasA = resolveQueryAliases(rel.entityA, pagesToScan, outline);
  const aliasB = resolveQueryAliases(rel.entityB, pagesToScan, outline);
  const resolvedAliases = [...aliasA.resolvedAliases, ...aliasB.resolvedAliases].filter(
    (a, idx, arr) => arr.findIndex((x) => x.short === a.short) === idx
  );

  const rawTermsA = Array.from(new Set([...contentTerms(rel.entityA), ...aliasA.expandedTerms]));
  const rawTermsB = Array.from(new Set([...contentTerms(rel.entityB), ...aliasB.expandedTerms]));
  const termsA = rawTermsA.length > 0 ? rawTermsA : expandVagueConceptBridge(rel.entityA).slice(0, 4);
  const termsB = rawTermsB.length > 0 ? rawTermsB : expandVagueConceptBridge(rel.entityB).slice(0, 4);
  if (termsA.length === 0 || termsB.length === 0) return null;

  const CAUSAL_CUE_RE =
    /\b(?:because|causes?|leads?\s+to|results?\s+in|prevents?|requires?|implies?|when|since|therefore|thus|hurts?|reduces?|improves?|increases?|depends?\s+on|occurs?\s+when|enables?|replaces?|eliminates?|vi|dan\s+den|gay\s+ra|anh\s+huong|phu\s+thuoc)\b/;
  const DEF_CUE_RE =
    /\b(?:is\s+defined|means\s+that|refers\s+to|occurs\s+when|is\s+a|is\s+the|measures|dinh\s*nghia|la\s+mot)\b/;

  interface RelHit {
    page: IndexedPage;
    sent: string;
    sc: number;
    sSet: Set<string>;
  }

  let bestBridge: RelHit | null = null;
  let bestA: RelHit | null = null;
  let bestB: RelHit | null = null;

  for (let pIdx = 0; pIdx < pagesToScan.length; pIdx++) {
    const p = pagesToScan[pIdx];
    if (!p || !p.text.trim()) continue;
    const prof = getPageProfile(p);
    const pageHasA = termsA.some((term) => prof.foldedText.includes(term));
    const pageHasB = termsB.some((term) => prof.foldedText.includes(term));
    if (!pageHasA && !pageHasB) continue;

    const sents = prof.denoisedSentences;
    const sentsFolded = prof.denoisedSentencesFolded;
    const localBonus = p.page === currentPage.page ? 2.0 : 0;

    for (let i = 0; i < sents.length; i++) {
      const sNorm = sentsFolded[i];
      let hitsA = 0;
      let hitsB = 0;
      for (const term of termsA) {
        if (sNorm.includes(term)) hitsA++;
      }
      for (const term of termsB) {
        if (sNorm.includes(term)) hitsB++;
      }
      if (hitsA === 0 && hitsB === 0) continue;

      const sent = sents[i];
      if (sent.length < 24) continue;
      const causalBonus = CAUSAL_CUE_RE.test(sNorm) ? 6 : 0;
      const defBonus = DEF_CUE_RE.test(sNorm) ? 3.5 : 0;

      if (hitsA > 0 && hitsB > 0) {
        let sc = (hitsA + hitsB) * 6 + causalBonus + localBonus;
        if (semanticScore) {
          sc += Math.max(0, semanticScore(`${rel.entityA} ${rel.entityB}`, sent)) * 10;
        }
        if (!bestBridge || sc > bestBridge.sc) {
          bestBridge = { page: p, sent, sc, sSet: termSet(sent) };
        }
      } else if (hitsA > 0) {
        const sc = hitsA * 5 + defBonus + causalBonus * 0.5 + localBonus;
        if (!bestA || sc > bestA.sc) {
          bestA = { page: p, sent, sc, sSet: termSet(sent) };
        }
      } else if (hitsB > 0) {
        const sc = hitsB * 5 + defBonus + causalBonus * 0.5 + localBonus;
        if (!bestB || sc > bestB.sc) {
          bestB = { page: p, sent, sc, sSet: termSet(sent) };
        }
      }
    }
  }

  // Require grounded evidence connecting BOTH concepts (either a direct bridge or both A & B).
  if (!bestBridge && !(bestA && bestB)) return null;

  // True 2-Hop Knowledge-Graph Discovery when no single sentence directly connects A & B
  let reasoningChain: MicroBrief["reasoningChain"];
  if (!bestBridge && bestA && bestB) {
    const graphPath = findConceptBridgePath(termsA, termsB, pagesToScan, outline);
    if (graphPath) {
      const p1 = pagesToScan.find((p) => p && p.page === graphPath.hop1.page);
      const p2 = pagesToScan.find((p) => p && p.page === graphPath.hop2.page);
      reasoningChain = {
        bridgeTerm: graphPath.bridgeDisplay,
        hops: [
          {
            stepLabel: `${rel.entityA} → ${graphPath.bridgeDisplay}`,
            page: graphPath.hop1.page,
            sentence: graphPath.hop1.sentence,
            highlight: graphPath.hop1.highlight,
            section: sectionTitleForPage(graphPath.hop1.page, outline, p1) || undefined,
          },
          {
            stepLabel: `${graphPath.bridgeDisplay} → ${rel.entityB}`,
            page: graphPath.hop2.page,
            sentence: graphPath.hop2.sentence,
            highlight: graphPath.hop2.highlight,
            section: sectionTitleForPage(graphPath.hop2.page, outline, p2) || undefined,
          },
        ],
      };
    }
  }

  const picked: RelHit[] = [];
  const pushUnique = (hit: RelHit | null) => {
    if (!hit) return;
    if (picked.some((prev) => jaccardOverlap(prev.sSet, hit.sSet) >= 0.6)) return;
    picked.push(hit);
  };
  pushUnique(bestBridge);
  pushUnique(bestA);
  pushUnique(bestB);

  if (picked.length === 0 && !reasoningChain) return null;

  const bullets: ExtractiveCitation[] = reasoningChain
    ? reasoningChain.hops.map((hop) => ({
        page: hop.page,
        sentence: hop.sentence,
        highlight: hop.highlight,
        role: "semantic",
        section: hop.section,
      }))
    : picked.slice(0, 3).map((item) => ({
        page: item.page.page,
        sentence: item.sent.length > 235 ? item.sent.slice(0, 232).trimEnd() + "…" : item.sent,
        highlight: makeHighlightAnchor(item.sent),
        role: classifyMatchRole(item.page, "cause_how", item.sent),
        section: sectionTitleForPage(item.page.page, outline, item.page) || undefined,
      }));

  const allOnCurrent = bullets.every((b) => b.page === currentPage.page);
  const headline = bestBridge
    ? bullets[0].sentence
    : reasoningChain?.bridgeTerm
      ? t("{a} connects to {b} via {bridge}", {
          a: rel.entityA,
          b: rel.entityB,
          bridge: reasoningChain.bridgeTerm,
        })
      : rel.relationKind === "causal"
        ? t("How {a} affects {b}", { a: rel.entityA, b: rel.entityB })
        : t("How {a} connects to {b}", { a: rel.entityA, b: rel.entityB });

  const relConf = bestBridge ? 0.84 : reasoningChain ? 0.78 : 0.68;
  return {
    kind: "followup",
    headline,
    bullets,
    prerequisites: [],
    quizCards: [],
    ...(reasoningChain ? { reasoningChain } : {}),
    ...(resolvedAliases.length > 0 ? { resolvedAliases } : {}),
    scope: allOnCurrent ? "page" : "book",
    confidence: relConf,
    confidenceBand: bandForConfidence(relConf),
  };
}

/**
 * Instant Zero-Wait Intelligent Follow-Up QA:
 * 1. Resolves explicit ("Table 2", "Figure 1"), relative ("the previous equation"), and ordinal
 *    ("the second experiment") references across the whole book.
 * 2. Synthesizes multi-hop relational & causal answers across pages ("how does X relate to Y?").
 * 3. Carries prior follow-up topic context for pronouns ("how does it compare?", "why does this happen?").
 * 4. Scores active page ± 1 + native tables first, then automatically expands across the whole book
 *    (with everyday concept-bridge rescue on vague prompts) and returns traceable multi-page citations.
 */
const LOCAL_DEICTIC_RE =
  /\b(?:this\s+page|on\s+this\s+page|here|above|below|this\s+section|this\s+paragraph|this\s+equation|this\s+figure|this\s+table|this\s+proof|this\s+example|trang\s+nay|o\s+day|doan\s+nay|muc\s+nay)\b/i;

const VI_DIACRITIC_RE =
  /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;

const QUESTION_START_WORDS = new Set([
  "what", "why", "how", "when", "where", "which", "who", "whom", "whose",
  "does", "do", "did", "is", "are", "was", "were", "can", "could", "will",
  "would", "should", "has", "have", "had", "must", "may", "might",
  "explain", "describe", "compare", "contrast", "list", "name", "define",
  "show", "find", "give", "state", "prove", "summarize", "discuss", "tell",
  "according", "based", "under", "within", "during", "between", "after",
  "before", "using", "given", "suppose", "consider", "assume", "the", "a",
  "an", "in", "on", "for", "of", "to", "from", "by", "at", "with", "about",
]);

const GENERIC_PROPER_NOUNS = new Set([
  "table", "figure", "section", "chapter", "theorem", "lemma", "proof",
  "definition", "corollary", "proposition", "algorithm", "appendix", "page",
  "equation", "example", "exercise", "problem", "model", "models", "method",
  "methods", "system", "systems", "paper", "document", "author", "authors",
  "study", "experiment", "experiments", "result", "results", "benchmark",
  "dataset", "datasets", "training", "learning", "network", "networks",
  "layer", "layers", "attention", "matrix", "vector", "function", "server",
  "client", "request", "response", "header", "status", "code", "protocol",
  "part", "step", "steps", "type", "types", "rule", "rules", "note",
  "abstract", "introduction", "conclusion", "summary", "overview",
]);

const GENERIC_ACRONYMS = new Set([
  "pdf", "ai", "qa", "vs", "eg", "ie", "etc", "ok", "us", "uk", "eu", "id",
  "ii", "iii", "iv", "vi", "vii", "viii", "ix", "xi", "xii",
]);

const GENERIC_QUERY_GLUE = new Set([
  ...COMMON_GLUE,
  "paper", "document", "report", "mention", "mentions", "mentioned", "discuss",
  "discusses", "discussed", "describe", "describes", "described", "explain",
  "explains", "explained", "provide", "provides", "provided", "achieve",
  "achieves", "achieved", "produce", "produces", "produced", "measure",
  "percentage", "percent", "fraction", "proportion", "ratio", "amount", "count",
  "number", "value", "score", "metric", "during", "benchmark", "result", "results",
  "measures", "measured", "evaluate", "evaluates", "evaluated", "compare",
  "compares", "compared", "difference", "differences", "relationship", "work",
  "works", "working", "score", "scores", "rate", "rates", "total", "cost",
  "time", "size", "type", "types", "kind", "kinds", "method", "methods",
  "approach", "model", "models", "performance", "training", "data", "input",
  "output", "main", "key", "best", "high", "low", "higher", "lower", "highest",
  "lowest", "largest", "smallest", "fastest", "slowest", "exact", "specific",
  "typical", "default", "standard", "primary", "required", "require", "requires",
  "support", "supports", "supported", "allow", "allows", "allowed", "enable",
  "enables", "enabled", "cause", "causes", "caused", "prevent", "prevents",
  "avoid", "avoids", "reduce", "reduces", "improve", "improves", "increase",
  "increases", "decrease", "decreases", "change", "changes", "effect", "effects",
  "impact", "affect", "affects", "role", "purpose", "reason", "reasons", "way",
  "ways", "process", "step", "steps", "condition", "conditions", "property",
  "properties", "feature", "features", "advantage", "advantages", "limitation",
  "limitations", "drawback", "drawbacks", "benefit", "benefits", "problem",
  "problems", "issue", "issues", "behavior", "behaviour", "mechanism", "detail",
  "details", "information", "evidence", "claim", "claims", "state", "states",
  "say", "says", "said", "tell", "tells", "mean", "means", "refer", "refers",
  "bao", "nhieu", "nao", "sao", "tai", "nhu", "cua", "cho", "trong", "voi", "khi",
  "get", "gets", "got", "take", "takes", "took", "need", "needs", "want", "wants",
  "become", "becomes", "happen", "happens", "occur", "occurs", "exist", "exists",
  "look", "looks", "seem", "seems", "come", "comes", "goes", "put", "set", "run", "runs",
]);

function termVariants(rawTerm: string): string[] {
  const f = fold(rawTerm).trim();
  if (!f) return [];
  const out = new Set<string>([f]);
  if (f.includes("-")) {
    out.add(f.replace(/-/g, ""));
    out.add(f.replace(/-/g, " "));
  }
  if (f.includes("/")) {
    out.add(f.replace(/\//g, " "));
    out.add(f.replace(/\//g, ""));
  }
  if (f.length >= 6) {
    const stem = f.replace(/(?:ing|ed|es|s|e)$/, "");
    if (stem.length >= 4) out.add(stem);
  }
  return Array.from(out);
}

function isReferencesOnlyPage(p: IndexedPage): boolean {
  if (!p.signals.hasReferences) return false;
  if (
    p.signals.hasAbstract ||
    p.signals.hasIntro ||
    p.signals.hasMethod ||
    p.signals.hasExperiments ||
    p.signals.hasConclusion ||
    p.signals.hasAppendix ||
    (p.tables && p.tables.length > 0)
  ) {
    return false;
  }
  return true;
}

function constraintMatchesText(hay: string, variants: string[]): boolean {
  for (let v = 0; v < variants.length; v++) {
    const needle = variants[v];
    if (!needle) continue;
    if (needle.length <= 3 && /^[a-z0-9]+$/.test(needle)) {
      const re = new RegExp(
        `(?:^|[^a-z0-9])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9])`
      );
      if (re.test(hay)) return true;
    } else if (hay.includes(needle)) {
      return true;
    }
  }
  return false;
}

function docContainsConstraint(
  pages: IndexedPage[],
  rawConstraint: string,
  isNumericPct = false,
  excludeReferencesOnly = false
): boolean {
  const variants = termVariants(rawConstraint);
  if (isNumericPct) {
    const numOnly = rawConstraint.replace(/%$/, "");
    variants.push(`${numOnly}%`, `${numOnly} %`, `${numOnly} percent`, `${numOnly} per cent`);
  }
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (!p || (!p.text && p.headings.length === 0 && (!p.tables || p.tables.length === 0))) continue;
    if (excludeReferencesOnly && pages.length > 3 && isReferencesOnlyPage(p)) continue;
    const prof = getPageProfile(p);
    let hay = `${prof.headingsFolded} ${prof.foldedText}`;
    if (p.tables && p.tables.length > 0) {
      const tableText = p.tables
        .map(
          (tb) =>
            `${tb.caption || ""} ${tb.headers.join(" ")} ${tb.rows.map((r) => r.join(" ")).join(" ")}`
        )
        .join(" ");
      hay = `${hay} ${fold(tableText)}`;
    }
    if (constraintMatchesText(hay, variants)) return true;
  }
  return false;
}

/**
 * Checks whether a presupposed numeric/percentage constraint (e.g. "50%" in "why did BERT mask 50%
 * instead of 15%" or "512" in "why did LoRA conclude rank r must be at least 512") actually
 * co-occurs on any non-references page in the same sentence or local 220-char window as at least
 * one paired subject/action term from the question. Prevents false-premise questions from passing
 * just because "50%" or "512" happened to appear in a completely unrelated sentence elsewhere.
 */
function docContainsNumericWithContext(
  pages: IndexedPage[],
  rawConstraint: string,
  pairedTerms: string[],
  isNumericPct: boolean
): boolean {
  if (pairedTerms.length === 0) {
    return docContainsConstraint(pages, rawConstraint, isNumericPct, true);
  }
  const variants = termVariants(rawConstraint);
  if (isNumericPct) {
    const numOnly = rawConstraint.replace(/%$/, "");
    variants.push(`${numOnly}%`, `${numOnly} %`, `${numOnly} percent`, `${numOnly} per cent`);
  }

  // Filter out document-wide subject words (e.g. "bert", "lora", "gpt", "token") that appear on
  // >40% of pages so co-occurrence verifies the specific paired predicate/parameter (e.g. "mask", "rank").
  let specificPaired = pairedTerms;
  if (pages.length >= 6 && pairedTerms.length >= 2) {
    const filtered = pairedTerms.filter((pt) => {
      const pv = termVariants(pt);
      let df = 0;
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        if (!p || !p.text) continue;
        if (constraintMatchesText(getPageProfile(p).foldedText, pv)) df++;
      }
      return df / pages.length <= 0.40;
    });
    if (filtered.length > 0) specificPaired = filtered;
  }

  const pairedVariants = specificPaired.map((pt) => termVariants(pt));

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (!p || !p.text) continue;
    if (pages.length > 3 && isReferencesOnlyPage(p)) continue;
    const prof = getPageProfile(p);
    // Quick page-level filter
    if (!constraintMatchesText(prof.foldedText, variants)) continue;

    // Same-sentence co-occurrence check (prevents unrelated numbers elsewhere on the page from passing)
    const sents = prof.denoisedSentencesFolded;
    for (let s = 0; s < sents.length; s++) {
      const sent = sents[s];
      if (!constraintMatchesText(sent, variants)) continue;
      if (pairedVariants.some((pv) => constraintMatchesText(sent, pv))) {
        return true;
      }
    }
    // Check structured tables on the page as well (requiring caption/header/row co-occurrence)
    if (p.tables && p.tables.length > 0) {
      for (const tb of p.tables) {
        const tbText = fold(
          `${tb.caption || ""} ${tb.headers.join(" ")} ${tb.rows.map((r) => r.join(" ")).join(" ")}`
        );
        if (
          constraintMatchesText(tbText, variants) &&
          pairedVariants.some((pv) => constraintMatchesText(tbText, pv))
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

const PRESUPPOSITION_WHY_RE = /\b(?:why\s+(?:did|does|do|is|are|was|were|must|should)|instead\s+of|rather\s+than)\b/i;
const PRESUPPOSITION_THRESHOLD_RE =
  /\b(?:at\s+least|at\s+most|more\s+than|greater\s+than|fewer\s+than|less\s+than|must\s+be|require(?:s|d)?\s+(?:at\s+least|over)?|instead\s+of|rather\s+than)\b/i;
const REFERENCE_ASK_RE = /\b(?:reference|references|bibliography|cited|citation|citations|tai\s*lieu\s*tham\s*khao)\b/i;

const PREMISE_CONTEXT_STOP = new Set([
  "why", "did", "does", "do", "the", "a", "an", "of", "in", "on", "to", "for", "with",
  "instead", "rather", "than", "at", "least", "most", "more", "less", "fewer", "must",
  "be", "is", "are", "was", "were", "that", "this", "author", "authors", "paper", "study",
  "conclude", "concluded", "claim", "claimed", "use", "used", "using", "need", "needed",
  "have", "has", "had", "from", "into", "over", "under", "about", "only", "just", "all",
]);

function extractLocalPairedTerms(rawQuery: string, matchIdx: number, matchLen: number): string[] {
  // Prefer content words in the 65-char clause window around the number/percentage
  const left = rawQuery.slice(Math.max(0, matchIdx - 65), matchIdx);
  const right = rawQuery.slice(matchIdx + matchLen, Math.min(rawQuery.length, matchIdx + matchLen + 45));
  const localTerms = contentTerms(`${left} ${right}`).filter(
    (w) => w.length >= 3 && !/^\d+$/.test(w) && !PREMISE_CONTEXT_STOP.has(w)
  );
  if (localTerms.length > 0) return Array.from(new Set(localTerms));
  return contentTerms(rawQuery).filter(
    (w) => w.length >= 3 && !/^\d+$/.test(w) && !PREMISE_CONTEXT_STOP.has(w)
  );
}

interface QuerySufficiencyReport {
  sufficient: boolean;
  missingHardConstraints: string[];
  distinctiveTerms: string[];
  docMissingTerms: string[];
  bridgeGrounded: boolean;
  crossLingualGrounded: boolean;
}

/**
 * Deterministic Evidence Sufficiency Gate:
 * Detects high-specificity hard constraints in the user's question (acronyms/codes like CO2, QLoRA,
 * QUIC, HotpotQA; mid-sentence proper entities like Chinese, Shor, PostgreSQL; explicit percentages
 * or multi-digit numeric premises like 50%, 512) and verifies whether they have genuine grounding
 * in the searchable PDF (including local co-occurrence for false-premise numeric presuppositions
 * and excluding References-only mentions for benchmark/method entities) before emitting an answer.
 */
function evaluateQueryEvidenceSufficiency(
  rawQuery: string,
  scopePages: IndexedPage[],
  aliasExpandedTerms: string[]
): QuerySufficiencyReport {
  const missingHardConstraints: string[] = [];
  if (scopePages.length === 0) {
    return {
      sufficient: false,
      missingHardConstraints: [],
      distinctiveTerms: [],
      docMissingTerms: [],
      bridgeGrounded: false,
      crossLingualGrounded: false,
    };
  }

  const aliasSet = new Set(aliasExpandedTerms.map((w) => fold(w)));
  const seenHard = new Set<string>();
  const asksAboutRefs = REFERENCE_ASK_RE.test(fold(rawQuery));
  const isPresuppositionQuery = PRESUPPOSITION_WHY_RE.test(rawQuery);
  const hasThresholdPremise = PRESUPPOSITION_THRESHOLD_RE.test(rawQuery);

  // 1. Explicit percentages (e.g. "50%", "15%") — strict quantitative constraint
  const pctRe = /\b(\d+(?:\.\d+)?)%/g;
  let pm: RegExpExecArray | null;
  while ((pm = pctRe.exec(rawQuery)) !== null) {
    const pct = pm[0];
    const key = pct.toLowerCase();
    if (seenHard.has(key)) continue;
    seenHard.add(key);
    const grounded =
      isPresuppositionQuery || hasThresholdPremise
        ? docContainsNumericWithContext(
            scopePages,
            pct,
            extractLocalPairedTerms(rawQuery, pm.index, pct.length),
            true
          )
        : docContainsConstraint(scopePages, pct, true, !asksAboutRefs);
    if (!grounded) {
      missingHardConstraints.push(pct);
    }
  }

  // 2. Explicit multi-digit numbers (>= 10, excluding section/table/figure/page/chapter refs)
  const numRe = /\b(\d{2,}(?:\.\d+)?)\b/g;
  let nm: RegExpExecArray | null;
  while ((nm = numRe.exec(rawQuery)) !== null) {
    const val = nm[1];
    const before = rawQuery.slice(Math.max(0, nm.index - 22), nm.index).toLowerCase();
    if (/(?:page|p\.|pp\.|section|sec\.|chapter|ch\.|table|tab\.|figure|fig\.|equation|eq\.|article|top|first|last)\s*$/.test(before)) {
      continue;
    }
    if (rawQuery[nm.index + val.length] === "%") continue; // already checked above
    const key = `num:${val}`;
    if (seenHard.has(key)) continue;
    seenHard.add(key);
    const localBefore = rawQuery.slice(Math.max(0, nm.index - 24), nm.index);
    const needsCooccurrence =
      (isPresuppositionQuery && hasThresholdPremise) ||
      PRESUPPOSITION_THRESHOLD_RE.test(localBefore);
    const grounded = needsCooccurrence
      ? docContainsNumericWithContext(
          scopePages,
          val,
          extractLocalPairedTerms(rawQuery, nm.index, val.length),
          false
        )
      : docContainsConstraint(scopePages, val, false, !asksAboutRefs);
    if (!grounded) {
      missingHardConstraints.push(val);
    }
  }

  // 3. Acronyms, mixed-case technical identifiers (QLoRA, HotpotQA, CO2, HTTP/3), & mid-sentence proper nouns
  const rawTokens = rawQuery.match(/[A-Za-z0-9][A-Za-z0-9\-/+.']*[A-Za-z0-9]|[A-Za-z0-9]/g) ?? [];
  for (let idx = 0; idx < rawTokens.length; idx++) {
    const raw = rawTokens[idx].replace(/^['"]+|['".,?!:;)]+$/g, "").replace(/'s$/i, "");
    if (raw.length < 2) continue;
    const lowered = raw.toLowerCase();
    const folded = fold(raw);
    if (GENERIC_ACRONYMS.has(folded) || QUESTION_START_WORDS.has(lowered)) continue;

    // Handle hyphenated proper compounds like "English-to-Chinese" -> inspect capitalized sub-parts too
    const subParts = raw.includes("-") ? raw.split("-").filter((s) => s.length >= 2) : [raw];
    for (let sIdx = 0; sIdx < subParts.length; sIdx++) {
      const part = subParts[sIdx];
      const pLow = part.toLowerCase();
      const pFold = fold(part);
      if (
        pFold.length < 2 ||
        GENERIC_ACRONYMS.has(pFold) ||
        GENERIC_PROPER_NOUNS.has(pLow) ||
        QUESTION_START_WORDS.has(pLow) ||
        aliasSet.has(pFold)
      ) {
        continue;
      }

      const isAcronymOrTechCode =
        (/[A-Z]{2,}/.test(part) && /[A-Z]/.test(part)) ||
        /[a-z][A-Z]/.test(part) ||
        (/[A-Za-z]/.test(part) && /\d/.test(part) && part.length >= 3);
      const isMidSentenceProper =
        (idx > 0 || sIdx > 0) &&
        /^[A-Z][a-z]{3,}$/.test(part) &&
        !GENERIC_PROPER_NOUNS.has(pLow);

      if (isAcronymOrTechCode || isMidSentenceProper) {
        if (seenHard.has(pFold)) continue;
        seenHard.add(pFold);
        // Require grounding in non-references body/tables (unless user explicitly asked about references)
        const excludeRefs = !asksAboutRefs;
        const found =
          docContainsConstraint(scopePages, part, false, excludeRefs) ||
          (subParts.length > 1 && docContainsConstraint(scopePages, raw, false, excludeRefs)) ||
          (aliasExpandedTerms.length > 0 &&
            aliasExpandedTerms.some((at) => docContainsConstraint(scopePages, at, false, excludeRefs)));
        if (!found) {
          missingHardConstraints.push(part);
        }
      }
    }
  }

  // 4. Lowercase distinctive content-term document grounding (skips cross-lingual EN<->VI queries)
  const rawContent = contentTerms(rawQuery);
  const distinctiveTerms = rawContent.filter(
    (w) => w.length >= 3 && !GENERIC_QUERY_GLUE.has(w) && !/^\d+$/.test(w)
  );
  const docMissingTerms: string[] = [];
  const docIsVi = documentLooksVietnamese(scopePages);
  const crossLingual = expandCrossLingualQuery(rawQuery, docIsVi);
  const crossLingualGrounded =
    crossLingual.isCrossLingual &&
    crossLingual.terms.some((ct) => docContainsConstraint(scopePages, ct, false, false));
  const isCrossLingualQuery =
    crossLingual.isCrossLingual ||
    (VI_DIACRITIC_RE.test(rawQuery.normalize("NFC")) && !docIsVi);

  if (!isCrossLingualQuery) {
    for (const dt of distinctiveTerms) {
      if (!docContainsConstraint(scopePages, dt, false, false)) {
        docMissingTerms.push(dt);
      }
    }
  }

  // Check if everyday-to-academic concept bridge grounds this query in the document
  const bridgeTerms = expandVagueConceptBridge(rawQuery).filter((w) => w.length >= 3);
  const bridgeGrounded =
    bridgeTerms.length > 0 &&
    bridgeTerms.some((bt) => docContainsConstraint(scopePages, bt, false, false));

  // Hard constraint missing -> always abstain honestly!
  if (missingHardConstraints.length > 0) {
    return {
      sufficient: false,
      missingHardConstraints,
      distinctiveTerms,
      docMissingTerms,
      bridgeGrounded,
      crossLingualGrounded,
    };
  }

  // If >= 2 distinctive lowercase terms are completely absent from the entire document and form >= 50%
  // of distinctive terms (and no concept bridge grounded the query), abstain honestly!
  if (
    !isCrossLingualQuery &&
    !bridgeGrounded &&
    distinctiveTerms.length >= 2 &&
    docMissingTerms.length >= 2 &&
    docMissingTerms.length / distinctiveTerms.length >= 0.5
  ) {
    return {
      sufficient: false,
      missingHardConstraints,
      distinctiveTerms,
      docMissingTerms,
      bridgeGrounded,
      crossLingualGrounded,
    };
  }

  return {
    sufficient: true,
    missingHardConstraints,
    distinctiveTerms,
    docMissingTerms,
    bridgeGrounded,
    crossLingualGrounded,
  };
}

/**
 * Collects up to `limit` closest candidate pages when the document lacks sufficient evidence
 * for a direct answer, so Reader Lens can abstain honestly while letting the reader inspect
 * the nearest pages in one click.
 */
export function collectClosestCandidatePages(
  question: string,
  allPages: IndexedPage[],
  outline: OutlineItem[],
  semanticPageHints?: number[],
  pageLabels?: string[],
  limit = 3
): ClosestPageHint[] {
  const q = question.trim();
  if (!q || allPages.length === 0) return [];

  const hints: ClosestPageHint[] = [];
  const seen = new Set<number>();

  const lexHits = locatePagesLocally(q, allPages, outline, allPages.length, pageLabels, {
    limit: Math.max(limit, 4),
    lightweight: true,
  });

  for (const hit of lexHits) {
    if (hints.length >= limit || seen.has(hit.page)) continue;
    seen.add(hit.page);
    const pObj = allPages.find((p) => p && p.page === hit.page);
    const snippet =
      hit.reason ||
      (pObj ? getPageProfile(pObj).denoisedSentences[0] || pObj.text.slice(0, 140) : "");
    hints.push({
      page: hit.page,
      section: hit.section || sectionTitleForPage(hit.page, outline, pObj) || undefined,
      snippet: snippet.length > 140 ? snippet.slice(0, 137).trimEnd() + "…" : snippet,
      highlight: hit.highlight || undefined,
    });
  }

  if (hints.length < limit && semanticPageHints && semanticPageHints.length > 0) {
    for (const pg of semanticPageHints) {
      if (hints.length >= limit) break;
      if (seen.has(pg)) continue;
      const pObj = allPages.find((p) => p && p.page === pg);
      if (!pObj || !pObj.text.trim()) continue;
      seen.add(pg);
      const prof = getPageProfile(pObj);
      const firstSent = prof.denoisedSentences[0] || pObj.text.slice(0, 140);
      hints.push({
        page: pg,
        section: sectionTitleForPage(pg, outline, pObj) || undefined,
        snippet: firstSent.length > 140 ? firstSent.slice(0, 137).trimEnd() + "…" : firstSent,
        highlight: makeHighlightAnchor(firstSent),
      });
    }
  }

  return hints;
}

export function answerQuestionInstantly(
  question: string,
  page: IndexedPage,
  allPages: IndexedPage[],
  outline: OutlineItem[],
  semanticScore?: SemanticSentenceScorer,
  options?: FollowUpOptions
): MicroBrief | null {
  const q = question.trim();
  if (!q) return null;

  // 1. Explicit, relative, or ordinal cross-reference resolution across the whole document
  // Guard: if the user asks a substantive presupposition/causal question ("why did X replace Y in Table 1"),
  // verify evidence sufficiency first so a Table/Figure mention never bypasses false-premise abstention.
  const preRefPool = allPages.length > 0 ? allPages : [page];
  if (PRESUPPOSITION_WHY_RE.test(q) && contentTerms(q).length >= 5) {
    const preSuff = evaluateQueryEvidenceSufficiency(q, preRefPool, []);
    if (!preSuff.sufficient) return null;
  }
  const refAnswer = resolveDocumentReference(q, page, allPages, outline, semanticScore);
  if (refAnswer) return refAnswer;

  // 1b. Multi-hop relational & causal cross-page synthesis ("how does X relate to Y?", "why does X cause Y?")
  // Returns null honestly if one or both concepts have no grounding anywhere in the PDF rather than
  // pretending a single-concept mention answers the relationship question.
  const relationalPrompt = parseRelationalPrompt(q);
  if (relationalPrompt && options?.allowBookFallback !== false) {
    return synthesizeRelationalAnswer(
      relationalPrompt,
      page,
      allPages,
      outline,
      semanticScore
    );
  }

  const crossRef = detectCrossReference(q);

  // 2. Multi-turn follow-up context carry-over + automatic document acronym/alias + EN<->VI bridge
  let effectiveQuestion = q;
  const searchPoolAll = allPages.length > 0 ? allPages : [page];
  const aliasRes = resolveQueryAliases(q, searchPoolAll, outline);
  const docIsVi = documentLooksVietnamese(searchPoolAll);
  const crossLingual = expandCrossLingualQuery(q, docIsVi);
  const currentTerms = Array.from(
    new Set([
      ...contentTerms(q),
      ...aliasRes.expandedTerms,
      ...(crossLingual.isCrossLingual ? crossLingual.terms : []),
    ])
  );
  const currentTermSet = new Set(currentTerms);
  let terms = [...currentTerms];
  const priorHistory = [
    ...(options?.previousQuestions ?? []),
    ...(options?.previousQuestion ? [options.previousQuestion] : []),
  ].filter((x, i, arr) => x.trim().length > 0 && arr.indexOf(x) === i);

  const isPronounFollowUp =
    priorHistory.length > 0 &&
    (PRONOUN_FOLLOWUP_RE.test(q) || currentTerms.length <= 2);

  if (isPronounFollowUp) {
    // Prefer subject/entity nouns from earliest anchor turn + most recent turn (avoiding glue verbs)
    const carried: string[] = [];
    const orderedPrior =
      priorHistory.length > 1
        ? [priorHistory[0], ...priorHistory.slice(1).reverse()]
        : priorHistory;
    for (let h = 0; h < orderedPrior.length && carried.length < 4; h++) {
      for (const pt of contentTerms(orderedPrior[h])) {
        if (!terms.includes(pt) && !carried.includes(pt)) {
          carried.push(pt);
          if (carried.length >= 4) break;
        }
      }
    }
    if (carried.length > 0) {
      terms = Array.from(new Set([...terms, ...carried]));
      effectiveQuestion = `${q} (${carried.join(" ")})`;
    }
  }

  const allowFallback = options?.allowBookFallback !== false;
  const localCandidates: { p: IndexedPage; penalty: number }[] = [{ p: page, penalty: 0 }];
  const prevPage = allPages[page.page - 2];
  const nextPage = allPages[page.page];
  if (prevPage && prevPage.page === page.page - 1 && prevPage.text.trim()) {
    localCandidates.push({ p: prevPage, penalty: 2.2 });
  }
  if (nextPage && nextPage.page === page.page + 1 && nextPage.text.trim()) {
    localCandidates.push({ p: nextPage, penalty: 2.2 });
  }
  const searchScopePages = allowFallback ? searchPoolAll : localCandidates.map((c) => c.p);

  // 2b. Evidence Sufficiency & Hard Constraint Grounding Gate:
  // Abstain honestly when specific entities, acronyms, percentages, or multi-digit numeric premises
  // asked about do not exist anywhere in the searchable scope of this PDF.
  const sufficiency = evaluateQueryEvidenceSufficiency(
    q,
    searchScopePages,
    aliasRes.expandedTerms
  );
  if (!sufficiency.sufficient) {
    return null;
  }

  const intent = classifyQueryIntent(q);
  const qSet = new Set(terms);
  const isLocalDeictic = LOCAL_DEICTIC_RE.test(fold(q));
  const wantsBookScope = BROAD_BOOK_QUERY_RE.test(q) || (!isLocalDeictic && allowFallback && allPages.length > 3);
  const wantsQuantity = /\b(?:how\s+many|how\s+much|number\s+of|bao\s+nhieu|so\s+luong)\b/i.test(fold(q));
  const explicitTableIntent =
    crossRef?.kind === "table" ||
    intent === "visual" ||
    /\b(?:table|tab\.|score|bleu|f1|accuracy|perplexity|metric|benchmark|rate|latency|memory|speed|parameter|parameters|compare|comparison|result|results|bang|diem|do\s+chinh\s+xac|ket\s+qua)\b/i.test(
      fold(q)
    );

  const termMatchesText = (textFold: string, term: string): boolean => {
    if (textFold.includes(term)) return true;
    if (term.includes("-")) {
      if (textFold.includes(term.replace(/-/g, "")) || textFold.includes(term.replace(/-/g, " "))) {
        return true;
      }
    }
    if (term.length >= 6) {
      const stem = term.replace(/(?:ing|ed|es|s|e)$/, "");
      if (stem.length >= 4 && textFold.includes(stem)) return true;
    }
    return false;
  };

  const scorePages = (
    candidates: { p: IndexedPage; penalty: number }[],
    strictThreshold: boolean
  ) => {
    const scored: {
      page: IndexedPage;
      sent: string;
      sc: number;
      hits: number;
      sem: number;
      sSet: Set<string>;
    }[] = [];

    for (const { p, penalty } of candidates) {
      if (!p || !p.text.trim()) continue;
      const prof = getPageProfile(p);
      const sents = prof.denoisedSentences;
      const sentsFolded = prof.denoisedSentencesFolded;
      for (let i = 0; i < sents.length; i++) {
        const sent = sents[i];
        const sNorm = sentsFolded[i];
        let hits = 0;
        let currentHits = 0;
        let sc = 0;
        for (const term of terms) {
          if (termMatchesText(sNorm, term)) {
            hits++;
            const isCurrent = currentTermSet.size === 0 || currentTermSet.has(term);
            if (isCurrent) {
              currentHits++;
              sc += term.length >= 5 ? 6.5 : 4.5;
            } else {
              sc += term.length >= 5 ? 2.8 : 2.0;
            }
          }
        }
        if (hits >= 2) sc += hits * 2.5 + currentHits * 2.2;
        if (wantsQuantity && /\d/.test(sent) && currentHits > 0) sc += 5.5;
        let sem = 0;
        if (semanticScore && (!strictThreshold || hits > 0 || sents.length <= 25)) {
          sem = Math.max(0, semanticScore(effectiveQuestion, sent));
          sc += sem * 13;
        }

        // Guard: require genuine lexical coverage OR very strong semantic similarity (0.56+)
        // when zero lexical terms matched, preventing unrelated cosine noise from bypassing abstention.
        const minSem = hits === 0 && terms.length >= 1 ? 0.56 : strictThreshold ? 0.48 : 0.42;
        const minHits = strictThreshold && terms.length >= 2 ? 2 : 1;
        const hasTopicEvidence =
          hits >= minHits || sem >= minSem || (!strictThreshold && qSet.size === 0);
        if (!hasTopicEvidence) continue;

        if (
          intent === "definition" &&
          /\b(definition|is\s+defined|means\s+that|measures|refers\s+to|dinh\s*nghia)\b/.test(sNorm)
        ) {
          sc += 6;
        } else if (
          intent === "cause_how" &&
          /\b(because|when|therefore|thus|works\s+by|converges|guarantees|vi\s+vay|do\s+do)\b/.test(
            sNorm
          )
        ) {
          sc += 5;
        } else if (
          intent === "proof" &&
          /\b(theorem|lemma|proof|induction|implies|dinh\s*ly|chung\s*minh)\b/.test(sNorm)
        ) {
          sc += 5;
        } else if (
          intent === "example" &&
          /\b(example|for\s+instance|suppose|consider|vi\s*du)\b/.test(sNorm)
        ) {
          sc += 5;
        }
        sc -= penalty;
        if (sc > 2.5 || (!strictThreshold && qSet.size > 0 && hits > 0)) {
          scored.push({ page: p, sent, sc, hits, sem, sSet: termSet(sent) });
        }
      }
    }
    scored.sort((a, b) => b.sc - a.sc || a.page.page - b.page.page);
    return scored;
  };

  // Stage A: Local page ± 1 scope (used primarily for local deictic queries or small docs)
  let scored = wantsBookScope ? [] : scorePages(localCandidates, false);
  let resolvedScope: "page" | "book" = "page";
  let matchedTables = matchTablesForQuery(
    localCandidates.map((c) => c.p),
    terms,
    crossRef,
    explicitTableIntent
  );

  // Stage B: Whole-book candidate scoring (seeded by BM25/structure locatePagesLocally +
  // semanticPageHints + lexical page prefilter) with fair tie-break for the active page so
  // Page 1 abstracts never hijack answers living deeper in the book.
  const localHitIsWeak =
    scored.length > 0 &&
    terms.length >= 2 &&
    scored[0].hits < 2 &&
    scored[0].sem < 0.52;
  if (
    allowFallback &&
    (wantsBookScope || (scored.length === 0 && matchedTables.length === 0) || localHitIsWeak)
  ) {
    const bookCandidates: { p: IndexedPage; penalty: number }[] = [];
    const seenBookPages = new Set<number>();
    const addBookCandidate = (pObj: IndexedPage | undefined, basePenalty: number) => {
      if (!pObj || !pObj.text.trim() || seenBookPages.has(pObj.page)) return;
      seenBookPages.add(pObj.page);
      bookCandidates.push({
        p: pObj,
        penalty: pObj.page === page.page ? 0 : basePenalty,
      });
    };

    // Always include active page with 0 penalty so genuine active-page answers stay #1 on ties
    addBookCandidate(page, 0);

    // Seed top ranked pages from production BM25 + structural locator (preserving rank priority!)
    const lexSeedHits = locatePagesLocally(
      effectiveQuestion,
      allPages,
      outline,
      allPages.length,
      undefined,
      { limit: 10, lightweight: true }
    );
    lexSeedHits.forEach((lh, rankIdx) => {
      const pObj = allPages.find((x) => x && x.page === lh.page);
      if (!pObj) return;
      // Top lexical/structural pages earn a clean rank bonus (negative penalty) so Appendix/References
      // sentences don't hijack answers found on the top-ranked section page; stay neutral on pronoun
      // follow-ups where prior-turn carried terms may dominate lexical page ranking.
      const rankPenalty = isPronounFollowUp
        ? 0.4
        : rankIdx === 0
        ? -2.4
        : rankIdx === 1
        ? -1.4
        : rankIdx === 2
        ? -0.6
        : 0.4 + rankIdx * 0.25;
      const refAdj = isReferencesOnlyPage(pObj) ? 6.0 : 0;
      addBookCandidate(pObj, rankPenalty + refAdj);
    });

    // Seed dense semantic vector page hints (from 2.2 MB potion-base-2M) for paraphrases
    if (options?.semanticPageHints && options.semanticPageHints.length > 0) {
      options.semanticPageHints.slice(0, 10).forEach((hintPg, semIdx) => {
        const pObj = allPages.find((x) => x && x.page === hintPg);
        if (!pObj) return;
        const semPenalty = semIdx === 0 ? -1.4 : semIdx === 1 ? -0.6 : 0.6 + semIdx * 0.2;
        const refAdj = isReferencesOnlyPage(pObj) ? 6.0 : 0;
        addBookCandidate(pObj, semPenalty + refAdj);
      });
    }

    // Supplement with direct page-level term overlap hits (keeping pool <= 32 pages for <4ms speed)
    if (bookCandidates.length < 28) {
      const overlapScored: { p: IndexedPage; pageHits: number }[] = [];
      for (const p of allPages) {
        if (!p || !p.text.trim() || seenBookPages.has(p.page)) continue;
        const folded = getPageProfile(p).foldedText;
        let pageHits = 0;
        for (const term of terms) {
          if (termMatchesText(folded, term)) pageHits++;
        }
        if (pageHits > 0 || (p.tables && p.tables.length > 0 && intent === "visual")) {
          overlapScored.push({ p, pageHits });
        }
      }
      overlapScored.sort((a, b) => b.pageHits - a.pageHits || a.p.page - b.p.page);
      for (const item of overlapScored.slice(0, 28 - bookCandidates.length)) {
        const refAdj = isReferencesOnlyPage(item.p) ? 6.0 : 0;
        addBookCandidate(item.p, 2.2 + refAdj);
      }
    }

    if (bookCandidates.length > 0) {
      const bookScored = scorePages(bookCandidates.slice(0, 32), false);
      if (
        bookScored.length > 0 &&
        (scored.length === 0 || bookScored[0].sc > scored[0].sc * 1.05)
      ) {
        scored = bookScored;
        resolvedScope = bookScored[0].page.page === page.page ? "page" : "book";
      }
      if (matchedTables.length === 0 || wantsBookScope) {
        const bookTables = matchTablesForQuery(
          bookCandidates.map((c) => c.p),
          terms,
          crossRef,
          explicitTableIntent
        );
        if (bookTables.length > 0) {
          matchedTables = bookTables;
          if (matchedTables[0].page !== page.page) {
            resolvedScope = "book";
          }
        }
      }
    }
  }

  // Stage C: Everyday-to-Academic Concept Bridge rescue for vague/metaphorical prompts
  // (e.g. "why does this freeze forever waiting on each other?" -> deadlock / circular wait).
  // Fires ONLY when literal terms produced zero grounded hits, preserving strict refusal on off-topic prompts.
  let usedConceptBridge = false;
  if (scored.length === 0 && matchedTables.length === 0) {
    const bridgeTerms = expandVagueConceptBridge(q).filter((w) => w.length >= 3);
    if (bridgeTerms.length > 0) {
      terms = Array.from(new Set([...terms, ...bridgeTerms]));
      const bridgePages: { p: IndexedPage; penalty: number }[] = [];
      const scanPool = allowFallback && allPages.length > 0 ? allPages : localCandidates.map((c) => c.p);
      for (const p of scanPool) {
        if (!p || !p.text.trim()) continue;
        const folded = getPageProfile(p).foldedText;
        let hits = 0;
        for (const bt of bridgeTerms) {
          if (folded.includes(bt)) hits++;
        }
        if (hits >= 1) {
          bridgePages.push({ p, penalty: p.page === page.page ? 0 : 0.8 });
        }
      }
      if (bridgePages.length > 0) {
        const bridgeScored = scorePages(bridgePages.slice(0, 30), false);
        if (bridgeScored.length > 0) {
          scored = bridgeScored;
          usedConceptBridge = true;
          resolvedScope = bridgeScored[0].page.page === page.page ? "page" : "book";
        }
      }
    }
  }

  // Stage D: Post-Retrieval Grounding Verification
  // Abstain honestly when:
  //  (a) >= 1 distinctive term is missing from the PDF and top evidence fails to cover >=45% of terms, OR
  //  (b) in a multi-constraint query (>=4 distinctive terms), the words were merely scattered across
  //      unrelated pages so the winning sentences cover <30% of distinctive terms with low semantic fit.
  if (
    !usedConceptBridge &&
    !sufficiency.bridgeGrounded &&
    !sufficiency.crossLingualGrounded &&
    !crossLingual.isCrossLingual &&
    !isPronounFollowUp &&
    matchedTables.length === 0 &&
    scored.length > 0
  ) {
    const topEvidenceText = fold(
      scored
        .slice(0, 3)
        .map((s) => s.sent)
        .join(" ")
    );
    let covered = 0;
    for (const dt of sufficiency.distinctiveTerms) {
      if (termMatchesText(topEvidenceText, dt)) covered++;
    }
    const evidenceCov =
      sufficiency.distinctiveTerms.length > 0 ? covered / sufficiency.distinctiveTerms.length : 1;
    const topSem = scored[0].sem;
    if (
      sufficiency.docMissingTerms.length >= 1 &&
      sufficiency.distinctiveTerms.length >= 2 &&
      evidenceCov < 0.45 &&
      topSem < 0.56
    ) {
      return null;
    }
    if (
      sufficiency.distinctiveTerms.length >= 4 &&
      evidenceCov < 0.30 &&
      topSem < 0.54
    ) {
      return null;
    }
  }

  // Tighter cross-page citation selection:
  // Always keep the winning sentence on `primaryPage`, allow strong same-page supporting context,
  // and admit a secondary page ONLY when it genuinely matches the winning evidence strength (fixing
  // over-citation bleed across tangential pages while preserving multi-page comparisons).
  const bullets: ExtractiveCitation[] = [];
  const chosenSets: Set<string>[] = [];
  const citedPagesUsed = new Set<number>();
  const primaryPage = scored[0]?.page.page;
  for (const item of scored) {
    if (bullets.length >= 3) break;
    if (chosenSets.some((prev) => jaccardOverlap(prev, item.sSet) >= 0.6)) continue;
    if (bullets.length > 0) {
      const samePage = item.page.page === primaryPage;
      const scoreRatio = samePage ? 0.48 : intent === "comparison" ? 0.60 : 0.78;
      if (item.sc < scored[0].sc * scoreRatio) continue;
      if (!samePage) {
        const strongOverlap =
          item.hits >= Math.min(2, Math.max(1, currentTerms.length)) || item.sem >= 0.56;
        if (!strongOverlap) continue;
        if (citedPagesUsed.size >= 2 && intent !== "comparison") continue;
      }
    }
    chosenSets.push(item.sSet);
    citedPagesUsed.add(item.page.page);
    bullets.push({
      page: item.page.page,
      sentence: item.sent.length > 235 ? item.sent.slice(0, 232).trimEnd() + "…" : item.sent,
      highlight: makeHighlightAnchor(item.sent),
      role: classifyMatchRole(item.page, intent, item.sent),
      section: sectionTitleForPage(item.page.page, outline, item.page) || undefined,
    });
  }

  // Keep off-page tables only when the query explicitly asks for table/metric data or prose was empty
  if (bullets.length > 0 && matchedTables.length > 0 && !explicitTableIntent && scored[0]?.sc >= 14) {
    matchedTables = matchedTables.filter((tb) => citedPagesUsed.has(tb.page));
  }

  if (bullets.length === 0 && matchedTables.length > 0) {
    const tbl = matchedTables[0];
    bullets.push({
      page: tbl.page,
      sentence: summarizeTableOneLine(tbl),
      highlight: makeHighlightAnchor(tbl.caption || tbl.headers.join(" ")),
      role: "table",
      section: sectionTitleForPage(tbl.page, outline, allPages[tbl.page - 1]) || undefined,
    });
    citedPagesUsed.add(tbl.page);
  }

  // Precision Direct Fact Extraction (exact table cell, reconstructed enumerated list, Big-O/formula, metric)
  const factCandidatePages: IndexedPage[] = [];
  const seenFactPg = new Set<number>();
  for (const item of scored.slice(0, 6)) {
    if (!seenFactPg.has(item.page.page)) {
      seenFactPg.add(item.page.page);
      factCandidatePages.push(item.page);
    }
  }
  for (const lc of localCandidates) {
    if (!seenFactPg.has(lc.p.page)) {
      seenFactPg.add(lc.p.page);
      factCandidatePages.push(lc.p);
    }
  }
  const superlativeHit = answerTableSuperlativeQuery(
    effectiveQuestion,
    searchScopePages,
    outline,
    aliasRes.expandedTerms
  );
  const directHit = superlativeHit
    ? { fact: superlativeHit.fact, matchedTable: superlativeHit.table }
    : extractDirectAnswerFact(
        effectiveQuestion,
        factCandidatePages,
        searchScopePages,
        outline,
        aliasRes.expandedTerms
      );
  const verdictFact =
    !directHit?.fact
      ? verifyClaimAgainstPdf(
          q,
          factCandidatePages.length > 0 ? factCandidatePages : searchScopePages,
          outline,
          aliasRes.expandedTerms
        )
      : null;
  const finalDirectFact = directHit?.fact ?? verdictFact ?? undefined;

  if (directHit?.matchedTable && !matchedTables.some((tb) => tb.id === directHit.matchedTable!.id)) {
    matchedTables = [directHit.matchedTable, ...matchedTables].slice(0, 2);
    if (directHit.matchedTable.page !== page.page) {
      resolvedScope = "book";
    }
  }

  // Never let earlier-page prerequisites alone fabricate an answer when no grounded evidence matched!
  if (bullets.length === 0 && matchedTables.length === 0 && !finalDirectFact) {
    return null;
  }

  const prerequisites = findEarlierPrerequisites(effectiveQuestion, page.page, allPages, outline, 3);

  const directHeadline = finalDirectFact
    ? finalDirectFact.value
      ? `${finalDirectFact.label}: ${finalDirectFact.value}`
      : finalDirectFact.label
    : "";

  // Calibrated evidence confidence (combining lexical term coverage, score strength, page margin,
  // semantic confirmation, and direct/table grounding — aligned with empirical accuracy).
  const topSentScore = scored[0]?.sc ?? (finalDirectFact ? 18 : 10);
  const topSentSem = scored[0]?.sem ?? 0;
  const secondOtherPage = scored.find((s) => s.page.page !== primaryPage);
  const pageMargin =
    topSentScore > 0 && secondOtherPage
      ? Math.max(0, (topSentScore - secondOtherPage.sc) / topSentScore)
      : topSentScore > 0
      ? 0.65
      : 0;
  const evidenceFold = fold(
    [directHeadline, ...bullets.map((b) => b.sentence)].filter(Boolean).join(" ")
  );
  const checkTerms =
    sufficiency.distinctiveTerms.length > 0 && !sufficiency.crossLingualGrounded
      ? sufficiency.distinctiveTerms
      : currentTerms;
  let coveredCheck = 0;
  for (const ct of checkTerms) {
    if (termMatchesText(evidenceFold, ct)) coveredCheck++;
  }
  const termCov = checkTerms.length > 0 ? coveredCheck / checkTerms.length : 0.72;
  const hasSemantic = Boolean(semanticScore);
  const rawConf =
    (hasSemantic ? 0.38 : 0.44) * termCov +
    (hasSemantic ? 0.28 : 0.32) * (1 - Math.exp(-topSentScore / 16)) +
    (finalDirectFact ? 0.16 : matchedTables.length > 0 ? 0.08 : 0) +
    (hasSemantic ? 0.10 * Math.min(1, topSentSem / 0.62) : 0) +
    0.08 * pageMargin -
    (usedConceptBridge ? 0.06 : 0) -
    0.14 * Math.min(2, sufficiency.docMissingTerms.length);
  const confidence = Math.round(Math.max(0.18, Math.min(0.94, rawConf)) * 1000) / 1000;
  const confidenceBand = bandForConfidence(confidence);

  return {
    kind: "followup",
    headline:
      directHeadline ||
      bullets[0]?.sentence ||
      `${prerequisites[0]?.term ?? ""} (${t("p. {n}", { n: prerequisites[0]?.page ?? page.page })}): ${prerequisites[0]?.snippet ?? ""}`,
    bullets,
    prerequisites,
    quizCards: [],
    ...(matchedTables.length > 0 ? { tables: matchedTables } : {}),
    ...(finalDirectFact ? { directFact: finalDirectFact } : {}),
    ...(aliasRes.resolvedAliases.length > 0 ? { resolvedAliases: aliasRes.resolvedAliases } : {}),
    scope: resolvedScope,
    confidence,
    confidenceBand,
  };
}

/**
 * Surgical RAG Context Packer for SmolLM2-135M-Instruct:
 * Instead of feeding 1,050 raw noisy characters to a 135M parameter model, ranks the cleanest,
 * highest-signal sentences on the page (de-noised of citation spam) + optional earlier-page
 * prerequisite definition, packing ~720 chars of pure factual evidence in reading order.
 */
export function packMicroLmContext(
  page: IndexedPage,
  query?: string,
  anchor?: string,
  allPages?: IndexedPage[],
  semanticScore?: SemanticSentenceScorer,
  maxChars = 760
): string {
  const pageProf = getPageProfile(page);
  const sentences = pageProf.denoisedSentences;
  const sentencesFolded = pageProf.denoisedSentencesFolded;
  if (sentences.length === 0) {
    return denoisePdfProse(page.text).slice(0, maxChars);
  }

  const focusText = [query, anchor].filter(Boolean).join(" ").trim();
  const focusTerms = termSet(focusText);
  const anchorNorm = anchor ? fold(denoisePdfProse(anchor)).slice(0, 36) : "";

  const baseScores = rankPageSentences(page, sentences, semanticScore);
  const scored = sentences.map((sent, idx) => {
    let sc = baseScores[idx] * 0.5;
    const sNorm = sentencesFolded[idx];
    const sTerms = termSet(sent);

    if (anchorNorm.length >= 6 && sNorm.includes(anchorNorm)) {
      sc += 18;
    }
    if (focusTerms.size > 0) {
      let hits = 0;
      focusTerms.forEach((w) => {
        if (sTerms.has(w) || sNorm.includes(w)) hits++;
      });
      sc += hits * 5.5;
      if (hits >= 2) sc += 4;
    }
    if (semanticScore && focusText.length >= 4) {
      sc += Math.max(0, semanticScore(focusText, sent)) * 11;
    }
    return { idx, sent, sc };
  });

  scored.sort((a, b) => b.sc - a.sc || a.idx - b.idx);

  const picked: { idx: number; sent: string }[] = [];
  let charBudget = maxChars;

  // If the question mentions a concept formally defined earlier, prepend a compact 1-line glossary hint
  let prereqLine = "";
  if (allPages && allPages.length > 1 && focusText.length >= 4 && page.page > 1) {
    const prereqs = findEarlierPrerequisites(focusText, page.page, allPages, [], 1);
    if (prereqs[0]) {
      const candidate = `[Earlier p.${prereqs[0].page}]: ${prereqs[0].snippet.slice(0, 145)}`;
      if (candidate.length + 140 < charBudget) {
        prereqLine = candidate;
        charBudget -= candidate.length + 1;
      }
    }
  }

  // If the page contains a structured native table, reserve compact Markdown rows so SmolLM2
  // sees clean cell alignment instead of garbled flattened columns.
  let tableBlock = "";
  if (page.tables && page.tables.length > 0 && charBudget >= 280) {
    const md = formatTableAsMarkdown(page.tables[0], 5);
    if (md.length <= Math.floor(charBudget * 0.5)) {
      tableBlock = md;
      charBudget -= md.length + 1;
    }
  }

  for (const item of scored) {
    if (picked.length >= 6) break;
    if (item.sent.length + 1 > charBudget) {
      if (picked.length === 0) {
        picked.push({ idx: item.idx, sent: item.sent.slice(0, Math.max(120, charBudget)) });
      }
      continue;
    }
    picked.push({ idx: item.idx, sent: item.sent });
    charBudget -= item.sent.length + 1;
  }

  picked.sort((a, b) => a.idx - b.idx);
  const body = picked.map((p) => p.sent).join(" ");
  return [prereqLine, body, tableBlock].filter(Boolean).join("\n");
}

const SMALL_LM_PREAMBLES = [
  /^(?:sure[!.,]?\s+|certainly[!.,]?\s+|of course[!.,]?\s+)/i,
  /^(?:here(?:'s| is)\s+(?:a\s+)?(?:concise\s+|brief\s+|short\s+|plain[- ]language\s+)?(?:summary|explanation|answer|takeaway)(?:\s+of\s+[^:]+)?[:\-–]\s*)/i,
  /^(?:based\s+on\s+the\s+(?:provided\s+|given\s+)?(?:excerpt|text|passage|context|page)[\s,:-]+)/i,
  /^(?:according\s+to\s+the\s+(?:provided\s+|given\s+)?(?:excerpt|text|passage|context|page)[\s,:-]+)/i,
  /^(?:the\s+(?:provided\s+)?(?:excerpt|passage|page)\s+(?:states|says|explains|describes)\s+that\s+)/i,
  /^(?:summary|answer|explanation)\s*:\s*/i,
];

/**
 * Cleans classic 135M-parameter instruction-model artifacts: strips robotic filler preambles,
 * removes duplicated sentences/loops, trims to complete sentence, and scores factual grounding.
 */
export function cleanMicroLmOutput(
  rawText: string,
  sourceContext: string
): { text: string; groundingScore: number } {
  let cleaned = rawText.replace(/\s+/g, " ").trim();
  if (!cleaned) return { text: "", groundingScore: 0 };

  // Strip up to 2 stacked boilerplate preambles ("Sure! Based on the excerpt, ...")
  for (let pass = 0; pass < 2; pass++) {
    let changed = false;
    for (const pat of SMALL_LM_PREAMBLES) {
      const next = cleaned.replace(pat, "").trim();
      if (next.length >= 12 && next !== cleaned) {
        cleaned = next.charAt(0).toUpperCase() + next.slice(1);
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Deduplicate repeated sentences (a common small-LM failure mode)
  const rawSents = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  const deduped: string[] = [];
  const seenFolded = new Set<string>();
  for (const s of rawSents) {
    const key = fold(s).replace(/[^a-z0-9\s]/g, "").trim();
    if (key.length >= 12 && seenFolded.has(key)) continue;
    seenFolded.add(key);
    deduped.push(s);
  }
  cleaned = trimToSentence(deduped.join(" "));

  // Grounding check: fraction of content terms in output that appear in sourceContext
  const outTerms = Array.from(termSet(cleaned));
  if (outTerms.length === 0) return { text: cleaned, groundingScore: 0 };
  const srcNorm = fold(sourceContext);
  let supported = 0;
  for (const w of outTerms) {
    if (srcNorm.includes(w) || (w.length >= 5 && srcNorm.includes(w.slice(0, w.length - 1)))) {
      supported++;
    }
  }
  return {
    text: cleaned,
    groundingScore: supported / outTerms.length,
  };
}
