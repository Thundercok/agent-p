import type { IndexedPage, OutlineItem } from "../types";
import { foldText, getIncrementalDefinitions } from "./documentCorpus";
import type { SemanticSentenceScorer } from "./microBrain";

/**
 * Zero-Download Query Intelligence for Vague & Hard Prompts
 *
 * Bridges the gap between how real humans ask messy, intuitive, metaphorical, or multi-hop
 * questions and the exact formal terminology printed inside any PDF:
 *  1. Strips conversational filler frames (EN + VI) to isolate high-signal intent & concepts
 *  2. Maps everyday/metaphorical descriptions to academic concepts (softly weighted expansions)
 *  3. Aligns queries dynamically to THIS PDF's own outline headings & formal definitions (domain-agnostic)
 *  4. Decomposes compound/hard queries into constraint facets for conjunctive multi-facet scoring
 *  5. Parses multi-hop relational & causal prompts ("how does X relate to Y", "why does X cause Y")
 */

export interface QueryFacet {
  id: string;
  terms: string[];
  required: boolean;
}

export interface RelationalPrompt {
  entityA: string;
  entityB: string;
  relationKind: "relation" | "causal" | "comparison";
}

export interface QueryIntelligencePlan {
  cleanedQuery: string;
  bridgeTerms: string[];
  docAlignedTerms: string[];
  facets: QueryFacet[];
  relational: RelationalPrompt | null;
  isVagueOrConversational: boolean;
}

