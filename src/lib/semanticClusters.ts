import type {
  ExtractiveCitation,
  IndexedPage,
  MatchRole,
  OutlineItem,
  PageMatch,
  SemanticCluster,
  SemanticClusterItem,
  SemanticClusterKind,
} from "../types";
import { foldText, getPageProfile } from "./documentCorpus";
import { classifyMatchRole, contentTerms, sectionTitleForPage } from "./extractiveAnswer";
import { locatePagesLocally } from "./localPageLocator";
import type { SemanticSentenceScorer } from "./microBrain";
import { stripConversationalNoise } from "./queryIntelligence";
import { t, tk } from "./i18n";

/**
 * Semantic Query Clustering & Multi-Intent Cross-Chapter Discovery
 *
 * Groups complex, broad, or multi-intent search prompts into structured conceptual categories
 * so readers can jump instantaneously across chapters without losing track of each sub-question:
 *  1. Decomposes multi-intent prompts (EN + VI) while keeping atomic phrases ("A vs B", "time and space") intact.
 *  2. Runs per-clause retrieval across all chapters and merges semantically close facets.
 *  3. Assigns clean conceptual labels (Definitions, Proofs & Theory, Examples & Practice,
 *     Comparisons, Visuals & Tables, or Topic Facet headings) + tracks distinct chapters spanned.
 *  4. Synthesizes balanced cross-chapter citations covering EVERY sub-intent instead of letting
 *     the first clause monopolize all answer bullets.
 */

export interface DecomposedSubIntent {
  raw: string;
  cleaned: string;
  kind: SemanticClusterKind;
  terms: string[];
}

const ATOMIC_AND_PHRASES = [
  /\btime\s+and\s+space\b/i,
  /\bbias\s+and\s+variance\b/i,
  /\bprecision\s+and\s+recall\b/i,
  /\bsine\s+and\s+cosine\b/i,
  /\blimits?\s+and\s+continuity\b/i,
  /\bmean\s+and\s+variance\b/i,
  /\bpros\s+and\s+cons\b/i,
  /\bencode\w*\s+and\s+decode\w*\b/i,
  /\btrain\w*\s+and\s+(?:test|validation)\b/i,
  /\bcompare\s+.+\s+and\s+.+/i,
  /\bdifference\s+between\s+.+\s+and\s+.+/i,
  /\brelationship\s+between\s+.+\s+and\s+.+/i,
  /\bso\s+sanh\s+.+\s+va\s+.+/i,
  /\bmoi\s+lien\s+he\s+giua\s+.+\s+va\s+.+/i,
];

const CLAUSE_SPLIT_RE =
  /(?:\s*[;•]\s*|\s*,\s*(?:and\s+|also\s+|plus\s+|và\s+|thêm\s+)?|\s+\b(?:and\s+also|as\s+well\s+as|plus|cung\s+nhu|dong\s+thoi)\b\s+|\s+\band\b\s+(?=(?:show|find|explain|where|what|how|why|compare|prove|give|list|exercises?|problems?|examples?|proofs?|theorems?|tables?|figures?|limitations?|definitions?|conclusions?|tim|giai\s+thich|cho\s+nao|bai\s+tap|vi\s+du|chung\s+minh|bang|hinh)\b)|\s+\bva\b\s+(?=(?:tim|giai\s+thich|cho\s+nao|bai\s+tap|vi\s+du|chung\s+minh|bang|hinh|dinh\s+nghia|dinh\s+ly|ket\s+luan)\b))/i;

const CLUSTER_KIND_LABELS: Record<SemanticClusterKind, string> = {
  definition: tk("Definitions & core concepts"),
  proof: tk("Proofs & theory"),
  example: tk("Worked examples"),
  exercise: tk("Practice & exercises"),
  comparison: tk("Comparisons & trade-offs"),
  visual: tk("Tables & figures"),
  conclusion: tk("Findings & limitations"),
  concept: tk("Related topic"),
};

