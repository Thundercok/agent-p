import type { IndexedPage, OutlineItem, PageMatch } from "../types";
import { t, tk } from "./i18n";

const CAPTION_KIND_LABEL: Record<string, string> = {
  table: tk("Table {n}"),
  figure: tk("Figure {n}"),
  algorithm: tk("Algorithm {n}"),
  equation: tk("Equation {n}"),
};

/**
 * Zero-LLM, Zero-API-Key Local Describe-to-Flip Engine
 *
 * Combines 6 classic IR & document-understanding signals in <15ms:
 *  1. Direct positional & structural resolvers ("page 42", "last page", "chapter 6", "table 2", "figure 1")
 *  2. Document-intent detection + positional priors ("the page that it concludes", "where it wraps up",
 *     "limitations", "abstract", "references", "architecture diagram", "math formula", "results table")
 *  3. Bilingual EN <-> VI concept synonym expansion + English morphological stemming
 *  4. Okapi BM25 with IDF across all pages + field weighting (Outline > Heading > Caption > Body)
 *  5. Sliding-window proximity & phrase density scoring (finds the exact anchor sentence)
 *  6. Character trigram fuzzy fallback for typos ("conclsuion", "attnetion", "deadlok")
 */

function normalize(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
}

const STOPWORDS = new Set([
  // English function words & conversational query glue
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with",
  "by", "from", "up", "as", "is", "are", "was", "were", "be", "been", "being", "it",
  "its", "this", "that", "these", "those", "they", "them", "we", "you", "i", "he",
  "she", "do", "does", "did", "can", "could", "would", "should", "will", "about",
  "into", "over", "after", "before", "where", "which", "what", "who", "when", "how",
  "page", "pages", "pdf", "doc", "document", "paper", "book", "part", "find", "show",
  "go", "jump", "flip", "scroll", "looking", "want", "there", "here", "talks", "talk",
  "talking", "says", "say", "saying", "mentions", "mention", "shows", "show", "gives",
  "has", "have", "had", "gets", "get", "makes", "make", "explains", "explain", "one",
  // Vietnamese query glue typed without accents
  "trang", "phan", "noi", "ve", "cua", "trong", "cai", "cho", "la", "co", "ma",
  "nhu", "khi", "thi", "den", "tu", "mot", "nhung", "cac", "vao", "ra", "o", "toi",
  "minh", "ban", "nay", "kia", "tim", "xem", "mo", "luot", "giup", "bai", "tai",
  "lieu", "sach",
]);

// Vietnamese query glue as written with accents. Folded, many of these collide with content
// words (có/co, thì/thị, đó/đồ, phần/phân, bạn/bàn), so an accented word is only checked here.
const VI_ACCENTED_STOPWORDS = new Set([
  "trang", "phần", "nói", "về", "của", "trong", "cái", "cho", "là", "có", "mà", "như",
  "khi", "thì", "đến", "từ", "một", "những", "các", "vào", "ra", "ở", "tôi", "mình",
  "bạn", "này", "kia", "đó", "tìm", "xem", "mở", "lướt", "giúp", "bài", "tài", "liệu",
  "sách", "nhé", "nhỉ", "đâu", "nào",
]);

/** `raw` is the word lowercased with its accents; `folded` is the same word with them removed. */
function isStopword(raw: string, folded: string): boolean {
  return raw === folded ? STOPWORDS.has(folded) : VI_ACCENTED_STOPWORDS.has(raw);
}

