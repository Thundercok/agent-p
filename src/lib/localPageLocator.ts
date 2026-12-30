import type { IndexedPage, MatchRole, OutlineItem, PageMatch } from "../types";
import { t, tk } from "./i18n";
import {
  classifyMatchRole,
  classifyQueryIntent,
  contentTerms,
  parseComparisonQuery,
  sectionTitleForPage,
} from "./extractiveAnswer";
import { foldText, getIncrementalBm25, getPageProfile } from "./documentCorpus";
import {
  buildDocumentZoneGraph,
  classifyQueryZoneIntent,
  evaluatePageZoneCompatibility,
  type ZoneCompatibilityResult,
} from "./documentZones";
import {
  buildQueryIntelligencePlan,
  scorePageFacetCoverage,
} from "./queryIntelligence";
import { expandViaDocumentGraph, resolveQueryAliases } from "./documentGraph";
import { rerankCandidatePagesByPassage } from "./precisionQa";
import { repairQueryTyposAgainstDocument } from "./deepReasoning";
import { documentLooksVietnamese } from "./aiText";
import { expandCrossLingualQuery } from "./crossLingual";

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
  return foldText(str);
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
  "lieu", "sach", "sao", "ta",
]);

// Vietnamese query glue as written with accents. Folded, many of these collide with content
// words (có/co, thì/thị, đó/đồ, phần/phân, bạn/bàn), so an accented word is only checked here.
const VI_ACCENTED_STOPWORDS = new Set([
  "trang", "phần", "nói", "về", "của", "trong", "cái", "cho", "là", "có", "mà", "như",
  "khi", "thì", "đến", "từ", "một", "những", "các", "vào", "ra", "ở", "tôi", "mình",
  "bạn", "này", "kia", "đó", "tìm", "xem", "mở", "lướt", "giúp", "bài", "tài", "liệu",
  "sách", "nhé", "nhỉ", "đâu", "nào",
  // Conversational glue + "quiz" meta words (a quiz bank's every page is a quiz).
  "tại", "sao", "người", "ta", "mấy", "câu", "trắc", "nghiệm", "chuyện", "muốn", "không",
  "với", "để", "cách", "gì", "hơn", "được", "bị", "thế", "nhiều", "chịu",
]);

/** `raw` is the word lowercased with its accents; `folded` is the same word with them removed. */
function isStopword(raw: string, folded: string): boolean {
  return raw === folded ? STOPWORDS.has(folded) : VI_ACCENTED_STOPWORDS.has(raw);
}

const STEM_IRREGULARS: Record<string, string> = {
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

const STEM_SUFFIXES = [
  "ational", "tional", "ization", "ations", "ation", "ments", "ment",
  "ities", "ity", "iveness", "ness", "ingly", "ising", "izing",
  "ated", "ates", "ating", "ions", "ion", "ing", "ied", "ies", "ed", "es", "s",
];

const STEM_ES_RE = /(?:s|x|z|ch|sh)es$/;
const STEM_FINAL_S_RE = /(?:ss|us|is)$/;
const STEM_FINAL_Y_RE = /[^aeiou]y$/;
const stemCache = new Map<string, string>();

/** Lightweight Porter-inspired stemmer tailored for academic & technical English */
function stemToken(raw: string): string {
  if (raw.length <= 3) return raw;
  const cached = stemCache.get(raw);
  if (cached !== undefined) return cached;

  const irr = STEM_IRREGULARS[raw];
  if (irr !== undefined) {
    if (stemCache.size < 8192) stemCache.set(raw, irr);
    return irr;
  }

  let w = raw;
  for (let i = 0; i < STEM_SUFFIXES.length; i++) {
    const suf = STEM_SUFFIXES[i];
    if (!w.endsWith(suf) || w.length - suf.length < 3) continue;
    // Plural -es only after s, x, z, ch, sh ("classes", "boxes"); elsewhere drop the "s" alone
    // so "types" / "type" and "rules" / "rule" meet at the same stem.
    if (suf === "es" && !STEM_ES_RE.test(w)) continue;
    // A final "s" that belongs to the word stays ("class", "process", "loss", "status", "basis").
    if (suf === "s" && STEM_FINAL_S_RE.test(w)) break;
    w = w.slice(0, -suf.length);
    if (suf === "ied" || suf === "ies") w += "i";
    break;
  }
  // Singular and plural, -y and -ies / -ied ("policy" / "policies", "study" / "studied"), and a
  // silent final "e" ("rule" / "rules") end on the same stem.
  if (w.length > 3 && STEM_FINAL_Y_RE.test(w)) w = w.slice(0, -1) + "i";
  if (w.length > 3 && w.endsWith("e") && !w.endsWith("ee")) w = w.slice(0, -1);
  if (stemCache.size < 8192) stemCache.set(raw, w);
  return w;
}

const NON_ASCII_LOC_RE = /[^\x00-\x7f]/;
const ASCII_SPLIT_LOC_RE = /[^a-z0-9]+/;
const UNICODE_SPLIT_LOC_RE = /[^\p{L}\p{M}\p{N}]+/u;
const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const CJK_RUNS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;

/**
 * Words of any script (Latin with accents folded, Cyrillic, Greek, Korean…). Chinese and
 * Japanese have no spaces between words, so their runs become overlapping two-character tokens.
 */
function tokenize(text: string): string[] {
  const out: string[] = [];
  if (!NON_ASCII_LOC_RE.test(text)) {
    const parts = text.toLowerCase().split(ASCII_SPLIT_LOC_RE);
    for (let i = 0; i < parts.length; i++) {
      const w = parts[i];
      if (w.length >= 2 && !isStopword(w, w)) out.push(w);
    }
    return out;
  }
  const parts = text.normalize("NFC").toLowerCase().split(UNICODE_SPLIT_LOC_RE);
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i];
    if (!raw) continue;
    const word = NON_ASCII_LOC_RE.test(raw) ? normalize(raw).normalize("NFC") : raw;
    if (!word) continue;
    if (!NON_ASCII_LOC_RE.test(word) || !CJK_CHAR.test(word)) {
      if (word.length >= 2 && !isStopword(raw, word)) out.push(word);
      continue;
    }
    for (const run of word.match(CJK_RUNS) || []) {
      if (CJK_CHAR.test(run)) {
        // Single characters too, so a one-character query (树, 猫) can match inside a longer word.
        const chars = Array.from(run);
        for (const ch of chars) out.push(ch);
        for (let k = 0; k + 1 < chars.length; k++) out.push(chars[k] + chars[k + 1]);
      } else if (run.length >= 2 && !STOPWORDS.has(run)) {
        out.push(run);
      }
    }
  }
  return out;
}

