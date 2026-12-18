import type {
  ComparisonSide,
  ConfidenceBand,
  ExtractiveAnswer,
  ExtractiveCitation,
  IndexedPage,
  MatchRole,
  OutlineItem,
  PageMatch,
  QueryIntent,
} from "../types";
import { foldText, getPageProfile } from "./documentCorpus";
import { findConceptBridgePath, resolveQueryAliases } from "./documentGraph";
import { extractDirectAnswerFact } from "./precisionQa";
import {
  answerTableSuperlativeQuery,
  synthesizeTradeoffs,
  verifyClaimAgainstPdf,
} from "./deepReasoning";
import { parseRelationalPrompt } from "./queryIntelligence";
import { t } from "./i18n";

/**
 * Zero-download, zero-API-key Extractive QA & Multi-Page Synthesis Engine.
 *
 * Unlike Ctrl+F (which only jumps to one raw word occurrence at a time), this module:
 *  1. Classifies the reader's natural-language question intent (definition, comparison,
 *     cause/how, proof/formula, example, conclusion, visual, or topic exploration).
 *  2. Parses comparison queries ("BFS vs DFS", "difference between X and Y", "so sánh X và Y")
 *     and synthesizes both sides even when X and Y live in completely different chapters.
 *  3. Scores candidate sentences across the top matched pages using discourse markers,
 *     structural cues, concept density, and Maximal Marginal Relevance (MMR) deduplication
 *     so the reader immediately gets a crisp, cited answer with clickable [p. N] links.
 */

function fold(str: string): string {
  return foldText(str);
}

const QUESTION_GLUE = new Set([
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with",
  "by", "from", "up", "as", "is", "are", "was", "were", "be", "been", "being", "it",
  "its", "this", "that", "these", "those", "they", "them", "we", "you", "i", "he",
  "she", "do", "does", "did", "can", "could", "would", "should", "will", "about",
  "into", "over", "after", "before", "where", "which", "what", "who", "when", "how",
  "why", "explain", "explains", "define", "definition", "meaning", "compare", "comparison",
  "difference", "differences", "between", "versus", "vs", "page", "pages", "pdf", "book",
  "paper", "chapter", "section", "show", "find", "tell", "give", "me", "there", "here",
  // Vietnamese glue
  "la", "gi", "tai", "sao", "nhu", "the", "nao", "so", "sanh", "khac", "nhau", "giua",
  "va", "voi", "cua", "trong", "cho", "dinh", "nghia", "vi", "du", "chung", "minh",
  "trang", "phan", "muc", "chuong", "tim", "giai", "thich", "noi", "ve",
]);