function classifyClusterKind(clause: string, role?: MatchRole): SemanticClusterKind {
  const f = foldText(clause);
  if (/\b(?:exercises?|problems?|homework|practice|quiz|bai\s*tap|trac\s*nghiem)\b/.test(f)) {
    return "exercise";
  }
  if (/\b(?:compare|versus|vs\.?|difference|trade[-\s]?off|contrast|so\s*sanh|khac\s*nhau)\b/.test(f)) {
    return "comparison";
  }
  if (/\b(?:proof|prove|theorem|lemma|corollary|induction|derivation|chung\s*minh|dinh\s*ly)\b/.test(f)) {
    return "proof";
  }
  if (/\b(?:definition|define|defined|meaning|what\s+is|dinh\s*nghia|khai\s*niem)\b/.test(f)) {
    return "definition";
  }
  if (/\b(?:example|worked|illustration|sample|case\s+study|vi\s*du)\b/.test(f)) {
    return "example";
  }
  if (/\b(?:table|figure|diagram|chart|graph|plot|architecture|bang|hinh|so\s*do)\b/.test(f)) {
    return "visual";
  }
  if (/\b(?:conclusion|limitation|weakness|future\s+work|summary|takeaway|ket\s*luan|han\s*che)\b/.test(f)) {
    return "conclusion";
  }
  if (role === "definition") return "definition";
  if (role === "proof") return "proof";
  if (role === "example") return "example";
  if (role === "comparison") return "comparison";
  if (role === "table" || role === "figure") return "visual";
  if (role === "conclusion") return "conclusion";
  if (role === "answer") return "exercise";
  return "concept";
}

function formatTopicLabel(clause: string, kind: SemanticClusterKind): string {
  const cleaned = stripConversationalNoise(clause)
    .replace(/\b(?:exercises?|problems?|proofs?|theorems?|definitions?|examples?|tables?|figures?|compare|comparison|limitations?|conclusions?|bai\s*tap|vi\s*du|chung\s*minh|dinh\s*nghia)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (kind !== "concept") {
    const kindTitle = t(CLUSTER_KIND_LABELS[kind]);
    if (cleaned.length >= 3 && cleaned.length <= 28) {
      const cap = cleaned[0].toUpperCase() + cleaned.slice(1);
      return `${kindTitle} · ${cap}`;
    }
    return kindTitle;
  }

  const base = cleaned.length >= 3 ? cleaned : stripConversationalNoise(clause);
  const short = base.length > 34 ? base.slice(0, 32).trimEnd() + "…" : base;
  return short ? short[0].toUpperCase() + short.slice(1) : t(CLUSTER_KIND_LABELS.concept);
}

/**
 * Splits a multi-intent query into distinct sub-intents while preserving atomic phrases.
 * Also supports comma-separated multi-topic lists ("eigenvalues, orthogonality, SVD").
 */
export function decomposeMultiIntentQuery(rawQuery: string): DecomposedSubIntent[] {
  const trimmed = rawQuery.trim();
  if (trimmed.length < 6) return [];

  // Keep quoted exact searches atomic
  if (/^["“].*["”]$/.test(trimmed)) return [];

  // Mask atomic "X and Y" phrases before splitting
  const isAtomicOnly = ATOMIC_AND_PHRASES.some((re) => re.test(trimmed)) && !/[,;]/.test(trimmed);
  let parts: string[];
  if (isAtomicOnly) {
    parts = [trimmed];
  } else {
    parts = trimmed
      .split(CLAUSE_SPLIT_RE)
      .map((p) => p.replace(/^(?:and|also|plus|và|thêm)\s+/i, "").trim())
      .filter((p) => p.length >= 3);

    // Handle bare "topicA and topicB and topicC" when there are >= 2 distinct topics with " and "
    if (parts.length === 1 && !ATOMIC_AND_PHRASES.some((re) => re.test(trimmed))) {
      const andSplit = trimmed
        .split(/\s+\b(?:and|và)\b\s+/i)
        .map((p) => p.trim())
        .filter((p) => p.length >= 3 && contentTerms(p).length >= 1);
      if (andSplit.length >= 2) {
        parts = andSplit;
      }
    }
  }

  const deduped: DecomposedSubIntent[] = [];
  const seen = new Set<string>();
  for (const part of parts.slice(0, 4)) {
    const cleaned = stripConversationalNoise(part);
    const terms = contentTerms(cleaned);
    const key = `${cleaned.toLowerCase()}`;
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    deduped.push({
      raw: part,
      cleaned,
      kind: classifyClusterKind(part),
      terms,
    });
  }

  // Carry the primary topic term from clause 1 into role-only trailing clauses
  // e.g. "deadlock definition, proof, and exercises" -> ["deadlock definition", "deadlock proof", "deadlock exercises"]
  if (deduped.length >= 2) {
    const ROLE_ONLY_RE =
      /^(?:defin\w*|proofs?|proves?|theorems?|lemmas?|examples?|exercises?|problems?|practice|quiz|homework|tables?|figures?|diagrams?|charts?|limit\w*|conclus\w*|compar\w*|show|find|where|dinh|nghia|chung|minh|vi|du|bai|tap|bang|hinh|ket|luan)$/;
    const anchorTopicTerms = deduped[0].terms.filter((w) => !ROLE_ONLY_RE.test(w));
    const anchorWord = anchorTopicTerms[0];
    if (anchorWord) {
      for (let i = 1; i < deduped.length; i++) {
        const sub = deduped[i];
        const hasOwnTopic = sub.terms.some((w) => !ROLE_ONLY_RE.test(w));
        if (!hasOwnTopic && sub.kind !== "concept") {
          sub.cleaned = `${anchorWord} ${sub.cleaned}`.trim();
          sub.terms = Array.from(new Set([anchorWord, ...sub.terms]));
        }
      }
    }
  }

  return deduped;
}

/**
 * Resolves a stable chapter/section key for cross-chapter spread tracking.
 */
function resolveChapterKey(page: number, outline: OutlineItem[], pageObj?: IndexedPage): string {
  // Prefer top-level chapter (level === 0) so subsections under the same chapter collapse cleanly
  let topTitle = "";
  for (let i = 0; i < outline.length; i++) {
    if (outline[i].page <= page && outline[i].level === 0) {
      topTitle = outline[i].title;
    } else if (outline[i].page > page) {
      break;
    }
  }
  if (topTitle) return topTitle;
  const sec = sectionTitleForPage(page, outline, pageObj);
  if (sec) return sec;
  return t("Page {n}", { n: page });
}

function bestSnippetForClause(page: IndexedPage, terms: string[], fallback: string): { snippet: string; highlight: string } {
  const prof = getPageProfile(page);
  const sents = prof.denoisedSentences;
  const folded = prof.denoisedSentencesFolded;
  if (sents.length === 0) {
    return { snippet: fallback, highlight: fallback.slice(0, 60) };
  }
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < sents.length; i++) {
    const sf = folded[i];
    let hits = 0;
    for (const term of terms) {
      if (sf.includes(term)) hits++;
    }
    const lenBonus = sents[i].length >= 35 && sents[i].length <= 220 ? 1 : 0;
    const sc = hits * 4 + lenBonus;
    if (sc > bestScore) {
      bestScore = sc;
      bestIdx = i;
    }
  }
  const chosen = sents[bestIdx] || fallback;
  const trimmed = chosen.length > 185 ? chosen.slice(0, 182).trimEnd() + "…" : chosen;
  return {
    snippet: trimmed,
    highlight: chosen.slice(0, 72).trim(),
  };
}