export function stemmedTokens(text: string): string[] {
  const toks = tokenize(text);
  for (let i = 0; i < toks.length; i++) toks[i] = stemToken(toks[i]);
  return toks;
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
      const flags = getPageProfile(p).flags;
      if (flags.hasConclusionProse1) s += 24;
      if (flags.hasConclusionProse2) s += 18;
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
    triggers: /\b(table\w*|benchmark|matrix|bang\s*so\s*sanh|bang\s*\d*)\b/i,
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
  {
    id: "definition",
    label: tk("Definition"),
    triggers:
      /\b(what\s+is|what\s+are|define|definition\w*|meaning\s+of|dinh\s*nghia|la\s+gi)\b/i,
    synonymTerms: ["definition", "defined", "means", "denoted"],
    scorePage: (p) => {
      const flags = getPageProfile(p).flags;
      let s = 0;
      if (flags.hasDefMarker) s += 20;
      if (flags.hasInlineDef) s += 14;
      return s;
    },
  },
  {
    id: "example",
    label: tk("Example"),
    triggers: /\b(example\w*|for\s+instance|walkthrough|case\s+study|vi\s*du)\b/i,
    synonymTerms: ["example", "instance", "suppose", "consider"],
    scorePage: (p) => {
      const flags = getPageProfile(p).flags;
      let s = 0;
      if (flags.hasExampleNum) s += 20;
      if (flags.hasExampleProse) s += 12;
      return s;
    },
  },
  {
    id: "proof",
    label: tk("Theorem / Proof"),
    triggers: /\b(prove|proof\w*|derivat\w*|theorem\w*|lemma\w*|corollary|chung\s*minh|dinh\s*ly)\b/i,
    synonymTerms: ["theorem", "proof", "lemma", "corollary", "induction"],
    scorePage: (p) => {
      const flags = getPageProfile(p).flags;
      let s = 0;
      if (flags.hasTheoremNum) s += 18;
      if (flags.hasProofMarker) s += 16;
      return s;
    },
  },
  {
    id: "comparison",
    label: tk("Comparison"),
    triggers:
      /\b(vs\.?|versus|compar\w*|difference\w*\s+between|contrast|trade-?off\w*|pros\s+and\s+cons|advantage\w*|disadvantage\w*|so\s*sanh|khac\s*nhau)\b/i,
    synonymTerms: ["compare", "comparison", "contrast", "versus", "difference", "whereas"],
    scorePage: (p) => (getPageProfile(p).flags.hasComparisonProse ? 14 : 0),
  },
  {
    id: "exercise",
    label: tk("Exercise / Problem"),
    triggers: /\b(exercise\w*|homework|practice\s+problem\w*|problem\s+set|quiz|bai\s*tap)\b/i,
    synonymTerms: ["problem", "exercise", "practice", "homework"],
    scorePage: (p) => (getPageProfile(p).flags.hasExerciseNum ? 24 : 0),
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

// Conceptual paraphrase & synonym clusters so natural questions work even at 0 bytes downloaded
const CONCEPT_SYNONYMS: [RegExp, string[]][] = [
  [/\b(how\s+fast|speed|slow|faster|slower|runtime|performance|efficient|efficiency)\b/i, ["complexity", "asymptotic", "runtime", "speed", "time", "efficient", "cost"]],
  [/\b(pros\s+and\s+cons|trade-?off\w*|downside\w*|upside\w*|benefit\w*|drawback\w*)\b/i, ["advantage", "disadvantage", "limitation", "tradeoff", "overhead", "benefit"]],
  [/\b(assume\s+the\s+opposite|absurd|impossible|disprove)\b/i, ["contradiction", "counterexample", "suppose", "negation"]],
  [/\b(chance|odds|likely|likelihood|random\w*|expected\s+value|average)\b/i, ["probability", "expectation", "variance", "distribution", "random", "event"]],
  [/\b(step\s+by\s+step|recipe|procedure|instructions|how\s+to\s+compute)\b/i, ["algorithm", "procedure", "pseudocode", "steps", "method"]],
  [/\b(stuck\s+waiting|freeze|hung|starving)\b/i, ["deadlock", "starvation", "circular", "mutual", "exclusion", "lock"]],
  [/\b(secret|cipher|encrypt\w*|decrypt\w*|cryptograph\w*|public\s+key)\b/i, ["encryption", "rsa", "cipher", "modular", "prime", "cryptography", "key"]],
  [/\b(network|nodes|edges|connected|cycle\w*|shortest\s+path|coloring)\b/i, ["graph", "vertex", "vertices", "edge", "path", "tree", "spanning", "cycle"]],
  [/\b(one\s+to\s+one|onto|mapping|invertible)\b/i, ["bijection", "injection", "surjection", "function", "domain", "codomain"]],
  [/\b(counting|combinations|permutations|choose|subsets)\b/i, ["combinatorics", "binomial", "pigeonhole", "cardinality", "counting"]],
  [/\b(base\s+case|recursive|recursion|inductive)\b/i, ["induction", "strong", "invariant", "recursive", "well-ordering"]],
  [/\b(error|mistake|fail\w*|bound\w*|approx\w*)\b/i, ["bound", "error", "deviation", "inequality", "markov", "chebyshev", "chernoff"]],
  [/\b(money|cost|budget|price|revenue|profit|financial)\b/i, ["cost", "revenue", "profit", "budget", "financial", "margin"]],
  [/\b(risk|danger|safety|security|attack\w*|vulnerab\w*)\b/i, ["security", "risk", "threat", "attack", "mitigation", "privacy"]],
  [/\b(legal|rule\w*|policy|compliance|regulation\w*|penalty)\b/i, ["policy", "requirement", "regulation", "compliance", "terms", "clause"]],
  // Everyday English + Vietnamese (accent-folded) wording for people / work topics.
  [/\b(noi\s*chuyen|trao\s*doi|talk\w*|communicat\w*|giao\s*tiep)\b/i, ["giao", "tiep", "communication", "communicate", "listening"]],
  [/\b(thuong|luong|tien\s*luong|salary|pay|rewards?|incentives?|bonus|motivat\w*|dong\s*luc|chiu\s*lam)\b/i, ["dong", "luc", "motivation", "reward", "incentive", "thuong", "luong"]],
  [/\b(sep|lanh\s*dao|leader\w*|boss|supervis\w*)\b/i, ["lanh", "dao", "leadership", "leader", "manager"]],
  [/\b(stress\w*|cang\s*thang|ap\s*luc|burn-?out|kiet\s*suc)\b/i, ["stress", "cang", "thang", "burnout"]],
  [/\b(thay\s*doi|changes?|changing)\b/i, ["thay", "doi", "change", "organizational", "resistance"]],
  [/\b(quyen\s*luc|chinh\s*tri|power|politic\w*|influence)\b/i, ["quyen", "power", "politics", "influence"]],
  [/\b(xung\s*dot|cai\s*nhau|conflict\w*|negotiat\w*|dam\s*phan)\b/i, ["xung", "dot", "conflict", "negotiation", "dam", "phan"]],
  [/\b(lam\s*nhom|dong\s*doi|team\w*|co-?workers?|colleagues?)\b/i, ["nhom", "team", "group", "teamwork", "dong", "doi"]],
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

export interface LocatePagesOptions {
  /** Skip Pass-2 PRF expansion for ultra-fast live keystroke previews (<3ms). */
  lightweight?: boolean;
  /** Maximum results to return (defaults to 5). */
  limit?: number;
}

/**
 * A page reference: "p. 42", "page iv", "trang 3", "p iv". A Roman numeral needs "p." / "p " /
 * "page" / "trang" in front, so ordinary words such as "pi" or "pill" are searched, not read as
 * "p" + a Roman page label.
 */
const PAGE_REF_RE = /^(?:(?:p\.|page|trang)\s*|p\s+)([0-9]+|[ivxlcdm]+|[a-z]{1,3}-?[0-9]+)$/;
const PRINTED_LABEL_RE = /^[a-z]{1,3}-?[0-9]+$/;

/** True when the query only names a page or an end of the document (no text search needed). */
export function isPageJumpQuery(rawQuery: string, pageLabels?: string[]): boolean {
  const q = normalize(rawQuery.trim()).replace(/\s+/g, " ");
  if (
    PAGE_REF_RE.test(q) ||
    /^p?[0-9]+$/.test(q) ||
    /^(?:last page|end|trang ?cuoi|first page|cover|title page|trang ?dau|bia)$/.test(q)
  ) {
    return true;
  }
  if (pageLabels && pageLabels.length > 0 && PRINTED_LABEL_RE.test(q)) {
    return pageLabels.some((l) => l.toLowerCase() === q);
  }
  return false;
}

/**
 * Convenience helper powered by the generalized DocumentZoneGraph: returns the first
 * detected `answers` zone range (if any) without text extraction.
 */
export function findAnswerKeyPageRange(
  outline: OutlineItem[],
  pageLabels: string[] | undefined,
  totalPages: number
): { start: number; end: number } | null {
  if (totalPages <= 0) return null;
  const graph = buildDocumentZoneGraph(outline, pageLabels, totalPages);
  const answerZones = graph.zonesOfKind("answers");
  if (answerZones.length === 0) return null;
  return {
    start: answerZones[0].startPage,
    end: answerZones[answerZones.length - 1].endPage,
  };
}

export interface ExerciseAnswerQuery {
  sections: string[];
  chapters: string[];
  problemNum?: string;
  wantsAnswers: boolean;
}

/**
 * Convenience helper powered by `classifyQueryZoneIntent`: returns parsed section/chapter
 * locators when the user asks for exercise answers/solutions (and null for worked examples).
 */
export function detectExerciseAnswerQuery(rawQuery: string): ExerciseAnswerQuery | null {
  const intent = classifyQueryZoneIntent(rawQuery);
  const wantsAnswers = intent.primaryKinds[0] === "answers";
  const wantsExercises = intent.primaryKinds[0] === "exercises";
  if (!wantsAnswers && !wantsExercises) return null;

  const sections: string[] = [];
  const chapters: string[] = [];
  for (const loc of intent.locators) {
    if (loc.kind === "section") {
      if (loc.minor !== null) sections.push(loc.raw);
      else chapters.push(loc.raw);
    }
  }
  if (sections.length === 0 && chapters.length === 0) return null;

  return {
    sections,
    chapters,
    problemNum: intent.problemNum,
    wantsAnswers,
  };
}

/**
 * "Who wrote / teaches this", author, publisher, ISBN, edition: the answer sits on the title page,
 * which rarely shares a word with the question. Short questions only, so a topic such as
 * "who wrote the constitution" in a history book is not hijacked: those still search normally.
 */
const FRONT_KEY = new Set(
  "who wrote written writes author authors authored teach teaches taught lecturer instructor professor publisher published isbn edition copyright ai viet tac gia giang vien giao vien day soan nha xuat ban".split(" ")
);
const FRONT_FILLER = new Set(
  "this the a of is was by it course class book document paper file slides slide pdf lecture notes who made created info title name nay mon sach tai lieu la ten cua".split(" ")
);

export function isFrontMatterQuery(rawQuery: string): boolean {
  const words = normalize(rawQuery.trim()).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 6) return false;
  return words.some((w) => FRONT_KEY.has(w)) && words.every((w) => FRONT_KEY.has(w) || FRONT_FILLER.has(w));
}

export function locatePagesLocally(
  rawQuery: string,
  pages: IndexedPage[],
  outline: OutlineItem[],
  totalPages: number,
  pageLabels?: string[],
  options?: LocatePagesOptions
): PageMatch[] {
  const found = locatePagesCore(rawQuery, pages, outline, totalPages, pageLabels, options);
  if (!isFrontMatterQuery(rawQuery) || totalPages < 1 || isPageJumpQuery(rawQuery)) return found;
  const front: PageMatch = {
    page: 1,
    score: Math.max(90, (found[0]?.score ?? 0) + 1),
    reason: t("Title page: usually names the author or course"),
    highlight: "",
  };
  return [front, ...found.filter((m) => m.page !== 1)].slice(0, options?.limit ?? 5);
}

function locatePagesCore(
  rawQuery: string,
  pages: IndexedPage[],
  outline: OutlineItem[],
  totalPages: number,
  pageLabels?: string[],
  options?: LocatePagesOptions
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

  // 0. Instant positional shortcuts ("last page", "first page", "p. 42", "trang 42", "A75", or Roman label "iv")
  const directPage = normQ.match(PAGE_REF_RE) || normQ.match(/^p?([0-9]+)$/);
  const directLabelOnly =
    !directPage &&
    pageLabels &&
    pageLabels.length === totalPages &&
    PRINTED_LABEL_RE.test(normQ) &&
    pageLabels.some((l) => l.toLowerCase() === normQ)
      ? normQ
      : null;
  if (directPage || directLabelOnly) {
    const token = directPage ? directPage[1] : directLabelOnly!;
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

  // Expand query with bilingual EN<->VI bridge, conceptual synonyms, everyday-to-academic
  // concept bridges, document-adaptive vocabulary alignment & fired structural intents.
  const firedIntents = INTENT_RULES.filter((rule) => rule.triggers.test(normQ));
  const rawTokens = tokenize(query);
  const expandedTokens = [...rawTokens];
  const parsedComparison = parseComparisonQuery(query);
  const compTermsA = parsedComparison ? contentTerms(parsedComparison.sideA) : [];
  const compTermsB = parsedComparison ? contentTerms(parsedComparison.sideB) : [];

  const queryIntel = buildQueryIntelligencePlan(cleanQueryText, outline, workingPages);
  const relTermsA = queryIntel.relational ? contentTerms(queryIntel.relational.entityA) : [];
  const relTermsB = queryIntel.relational ? contentTerms(queryIntel.relational.entityB) : [];

  const docIsVi = documentLooksVietnamese(workingPages);
  const crossLingual = expandCrossLingualQuery(query, docIsVi);
  if (crossLingual.terms.length > 0) {
    expandedTokens.push(...crossLingual.terms);
  }
  for (const [pattern, additions] of CROSS_LINGUAL_BRIDGE) {
    if (pattern.test(normQ)) {
      expandedTokens.push(...additions);
    }
  }
  for (const [pattern, additions] of CONCEPT_SYNONYMS) {
    if (pattern.test(normQ)) {
      expandedTokens.push(...additions);
    }
  }
  for (const intent of firedIntents) {
    expandedTokens.push(...intent.synonymTerms);
  }
  if (queryIntel.bridgeTerms.length > 0) {
    expandedTokens.push(...queryIntel.bridgeTerms);
  }
  if (queryIntel.docAlignedTerms.length > 0) {
    expandedTokens.push(...queryIntel.docAlignedTerms);
  }

  // Bidirectional Document Acronym / Alias & Knowledge-Graph Expansion
  // e.g. searching "RAG" expands to "retrieval augmented generation" (and vice versa) using THIS PDF's aliases.
  const aliasResolution =
    exactPhrases.length === 0 && !options?.lightweight
      ? resolveQueryAliases(cleanQueryText, workingPages, outline)
      : { expandedTerms: [], resolvedAliases: [] };
  if (aliasResolution.expandedTerms.length > 0) {
    expandedTokens.push(...aliasResolution.expandedTerms);
  }
  const graphNeighbors =
    exactPhrases.length === 0 &&
    !options?.lightweight &&
    workingPages.length <= 80 &&
    (queryIntel.isVagueOrConversational || (rawTokens.length > 0 && rawTokens.length <= 2))
      ? expandViaDocumentGraph(
          [...rawTokens, ...aliasResolution.expandedTerms],
          workingPages,
          outline,
          4
        )
      : [];
  if (graphNeighbors.length > 0) {
    expandedTokens.push(...graphNeighbors);
  }

  // Document-Adaptive Typo Self-Repair: if any query word completely misses this PDF's vocabulary
  // (e.g. "tranformer architecure" or "deadlok"), repair it against THIS PDF's own BM25 stems.
  const typoRepair =
    exactPhrases.length === 0 && !options?.lightweight
      ? repairQueryTyposAgainstDocument(rawTokens, workingPages, stemmedTokens, stemToken)
      : { repairedTokens: [], corrections: [] };
  if (typoRepair.repairedTokens.length > 0) {
    expandedTokens.push(...typoRepair.repairedTokens);
  }

  const queryStems = Array.from(new Set(expandedTokens.map(stemToken)));
  const coreStems = Array.from(
    new Set(
      [
        ...rawTokens,
        ...aliasResolution.expandedTerms,
        ...typoRepair.repairedTokens,
        ...(crossLingual.isCrossLingual ? crossLingual.terms : []),
      ].map(stemToken)
    )
  );
  const queryIntent = classifyQueryIntent(query);

  // Detect explicit numbered references: "chapter 6", "section 3.2", "table 2", "figure 1"
  const chapterNums: string[] = [];
  const chapRe = /\b(?:chuong|chapter|chap|ch|phan|part|muc|section|sec)\.?\s*(\d+(?:\.\d+)?)(?![\d.]*\d)/gi;
  let cm: RegExpExecArray | null;
  while ((cm = chapRe.exec(normQ)) !== null) {
    if (cm[1]) chapterNums.push(cm[1]);
  }

  // Generalized Document-Zone Intelligence:
  // Partitions ANY PDF into structural zones (front_matter, toc, body, worked_examples, exercises,
  // answers, appendix, glossary, references, index) and evaluates every page via the continuous
  // Zone-Intent Compatibility Matrix instead of brittle per-book rules.
  const zoneIntent = classifyQueryZoneIntent(cleanQueryText);
  const zoneGraph = zoneIntent.hasStrongZoneIntent
    ? buildDocumentZoneGraph(outline, pageLabels, totalPages, workingPages)
    : null;

  const zoneCompatByPage = new Map<number, ZoneCompatibilityResult>();
  let anyPrimaryZoneLocatorHit = false;
  let anyPreferredZoneLocatorHit = false;

  if (zoneGraph && zoneIntent.hasStrongZoneIntent) {
    const primaryKind = zoneIntent.primaryKinds[0];
    const pageByNum = new Map<number, IndexedPage>();
    for (const wp of workingPages) {
      pageByNum.set(wp.page, wp);
      if (!wp.text && wp.headings.length === 0) continue;
      const compat = evaluatePageZoneCompatibility(wp, zoneGraph, zoneIntent);
      zoneCompatByPage.set(wp.page, compat);
      if (compat.matchedLocator) {
        if (compat.effectiveZone === primaryKind) anyPrimaryZoneLocatorHit = true;
        if (zoneIntent.primaryKinds.includes(compat.effectiveZone)) {
          anyPreferredZoneLocatorHit = true;
        }
      }
    }

    // Multi-page continuation resolver: when the user asks for a specific item number
    // (e.g. "solution 4.3 #15") and a matched section spills onto the next 1-2 pages
    // within the same zone, promote the continuation page containing "15.".
    if (zoneIntent.problemNum && anyPreferredZoneLocatorHit) {
      const probRe = new RegExp(`(?:^|\\n|\\s)${zoneIntent.problemNum}\\.\\s+`);
      const matchedStarts = Array.from(zoneCompatByPage.entries())
        .filter(([, c]) => c.matchedLocator && zoneIntent.primaryKinds.includes(c.effectiveZone))
        .map(([pageNum, c]) => ({ pageNum, zone: c.effectiveZone, role: c.matchedRole, reasonKey: c.matchedReasonKey }));

      for (const start of matchedStarts) {
        for (let offset = 1; offset <= 2; offset++) {
          const contPage = pageByNum.get(start.pageNum + offset);
          if (!contPage || !contPage.text) break;
          const contCompat = zoneCompatByPage.get(contPage.page);
          if (!contCompat || contCompat.effectiveZone !== start.zone) break;
          if (probRe.test(contPage.text) && !contCompat.matchedLocator) {
            zoneCompatByPage.set(contPage.page, {
              ...contCompat,
              additiveBonus: Math.max(contCompat.additiveBonus, 185),
              matchedLocator: true,
              matchedLocatorQuote: `${zoneIntent.problemNum}.`,
              matchedRole: start.role,
              matchedReasonKey: start.reasonKey,
            });
          }
        }
      }
    }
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

  // Reuse incremental BM25 inverted index across queries & progressive `[...pages]` snapshots
  const { N, avgDocLen, df, pageStemFreqs, pageDocLens } = getIncrementalBm25(
    workingPages,
    stemmedTokens
  );

  // Build outline page -> title lookup & IDF-aware chapter range scores
  const outlineTitleByPage = new Map<number, string>();
  const outlineBoost = new Map<number, number>();
  const outlineExactNumPages = new Set<number>();
  for (let i = 0; i < outline.length; i++) {
    const item = outline[i];
    if (!outlineTitleByPage.has(item.page)) {
      outlineTitleByPage.set(item.page, item.title);
    }
    const oNorm = normalize(item.title);
    const oStems = new Set(stemmedTokens(item.title));
    let numBoost = 0;
    let topicBoost = 0;
    let hasRareStem = false;

    for (const num of chapterNums) {
      if (titleStartsWithSectionNumber(oNorm, num)) {
        numBoost += 42;
        outlineExactNumPages.add(item.page);
      }
    }
    for (const st of queryStems) {
      if (oStems.has(st) || (st.length >= 4 && oNorm.includes(st))) {
        const docFreq = df.get(st) || 1;
        const dfRatio = docFreq / Math.max(1, N);
        if (dfRatio >= 0.35) {
          // Ubiquitous theme word (e.g. "matrix", "derivative", "http"): small tie-break only
          topicBoost += 2;
        } else if (dfRatio >= 0.2) {
          topicBoost += coreStems.includes(st) ? 6 : 3;
        } else {
          hasRareStem = true;
          topicBoost += coreStems.includes(st) ? 14 : 6;
        }
      }
    }
    const oWords = tokenize(item.title);
    for (const rawTok of rawTokens) {
      if (rawTok.length >= 5 && oWords.some((w) => fuzzyTokenMatch(rawTok, w))) {
        const st = stemToken(rawTok);
        const dfRatio = (df.get(st) || 1) / Math.max(1, N);
        topicBoost += dfRatio >= 0.3 ? 3 : 10;
        if (dfRatio < 0.2) hasRareStem = true;
      }
    }
    const boost = numBoost + topicBoost;
    if (boost > 0) {
      outlineBoost.set(item.page, (outlineBoost.get(item.page) || 0) + boost);
      // Light chapter bleed ONLY for explicit section numbers or rare-IDF section titles
      if (coreStems.length > 1 && (numBoost > 0 || (hasRareStem && topicBoost >= 8))) {
        const nextStart =
          i + 1 < outline.length ? outline[i + 1].page : Math.min(totalPages + 1, item.page + 8);
        const span = Math.min(nextStart - 1, item.page + 5);
        const bleedFactor = numBoost > 0 ? 0.3 : 0.18;
        for (let p = item.page + 1; p <= span; p++) {
          outlineBoost.set(p, (outlineBoost.get(p) || 0) + boost * bleedFactor);
        }
      }
    }
  }

  const k1 = 1.4;
  const b = 0.72;
  const coreStemSet = new Set(coreStems);
  const rawTokenStems = rawTokens.map((tok) => ({ tok, stem: stemToken(tok) }));
  const resultLimit = Math.max(1, options?.limit ?? 5);

  // Precompile Figure / Table / Equation regexes once per query instead of once per page
  const compiledFigTableRefs = figTableRefs.map((ref) => {
    const [kind, rawNum] = ref.split(" ");
    const num = rawNum.replace(/\./g, "\\.") + (rawNum.includes(".") ? "(?![.]?\\d)" : "\\b");
    const pat =
      kind === "table"
        ? new RegExp(`\\b(?:table|tab\\.?|bang)\\s*${num}`, "i")
        : kind === "figure"
        ? new RegExp(`\\b(?:figure|fig\\.?|hinh)\\s*${num}`, "i")
        : kind === "algorithm"
        ? new RegExp(`\\b(?:algorithm|alg\\.?)\\s*${num}`, "i")
        : new RegExp(`(?:\\(${num}\\)|equation\\s*${num})`, "i");
    return { kind, rawNum, pat };
  });

  // Precompile explicit numbered landmark refs ("example 2", "theorem 3.1", "definition 4", "vi du 2")
  const compiledLandmarkRefs: RegExp[] = [];
  const lmRefRe = /\b(?:example|vi\s*du|theorem|dinh\s*ly|definition|dinh\s*nghia|lemma|bo\s*de|corollary|proposition)\s+(\d+(?:\.\d+)?)\b/gi;
  let lmMatch: RegExpExecArray | null;
  while ((lmMatch = lmRefRe.exec(normQ)) !== null) {
    const labelWord = lmMatch[0].replace(/\s+\d+(?:\.\d+)?$/, "").trim().replace(/\s+/g, "\\s+");
    const numEsc = lmMatch[1].replace(/\./g, "\\.") + "(?!\\.?\\d)";
    compiledLandmarkRefs.push(new RegExp(`\\b${labelWord}\\s+${numEsc}`, "i"));
  }

  interface RawCandidate {
    page: number;
    pageObj: IndexedPage;
    score: number;
    coreHits?: number;
    reasonHint?: string;
    matchedQuote?: string;
    zoneRole?: MatchRole;
    isZoneHit?: boolean;
    prfTokens?: string[];
    isPrf?: boolean;
  }

  const scored: RawCandidate[] = [];

  for (let i = 0; i < workingPages.length; i++) {
    const p = workingPages[i];
    const profile = getPageProfile(p);
    let score = 0;
    let firstReason: string | undefined;

    // A. Outline boost (deferred & capped relative to BM25 below unless exact section number)
    const oBoost = outlineBoost.get(p.page) || 0;
    if (oBoost > 0) {
      const oTitle = outlineTitleByPage.get(p.page);
      if (oTitle && !firstReason) firstReason = oTitle;
    }

    // B. Document intent + positional prior
    for (let j = 0; j < firedIntents.length; j++) {
      const intent = firedIntents[j];
      const intentPts = intent.scorePage(p, totalPages, lastBodyPage);
      if (intentPts !== 0) {
        score += intentPts;
        if (intentPts >= 20 && !firstReason) {
          firstReason = t(intent.label);
        }
      }
    }

    // C0. Generalized Document-Zone Compatibility Prior (answers, appendix, glossary, index, exercises, worked_examples)
    const zoneCompat = zoneCompatByPage.get(p.page);
    if (zoneCompat && zoneCompat.additiveBonus > 0) {
      score += zoneCompat.additiveBonus;
      if (!firstReason && zoneCompat.matchedReasonKey) {
        firstReason = t(zoneCompat.matchedReasonKey);
      }
    }

    // C. Exact Figure / Table / Equation number match ("table 1", "figure 2")
    if (compiledFigTableRefs.length > 0 && p.text) {
      const pNorm = profile.foldedText;
      const capNorm = profile.captionsFolded;
      for (let r = 0; r < compiledFigTableRefs.length; r++) {
        const { kind, rawNum, pat } = compiledFigTableRefs[r];
        if (capNorm && pat.test(capNorm)) {
          score += 55;
          if (!firstReason) firstReason = t(CAPTION_KIND_LABEL[kind] ?? "{n}", { n: rawNum });
        } else if (pat.test(pNorm)) {
          score += 22;
        }
      }
    }

    // C2. Explicit numbered Example / Theorem / Definition / Lemma match ("example 2", "theorem 3.1")
    if (compiledLandmarkRefs.length > 0 && p.text) {
      for (let r = 0; r < compiledLandmarkRefs.length; r++) {
        const pat = compiledLandmarkRefs[r];
        if (profile.headingsFolded && pat.test(profile.headingsFolded)) {
          score += 48;
        } else if (pat.test(profile.foldedText)) {
          score += 28;
        }
      }
    }

    // C3. Cross-lingual multi-word concept phrase bonus (e.g. EN "supervised learning" -> VI "hoc co giam sat")
    if (crossLingual.isCrossLingual && crossLingual.phrases.length > 0 && p.text) {
      let phraseBonus = 0;
      for (let cp = 0; cp < crossLingual.phrases.length; cp++) {
        const ph = crossLingual.phrases[cp];
        if (profile.headingsFolded && profile.headingsFolded.includes(ph)) {
          phraseBonus += 26;
        } else if (profile.foldedText.includes(ph)) {
          phraseBonus += 14;
        }
      }
      score += Math.min(42, phraseBonus);
    }

    // D. Heading & Caption exact/stemmed match
    if (p.headings.length > 0) {
      const hNorm = profile.headingsFolded;
      const hStems = new Set(stemmedTokens(hNorm));
      for (let c = 0; c < chapterNums.length; c++) {
        const num = chapterNums[c];
        if (p.headings.some((h) => titleStartsWithSectionNumber(normalize(h), num))) score += 36;
      }
      for (let s = 0; s < queryStems.length; s++) {
        const st = queryStems[s];
        if (hStems.has(st)) {
          score += coreStemSet.has(st) && (df.get(st) || 1) < N * 0.38 ? (st.length >= 5 ? 34 : 16) : 6;
          // A chapter / section title that carries the idea beats a stray quiz line that merely repeats the word.
          if (st.length >= 4 && (df.get(st) || 1) < N * 0.38 && p.headings.some((h) => /^\s*(?:chuong|chapter|part|phan|muc|section|\d+(?:\.\d+)?\s)/i.test(normalize(h)) && stemmedTokens(normalize(h)).includes(st))) score += coreStemSet.has(st) ? 12 : 26;
        }
      }
      // Word-level fuzzy typo match on headings ONLY for query words that didn't already stem-match
      if (rawTokenStems.length > 0) {
        let hWords: string[] | null = null;
        for (let tIdx = 0; tIdx < rawTokenStems.length; tIdx++) {
          const { tok, stem } = rawTokenStems[tIdx];
          if (tok.length < 5 || hStems.has(stem)) continue;
          if (!hWords) hWords = tokenize(hNorm);
          if (hWords.some((hw) => fuzzyTokenMatch(tok, hw))) {
            score += 18;
          }
        }
      }
    }

    if (p.captions.length > 0 && coreStems.length > 0) {
      const capStems = new Set(stemmedTokens(profile.captionsFolded));
      for (let s = 0; s < coreStems.length; s++) {
        const st = coreStems[s];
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
    let distinctCoreHits = 0;
    if (freqMap && queryStems.length > 0) {
      const docLen = pageDocLens.get(p.page) || 1;

      for (let s = 0; s < queryStems.length; s++) {
        const term = queryStems[s];
        const tf = freqMap.get(term) || 0;
        if (tf === 0) continue;
        const docFreq = df.get(term) || 1;
        const idf = Math.log((N - docFreq + 0.5) / (docFreq + 0.5) + 1);
        const isCore = coreStemSet.has(term);
        const weight = isCore ? 1.0 : 0.25;
        const termScore =
          idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * docLen) / avgDocLen)));
        bm25 += termScore * weight * 6.0;
        if (isCore) distinctCoreHits++;
      }

      if (distinctCoreHits >= 2) {
        bm25 += distinctCoreHits * 4.5;
      }
    }

    // Exact phrase, term-proximity & comparison-synergy bonuses (using cached PageProfile.foldedText)
    let matchedQuote: string | undefined;
    if (p.text.length > 0) {
      const pageNormClean = profile.foldedText;
      if (exactPhrases.length > 0) {
        let matchedQuoted = 0;
        for (let e = 0; e < exactPhrases.length; e++) {
          const phrase = exactPhrases[e];
          if (pageNormClean.includes(phrase)) {
            bm25 += 68;
            matchedQuoted++;
            if (!matchedQuote) matchedQuote = phrase;
          }
        }
        if (matchedQuoted === 0) {
          bm25 *= 0.25;
        }
      } else if ((normQ.length >= 5 || CJK_CHAR.test(normQ)) && pageNormClean.includes(normQ)) {
        bm25 += 28;
      }

      if (rawTokens.length >= 2 && exactPhrases.length === 0) {
        const hitPositions: number[] = [];
        const maxCheck = Math.min(6, rawTokens.length);
        for (let r = 0; r < maxCheck; r++) {
          const pos = pageNormClean.indexOf(rawTokens[r]);
          if (pos !== -1) hitPositions.push(pos);
        }
        if (hitPositions.length >= 2) {
          hitPositions.sort((a, b) => a - b);
          let minSpan = Infinity;
          for (let k = 1; k < hitPositions.length; k++) {
            const dist = hitPositions[k] - hitPositions[k - 1];
            if (dist < minSpan) minSpan = dist;
          }
          if (minSpan <= 45) bm25 += 13;
          else if (minSpan <= 130) bm25 += 7;
        }
      }

      if (parsedComparison && compTermsA.length > 0 && compTermsB.length > 0) {
        const hasA = compTermsA.some((term) => pageNormClean.includes(term));
        const hasB = compTermsB.some((term) => pageNormClean.includes(term));
        if (hasA && hasB) {
          bm25 += 28;
        } else if (!hasA && !hasB) {
          score = 0;
          bm25 = 0;
        }
      }

      // Multi-hop relational / causal bridge bonus ("how does X relate to Y?", "why does X cause Y?")
      if (queryIntel.relational && relTermsA.length > 0 && relTermsB.length > 0) {
        const hasA = relTermsA.some((term) => pageNormClean.includes(term));
        const hasB = relTermsB.some((term) => pageNormClean.includes(term));
        if (hasA && hasB) {
          bm25 += 28;
        }
      }

      // Hard multi-constraint facet conjunction scoring (e.g. "exercises" + "rotate" + "y-axis"):
      // decisively rewards pages satisfying ALL constraints over single-facet hits.
      if (queryIntel.facets.length >= 2) {
        const fc = scorePageFacetCoverage(pageNormClean, queryIntel.facets);
        if (fc.matchedCount === fc.totalCount) {
          bm25 += 24 + fc.requiredMatched * 8;
        } else if (fc.matchedCount >= 2 && fc.coverage >= 0.65) {
          bm25 += 10;
        } else if (fc.requiredTotal >= 2 && fc.requiredMatched < fc.requiredTotal && fc.matchedCount < 2) {
          score *= 0.68;
          bm25 *= 0.68;
        }
      }
    }
    if (oBoost > 0) {
      if (outlineExactNumPages.has(p.page) || p.text.length === 0) {
        score += oBoost;
      } else {
        // Cap topic-only outline boost relative to body BM25 so generic section headers don't steamroll body hits
        const cappedOutline = bm25 > 0 ? Math.min(oBoost, Math.max(10, bm25 * 0.55)) : Math.min(oBoost, 12);
        score += cappedOutline;
      }
    }
    score += bm25;
    if (zoneCompat && zoneIntent.hasStrongZoneIntent) {
      const inPreferred = zoneIntent.primaryKinds.includes(zoneCompat.effectiveZone);
      if (anyPrimaryZoneLocatorHit && !zoneCompat.matchedLocator) {
        // Softly demote incompatible zones (e.g. worked examples or TOC) when a primary zone matched the locator
        score *= Math.min(0.6, Math.max(0.24, zoneCompat.multiplier * 0.55));
      } else if (anyPreferredZoneLocatorHit && !inPreferred) {
        score *= Math.min(0.7, Math.max(0.28, zoneCompat.multiplier * 0.7));
      } else if (!inPreferred && zoneCompat.multiplier < 0.75) {
        score *= Math.max(0.45, zoneCompat.multiplier);
      }
    }
    if (zoneCompat?.matchedLocatorQuote && !matchedQuote) {
      matchedQuote = zoneCompat.matchedLocatorQuote;
    }

    if (score >= 4) {
      scored.push({
        page: p.page,
        pageObj: p,
        score,
        coreHits: distinctCoreHits,
        reasonHint: firstReason,
        matchedQuote,
        zoneRole: zoneCompat?.matchedRole,
        isZoneHit: Boolean(zoneCompat && zoneCompat.additiveBonus > 0),
      });
    }
  }

  // Pass-2 Document-Internal Pseudo-Relevance Feedback (PRF):
  // Gated to fire ONLY when Pass-1 top coverage or margin is weak so crisp queries on long
  // technical specs avoid boilerplate drift and run faster.
  if (
    !options?.lightweight &&
    exactPhrases.length === 0 &&
    chapterNums.length === 0 &&
    figTableRefs.length === 0 &&
    scored.length >= 1 &&
    workingPages.length >= 6
  ) {
    scored.sort((a, b) => b.score - a.score || a.page - b.page);
    const topCand = scored[0];
    const secondCand = scored[1];
    const topCoverage =
      coreStems.length > 0 ? (topCand.coreHits || 0) / coreStems.length : 1;
    const topMargin =
      secondCand && topCand.score > 0
        ? (topCand.score - secondCand.score) / topCand.score
        : 1;
    const needsPrf =
      topCoverage < 0.6 ||
      (topMargin < 0.14 && topCand.score < 32) ||
      scored.length < 3;

    if (needsPrf) {
      const seedPages = scored.slice(0, 2);
      const queryStemSet = new Set(queryStems);
      const prfWeights = new Map<string, number>();

      for (let sIdx = 0; sIdx < seedPages.length; sIdx++) {
        const seed = seedPages[sIdx];
        const seedWeight = sIdx === 0 ? 1.0 : 0.45;
        const freq = pageStemFreqs.get(seed.page);
        if (!freq) continue;
        freq.forEach((tf, term) => {
          if (term.length < 4 || queryStemSet.has(term) || /^\d+$/.test(term)) return;
          const docFreq = df.get(term) || 1;
          if (docFreq < 2 || docFreq > Math.max(3, N * 0.28)) return;
          const idf = Math.log((N - docFreq + 0.5) / (docFreq + 0.5) + 1);
          prfWeights.set(term, (prfWeights.get(term) || 0) + Math.min(3, tf) * idf * seedWeight);
        });
      }

      const expansionTerms = Array.from(prfWeights.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8);

      if (expansionTerms.length >= 2) {
        const seedPageSet = new Set<number>(seedPages.map((s) => s.page));
        const existingByPage = new Map<number, RawCandidate>(scored.map((m) => [m.page, m]));
        const topSeedScore = scored[0].score;
        const maxPrfBonus = Math.max(14, topSeedScore * 0.36);
        const prfTokens = expansionTerms.map(([term]) => term);

        for (let i = 0; i < workingPages.length; i++) {
          const p = workingPages[i];
          if (seedPageSet.has(p.page) || p.text.length === 0 || p.signals.hasReferences) continue;
          const freq = pageStemFreqs.get(p.page);
          if (!freq) continue;
          let matchedExp = 0;
          let expScore = 0;
          for (let e = 0; e < expansionTerms.length; e++) {
            const [term, w] = expansionTerms[e];
            const tf = freq.get(term) || 0;
            if (tf > 0) {
              matchedExp++;
              expScore += Math.min(2.5, 1 + Math.log(tf)) * Math.min(4.5, w * 0.45);
            }
          }
          if (matchedExp < 2) continue;
          const rawBonus = Math.min(maxPrfBonus, expScore * 1.4);
          const existing = existingByPage.get(p.page);
          if (existing) {
            existing.score += Math.min(7, rawBonus * 0.28);
          } else if (rawBonus >= 6.0) {
            const prfScore = Math.min(topSeedScore * 0.52, Math.max(rawBonus, topSeedScore * 0.32));
            const added: RawCandidate = {
              page: p.page,
              pageObj: p,
              score: prfScore,
              prfTokens,
              isPrf: true,
            };
            scored.push(added);
            existingByPage.set(p.page, added);
          }
        }
      }
    }
  }

  // Progressive Relaxation Fallback:
  // When a long, noisy, or heavily paraphrased prompt yields 0 strict matches, relax to
  // prefix/substring hits on concept bridges, document-aligned terms, and long content tokens
  // so hard prompts still find grounded candidates when evidence exists in the PDF.
  if (
    scored.length === 0 &&
    !options?.lightweight &&
    exactPhrases.length === 0 &&
    (rawTokens.length >= 2 || queryIntel.bridgeTerms.length > 0 || queryIntel.docAlignedTerms.length > 0)
  ) {
    const relaxTerms = Array.from(
      new Set([
        ...queryIntel.bridgeTerms,
        ...queryIntel.docAlignedTerms,
        ...rawTokens.filter((tok) => tok.length >= 4),
      ])
    ).slice(0, 14);
    if (relaxTerms.length > 0) {
      for (let i = 0; i < workingPages.length; i++) {
        const p = workingPages[i];
        if (!p.text && p.headings.length === 0) continue;
        const profile = getPageProfile(p);
        let rScore = 0;
        let distinctHits = 0;
        for (const term of relaxTerms) {
          const probe = term.length >= 7 ? term.slice(0, Math.max(5, term.length - 2)) : term;
          const inHead = profile.headingsFolded.includes(probe);
          const inBody = profile.foldedText.includes(probe);
          if (inHead || inBody) {
            distinctHits++;
            rScore += inHead ? 10 : 4.5;
          }
        }
        if (distinctHits >= 2 || rScore >= 9) {
          scored.push({
            page: p.page,
            pageObj: p,
            score: rScore + distinctHits * 2,
          });
        }
      }
    }
  }

  // Sort best-first, run Late-Interaction 2-Sentence Passage Reranking on top 16 candidates,
  // then prune weak noise, slice to top K, and extract crisp anchors & roles.
  scored.sort((a, b) => b.score - a.score || a.page - b.page);
  if (scored.length === 0) return [];

  let passageMap = new Map<number, { passageScore: number; bestPassage: string; bestHighlight: string }>();
  if (
    !options?.lightweight &&
    exactPhrases.length === 0 &&
    !anyPrimaryZoneLocatorHit &&
    chapterNums.length === 0 &&
    figTableRefs.length === 0 &&
    scored.length >= 2 &&
    rawTokens.length >= 2
  ) {
    const rerankPool = scored.slice(0, 16);
    passageMap = rerankCandidatePagesByPassage(
      cleanQueryText,
      rerankPool.map((c) => c.pageObj),
      [...rawTokens, ...aliasResolution.expandedTerms],
      [...queryIntel.bridgeTerms, ...queryIntel.docAlignedTerms, ...graphNeighbors]
    );
    for (const cand of rerankPool) {
      const pr = passageMap.get(cand.page);
      if (pr && pr.passageScore > 0) {
        cand.score += Math.min(26, pr.passageScore * 0.72);
      }
    }
    scored.sort((a, b) => b.score - a.score || a.page - b.page);
  }

  const topScore = scored[0].score;
  const threshold = Math.max(4, topScore * 0.32);

  const winners = scored
    .filter((m, idx) => idx === 0 || m.score >= threshold)
    .slice(0, resultLimit);

  return winners.map((cand) => {
    const p = cand.pageObj;
    const anchor = cand.prfTokens
      ? extractBestAnchor(p, cand.prfTokens, cand.prfTokens, firedIntents)
      : extractBestAnchor(p, rawTokens, queryStems, firedIntents);
    const passageHit = passageMap.get(p.page);
    const highlight =
      cand.matchedQuote ||
      (passageHit && passageHit.passageScore >= 12 ? passageHit.bestHighlight : anchor.highlight);
    const isZoneMatch = Boolean(cand.isZoneHit && cand.reasonHint);
    const uniqueReason = isZoneMatch
      ? cand.reasonHint!
      : anchor.reasonDetail || cand.reasonHint || t("Matched page {n}", { n: p.page });
    const role =
      cand.zoneRole ||
      (cand.isPrf
        ? classifyMatchRole(p, queryIntent, highlight, true) || "semantic"
        : classifyMatchRole(p, queryIntent, highlight));
    const section = sectionTitleForPage(p.page, outline, p) || undefined;
    return {
      page: p.page,
      score: cand.score,
      reason:
        cand.matchedQuote && !isZoneMatch
          ? t("Exact match “{q}”", { q: cand.matchedQuote })
          : uniqueReason,
      highlight,
      role,
      section,
    };
  });
}