export function contentTerms(text: string): string[] {
  return fold(text)
    .split(/[^a-z0-9\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/u)
    .filter((w) => w.length >= 2 && !QUESTION_GLUE.has(w));
}

export interface ParsedComparison {
  sideA: string;
  sideB: string;
}

/**
 * Extracts [sideA, sideB] from comparison questions in English or Vietnamese:
 *   "BFS vs DFS"
 *   "compare strong induction and weak induction"
 *   "difference between bijection and surjection"
 *   "so sánh quy nạp mạnh và quy nạp yếu"
 */
export function parseComparisonQuery(rawQuery: string): ParsedComparison | null {
  const clean = rawQuery.replace(/[?!.]+$/g, "").replace(/\s+/g, " ").trim();
  if (clean.length < 5) return null;

  const patterns: RegExp[] = [
    /^(.+?)\s+(?:vs\.?|versus)\s+(.+)$/i,
    /^(?:difference(?:s)?\s+between|distinction\s+between|compare|comparing|contrast)\s+(.+?)\s+(?:and|vs\.?|versus|with|to)\s+(.+)$/i,
    /^(?:how\s+(?:does|do)\s+)?(.+?)\s+(?:differ(?:s)?\s+from|compare(?:s)?\s+(?:to|with))\s+(.+)$/i,
    /^(?:so\s*s[aá]nh|s[uự]\s*kh[aá]c\s*(?:nhau|bi[eệ]t)\s*gi[uữ]a|kh[aá]c\s*nhau\s*gi[uữ]a)\s+(.+?)\s+(?:v[aà]|v[oớ]i|vs\.?)\s+(.+)$/i,
  ];

  const stripLead = (s: string) =>
    s
      .replace(/^(?:what\s+is\s+(?:the\s+)?|the\s+|a\s+|an\s+)/i, "")
      .replace(/^["“”']+|["“”']+$/g, "")
      .trim();

  for (const pat of patterns) {
    const m = clean.match(pat);
    if (!m) continue;
    const a = stripLead(m[1]);
    const b = stripLead(m[2]);
    if (a.length >= 2 && b.length >= 2 && fold(a) !== fold(b)) {
      return { sideA: a.slice(0, 60), sideB: b.slice(0, 60) };
    }
  }
  return null;
}

export function classifyQueryIntent(rawQuery: string): QueryIntent {
  const q = fold(rawQuery.trim());
  if (parseComparisonQuery(rawQuery)) return "comparison";
  if (
    /\b(what\s+is|what\s+are|define|definition\s+of|meaning\s+of|what\s+does\s+.+\s+mean|dinh\s*nghia|la\s+gi)\b/i.test(
      q
    )
  ) {
    return "definition";
  }
  if (
    /\b(prove|proof\s+of|how\s+to\s+prove|derivation|theorem|lemma|corollary|formula|equation|chung\s*minh|dinh\s*ly|cong\s*thuc)\b/i.test(
      q
    )
  ) {
    return "proof";
  }
  if (
    /\b(example|for\s+instance|walkthrough|illustration|case\s+study|sample|vi\s*du)\b/i.test(q)
  ) {
    return "example";
  }
  if (
    /\b(conclud\w*|conclusion|wrap\s*up|takeaway|summary|main\s+point|key\s+finding|ket\s*luan|tong\s*ket)\b/i.test(
      q
    )
  ) {
    return "conclusion";
  }
  if (/\b(table|figure|fig\.?|diagram|chart|graph|plot|bang|hinh|so\s*do)\b/i.test(q)) {
    return "visual";
  }
  if (
    /\b(why|how\s+does|how\s+do|how\s+is|how\s+can|mechanism|reason|cause|work\b|works\b|tai\s*sao|vi\s*sao|nhu\s*the\s*nao|hoat\s*dong)\b/i.test(
      q
    )
  ) {
    return "cause_how";
  }
  return "explore";
}

export function sectionTitleForPage(pageNum: number, outline: OutlineItem[], page?: IndexedPage): string {
  if (outline.length > 0) {
    let best: OutlineItem | null = null;
    for (const item of outline) {
      if (item.page <= pageNum && (!best || item.page >= best.page)) {
        best = item;
      }
    }
    if (best) return best.title;
  }
  return page?.headings[0] || "";
}

/**
 * Classifies what structural role a page plays for the reader's query so match pills
 * show "Definition", "Proof", "Example", "Table", "Figure", "Conclusion", etc.
 */
export function classifyMatchRole(
  page: IndexedPage | undefined,
  intent: QueryIntent,
  highlight: string,
  hasSemanticOnly = false
): MatchRole | undefined {
  if (!page) return hasSemanticOnly ? "semantic" : undefined;
  const profile = getPageProfile(page);
  const textNorm = profile.foldedText;
  const hlNorm = fold(highlight);
  const headNorm = profile.headingsFolded;
  const capNorm = profile.captionsFolded;

  if (page.signals.hasConclusion && (intent === "conclusion" || /\b(conclusion|concluding|ket luan)\b/.test(headNorm))) {
    return "conclusion";
  }
  if (
    /\b(definition\s*\d*|is\s+defined\s+(?:as|to\s+be)|we\s+define|means\s+that|denoted\s+by|dinh\s*nghia)\b/.test(
      hlNorm
    ) ||
    (intent === "definition" &&
      /\b(definition\s*\d*|is\s+defined\s+(?:as|to\s+be)|we\s+define|dinh\s*nghia)\b/.test(textNorm))
  ) {
    return "definition";
  }
  if (
    /\b(theorem|lemma|corollary|proof\.|q\.e\.d|base\s+case|inductive\s+step|dinh\s*ly|chung\s*minh)\b/.test(
      hlNorm
    ) ||
    (intent === "proof" &&
      /\b(theorem|lemma|proof\.|corollary|dinh\s*ly|chung\s*minh)\b/.test(textNorm))
  ) {
    return "proof";
  }
  if (
    /\b(example\s*\d*|for\s+example|for\s+instance|consider\s+the|vi\s*du)\b/.test(hlNorm) ||
    (intent === "example" && /\b(example\s*\d*|for\s+example|vi\s*du)\b/.test(textNorm))
  ) {
    return "example";
  }
  if (
    (intent === "visual" || /\b(table|tab\.|bang)\s*\d*/.test(hlNorm)) &&
    (page.signals.tableCount > 0 || /\b(table|bang)\s*\d+/.test(capNorm))
  ) {
    return "table";
  }
  if (
    (intent === "visual" || /\b(figure|fig\.|hinh|diagram)\s*\d*/.test(hlNorm)) &&
    (page.signals.figureCount > 0 || /\b(figure|fig\.|hinh)\s*\d+/.test(capNorm))
  ) {
    return "figure";
  }
  if (
    intent === "comparison" &&
    /\b(whereas|in\s+contrast|unlike|compared\s+to|versus|vs\.?|trade-?off|outperform|khac\s*nhau|so\s*sanh)\b/.test(
      textNorm
    )
  ) {
    return "comparison";
  }
  if (hasSemanticOnly) return "semantic";
  if (page.headings.length > 0 && headNorm.includes(hlNorm.slice(0, 24)) && hlNorm.length >= 5) {
    return "section";
  }
  return undefined;
}

// Sentences come from PageProfile.sentences (math-aware & memoized per IndexedPage).

function sentenceOverlapRatio(a: string, b: string): number {
  const sa = new Set(contentTerms(a));
  const sb = new Set(contentTerms(b));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  sa.forEach((w) => {
    if (sb.has(w)) inter++;
  });
  return inter / Math.min(sa.size, sb.size);
}

function makeHighlightAnchor(sentence: string): string {
  // Keep up to 24 words so spanMatch.ts can highlight the entire exact cited sentence
  // (using contiguous matching for <=14 words and head+tail edge matching for longer sentences).
  return sentence
    .replace(/^["“'(\[]+/, "")
    .replace(/…+$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .split(/\s+/)
    .slice(0, 24)
    .join(" ");
}

function bandForConfidence(conf: number): ConfidenceBand {
  if (conf >= 0.72) return "high";
  if (conf >= 0.48) return "medium";
  return "low";
}

function scoreSentenceForIntent(
  sentence: string,
  terms: string[],
  intent: QueryIntent,
  pageRank: number,
  semanticBonus = 0
): number {
  const norm = fold(sentence);
  let score = semanticBonus;
  let termHits = 0;

  for (const term of terms) {
    if (norm.includes(term)) {
      termHits++;
      score += term.length >= 5 ? 4.5 : 3.0;
    }
  }

  // Must connect to the query lexically OR strongly semantically (unless purely structural like "conclusion")
  if (
    terms.length > 0 &&
    termHits === 0 &&
    semanticBonus < 3.6 &&
    intent !== "conclusion" &&
    intent !== "visual"
  ) {
    return 0;
  }

  // Multi-concept coverage bonus (sentence talks about several query concepts together)
  if (termHits >= 2) score += termHits * 3.2;

  // Intent-specific discourse signals
  if (intent === "definition") {
    if (/\b(is\s+defined\s+(?:as|to\s+be)|we\s+define|definition\s*\d*|means\s+that|refers\s+to|is\s+called|is\s+a\s+|are\s+called|denoted\s+by|la\s+mot|duoc\s+dinh\s+nghia)\b/.test(norm)) {
      score += 11;
    }
  } else if (intent === "comparison") {
    if (/\b(whereas|in\s+contrast|unlike|compared\s+to|compared\s+with|different\s+from|difference|versus|outperforms|faster|slower|advantage|disadvantage|trade-?off|while|however|khac\s+voi|so\s+voi|trong\s+khi)\b/.test(norm)) {
      score += 10;
    }
  } else if (intent === "cause_how") {
    if (/\b(because|therefore|thus|hence|since|by\s+\w+ing|works\s+by|achieved\s+by|results\s+in|leads\s+to|causes|allows|ensures|vi\s+vay|do\s+do|boi\s+vi|bang\s+cach)\b/.test(norm)) {
      score += 9;
    }
  } else if (intent === "proof") {
    if (/\b(theorem|lemma|corollary|proof|base\s+case|inductive|by\s+induction|contradiction|implies|holds\s+for|follows\s+that|dinh\s+ly|chung\s+minh|suy\s+ra)\b/.test(norm)) {
      score += 10;
    }
  } else if (intent === "example") {
    if (/\b(for\s+example|for\s+instance|example\s*\d*|suppose|consider|illustrat|vi\s+du|gia\s+su)\b/.test(norm)) {
      score += 10;
    }
  } else if (intent === "conclusion") {
    if (/\b(in\s+conclusion|we\s+conclude|in\s+this\s+work|we\s+presented|we\s+showed|we\s+demonstrated|summary|future\s+work|ket\s+luan|tom\s+lai)\b/.test(norm)) {
      score += 12;
    }
  } else if (intent === "visual") {
    if (/\b(table\s*\d+|figure\s*\d+|fig\.\s*\d+|diagram|chart|shows\s+that|illustrates|bang\s*\d+|hinh\s*\d+)\b/.test(norm)) {
      score += 10;
    }
  }

  // Prefer crisp, informative sentences (65–220 chars) over fragments or run-on walls
  if (sentence.length >= 60 && sentence.length <= 230) score += 2.5;
  // Slightly prefer higher-ranked pages
  score += Math.max(0, 4 - pageRank) * 1.4;

  return score;
}

function findBestSideSentence(
  sideLabel: string,
  candidatePages: IndexedPage[],
  outline: OutlineItem[]
): ComparisonSide | null {
  const terms = contentTerms(sideLabel);
  const labelNorm = fold(sideLabel);
  if (terms.length === 0) return null;

  let best: { side: ComparisonSide; score: number } | null = null;
  for (let i = 0; i < candidatePages.length; i++) {
    const p = candidatePages[i];
    if (!p || !p.text) continue;
    const profile = getPageProfile(p);
    const pNorm = profile.foldedText;
    if (!pNorm.includes(labelNorm) && !terms.every((t) => pNorm.includes(t))) continue;

    const sentences = profile.sentences;
    for (let s = 0; s < sentences.length; s++) {
      const sent = sentences[s];
      const sNorm = fold(sent);
      let sc = scoreSentenceForIntent(sent, terms, "definition", 0);
      if (sNorm.includes(labelNorm)) sc += 7;
      if (sc > (best?.score ?? 4)) {
        best = {
          score: sc,
          side: {
            label: sideLabel,
            page: p.page,
            sentence: sent.length > 220 ? sent.slice(0, 217).trimEnd() + "…" : sent,
            highlight: makeHighlightAnchor(sent),
            section: sectionTitleForPage(p.page, outline, p) || undefined,
          },
        };
        // Early exit once we find a crisp formal definition containing the exact concept
        if (sc >= 22) return best.side;
      }
    }
  }
  return best?.side ?? null;
}

/**
 * Builds an instant, grounded multi-page extractive answer for any conceptual search.
 * Returns null only when no informative sentence can be extracted (e.g. blank/scanned pages).
 */
export function buildExtractiveAnswer(
  rawQuery: string,
  matches: PageMatch[],
  pages: IndexedPage[],
  outline: OutlineItem[],
  semanticScore?: (sentence: string) => number
): ExtractiveAnswer | null {
  if (matches.length === 0 || pages.length === 0) return null;

  const intent = classifyQueryIntent(rawQuery);
  const aliasRes = resolveQueryAliases(rawQuery, pages, outline);
  const terms = Array.from(new Set([...contentTerms(rawQuery), ...aliasRes.expandedTerms]));
  const pageByNum = new Map<number, IndexedPage>();
  for (const p of pages) {
    if (p) pageByNum.set(p.page, p);
  }

  // Handle comparison queries ("X vs Y") with dedicated two-sided synthesis
  const comp = parseComparisonQuery(rawQuery);
  let comparison: ExtractiveAnswer["comparison"];
  if (comp) {
    const matchedPages = matches
      .map((m) => pageByNum.get(m.page))
      .filter((p): p is IndexedPage => Boolean(p));
    // Search matched pages first, then full book if one side lives in another chapter!
    const pool = matchedPages.length > 0 ? [...matchedPages, ...pages] : pages;
    const seen = new Set<number>();
    const dedupPool = pool.filter((p) => {
      if (!p || seen.has(p.page)) return false;
      seen.add(p.page);
      return true;
    });

    const sideA = findBestSideSentence(comp.sideA, dedupPool, outline);
    const sideB = findBestSideSentence(comp.sideB, dedupPool, outline);
    if (sideA && sideB) {
      const aNorm = fold(comp.sideA);
      const bNorm = fold(comp.sideB);
      const joint = matchedPages.find((p) => {
        const pn = getPageProfile(p).foldedText;
        return pn.includes(aNorm) && pn.includes(bNorm);
      });
      comparison = {
        sideA,
        sideB,
        jointPage: joint?.page,
      };
    }
  } else {
    // Pros & Cons / Trade-offs synthesis ("pros and cons of X", "ưu nhược điểm của X")
    const tradeoffs = synthesizeTradeoffs(rawQuery, pages, outline, aliasRes.expandedTerms);
    if (tradeoffs) {
      comparison = tradeoffs;
    }
  }

  // Collect candidate sentences across top 4 matched pages
  interface ScoredSent {
    page: number;
    sentence: string;
    score: number;
    role?: MatchRole;
    section?: string;
  }

  const candidates: ScoredSent[] = [];
  const topMatches = matches.slice(0, 4);
  const topPageMatchScore = topMatches[0]?.score || 1;

  topMatches.forEach((m, rank) => {
    const pageObj = pageByNum.get(m.page);
    if (!pageObj || !pageObj.text.trim()) return;
    const section = m.section || sectionTitleForPage(m.page, outline, pageObj) || undefined;
    const sentences = getPageProfile(pageObj).sentences;
    const pageScoreRatio = Math.max(0, Math.min(1, m.score / topPageMatchScore));
    const pageWeight = 0.62 + 0.38 * pageScoreRatio;

    for (const rawSent of sentences) {
      let sent = rawSent;
      if (pageObj.tables && pageObj.tables.length > 0) {
        for (const tbl of pageObj.tables) {
          const headerSeq = tbl.headers.join(" ").trim();
          const lastRow = tbl.rows[tbl.rows.length - 1];
          const lastCell = lastRow ? lastRow.filter(Boolean).slice(-1)[0]?.trim() : "";
          if (headerSeq.length >= 8 && sent.includes(headerSeq)) {
            const lastCellIdx = lastCell ? sent.lastIndexOf(lastCell) : -1;
            if (lastCellIdx >= 0) {
              const after = sent.slice(lastCellIdx + lastCell.length).trim();
              sent = after.length >= 20 ? after : "";
            } else {
              sent = "";
            }
          }
        }
      }
      if (sent.length < 18) continue;
      const semBonus = semanticScore ? Math.max(0, semanticScore(sent)) * 12 : 0;
      const rawSc = scoreSentenceForIntent(sent, terms, intent, rank, semBonus);
      const sc = rawSc * pageWeight;
      if (sc < 4) continue;
      candidates.push({
        page: m.page,
        sentence: sent,
        score: sc,
        role: m.role || classifyMatchRole(pageObj, intent, sent),
        section,
      });
    }
  });

  // Sort & pick up to 3 diverse sentences via MMR, keeping cross-page citations tight
  candidates.sort((a, b) => b.score - a.score || a.page - b.page);
  const chosen: ExtractiveCitation[] = [];
  const pageUsage = new Map<number, number>();
  const primaryPage = candidates[0]?.page;

  for (const cand of candidates) {
    if (chosen.length >= 3) break;
    // Skip near-duplicate sentences
    if (chosen.some((c) => sentenceOverlapRatio(c.sentence, cand.sentence) >= 0.62)) {
      continue;
    }
    // Cap at 2 sentences from the same page so cross-page synthesis can shine
    const used = pageUsage.get(cand.page) || 0;
    if (used >= 2) continue;

    // Tighter admission for secondary citations on different pages to avoid over-citing tangential pages
    if (chosen.length > 0) {
      const samePage = cand.page === primaryPage;
      const ratio = samePage ? 0.50 : intent === "comparison" ? 0.58 : 0.72;
      if (cand.score < candidates[0].score * ratio) {
        continue;
      }
      if (!samePage && pageUsage.size >= 2 && intent !== "comparison") {
        continue;
      }
    }

    pageUsage.set(cand.page, used + 1);
    const trimmed =
      cand.sentence.length > 230 ? cand.sentence.slice(0, 227).trimEnd() + "…" : cand.sentence;
    chosen.push({
      page: cand.page,
      sentence: trimmed,
      highlight: makeHighlightAnchor(cand.sentence),
      role: cand.role,
      section: cand.section,
    });
  }

  // Attach structured tables from top matched pages when relevant to the reader's query
  const matchedTables: NonNullable<ExtractiveAnswer["tables"]> = [];
  const seenTableIds = new Set<string>();
  const pushTable = (tbl: NonNullable<ExtractiveAnswer["tables"]>[number]) => {
    if (seenTableIds.has(tbl.id) || matchedTables.length >= 2) return;
    seenTableIds.add(tbl.id);
    matchedTables.push(tbl);
  };

  for (const m of topMatches.slice(0, 2)) {
    const pageObj = pageByNum.get(m.page);
    if (!pageObj?.tables || pageObj.tables.length === 0) continue;
    for (const tbl of pageObj.tables) {
      const tblFold = fold(
        `${tbl.caption || ""} ${tbl.headers.join(" ")} ${tbl.rows
          .slice(0, 6)
          .map((r) => r.join(" "))
          .join(" ")}`
      );
      let hits = 0;
      for (const term of terms) {
        if (tblFold.includes(term)) hits++;
      }
      if (intent === "visual" || hits >= 2 || (hits >= 1 && m.role === "table")) {
        pushTable(tbl);
      }
    }
    if (matchedTables.length >= 2) break;
  }

  // Precision Direct Fact Extraction: Cross-Table Superlative QA -> Direct Cell/List/Formula -> Grounded Verdict
  const topPageObjs = topMatches
    .map((m) => pageByNum.get(m.page))
    .filter((p): p is IndexedPage => Boolean(p));
  const superlativeHit = answerTableSuperlativeQuery(
    rawQuery,
    pages,
    outline,
    aliasRes.expandedTerms
  );
  const directHit = superlativeHit
    ? { fact: superlativeHit.fact, matchedTable: superlativeHit.table }
    : extractDirectAnswerFact(rawQuery, topPageObjs, pages, outline, aliasRes.expandedTerms);
  const verdictFact =
    !directHit?.fact
      ? verifyClaimAgainstPdf(
          rawQuery,
          topPageObjs.length > 0 ? topPageObjs : pages,
          outline,
          aliasRes.expandedTerms
        )
      : null;
  const finalDirectFact = directHit?.fact ?? verdictFact ?? undefined;
  if (directHit?.matchedTable) {
    pushTable(directHit.matchedTable);
  }

  // 2-Hop Multi-Hop Reasoning Chain when a relational/causal query connects concepts across pages
  let reasoningChain: ExtractiveAnswer["reasoningChain"];
  const relPrompt = parseRelationalPrompt(rawQuery);
  if (relPrompt) {
    const relA = Array.from(
      new Set([
        ...contentTerms(relPrompt.entityA),
        ...resolveQueryAliases(relPrompt.entityA, pages, outline).expandedTerms,
      ])
    );
    const relB = Array.from(
      new Set([
        ...contentTerms(relPrompt.entityB),
        ...resolveQueryAliases(relPrompt.entityB, pages, outline).expandedTerms,
      ])
    );
    const bridge = findConceptBridgePath(relA, relB, pages, outline);
    if (bridge) {
      const p1 = pageByNum.get(bridge.hop1.page);
      const p2 = pageByNum.get(bridge.hop2.page);
      reasoningChain = {
        bridgeTerm: bridge.bridgeDisplay,
        hops: [
          {
            stepLabel: `${relPrompt.entityA} → ${bridge.bridgeDisplay}`,
            page: bridge.hop1.page,
            sentence: bridge.hop1.sentence,
            highlight: bridge.hop1.highlight,
            section: sectionTitleForPage(bridge.hop1.page, outline, p1) || undefined,
          },
          {
            stepLabel: `${bridge.bridgeDisplay} → ${relPrompt.entityB}`,
            page: bridge.hop2.page,
            sentence: bridge.hop2.sentence,
            highlight: bridge.hop2.highlight,
            section: sectionTitleForPage(bridge.hop2.page, outline, p2) || undefined,
          },
        ],
      };
    }
  }

  if (
    chosen.length === 0 &&
    !comparison &&
    matchedTables.length === 0 &&
    !finalDirectFact &&
    !reasoningChain
  ) {
    return null;
  }
  // Compute calibrated confidence score from evidence coverage, top score strength, and margin
  const topCandScore = candidates[0]?.score ?? 0;
  const otherPageCand = candidates.find((c) => c.page !== primaryPage);
  const scoreMargin =
    topCandScore > 0 && otherPageCand
      ? Math.max(0, (topCandScore - otherPageCand.score) / topCandScore)
      : topCandScore > 0
      ? 0.65
      : 0;
  const citedFold = fold(chosen.map((c) => c.sentence).join(" "));
  const coveredTerms =
    terms.length > 0 ? terms.filter((term) => citedFold.includes(term)).length / terms.length : 0.7;
  const rawConf =
    0.36 * coveredTerms +
    0.30 * (1 - Math.exp(-topCandScore / 18)) +
    (finalDirectFact ? 0.16 : matchedTables.length > 0 || comparison ? 0.10 : 0) +
    0.10 * scoreMargin;
  const confidence = Math.round(Math.max(0.18, Math.min(0.94, rawConf)) * 1000) / 1000;
  const confidenceBand = bandForConfidence(confidence);

  return {
    intent,
    citations: chosen,
    ...(matchedTables.length > 0 ? { tables: matchedTables } : {}),
    ...(finalDirectFact ? { directFact: finalDirectFact } : {}),
    ...(reasoningChain ? { reasoningChain } : {}),
    ...(aliasRes.resolvedAliases.length > 0 ? { resolvedAliases: aliasRes.resolvedAliases } : {}),
    comparison,
    confidence,
    confidenceBand,
  };
}
