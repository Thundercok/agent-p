import type {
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
import { trimToSentence } from "./aiText";
import { t } from "./i18n";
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
  return sentence
    .replace(/^["“'(\[]+/, "")
    .split(/\s+/)
    .slice(0, 7)
    .join(" ");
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
  crossRef: DetectedCrossRef | null
): ExtractedPdfTable[] {
  const scored: { table: ExtractedPdfTable; score: number }[] = [];
  for (const p of pages) {
    if (!p?.tables || p.tables.length === 0) continue;
    for (const tbl of p.tables) {
      const capFold = fold(tbl.caption || "");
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
      for (const term of terms) {
        if (bodyFold.includes(term)) {
          termHits++;
          sc += capFold.includes(term) ? 8 : 4;
        }
      }
      if (sc >= 40 || termHits >= 2 || (termHits >= 1 && terms.length <= 2)) {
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

  return {
    kind: "followup",
    headline: bullets[0]?.sentence || summarizeTableOneLine(matchedTables[0]),
    bullets,
    prerequisites: [],
    quizCards: [],
    ...(matchedTables.length > 0 ? { tables: matchedTables.slice(0, 2) } : {}),
    scope: "crossref",
    referencedLabel: ref.label,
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

  return {
    kind: "followup",
    headline,
    bullets,
    prerequisites: [],
    quizCards: [],
    ...(reasoningChain ? { reasoningChain } : {}),
    ...(resolvedAliases.length > 0 ? { resolvedAliases } : {}),
    scope: allOnCurrent ? "page" : "book",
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

  // 2. Multi-turn follow-up context carry-over + automatic document acronym/alias resolution
  let effectiveQuestion = q;
  const aliasRes = resolveQueryAliases(q, allPages.length > 0 ? allPages : [page], outline);
  const currentTerms = Array.from(new Set([...contentTerms(q), ...aliasRes.expandedTerms]));
  const currentTermSet = new Set(currentTerms);
  let terms = [...currentTerms];
  const priorHistory = [
    ...(options?.previousQuestions ?? []),
    ...(options?.previousQuestion ? [options.previousQuestion] : []),
  ].filter((x, i, arr) => x.trim().length > 0 && arr.indexOf(x) === i);

  if (
    priorHistory.length > 0 &&
    (PRONOUN_FOLLOWUP_RE.test(q) || currentTerms.length <= 2)
  ) {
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

  const intent = classifyQueryIntent(q);
  const qSet = new Set(terms);
  const wantsBookScope = BROAD_BOOK_QUERY_RE.test(q);
  const wantsQuantity = /\b(?:how\s+many|how\s+much|number\s+of|bao\s+nhieu|so\s+luong)\b/i.test(fold(q));

  const termMatchesText = (textFold: string, term: string): boolean => {
    if (textFold.includes(term)) return true;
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

        // Guard: require genuine lexical OR strong semantic relevance before adding intent
        // discourse bonuses so irrelevant questions cleanly refuse instead of grabbing any Definition.
        const minSem = strictThreshold ? 0.42 : 0.34;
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

  // Stage A: Local page ± 1 scope
  const localCandidates: { p: IndexedPage; penalty: number }[] = [{ p: page, penalty: 0 }];
  const prevPage = allPages[page.page - 2];
  const nextPage = allPages[page.page];
  if (prevPage && prevPage.page === page.page - 1 && prevPage.text.trim()) {
    localCandidates.push({ p: prevPage, penalty: 2.5 });
  }
  if (nextPage && nextPage.page === page.page + 1 && nextPage.text.trim()) {
    localCandidates.push({ p: nextPage, penalty: 2.5 });
  }

  let scored = wantsBookScope ? [] : scorePages(localCandidates, false);
  let resolvedScope: "page" | "book" = "page";
  let matchedTables = matchTablesForQuery(
    localCandidates.map((c) => c.p),
    terms,
    crossRef
  );

  // Stage B: Automatic whole-book fallback when active page lacks strong evidence or user asks broadly
  const allowFallback = options?.allowBookFallback !== false;
  const localHitIsWeak =
    scored.length > 0 &&
    terms.length >= 2 &&
    scored[0].hits < 2 &&
    scored[0].sem < 0.45;
  if (
    allowFallback &&
    (wantsBookScope || (scored.length === 0 && matchedTables.length === 0) || localHitIsWeak)
  ) {
    const bookCandidates: { p: IndexedPage; penalty: number }[] = [];
    const seenBookPages = new Set<number>();
    // First seed dense semantic vector page hints (from 2.2 MB potion-base-2M) so paraphrased
    // questions with 0 literal shared words still find grounded answers anywhere in the book!
    if (options?.semanticPageHints && options.semanticPageHints.length > 0) {
      for (const hintPg of options.semanticPageHints.slice(0, 10)) {
        const pObj = allPages.find((x) => x && x.page === hintPg);
        if (pObj && pObj.text.trim() && !seenBookPages.has(pObj.page)) {
          seenBookPages.add(pObj.page);
          bookCandidates.push({ p: pObj, penalty: pObj.page === page.page ? 0 : 1.2 });
        }
      }
    }
    for (const p of allPages) {
      if (!p || !p.text.trim() || seenBookPages.has(p.page)) continue;
      // Fast page-level prefilter so 1,000-page books stay <4 ms
      const folded = getPageProfile(p).foldedText;
      let pageHits = 0;
      for (const term of terms) {
        if (folded.includes(term)) pageHits++;
      }
      if (pageHits > 0 || (p.tables && p.tables.length > 0 && intent === "visual")) {
        seenBookPages.add(p.page);
        bookCandidates.push({ p, penalty: p.page === page.page ? 0 : 1.5 });
      }
    }

    if (bookCandidates.length > 0) {
      const bookScored = scorePages(bookCandidates.slice(0, 40), !wantsBookScope);
      if (
        bookScored.length > 0 &&
        (scored.length === 0 || bookScored[0].sc > scored[0].sc * 1.35)
      ) {
        scored = bookScored;
        resolvedScope = bookScored[0].page.page === page.page ? "page" : "book";
      }
      if (matchedTables.length === 0) {
        matchedTables = matchTablesForQuery(
          bookCandidates.map((c) => c.p),
          terms,
          crossRef
        );
        if (matchedTables.length > 0 && matchedTables[0].page !== page.page) {
          resolvedScope = "book";
        }
      }
    }
  }

  // Stage C: Everyday-to-Academic Concept Bridge rescue for vague/metaphorical prompts
  // (e.g. "why does this freeze forever waiting on each other?" -> deadlock / circular wait).
  // Fires ONLY when literal terms produced zero grounded hits, preserving strict refusal on off-topic prompts.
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
          bridgePages.push({ p, penalty: p.page === page.page ? 0 : 1.5 });
        }
      }
      if (bridgePages.length > 0) {
        const bridgeScored = scorePages(bridgePages.slice(0, 30), false);
        if (bridgeScored.length > 0) {
          scored = bridgeScored;
          resolvedScope = bridgeScored[0].page.page === page.page ? "page" : "book";
        }
      }
    }
  }

  const bullets: ExtractiveCitation[] = [];
  const chosenSets: Set<string>[] = [];
  for (const item of scored) {
    if (bullets.length >= 3) break;
    if (chosenSets.some((prev) => jaccardOverlap(prev, item.sSet) >= 0.6)) continue;
    if (bullets.length > 0 && item.sc < scored[0].sc * 0.42) continue;
    chosenSets.push(item.sSet);
    bullets.push({
      page: item.page.page,
      sentence: item.sent.length > 235 ? item.sent.slice(0, 232).trimEnd() + "…" : item.sent,
      highlight: makeHighlightAnchor(item.sent),
      role: classifyMatchRole(item.page, intent, item.sent),
      section: sectionTitleForPage(item.page.page, outline, item.page) || undefined,
    });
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
  const searchScopePages = allowFallback ? allPages : localCandidates.map((c) => c.p);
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

  const prerequisites = findEarlierPrerequisites(effectiveQuestion, page.page, allPages, outline, 3);
  if (
    bullets.length === 0 &&
    prerequisites.length === 0 &&
    matchedTables.length === 0 &&
    !finalDirectFact
  ) {
    return null;
  }

  const directHeadline = finalDirectFact
    ? finalDirectFact.value
      ? `${finalDirectFact.label}: ${finalDirectFact.value}`
      : finalDirectFact.label
    : "";

  return {
    kind: "followup",
    headline:
      directHeadline ||
      bullets[0]?.sentence ||
      `${prerequisites[0].term} (${t("p. {n}", { n: prerequisites[0].page })}): ${prerequisites[0].snippet}`,
    bullets,
    prerequisites,
    quizCards: [],
    ...(matchedTables.length > 0 ? { tables: matchedTables } : {}),
    ...(finalDirectFact ? { directFact: finalDirectFact } : {}),
    ...(aliasRes.resolvedAliases.length > 0 ? { resolvedAliases: aliasRes.resolvedAliases } : {}),
    scope: resolvedScope,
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