/** Lightweight Porter-inspired stemmer tailored for academic & technical English */
function stemToken(raw: string): string {
  let w = raw;
  if (w.length <= 3) return w;

  // Irregular / high-frequency academic verb-to-noun roots
  const irregulars: Record<string, string> = {
    concludes: "conclud",
    concluding: "conclud",
    concluded: "conclud",
    conclusion: "conclud",
    conclusions: "conclud",
    summarizes: "summar",
    summarizing: "summar",
    summarized: "summar",
    summary: "summar",
    summaries: "summar",
    introduces: "introduc",
    introducing: "introduc",
    introduced: "introduc",
    introduction: "introduc",
    compares: "compar",
    comparing: "compar",
    compared: "compar",
    comparison: "compar",
    comparisons: "compar",
    evaluates: "evaluat",
    evaluating: "evaluat",
    evaluated: "evaluat",
    evaluation: "evaluat",
    discusses: "discuss",
    discussing: "discuss",
    discussed: "discuss",
    discussion: "discuss",
    analyzes: "analy",
    analyses: "analy",
    analysis: "analy",
    analyzing: "analy",
    experiments: "experim",
    experimental: "experim",
    experimentation: "experim",
    equations: "equat",
    equation: "equat",
    formulas: "formul",
    formula: "formul",
    formulae: "formul",
    limitations: "limit",
    limitation: "limit",
    limited: "limit",
    references: "refer",
    reference: "refer",
    referenced: "refer",
    citations: "citat",
    citation: "citat",
    training: "train",
    trained: "train",
    trains: "train",
    architectures: "architect",
    architecture: "architect",
    attention: "attent",
    attending: "attent",
    encoding: "encod",
    encoder: "encod",
    encoded: "encod",
    decoding: "decod",
    decoder: "decod",
    decoded: "decod",
    complexity: "complex",
    complexities: "complex",
    deadlocks: "deadlock",
    scheduling: "schedul",
    scheduler: "schedul",
    scheduled: "schedul",
    paging: "pag",
    transferring: "transfer",
    transferred: "transfer",
    graduation: "graduat",
    graduating: "graduat",
    requirements: "requir",
    requirement: "requir",
    required: "requir",
    requires: "requir",
  };
  if (irregulars[w]) return irregulars[w];

  const suffixes = [
    "ational", "tional", "ization", "ations", "ation", "ments", "ment",
    "ities", "ity", "iveness", "ness", "ingly", "ising", "izing",
    "ated", "ates", "ating", "ions", "ion", "ing", "ied", "ies", "ed", "es", "s",
  ];
  for (const suf of suffixes) {
    if (!w.endsWith(suf) || w.length - suf.length < 3) continue;
    // Plural -es only after s, x, z, ch, sh ("classes", "boxes"); elsewhere drop the "s" alone
    // so "types" / "type" and "rules" / "rule" meet at the same stem.
    if (suf === "es" && !/(?:s|x|z|ch|sh)es$/.test(w)) continue;
    // A final "s" that belongs to the word stays ("class", "process", "loss", "status", "basis").
    if (suf === "s" && /(?:ss|us|is)$/.test(w)) break;
    w = w.slice(0, -suf.length);
    if (suf === "ied" || suf === "ies") w += "i";
    break;
  }
  // Singular and plural, -y and -ies / -ied ("policy" / "policies", "study" / "studied"), and a
  // silent final "e" ("rule" / "rules") end on the same stem.
  if (w.length > 3 && /[^aeiou]y$/.test(w)) w = w.slice(0, -1) + "i";
  if (w.length > 3 && w.endsWith("e") && !w.endsWith("ee")) w = w.slice(0, -1);
  return w;
}

const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const CJK_RUNS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;

/**
 * Words of any script (Latin with accents folded, Cyrillic, Greek, Korean…). Chinese and
 * Japanese have no spaces between words, so their runs become overlapping two-character tokens.
 */
function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.normalize("NFC").toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u)) {
    if (!raw) continue;
    const word = normalize(raw).normalize("NFC");
    if (!word) continue;
    if (!CJK_CHAR.test(word)) {
      if (word.length >= 2 && !isStopword(raw, word)) out.push(word);
      continue;
    }
    for (const run of word.match(CJK_RUNS) || []) {
      if (CJK_CHAR.test(run)) {
        // Single characters too, so a one-character query (树, 猫) can match inside a longer word.
        const chars = Array.from(run);
        for (const ch of chars) out.push(ch);
        for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i] + chars[i + 1]);
      } else if (run.length >= 2 && !STOPWORDS.has(run)) {
        out.push(run);
      }
    }
  }
  return out;
}

function stemmedTokens(text: string): string[] {
  return tokenize(text).map(stemToken);
}

interface IntentRule {
  id: string;
  label: string;
  triggers: RegExp;
  synonymTerms: string[];
  scorePage: (page: IndexedPage, totalPages: number, lastBodyPage: number) => number;
}