const CONVERSATIONAL_PREFIX_RE =
  /^(?:(?:can\s+you|could\s+you|please|help\s+me|i\s+want\s+to|i\s+need\s+to|i'm\s+looking\s+for|looking\s+for|show\s+me|tell\s+me|find\s+me|find|explain|where\s+(?:do\s+they|does\s+(?:it|the\s+(?:book|author|paper))|is|are|can\s+i\s+find)|what\s+is\s+(?:that\s+thing|the\s+part|the\s+section)\s+(?:where|about|that)|the\s+part\s+(?:where|about)|that\s+part\s+(?:where|about)|how\s+do\s+(?:i|you|we)\s+(?:find|calculate|compute|know|tell|get|do)|cho\s+nao\s+(?:noi\s+ve|giai\s+thich|viet\s+ve)|tim\s+giup\s+(?:minh|toi)?|phan\s+nao\s+(?:noi\s+ve|giai\s+thich)|lam\s+sao\s+(?:de\s+)?(?:tinh|tim|biet)|cai\s+cho\s+ma)\s+)+/i;

const VAGUE_CUE_RE =
  /\b(?:that\s+thing|kind\s+of|sort\s+of|something\s+about|where\s+do\s+they|how\s+much\s+does|how\s+long\s+is|how\s+do\s+i\s+find|skin|curvy|spun|freeze|stuck|fluke|step\s+on|cho\s+nao|cai\s+cho|may\s+cau|lam\s+sao|kieu\s+nhu)\b/i;

export function stripConversationalNoise(rawQuery: string): string {
  const folded = foldText(rawQuery.trim()).replace(/[?!]+$/g, "").replace(/\s+/g, " ").trim();
  if (!folded) return "";
  const stripped = folded.replace(CONVERSATIONAL_PREFIX_RE, "").trim();
  return stripped.length >= 3 ? stripped : folded;
}

// Soft everyday/metaphorical -> academic concept bridges (EN + VI).
// Always weighted below literal user tokens so exact searches are never hijacked.
const EVERYDAY_CONCEPT_BRIDGES: Array<{
  when: RegExp;
  also?: RegExp;
  expansions: string[];
}> = [
  // Calculus & geometry intuition
  {
    when: /\b(?:skin|outer\s+shell|coating|wrapping|paint|surface\s+covering)\b/,
    also: /\b(?:rotat\w*|spun|spin\w*|revolv\w*|shape|solid|3d|curve)\b/,
    expansions: ["surface", "area", "revolution", "revolve", "integral"],
  },
  {
    when: /\b(?:curvy\s+line|bent\s+line|curved\s+line|length\s+of\s+(?:a\s+)?(?:curve|path)|how\s+long\s+is\s+(?:a\s+)?(?:curv\w*|line|path))\b/,
    expansions: ["arc", "length", "curve", "integral", "derivative"],
  },
  {
    when: /\b(?:space\s+between|gap\s+between|region\s+between|area\s+between|bounded\s+(?:above|below|by))\b/,
    also: /\b(?:curve|curves|line|lines|graph|graphs|function|functions|region)\b/,
    expansions: ["area", "region", "bounded", "curves", "integral"],
  },
  {
    when: /\b(?:hold|fill|inside|capacity|3d\s+solid|solid\s+shape)\b/,
    also: /\b(?:spun|spin|rotat\w*|revolv\w*|axis|around)\b/,
    expansions: ["volume", "solid", "revolution", "disk", "washer", "shell", "cross-section"],
  },
  {
    when: /\b(?:spun|rotat\w*|revolv\w*)\b/,
    also: /\b(?:axis|y-axis|x-axis|shell|washer|disk|slice|region)\b/,
    expansions: ["volume", "revolution", "axis", "shell", "washer", "disk"],
  },
  {
    when: /\b(?:rate\s+of\s+change|steepness|instantaneous\s+slope|slope\s+at\s+a\s+point|toc\s+do\s+thay\s+doi)\b/,
    expansions: ["derivative", "tangent", "differentiation", "dao", "ham"],
  },
  {
    when: /\b(?:gets?\s+closer\s+and\s+closer|approaches?\s+infinity|approaches?\s+zero|tien\s+toi|tien\s+dan)\b/,
    expansions: ["limit", "asymptote", "convergence", "gioi", "han"],
  },
  // Probability & statistics intuition
  {
    when: /\b(?:by\s+chance|random\s+fluke|real\s+or\s+luck|statistically\s+real|ngau\s+nhien\s+hay\s+that)\b/,
    expansions: ["p-value", "significance", "hypothesis", "null", "test"],
  },
  {
    when: /\b(?:long\s+run\s+average|average\s+outcome|typical\s+value|trung\s+binh\s+ky\s+vong)\b/,
    expansions: ["expected", "expectation", "mean", "random", "variable"],
  },
  {
    when: /\b(?:how\s+spread\s+out|how\s+scattered|how\s+noisy|fluctuat\w*|do\s+phan\s+tan)\b/,
    expansions: ["variance", "standard", "deviation", "dispersion", "phuong", "sai"],
  },
  {
    when: /\b(?:update\s+(?:your\s+)?belief|given\s+that\s+something\s+happened|reverse\s+probability|xac\s+suat\s+co\s+dieu\s+kien)\b/,
    expansions: ["bayes", "conditional", "posterior", "prior", "probability"],
  },
  {
    when: /\b(?:bell\s+curve|bell\s+shaped|hinh\s+chuong)\b/,
    expansions: ["normal", "gaussian", "distribution"],
  },
  // CS, systems, algorithms intuition
  {
    when: /\b(?:freeze\w*|stuck\s+forever|waiting\s+on\s+each\s+other|wait\s+for\s+each\s+other|treo\s+mai|cho\s+nhau\s+mai)\b/,
    expansions: ["deadlock", "circular", "wait", "mutual", "exclusion", "starvation"],
  },
  {
    when: /\b(?:step\s+on\s+each\s+other|corrupt\s+shared|two\s+threads?\s+at\s+once|same\s+time\s+write|tranh\s+chap\s+tai\s+nguyen)\b/,
    expansions: ["race", "condition", "synchronization", "mutex", "lock", "critical", "section"],
  },
  {
    when: /\b(?:too\s+big|slow\s+as\s+input\s+grows|how\s+fast|scales?\s+with\s+size|chay\s+nhanh|do\s+phuc\s+tap)\b/,
    expansions: ["complexity", "asymptotic", "runtime", "big-o", "time"],
  },
  {
    when: /\b(?:break\s+into\s+smaller\s+pieces|reuse\s+subproblems|overlapping\s+subproblems|chia\s+de\s+tri|quy\s+hoach\s+dong)\b/,
    expansions: ["divide", "conquer", "dynamic", "programming", "memoization", "recursion"],
  },
  {
    when: /\b(?:shortest\s+path|cheapest\s+route|fastest\s+route|duong\s+di\s+ngan\s+nhat)\b/,
    expansions: ["shortest", "path", "dijkstra", "bellman", "graph", "weighted"],
  },
  // Machine learning & AI intuition
  {
    when: /\b(?:memoriz\w*|hoc\s+thuoc\s+long|bad\s+on\s+(?:new|unseen)\s+data|fails?\s+on\s+test|khong\s+tong\s+quat)\b/,
    expansions: ["overfitting", "generalization", "regularization", "validation", "dropout"],
  },
  {
    when: /\b(?:too\s+simple|cannot\s+fit|misses?\s+the\s+pattern|qua\s+don\s+gian)\b/,
    expansions: ["underfitting", "bias", "capacity"],
  },
  {
    when: /\b(?:focus\s+on\s+important\s+words|which\s+words\s+matter|look\s+at\s+other\s+tokens)\b/,
    expansions: ["attention", "self-attention", "transformer", "query", "key", "value"],
  },
  {
    when: /\b(?:gradients?\s+(?:disappear|shrink|die)|stops?\s+learning\s+in\s+deep|triet\s+tieu\s+dao\s+ham)\b/,
    expansions: ["vanishing", "gradient", "residual", "skip", "normalization"],
  },
  // Organizational / management / general academic (EN + VI)
  {
    when: /\b(?:noi\s+chuyen|tro\s+chuyen|trao\s+doi\s+voi\s+dong\s+nghiep|talking\s+to\s+coworkers)\b/,
    expansions: ["giao", "tiep", "communication", "truyen", "dat"],
  },
  {
    when: /\b(?:cai\s+nhau|bat\s+dong|tranh\s+cai|arguing|disagreement)\b/,
    expansions: ["xung", "dot", "conflict", "thuong", "luong"],
  },
  {
    when: /\b(?:van\s+hoa\s+cong\s+ty|company\s+vibe|workplace\s+values)\b/,
    expansions: ["van", "hoa", "culture", "gia", "tri"],
  },
  {
    when: /\b(?:admit\s+what|what'?s\s+broken|weak\s+spots?|where\s+it\s+fails|flaws?|drawbacks?|diem\s+yeu|nhuoc\s+diem)\b/,
    expansions: ["limitations", "weakness", "threats", "validity", "future", "work"],
  },
  {
    when: /\b(?:big\s+picture|tldr|tl;dr|main\s+point|core\s+takeaway|tom\s+tat\s+y\s+chinh)\b/,
    expansions: ["abstract", "summary", "conclusion", "overview", "contribution"],
  },
  {
    when: /\b(?:why\s+is\s+(?:this|it)\s+true|how\s+do\s+we\s+prove|justify\s+why|tai\s+sao\s+dung)\b/,
    expansions: ["proof", "theorem", "lemma", "induction", "contradiction", "chung", "minh"],
  },
];

export function expandVagueConceptBridge(rawQuery: string): string[] {
  const folded = foldText(rawQuery);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const rule of EVERYDAY_CONCEPT_BRIDGES) {
    if (!rule.when.test(folded)) continue;
    if (rule.also && !rule.also.test(folded)) continue;
    for (const term of rule.expansions) {
      if (!seen.has(term)) {
        seen.add(term);
        out.push(term);
      }
    }
  }
  return out.slice(0, 12);
}

// ─── Domain-Agnostic Document-Adaptive Concept Alignment ──────────────────────

function charTrigrams(s: string): Set<string> {
  const clean = ` ${s.replace(/[^a-z0-9]+/g, " ").trim()} `;
  const set = new Set<string>();
  for (let i = 0; i <= clean.length - 3; i++) {
    set.add(clean.slice(i, i + 3));
  }
  return set;
}

function trigramDice(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  a.forEach((g) => {
    if (b.has(g)) inter++;
  });
  return (2 * inter) / (a.size + b.size);
}

const ALIGN_STOP = new Set([
  "chapter", "section", "part", "appendix", "contents", "index", "preface",
  "introduction", "conclusion", "references", "exercises", "review", "problems",
  "answers", "solutions", "chuong", "phan", "muc", "bai", "tap", "the", "and",
  "for", "with", "from", "that", "this", "what", "when", "where", "which", "how",
  "why", "who", "about", "into", "their", "there", "these", "those", "your",
]);

/**
 * Dynamically maps a vague/conversational query onto THIS PDF's own headings and formal
 * definitions — works across ANY domain (law, biology, math, history, manuals) with zero
 * hardcoded per-domain rules.
 */
export function alignQueryToDocumentVocabulary(
  cleanedQuery: string,
  bridgeTerms: string[],
  outline: OutlineItem[],
  pages: IndexedPage[],
  semanticScorer?: SemanticSentenceScorer
): string[] {
  const foldedQ = foldText(cleanedQuery);
  const qWords = new Set(
    [...foldedQ.split(/[^a-z0-9]+/), ...bridgeTerms]
      .filter((w) => w.length >= 3 && !ALIGN_STOP.has(w))
  );
  if (qWords.size === 0) return [];
  const qTri = charTrigrams([...qWords].join(" "));

  // Gather compact candidate labels from THIS PDF's outline + formal definitions
  const candidates: string[] = [];
  const seenLabels = new Set<string>();
  const addCandidate = (raw: string) => {
    const clean = foldText(raw)
      .replace(
        /^\s*(?:chapter|section|part|article|clause|unit|module|lecture|appendix|chuong|phan|muc)?\s*(?:[a-z]\.?\d+|\d+(?:\.\d+)*)\s*[:.\-–—]?\s*/i,
        ""
      )
      .trim();
    if (clean.length < 4 || clean.length > 72 || seenLabels.has(clean)) return;
    seenLabels.add(clean);
    candidates.push(clean);
  };

  for (let i = 0; i < outline.length && candidates.length < 160; i++) {
    addCandidate(outline[i].title);
  }
  const defs = getIncrementalDefinitions(pages);
  for (let i = 0; i < defs.length && candidates.length < 240; i++) {
    addCandidate(defs[i].term);
  }

  if (candidates.length === 0) return [];

  const qWordList = Array.from(qWords);
  const wordStemMatch = (a: string, b: string): boolean => {
    if (a === b) return true;
    const minLen = Math.min(a.length, b.length);
    if (minLen < 5) return false;
    const prefixLen = minLen >= 7 ? 6 : 5;
    return a.slice(0, prefixLen) === b.slice(0, prefixLen);
  };

  const scored: Array<{ label: string; score: number }> = [];
  for (const label of candidates) {
    const lWords = label.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !ALIGN_STOP.has(w));
    if (lWords.length === 0) continue;

    let lexicalHits = 0;
    for (const w of lWords) {
      if (qWords.has(w)) {
        lexicalHits += 1;
      } else if (qWordList.some((qw) => wordStemMatch(qw, w))) {
        lexicalHits += 0.85;
      }
    }
    const overlapRatio = lexicalHits / Math.max(1, lWords.length);
    const triSim = trigramDice(qTri, charTrigrams(label));
    const semSim = semanticScorer ? Math.max(0, semanticScorer(cleanedQuery, label)) : 0;

    const total = overlapRatio * 0.65 + triSim * 0.45 + semSim * 0.95;
    if (total >= 0.42 || semSim >= 0.36) {
      scored.push({ label, score: total });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const out: string[] = [];
  const seenOut = new Set<string>(qWords);
  for (const item of scored.slice(0, 3)) {
    for (const w of item.label.split(/[^a-z0-9]+/)) {
      if (w.length >= 4 && !ALIGN_STOP.has(w) && !seenOut.has(w)) {
        seenOut.add(w);
        out.push(w);
        if (out.length >= 6) return out;
      }
    }
  }
  return out;
}

// ─── Multi-Constraint Hard Query Facet Decomposition ──────────────────────────

const FACET_STOP = new Set([
  "the", "and", "for", "with", "from", "that", "this", "what", "when", "where", "which",
  "how", "why", "who", "about", "into", "onto", "over", "under", "between", "through",
  "you", "your", "they", "them", "there", "have", "has", "does", "did", "can", "could",
  "would", "should", "find", "use", "using", "used", "give", "show", "tell", "get",
  "make", "take", "one", "two", "page", "pages", "book", "pdf", "section", "chapter",
  "cua", "trong", "cho", "nhung", "khi", "thi", "mot", "cac", "vao", "nay", "voi",
  "khong", "duoc", "nhieu", "hon", "cung", "nhau", "theo", "trang", "chuong", "phan",
  "nao", "noi", "ve", "lam", "sao", "de", "tim", "giup", "minh", "toi", "cai",
]);

const ROLE_FACETS: Array<{ id: string; re: RegExp; terms: string[] }> = [
  { id: "role:exercise", re: /\b(?:exercises?|problems?|homework|practice|quiz|trac\s*nghiem|bai\s*tap)\b/i, terms: ["exercise", "exercises", "problem", "problems", "bai", "tap"] },
  { id: "role:proof", re: /\b(?:proof|prove|proving|chung\s*minh)\b/i, terms: ["proof", "prove", "lemma", "theorem", "induction", "chung", "minh"] },
  { id: "role:theorem", re: /\b(?:theorem|lemma|corollary|proposition|dinh\s*ly)\b/i, terms: ["theorem", "lemma", "corollary", "proposition", "dinh", "ly"] },
  { id: "role:example", re: /\b(?:example|examples|worked\s+example|vi\s*du)\b/i, terms: ["example", "solution", "vi", "du"] },
  { id: "role:definition", re: /\b(?:definition|define|defined|meaning|dinh\s*nghia)\b/i, terms: ["definition", "defined", "define", "dinh", "nghia"] },
  { id: "role:formula", re: /\b(?:formula|equation|equations|cong\s*thuc)\b/i, terms: ["formula", "equation", "cong", "thuc"] },
];

const SPECIAL_COMPOUND_RE = /\b(?:[xyz][- ]axis|[a-z0-9]+[- ]based|p[- ]value|big[- ]o|self[- ]attention|cross[- ]entropy|bounded\s+(?:above|below)|shell\s+method|washer\s+method|disk\s+method|arc\s+length|surface\s+area|time\s+complexity|space\s+complexity|null\s+hypothesis|random\s+variable|expected\s+value|standard\s+deviation|mutual\s+exclusion|circular\s+wait|race\s+condition|binary\s+tree|linked\s+list|hash\s+table|eigen\w+|symmetric\s+matri\w+)\b/gi;

/**
 * Splits a hard / multi-constraint query into distinct semantic facets so pages satisfying
 * ALL constraints simultaneously (e.g. `exercises` + `rotate` + `y-axis`) decisively beat
 * single-facet pages.
 */
export function decomposeHardQueryFacets(cleanedQuery: string): QueryFacet[] {
  const folded = foldText(cleanedQuery);
  const facets: QueryFacet[] = [];
  const consumedWords = new Set<string>();

  // 1. Structural role constraint (if present)
  for (const rf of ROLE_FACETS) {
    if (rf.re.test(folded)) {
      facets.push({ id: rf.id, terms: rf.terms, required: true });
      rf.terms.forEach((t) => consumedWords.add(t));
    }
  }

  // 2. High-precision compound qualifiers ("y-axis", "bounded above", "shell method", "space complexity")
  let m: RegExpExecArray | null;
  SPECIAL_COMPOUND_RE.lastIndex = 0;
  while ((m = SPECIAL_COMPOUND_RE.exec(folded)) !== null) {
    const phrase = m[0].trim();
    const parts = phrase.split(/[\s-]+/).filter((w) => w.length >= 1);
    const terms = Array.from(new Set([phrase, phrase.replace(/-/g, " "), ...parts.filter((p) => p.length >= 3)]));
    facets.push({ id: `compound:${phrase}`, terms, required: true });
    parts.forEach((p) => consumedWords.add(p));
  }

  // 3. Remaining substantive content words (grouped cleanly up to 4 facets total)
  const rawWords = folded
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !FACET_STOP.has(w) && !consumedWords.has(w) && !/^\d+$/.test(w));

  for (const w of Array.from(new Set(rawWords))) {
    if (facets.length >= 5) break;
    // Include light stem prefix for inflected verbs/plurals ("rotate" -> "rotat", "curves" -> "curv")
    const stem = w.length >= 6 ? w.replace(/(?:ing|ed|es|s|tion|ment)$/, "") : w.replace(/s$/, "");
    const terms = stem.length >= 4 && stem !== w ? [w, stem] : [w];
    facets.push({ id: `term:${w}`, terms, required: false });
  }

  return facets.length >= 2 ? facets : [];
}

/**
 * Computes what fraction of a hard query's facets appear on a given folded page text.
 */
export function scorePageFacetCoverage(
  foldedPageText: string,
  facets: QueryFacet[]
): { matchedCount: number; totalCount: number; requiredMatched: number; requiredTotal: number; coverage: number } {
  if (facets.length === 0 || !foldedPageText) {
    return { matchedCount: 0, totalCount: 0, requiredMatched: 0, requiredTotal: 0, coverage: 0 };
  }
  let matchedCount = 0;
  let requiredMatched = 0;
  let requiredTotal = 0;

  for (const f of facets) {
    if (f.required) requiredTotal++;
    const hit = f.terms.some((term) => foldedPageText.includes(term));
    if (hit) {
      matchedCount++;
      if (f.required) requiredMatched++;
    }
  }
  return {
    matchedCount,
    totalCount: facets.length,
    requiredMatched,
    requiredTotal,
    coverage: matchedCount / facets.length,
  };
}

// ─── Multi-Hop Relational & Causal Prompt Parser ──────────────────────────────

const RELATION_PATTERNS: Array<{ re: RegExp; kind: RelationalPrompt["relationKind"] }> = [
  {
    re: /\b(?:how\s+(?:does|do|is|are)\s+(.{2,42}?)\s+(?:relate|related|connect|connected|link|linked|interact|depend)\s+(?:to|with|on)\s+(.{2,42}?))(?:\?|$)/i,
    kind: "relation",
  },
  {
    re: /\b(?:(?:relationship|connection|link|trade[-\s]?off)\s+between\s+(.{2,42}?)\s+(?:and|&)\s+(.{2,42}?))(?:\?|$)/i,
    kind: "relation",
  },
  {
    re: /\b(?:(?:why|how)\s+(?:does|do)\s+(.{2,42}?)\s+(?:cause|affect|impact|lead\s+to|prevent|improve|reduce|increase|hurt|harm|help|change|break|require|enable)\s+(.{2,42}?))(?:\?|$)/i,
    kind: "causal",
  },
  {
    re: /\b(?:(?:impact|effect)\s+of\s+(.{2,42}?)\s+on\s+(.{2,42}?))(?:\?|$)/i,
    kind: "causal",
  },
  {
    re: /\b(?:moi\s+lien\s+he\s+giua\s+(.{2,42}?)\s+va\s+(.{2,42}?))(?:\?|$)/i,
    kind: "relation",
  },
  {
    re: /\b(?:(?:tai\s+sao|vi\s+sao)\s+(.{2,42}?)\s+(?:dan\s+den|gay\s+ra|anh\s+huong\s+(?:den|toi))\s+(.{2,42}?))(?:\?|$)/i,
    kind: "causal",
  },
  {
    re: /\b(?:(.{2,42}?)\s+anh\s+huong\s+(?:the\s+nao|nhu\s+the\s+nao)\s+(?:den|toi)\s+(.{2,42}?))(?:\?|$)/i,
    kind: "causal",
  },
];

function cleanEntitySide(raw: string): string {
  return raw
    .replace(/^(?:the|a|an|mot|cac|nhung)\s+/i, "")
    .replace(/\b(?:in\s+this\s+(?:book|paper|pdf|chapter|document)|trong\s+(?:sach|tai\s+lieu|chuong)\s+nay)\b/gi, "")
    .replace(/[?.!,;:]+$/g, "")
    .trim();
}

export function parseRelationalPrompt(rawQuery: string): RelationalPrompt | null {
  const folded = foldText(rawQuery.trim());
  if (folded.length < 10) return null;
  for (const { re, kind } of RELATION_PATTERNS) {
    const m = folded.match(re);
    if (m && m[1] && m[2]) {
      const entityA = cleanEntitySide(m[1]);
      const entityB = cleanEntitySide(m[2]);
      if (entityA.length >= 2 && entityB.length >= 2 && entityA !== entityB) {
        return { entityA, entityB, relationKind: kind };
      }
    }
  }
  return null;
}

/**
 * Builds the complete QueryIntelligencePlan in <1.5ms (zero downloads, zero API calls).
 */
export function buildQueryIntelligencePlan(
  rawQuery: string,
  outline: OutlineItem[],
  pages: IndexedPage[],
  semanticScorer?: SemanticSentenceScorer
): QueryIntelligencePlan {
  const cleanedQuery = stripConversationalNoise(rawQuery);
  const bridgeTerms = expandVagueConceptBridge(rawQuery);
  const relational = parseRelationalPrompt(rawQuery);
  const facets = decomposeHardQueryFacets(cleanedQuery);
  const isVagueOrConversational =
    bridgeTerms.length > 0 ||
    VAGUE_CUE_RE.test(foldText(rawQuery)) ||
    cleanedQuery !== foldText(rawQuery.trim()).replace(/[?!]+$/g, "").replace(/\s+/g, " ").trim();

  // Only run document-adaptive vocabulary alignment on queries that look vague/conversational
  // or have multiple words, keeping simple 1-word lookups instantaneous.
  const docAlignedTerms =
    isVagueOrConversational || cleanedQuery.split(/\s+/).length >= 3
      ? alignQueryToDocumentVocabulary(cleanedQuery, bridgeTerms, outline, pages, semanticScorer)
      : [];

  return {
    cleanedQuery,
    bridgeTerms,
    docAlignedTerms,
    facets,
    relational,
    isVagueOrConversational,
  };
}