/**
 * Builds structured conceptual SemanticClusters for instant cross-chapter discovery:
 * - For multi-intent queries (2–4 clauses), creates one cluster per distinct sub-intent
 *   and merges semantically redundant clusters if they overlap heavily (>70% same pages or >0.72 cosine).
 * - For broad single-intent queries with rich cross-chapter hits (>= 3 matches spanning multiple
 *   roles or chapters), clusters results by conceptual role (Definitions / Proofs / Examples / Visuals / Sections)
 *   so the reader gets an instant structured overview across chapters.
 */
export function buildSemanticQueryClusters(
  rawQuery: string,
  pages: IndexedPage[],
  outline: OutlineItem[],
  totalPages: number,
  baseMatches: PageMatch[],
  options?: {
    pageLabels?: string[];
    semanticScorer?: SemanticSentenceScorer;
  }
): SemanticCluster[] {
  if (!rawQuery.trim() || pages.length === 0) return [];

  const subIntents = decomposeMultiIntentQuery(rawQuery);
  const pageMap = new Map<number, IndexedPage>();
  for (const p of pages) {
    if (p) pageMap.set(p.page, p);
  }

  // Case 1: Explicit multi-intent query (2+ clauses)
  if (subIntents.length >= 2) {
    const rawClusters: SemanticCluster[] = [];

    for (let idx = 0; idx < subIntents.length; idx++) {
      const sub = subIntents[idx];
      const subHits = locatePagesLocally(
        sub.cleaned,
        pages,
        outline,
        totalPages,
        options?.pageLabels,
        { limit: 4 }
      );
      if (subHits.length === 0) continue;

      const items: SemanticClusterItem[] = subHits.slice(0, 3).map((hit) => {
        const pageObj = pageMap.get(hit.page);
        const chapterKey = resolveChapterKey(hit.page, outline, pageObj);
        const sn = pageObj
          ? bestSnippetForClause(pageObj, sub.terms, hit.reason)
          : { snippet: hit.reason, highlight: hit.highlight };
        return {
          page: hit.page,
          score: hit.score,
          snippet: sn.snippet,
          highlight: hit.highlight || sn.highlight,
          section: hit.section || sectionTitleForPage(hit.page, outline, pageObj) || undefined,
          role: hit.role || (pageObj ? classifyMatchRole(pageObj, "explore", sn.highlight) : undefined),
          chapterKey,
        };
      });

      const chapters = Array.from(new Set(items.map((it) => it.chapterKey))).slice(0, 3);
      rawClusters.push({
        id: `cluster-${idx}-${sub.kind}`,
        label: formatTopicLabel(sub.raw, sub.kind),
        subQuery: sub.cleaned,
        kind: sub.kind,
        chapters,
        items,
      });
    }

    // Merge semantically duplicate clusters without collapsing distinct conceptual kinds
    // (e.g. Definition vs Proof vs Exercises that rank different primary pages #1)
    const merged: SemanticCluster[] = [];
    for (const c of rawClusters) {
      const existing = merged.find((prev) => {
        const prevPages = new Set(prev.items.map((i) => i.page));
        const shared = c.items.filter((i) => prevPages.has(i.page)).length;
        const pageOverlap = shared / Math.max(1, Math.min(prev.items.length, c.items.length));
        const sameKind = prev.kind === c.kind;
        const sameTopPage = prev.items[0]?.page === c.items[0]?.page;
        const semSim =
          options?.semanticScorer && sameKind
            ? options.semanticScorer(prev.subQuery, c.subQuery)
            : 0;
        if (sameKind) {
          return pageOverlap >= 0.72 || semSim >= 0.78;
        }
        return sameTopPage && pageOverlap >= 0.85;
      });
      if (existing) {
        const have = new Set(existing.items.map((i) => i.page));
        for (const it of c.items) {
          if (!have.has(it.page) && existing.items.length < 4) {
            existing.items.push(it);
            have.add(it.page);
          }
        }
        existing.chapters = Array.from(new Set([...existing.chapters, ...c.chapters])).slice(0, 4);
      } else {
        merged.push(c);
      }
    }

    return merged;
  }

  // Case 2: Broad single-intent query with >= 3 hits spanning distinct roles or chapters
  if (baseMatches.length < 3) return [];

  const byKind = new Map<SemanticClusterKind, SemanticClusterItem[]>();
  const byChapter = new Map<string, SemanticClusterItem[]>();

  for (const m of baseMatches.slice(0, 8)) {
    const pageObj = pageMap.get(m.page);
    const chapterKey = resolveChapterKey(m.page, outline, pageObj);
    const kind = classifyClusterKind(m.reason, m.role);
    const item: SemanticClusterItem = {
      page: m.page,
      score: m.score,
      snippet: m.reason,
      highlight: m.highlight,
      section: m.section || sectionTitleForPage(m.page, outline, pageObj) || undefined,
      role: m.role,
      chapterKey,
    };
    const kList = byKind.get(kind) || [];
    kList.push(item);
    byKind.set(kind, kList);

    const cList = byChapter.get(chapterKey) || [];
    cList.push(item);
    byChapter.set(chapterKey, cList);
  }

  // Prefer grouping by conceptual role if >= 2 meaningful roles exist
  if (byKind.size >= 2) {
    return Array.from(byKind.entries())
      .sort((a, b) => b[1][0].score - a[1][0].score)
      .slice(0, 4)
      .map(([kind, items], idx) => ({
        id: `role-cluster-${idx}-${kind}`,
        label: t(CLUSTER_KIND_LABELS[kind]),
        subQuery: rawQuery.trim(),
        kind,
        chapters: Array.from(new Set(items.map((i) => i.chapterKey))).slice(0, 3),
        items: items.slice(0, 3),
      }));
  }

  // Otherwise group by distinct chapters for instant cross-chapter discovery
  if (byChapter.size >= 2) {
    return Array.from(byChapter.entries())
      .sort((a, b) => b[1][0].score - a[1][0].score)
      .slice(0, 4)
      .map(([chap, items], idx) => ({
        id: `chap-cluster-${idx}`,
        label: chap.length > 36 ? chap.slice(0, 34).trimEnd() + "…" : chap,
        subQuery: rawQuery.trim(),
        kind: "concept" as const,
        chapters: [chap],
        items: items.slice(0, 3),
      }));
  }

  return [];
}

/**
 * Produces balanced multi-intent citations (one grounded evidence sentence per cluster)
 * so multi-part queries cover every sub-intent across chapters instead of repeating one section.
 */
export function synthesizeMultiIntentCitations(clusters: SemanticCluster[]): ExtractiveCitation[] {
  if (clusters.length < 2) return [];
  const out: ExtractiveCitation[] = [];
  const usedPages = new Set<number>();
  for (const c of clusters.slice(0, 4)) {
    const pick = c.items.find((it) => !usedPages.has(it.page)) || c.items[0];
    if (!pick) continue;
    usedPages.add(pick.page);
    out.push({
      page: pick.page,
      sentence: pick.snippet,
      highlight: pick.highlight,
      role: pick.role,
      section: pick.section,
    });
  }
  return out;
}