const INTENT_RULES: IntentRule[] = [
  {
    id: "conclusion",
    label: tk("Conclusion"),
    triggers:
      /\b(conclud\w*|conclusion\w*|wrap\s*up|wraps\s*up|wrapping\s*up|closing|final\s+thoughts|final\s+remarks|end\s+of\s+(?:the\s+)?paper|ending|takeaway\w*|ket\s*luan|tong\s*ket|chot\s*lai|doan\s*ket)\b/i,
    synonymTerms: ["conclusion", "concluding", "summary", "future", "presented", "work"],
    scorePage: (p, total, lastBodyPage) => {
      let s = 0;
      if (p.signals.hasConclusion) s += 55;
      // Strong prose markers of concluding sections even when unheaded
      const low = normalize(p.text);
      if (/\bin\s+(?:this\s+work|conclusion|summary),?\s+we\s+(?:presented|proposed|showed|introduced|demonstrated)/i.test(low)) {
        s += 24;
      }
      if (/\b(?:to\s+conclude|we\s+conclude|concluding\s+remarks|for\s+the\s+future|we\s+plan\s+to\s+extend)\b/i.test(low)) {
        s += 18;
      }
      // Positional prior: conclusions sit right before References/Appendix (60%–95% of body)
      if (total >= 4) {
        const ratio = p.page / Math.max(1, lastBodyPage);
        if (ratio >= 0.72 && ratio <= 1.02 && !p.signals.hasReferences) {
          s += 14;
        }
        // Penalize pure References / bibliography pages when user asks for conclusion
        if (p.signals.hasReferences && !p.signals.hasConclusion) {
          s -= 25;
        }
        // Penalize page 1 (Abstract/Intro rarely is the conclusion)
        if (p.page === 1 && !p.signals.hasConclusion) {
          s -= 15;
        }
      }
      return s;
    },
  },
  {
    id: "abstract",
    label: tk("Abstract / Overview"),
    triggers: /\b(abstract|tldr|tl;dr|brief\s+summary|tom\s*tat|khai\s*quat)\b/i,
    synonymTerms: ["abstract", "summary", "overview"],
    scorePage: (p) => {
      let s = 0;
      if (p.signals.hasAbstract) s += 55;
      if (p.page === 1) s += 16;
      return s;
    },
  },
  {
    id: "introduction",
    label: tk("Introduction"),
    triggers:
      /\b(intro\w*|begin\w*|start\w*|opening|motivation|problem\s+statement|mo\s*dau|gioi\s*thieu|dat\s*van\s*de)\b/i,
    synonymTerms: ["introduction", "motivation", "background", "overview"],
    scorePage: (p, total) => {
      let s = 0;
      if (p.signals.hasIntro) s += 48;
      if (p.page <= Math.max(2, Math.ceil(total * 0.15))) s += 10;
      return s;
    },
  },
  {
    id: "method",
    label: tk("Method / Architecture"),
    triggers:
      /\b(architect\w*|method\w*|approach|how\s+it\s+works|model\s+design|pipeline|framework|algorithm|kien\s*truc|phuong\s*phap|mo\s*hinh|thuat\s*toan)\b/i,
    synonymTerms: ["architecture", "model", "method", "encoder", "decoder", "layer", "algorithm"],
    scorePage: (p) => (p.signals.hasMethod ? 38 : 0),
  },
  {
    id: "experiments",
    label: tk("Experiments / Results"),
    triggers:
      /\b(experim\w*|result\w*|evaluat\w*|benchmark\w*|accuracy|score\w*|bleu|ablation|training|hyperparameter\w*|thuc\s*nghiem|ket\s*qua|huan\s*luyen|danh\s*gia)\b/i,
    synonymTerms: ["experiments", "results", "training", "evaluation", "table", "bleu", "performance"],
    scorePage: (p) => (p.signals.hasExperiments ? 36 : 0) + (p.signals.tableCount > 0 ? 8 : 0),
  },
  {
    id: "limitations",
    label: tk("Limitations / Future Work"),
    triggers:
      /\b(limit\w*|weakness\w*|drawback\w*|future\s+work|shortcoming\w*|flaw\w*|discussion|han\s*che|diem\s*yeu|nhuoc\s*diem|huong\s*phat\s*trien)\b/i,
    synonymTerms: ["limitations", "future", "discussion", "weakness", "challenges"],
    scorePage: (p) => (p.signals.hasLimitations ? 44 : 0),
  },
  {
    id: "related_work",
    label: tk("Related Work / Background"),
    triggers:
      /\b(related\s+work|prior\s+work|previous\s+work|background|literature|nghien\s*cuu\s*lien\s*quan|tong\s*quan)\b/i,
    synonymTerms: ["related", "background", "previous", "prior"],
    scorePage: (p) => (p.signals.hasRelatedWork ? 44 : 0),
  },
  {
    id: "references",
    label: tk("References / Bibliography"),
    triggers:
      /\b(referenc\w*|bibliograph\w*|works\s+cited|citation\s+list|tai\s*lieu\s*tham\s*khao|nguon\s*trich\s*dan)\b/i,
    synonymTerms: ["references", "bibliography"],
    scorePage: (p, total) => {
      let s = 0;
      if (p.signals.hasReferences) s += 55;
      if (p.signals.citationCount >= 8 && p.page > total * 0.65) s += 20;
      return s;
    },
  },
  {
    id: "appendix",
    label: tk("Appendix"),
    triggers: /\b(appendix|appendices|supplementary|phu\s*luc)\b/i,
    synonymTerms: ["appendix", "supplementary"],
    scorePage: (p) => (p.signals.hasAppendix ? 50 : 0),
  },
  {
    id: "table",
    label: tk("Table / Comparison"),
    triggers: /\b(table\w*|compar\w*|versus|vs\.?|benchmark|matrix|bang\s*so\s*sanh|bang\s*\d*|so\s*sanh)\b/i,
    synonymTerms: ["table", "comparison"],
    scorePage: (p) => (p.signals.tableCount > 0 ? 22 + Math.min(12, p.signals.tableCount * 6) : 0),
  },
  {
    id: "figure",
    label: tk("Figure / Diagram"),
    triggers:
      /\b(figure\w*|fig\.?|diagram\w*|chart\w*|graph\w*|plot\w*|visual\w*|illustrat\w*|picture|so\s*do|bieu\s*do|hinh\s*\d+|hinh\s*ve)\b/i,
    synonymTerms: ["figure", "diagram", "visualization"],
    scorePage: (p) => (p.signals.figureCount > 0 ? 22 + Math.min(12, p.signals.figureCount * 6) : 0),
  },
  {
    id: "equation",
    label: tk("Formula / Math"),
    triggers:
      /\b(equat\w*|formul\w*|math\w*|proof\w*|theorem\w*|lemma\w*|derivat\w*|cong\s*thuc|dinh\s*ly|chung\s*minh|phuong\s*trinh)\b/i,
    synonymTerms: ["equation", "formula", "theorem", "proof"],
    scorePage: (p) => (p.signals.equationScore >= 4 ? Math.min(28, p.signals.equationScore * 2.5) : 0),
  },
];

// Bilingual EN <-> VI domain vocabulary bridge for cross-lingual PDF search
const CROSS_LINGUAL_BRIDGE: [RegExp, string[]][] = [
  [/\bdinh\s*nghia\b/i, ["defined", "definition", "define"]],
  [/\bkhoa\s*chet\b/i, ["deadlock", "coffman", "circular", "wait"]],
  [/\bbo\s*nho\s*ao\b/i, ["virtual", "memory", "paging", "tlb"]],
  [/\bphan\s*trang\b/i, ["paging", "page", "table", "frame", "lru"]],
  [/\blap\s*lich\b/i, ["scheduling", "scheduler", "cpu", "round", "robin", "fcfs"]],
  [/\btien\s*trinh\b/i, ["process", "pcb", "context", "switch"]],
  [/\btin\s*chi\b/i, ["credit", "credits", "transfer", "semester"]],
  [/\bchuyen\s*doi\b/i, ["transfer", "equivalence", "equivalent"]],
  [/\btot\s*nghiep\b/i, ["graduation", "degree", "capstone", "honors"]],
  [/\bdo\s*phuc\s*tap\b/i, ["complexity", "path", "length", "operations"]],
  [/\bco\s*che\s*chu\s*y|chu\s*y\b/i, ["attention", "self-attention", "multi-head", "query", "key", "value"]],
  [/\bma\s*hoa\b/i, ["encoder", "encoding", "positional"]],
  [/\bgiai\s*ma\b/i, ["decoder", "decoding", "autoregressive"]],
  [/\btham\s*so\b/i, ["parameter", "parameters", "hyperparameter", "weights"]],
  [/\btoi\s*uu\b/i, ["optimizer", "adam", "learning", "rate", "warmup"]],
  [/\bdich\s*may\b/i, ["translation", "bleu", "wmt", "english", "german", "french"]],
];

function buildTrigrams(s: string): Set<string> {
  const clean = normalize(s).replace(/[^a-z0-9]/g, "");
  const set = new Set<string>();
  if (clean.length < 3) return set;
  for (let i = 0; i <= clean.length - 3; i++) {
    set.add(clean.slice(i, i + 3));
  }
  return set;
}

function trigramSimilarity(a: string, b: string): number {
  const ta = buildTrigrams(a);
  const tb = buildTrigrams(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  ta.forEach((g) => {
    if (tb.has(g)) inter++;
  });
  return inter / Math.max(ta.size, tb.size);
}

function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  const d: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) d[i][0] = i;
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[m][n];
}

function fuzzyTokenMatch(queryTok: string, targetTok: string): boolean {
  if (queryTok.length < 5 || targetTok.length < 5) return false;
  if (trigramSimilarity(queryTok, targetTok) >= 0.42) return true;
  const maxEdits = queryTok.length >= 7 ? 2 : 1;
  return damerauLevenshtein(queryTok, targetTok) <= maxEdits;
}

function extractBestAnchor(
  page: IndexedPage,
  rawTokens: string[],
  stems: string[],
  firedIntents: IntentRule[]
): { highlight: string; reasonDetail: string } {
  // 1. Check captions first if table/figure intent fired
  const wantsVisual = firedIntents.some((r) => r.id === "table" || r.id === "figure");
  if (wantsVisual && page.captions.length > 0) {
    let bestCap = page.captions[0];
    let bestScore = -1;
    for (const cap of page.captions) {
      const capStems = stemmedTokens(cap);
      const overlap = stems.filter((s) => capStems.includes(s)).length;
      if (overlap > bestScore) {
        bestScore = overlap;
        bestCap = cap;
      }
    }
    return {
      highlight: bestCap.split(/\s+/).slice(0, 7).join(" "),
      reasonDetail: bestCap.length > 78 ? bestCap.slice(0, 75) + "…" : bestCap,
    };
  }

  // 2. Check headings for strong direct match or intent heading
  if (page.headings.length > 0) {
    let bestH = "";
    let bestHScore = 0;
    for (const h of page.headings) {
      const hNorm = normalize(h);
      const hStems = stemmedTokens(h);
      let sc = 0;
      for (const s of stems) {
        if (hStems.includes(s) || hNorm.includes(s)) sc += 3;
      }
      for (const intent of firedIntents) {
        for (const syn of intent.synonymTerms) {
          if (hNorm.includes(syn)) sc += 2.5;
        }
      }
      if (sc > bestHScore) {
        bestHScore = sc;
        bestH = h;
      }
    }
    if (bestHScore > 0 && bestH) {
      return {
        highlight: bestH.split(/\s+/).slice(0, 7).join(" "),
        reasonDetail: t("Section “{title}”", { title: bestH.length > 68 ? bestH.slice(0, 65) + "…" : bestH }),
      };
    }
  }

  // 3. Find highest-density sentence in body text
  const sentences = page.text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 16 && s.length <= 260);

  let bestSentence = "";
  let bestSentScore = 0;
  for (const sent of sentences) {
    const sNorm = normalize(sent);
    const sStems = new Set(stemmedTokens(sent));
    let sc = 0;
    for (const tok of rawTokens) {
      if (sNorm.includes(tok)) sc += 2.2;
    }
    for (const st of stems) {
      if (sStems.has(st)) sc += 1.6;
    }
    if (sc > bestSentScore) {
      bestSentScore = sc;
      bestSentence = sent;
    }
  }

  if (bestSentence) {
    const words = bestSentence.split(/\s+/);
    const highlight = words.slice(0, 7).join(" ");
    const snippet =
      bestSentence.length > 78 ? bestSentence.slice(0, 75) + "…" : bestSentence;
    return { highlight, reasonDetail: snippet };
  }

  // Fallback to first heading or first words
  const fallback = page.headings[0] || page.text.slice(0, 75).replace(/\s+/g, " ").trim();
  return {
    highlight: fallback.split(/\s+/).slice(0, 6).join(" "),
    reasonDetail: fallback || t("Page {n}", { n: page.page }),
  };
}

/**
 * True when a heading or outline title *is* section `num` ("3 Methods", "3. Methods",
 * "Chapter 3: …", "Chương 3"), not one that merely contains the digit ("1.3 Background",
 * "Figure 3", "3.2 Setup" for chapter 3).
 */
export function titleStartsWithSectionNumber(normTitle: string, num: string): boolean {
  const escaped = num.replace(/\./g, "\\.");
  const re = new RegExp(
    `^\\s*(?:(?:chapter|chuong|chap|section|sec|part|phan|muc|ch)\\.?\\s*)?${escaped}(?![\\d]|\\.\\d)`,
    "i"
  );
  return re.test(normTitle);
}

interface CachedBm25Index {
  nonEmptyCount: number;
  N: number;
  avgDocLen: number;
  df: Map<string, number>;
  pageStemFreqs: Map<number, Map<string, number>>;
  pageDocLens: Map<number, number>;
}

const bm25Cache = new WeakMap<IndexedPage[], CachedBm25Index>();

function getBm25Index(workingPages: IndexedPage[]): CachedBm25Index {
  let nonEmptyCount = 0;
  for (let i = 0; i < workingPages.length; i++) {
    if (workingPages[i].text.length > 0) nonEmptyCount++;
  }

  const existing = bm25Cache.get(workingPages);
  if (existing && existing.nonEmptyCount === nonEmptyCount) {
    return existing;
  }

  const N = Math.max(1, nonEmptyCount);
  const df = new Map<string, number>();
  const pageStemFreqs = new Map<number, Map<string, number>>();
  const pageDocLens = new Map<number, number>();
  let totalDocLen = 0;

  for (let i = 0; i < workingPages.length; i++) {
    const p = workingPages[i];
    if (p.text.length === 0) continue;
    const toks = stemmedTokens(p.text);
    totalDocLen += toks.length;
    pageDocLens.set(p.page, toks.length);
    const freq = new Map<string, number>();
    for (let j = 0; j < toks.length; j++) {
      const t = toks[j];
      freq.set(t, (freq.get(t) || 0) + 1);
    }
    pageStemFreqs.set(p.page, freq);
    freq.forEach((_cnt, term) => {
      df.set(term, (df.get(term) || 0) + 1);
    });
  }

  const built: CachedBm25Index = {
    nonEmptyCount,
    N,
    avgDocLen: Math.max(1, totalDocLen / N),
    df,
    pageStemFreqs,
    pageDocLens,
  };
  bm25Cache.set(workingPages, built);
  return built;
}

/**
 * A page reference: "p. 42", "page iv", "trang 3", "p iv". A Roman numeral needs "p." / "p " /
 * "page" / "trang" in front, so ordinary words such as "pi" or "pill" are searched, not read as
 * "p" + a Roman page label.
 */
const PAGE_REF_RE = /^(?:(?:p\.|page|trang)\s*|p\s+)([0-9]+|[ivxlcdm]+)$/;

/** True when the query only names a page or an end of the document (no text search needed). */
export function isPageJumpQuery(rawQuery: string): boolean {
  const q = normalize(rawQuery.trim()).replace(/\s+/g, " ");
  return (
    PAGE_REF_RE.test(q) ||
    /^p?[0-9]+$/.test(q) ||
    /^(?:last page|end|trang ?cuoi|first page|cover|title page|trang ?dau|bia)$/.test(q)
  );
}

export function locatePagesLocally(
  rawQuery: string,
  pages: IndexedPage[],
  outline: OutlineItem[],
  totalPages: number,
  pageLabels?: string[]
): PageMatch[] {
  const query = rawQuery.trim();
  if (!query || totalPages <= 0) return [];
  // Pages extracted on demand can land before the first index batch, leaving holes.
  if (pages.includes(undefined as unknown as IndexedPage)) pages = pages.filter(Boolean);

  // Extract explicit quoted exact phrases e.g. "strong induction"
  const exactPhrases: string[] = [];
  const quoteRe = /["“”]([^"“”]{2,100})["“”]/g;
  let qm: RegExpExecArray | null;
  while ((qm = quoteRe.exec(query)) !== null) {
    const p = normalize(qm[1]).replace(/\s+/g, " ").trim();
    if (p.length >= 2) exactPhrases.push(p);
  }
  const cleanQueryText = query.replace(/["“”]/g, " ").replace(/\s+/g, " ").trim();
  const normQ = normalize(cleanQueryText);

  // 0. Instant positional shortcuts ("last page", "first page", "p. 42", "trang 42", or Roman label "iv")
  const directPage = normQ.match(PAGE_REF_RE) || normQ.match(/^p?([0-9]+)$/);
  if (directPage) {
    const token = directPage[1];
    const results: PageMatch[] = [];
    // Check printed book page label first if it differs from physical PDF page
    if (pageLabels && pageLabels.length === totalPages) {
      const labelIdx = pageLabels.findIndex((l) => l.toLowerCase() === token.toLowerCase());
      if (labelIdx !== -1) {
        const pdfPage = labelIdx + 1;
        results.push({
          page: pdfPage,
          score: 105,
          reason:
            String(pdfPage) !== pageLabels[labelIdx]
              ? t("Printed page {label} (PDF p. {n})", { label: pageLabels[labelIdx], n: pdfPage })
              : t("Direct jump to page {n}", { n: pdfPage }),
          highlight: "",
        });
      }
    }
    if (/^\d+$/.test(token)) {
      const p = parseInt(token, 10);
      if (p >= 1 && p <= totalPages && !results.some((r) => r.page === p)) {
        results.push({ page: p, score: 100, reason: t("PDF page {n}", { n: p }), highlight: "" });
      }
    }
    if (results.length > 0) return results;
  }
  if (/^(?:last\s+page|end|trang\s*cuoi)$/.test(normQ)) {
    return [
      { page: totalPages, score: 100, reason: t("Last page of document"), highlight: "" },
    ];
  }
  if (/^(?:first\s+page|cover|title\s+page|trang\s*dau|bia)$/.test(normQ)) {
    return [{ page: 1, score: 100, reason: t("First page of document"), highlight: "" }];
  }

  // If batch 1 of progressive indexing hasn't arrived yet, still allow instant outline search
  const workingPages: IndexedPage[] =
    pages.length > 0
      ? pages
      : Array.from(new Set(outline.map((o) => o.page))).map((page) => ({
          page,
          text: "",
          headings: outline.filter((o) => o.page === page).map((o) => o.title),
          captions: [],
          signals: {
            hasAbstract: false,
            hasIntro: false,
            hasMethod: false,
            hasExperiments: false,
            hasConclusion: false,
            hasLimitations: false,
            hasRelatedWork: false,
            hasReferences: false,
            hasAppendix: false,
            tableCount: 0,
            figureCount: 0,
            equationScore: 0,
            citationCount: 0,
          },
        }));

  // Estimate last main body page (right before References / Appendix) for smart conclusion priors
  let lastBodyPage = totalPages;
  for (let i = workingPages.length - 1; i >= 0; i--) {
    const p = workingPages[i];
    if (p.signals.hasReferences || p.signals.hasAppendix) {
      lastBodyPage = Math.max(1, p.page - 1);
    } else if (p.text.length > 100 && p.page < lastBodyPage) {
      break;
    }
  }
  // If conclusion sits on the same page where References starts, include that page in body range
  for (const p of workingPages) {
    if (p.signals.hasConclusion && p.page > lastBodyPage) {
      lastBodyPage = p.page;
    }
  }

  // Expand query with bilingual EN<->VI bridge & fired structural intents
  const firedIntents = INTENT_RULES.filter((rule) => rule.triggers.test(normQ));
  const rawTokens = tokenize(query);
  const expandedTokens = [...rawTokens];

  for (const [pattern, additions] of CROSS_LINGUAL_BRIDGE) {
    if (pattern.test(normQ)) {
      expandedTokens.push(...additions);
    }
  }
  for (const intent of firedIntents) {
    expandedTokens.push(...intent.synonymTerms);
  }

  const queryStems = Array.from(new Set(expandedTokens.map(stemToken)));
  const coreStems = Array.from(new Set(rawTokens.map(stemToken)));

  // Detect explicit numbered references: "chapter 6", "section 3.2", "table 2", "figure 1"
  const chapterNums: string[] = [];
  const chapRe = /\b(?:chuong|chapter|chap|ch|phan|part|muc|section|sec)\.?\s*(\d+(?:\.\d+)?)(?![\d.]*\d)/gi;
  let cm: RegExpExecArray | null;
  while ((cm = chapRe.exec(normQ)) !== null) {
    if (cm[1]) chapterNums.push(cm[1]);
  }

  const figTableRefs: string[] = [];
  const ftRe = /\b(table|tab|figure|fig|equation|eq|algorithm|bang|hinh)\.?\s*(\d+(?:\.\d+)*)(?![.\d]*\d)/gi;
  let fm: RegExpExecArray | null;
  while ((fm = ftRe.exec(normQ)) !== null) {
    const kind = fm[1].startsWith("t") || fm[1].startsWith("b")
      ? "table"
      : fm[1].startsWith("f") || fm[1].startsWith("h")
      ? "figure"
      : fm[1].startsWith("a")
      ? "algorithm"
      : "equation";
    figTableRefs.push(`${kind} ${fm[2]}`);
  }

  // Build outline page -> title lookup & chapter range scores
  const outlineTitleByPage = new Map<number, string>();
  const outlineBoost = new Map<number, number>();
  for (let i = 0; i < outline.length; i++) {
    const item = outline[i];
    if (!outlineTitleByPage.has(item.page)) {
      outlineTitleByPage.set(item.page, item.title);
    }
    const oNorm = normalize(item.title);
    const oStems = new Set(stemmedTokens(item.title));
    let boost = 0;

    for (const num of chapterNums) {
      if (titleStartsWithSectionNumber(oNorm, num)) boost += 42;
    }
    for (const st of queryStems) {
      if (oStems.has(st) || (st.length >= 4 && oNorm.includes(st))) {
        boost += coreStems.includes(st) ? 14 : 6;
      }
    }
    const oWords = tokenize(item.title);
    for (const rawTok of rawTokens) {
      if (rawTok.length >= 5 && oWords.some((w) => fuzzyTokenMatch(rawTok, w))) {
        boost += 12;
      }
    }
    if (boost > 0) {
      outlineBoost.set(item.page, (outlineBoost.get(item.page) || 0) + boost);
      // Light bleed into next few pages of that chapter when user also gave topic keywords
      if (coreStems.length > 1) {
        const nextStart =
          i + 1 < outline.length ? outline[i + 1].page : Math.min(totalPages + 1, item.page + 12);
        const span = Math.min(nextStart - 1, item.page + 8);
        for (let p = item.page + 1; p <= span; p++) {
          outlineBoost.set(p, (outlineBoost.get(p) || 0) + boost * 0.35);
        }
      }
    }
  }

  // Reuse cached BM25 inverted index across queries (<8ms even on 1,000+ page books)
  const { N, avgDocLen, df, pageStemFreqs, pageDocLens } = getBm25Index(workingPages);
  const k1 = 1.4;
  const b = 0.72;

  const scored: {
    page: number;
    score: number;
    reason: string;
    highlight: string;
  }[] = [];

  for (let i = 0; i < workingPages.length; i++) {
    const p = workingPages[i];
    let score = 0;
    const reasons: string[] = [];

    // A. Outline boost
    const oBoost = outlineBoost.get(p.page) || 0;
    if (oBoost > 0) {
      score += oBoost;
      const oTitle = outlineTitleByPage.get(p.page);
      if (oTitle) reasons.push(oTitle);
    }

    // B. Document intent + positional prior
    for (const intent of firedIntents) {
      const intentPts = intent.scorePage(p, totalPages, lastBodyPage);
      if (intentPts !== 0) {
        score += intentPts;
        if (intentPts >= 20) {
          reasons.push(t(intent.label));
        }
      }
    }

    // C. Exact Figure / Table / Equation number match ("table 1", "figure 2")
    if (figTableRefs.length > 0 && p.text) {
      const pNorm = normalize(p.text);
      const capNorm = normalize(p.captions.join(" "));
      for (const ref of figTableRefs) {
        const [kind, rawNum] = ref.split(" ");
        // "3.2" must not match "3.21"; a dotted number is matched whole, not just its first part.
        const num = rawNum.replace(/\./g, "\\.") + (rawNum.includes(".") ? "(?![.]?\\d)" : "\\b");
        const pat =
          kind === "table"
            ? new RegExp(`\\b(?:table|tab\\.?|bang)\\s*${num}`, "i")
            : kind === "figure"
            ? new RegExp(`\\b(?:figure|fig\\.?|hinh)\\s*${num}`, "i")
            : kind === "algorithm"
            ? new RegExp(`\\b(?:algorithm|alg\\.?)\\s*${num}`, "i")
            : new RegExp(`(?:\\(${num}\\)|equation\\s*${num})`, "i");
        if (pat.test(capNorm)) {
          score += 55;
          reasons.push(t(CAPTION_KIND_LABEL[kind] ?? "{n}", { n: rawNum }));
        } else if (pat.test(pNorm)) {
          score += 22;
        }
      }
    }

    // D. Heading & Caption exact/stemmed match
    if (p.headings.length > 0) {
      const hNorm = normalize(p.headings.join(" "));
      const hStems = new Set(stemmedTokens(hNorm));
      for (const num of chapterNums) {
        if (p.headings.some((h) => titleStartsWithSectionNumber(normalize(h), num))) score += 36;
      }
      for (const st of queryStems) {
        if (hStems.has(st)) {
          score += coreStems.includes(st) ? 16 : 6;
        }
      }
      // Word-level fuzzy typo match on headings (e.g. "conclsuion" -> "7 Conclusion")
      if (rawTokens.length > 0) {
        for (const h of p.headings) {
          const hWords = tokenize(h);
          for (const rawTok of rawTokens) {
            if (rawTok.length >= 5 && hWords.some((hw) => fuzzyTokenMatch(rawTok, hw))) {
              score += 18;
            }
          }
        }
      }
    }

    if (p.captions.length > 0) {
      const capStems = new Set(stemmedTokens(p.captions.join(" ")));
      for (const st of coreStems) {
        if (capStems.has(st)) {
          const docFreq = df.get(st) || 1;
          const idf = Math.log((N - docFreq + 0.5) / (docFreq + 0.5) + 1);
          score += 12 + idf * 8;
        }
      }
    }

    // E. Okapi BM25 on page body text
    const freqMap = pageStemFreqs.get(p.page);
    let bm25 = 0;
    if (freqMap && queryStems.length > 0) {
      const docLen = pageDocLens.get(p.page) || 1;
      let distinctCoreHits = 0;

      for (const term of queryStems) {
        const tf = freqMap.get(term) || 0;
        if (tf === 0) continue;
        const docFreq = df.get(term) || 1;
        const idf = Math.log((N - docFreq + 0.5) / (docFreq + 0.5) + 1);
        const weight = coreStems.includes(term) ? 1.0 : 0.25;
        const termScore =
          idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * docLen) / avgDocLen)));
        bm25 += termScore * weight * 6.0;
        if (coreStems.includes(term)) distinctCoreHits++;
      }

      // Bonus for matching multiple distinct concepts from the user's description on the same page
      if (distinctCoreHits >= 2) {
        bm25 += distinctCoreHits * 4.5;
      }
    }

    // Exact phrase bonus: also for phrases made only of common words ("it is what it is")
    if (p.text.length > 0) {
      // (normal unquoted query OR high-priority explicit "quoted phrases")
      const pageNormClean = normalize(p.text).replace(/\s+/g, " ");
      if (exactPhrases.length > 0) {
        let matchedQuoted = 0;
        for (const phrase of exactPhrases) {
          if (pageNormClean.includes(phrase)) {
            bm25 += 68;
            matchedQuoted++;
          }
        }
        if (matchedQuoted === 0) {
          // Heavily penalize pages missing an explicitly quoted phrase
          bm25 *= 0.25;
        }
      } else if ((normQ.length >= 5 || CJK_CHAR.test(normQ)) && pageNormClean.includes(normQ)) {
        bm25 += 28;
      }
    }
    score += bm25;

    if (score >= 4) {
      const anchor = extractBestAnchor(p, rawTokens, queryStems, firedIntents);
      const matchedQuote = exactPhrases.find((ph) =>
        normalize(p.text).replace(/\s+/g, " ").includes(ph)
      );
      const uniqueReason =
        anchor.reasonDetail ||
        reasons[0] ||
        t("Matched page {n}", { n: p.page });
      scored.push({
        page: p.page,
        score,
        reason: matchedQuote ? t("Exact match “{q}”", { q: matchedQuote }) : uniqueReason,
        highlight: matchedQuote || anchor.highlight,
      });
    }
  }

  // Sort best-first and filter weak trailing noise
  scored.sort((a, b) => b.score - a.score || a.page - b.page);
  if (scored.length === 0) return [];

  const topScore = scored[0].score;
  const threshold = Math.max(4, topScore * 0.32);

  return scored
    .filter((m, idx) => idx === 0 || m.score >= threshold)
    .slice(0, 5);
}
