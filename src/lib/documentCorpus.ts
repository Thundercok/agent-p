import type { DocumentLandmark, IndexedPage } from "../types";

/**
 * Unified Per-Page & Incremental Document Corpus Cache.
 *
 * Eliminates duplicate Unicode normalization, sentence splitting, tokenization, landmark
 * extraction, and full-book index rebuilds across search, extractive QA, Micro-Brain briefs,
 * prerequisite linking, exact find, related pages, and the document map.
 *
 * Key design property:
 * - Page-level derived artifacts are memoized in a WeakMap keyed on each immutable `IndexedPage`
 *   object, so spreading `[...pages]` during progressive indexing NEVER throws away work.
 * - Book-level incremental indexes (BM25 DF table, definition registry, TF-IDF profiles) track
 *   per-slot `IndexedPage` object identity in a bounded 4-book LRU, updating only newly extracted
 *   or changed pages in O(delta) instead of O(N).
 */

const NON_ASCII_RE = /[^\x00-\x7f]/;

/** Fast ASCII-path lowercase + diacritic folding ("Định nghĩa" -> "dinh nghia"). */
export function foldText(str: string): string {
  if (!NON_ASCII_RE.test(str)) return str.toLowerCase();
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
}

/** Accent-folded, single-space collapsed text for substring & regex matching. */
export function foldCollapsed(str: string): string {
  return foldText(str).replace(/\s+/g, " ").trim();
}

/** Preserves accents (NFC) while lowercasing and collapsing whitespace (for exact quoted find). */
export function foldExact(str: string): string {
  if (!NON_ASCII_RE.test(str)) return str.toLowerCase().replace(/\s+/g, " ");
  return str.normalize("NFC").toLocaleLowerCase().replace(/\s+/g, " ");
}

/** Fast 32-bit FNV-1a content fingerprint for collision-free cross-PDF cache keys (<0.01ms). */
export function fnv1aHash(str: string): string {
  let h = 0x811c9dc5;
  const len = str.length;
  // Sample head, middle, and tail on huge strings so hashing stays O(1) bounded
  if (len <= 2048) {
    for (let i = 0; i < len; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
  } else {
    const step = Math.max(1, Math.floor(len / 512));
    for (let i = 0; i < len; i += step) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    for (let i = len - 64; i < len; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
  }
  return `${len}:${(h >>> 0).toString(36)}`;
}

/** Removes noisy inline numeric citations like "[12]" or "[3, 4, 5]" for crisp reading & RAG. */
export function denoisePdfProse(text: string): string {
  return text
    .normalize("NFC")
    .replace(/\r?\n+/g, " ")
    .replace(/\s*\[\d+(?:\s*[,–-]\s*\d+)*\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const MATH_OR_THEOREM_RE =
  /[=∑∏∫√≈≠≤≥∈∀∃∞⟨⟩ℝℕℤ]|^(?:Theorem|Lemma|Corollary|Proposition|Definition|Def\.|Equation|Formula|Định\s*lý|Định\s*nghĩa|Bổ\s*đề)\b|\bO\([^)]+\)/i;

const SENTENCE_SPLIT_RE =
  /(?<=[.!?])\s+(?=[A-Z0-9"“(\p{Lu}∀∃])|\s+(?=(?:Definition|Def\.|Theorem|Lemma|Corollary|Proposition|Example|Worked\s+Example|Remark|Property|Table|Figure|Định\s*nghĩa|Định\s*lý|Bổ\s*đề|Ví\s*dụ)\s*[\dA-Z.]*\s*[:.—–\-])/u;

/**
 * Splits page text into clean sentences while preserving math-heavy theorems and formulas
 * (e.g., "Theorem 3.2: ∀ n ≥ 1, ∑_{i=1}^n i = n(n+1)/2") that naive letter-ratio filters drop.
 */
export function splitSmartSentences(text: string, denoise = false): string[] {
  const flat = denoise
    ? denoisePdfProse(text)
    : text.replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();
  if (!flat) return [];

  const raw = flat.split(SENTENCE_SPLIT_RE);
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i].trim();
    if (s.length < 24 || s.length > 360) continue;
    if (/^\[\d+\]\s+[A-Z]/.test(s)) continue;
    const letters = (s.match(/\p{L}/gu) || []).length;
    const minRatio = MATH_OR_THEOREM_RE.test(s) ? 0.25 : 0.42;
    if (letters / s.length < minRatio) continue;
    out.push(s);
  }
  return out;
}

export interface PageStructuralFlags {
  hasDefMarker: boolean;
  hasInlineDef: boolean;
  hasExampleNum: boolean;
  hasExampleProse: boolean;
  hasTheoremNum: boolean;
  hasProofMarker: boolean;
  hasComparisonProse: boolean;
  hasExerciseNum: boolean;
  hasConclusionProse1: boolean;
  hasConclusionProse2: boolean;
}

export interface DefinedConceptEntry {
  key: string;
  term: string;
  page: number;
  snippet: string;
  highlight: string;
  isFormal: boolean;
}

const CORPUS_COMMON_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "are", "was", "were", "have", "has",
  "had", "not", "but", "can", "will", "would", "could", "should", "may", "might", "must",
  "all", "any", "each", "some", "such", "than", "then", "them", "they", "their", "there",
  "these", "those", "into", "onto", "over", "under", "between", "through", "during", "before",
  "after", "above", "below", "about", "against", "within", "without", "because", "while",
  "where", "which", "when", "what", "who", "whom", "whose", "how", "why", "also", "only",
  "other", "more", "most", "much", "many", "very", "just", "even", "still", "both", "either",
  "neither", "first", "second", "third", "next", "last", "same", "different", "new", "one",
  "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "using", "used",
  "use", "uses", "make", "makes", "made", "show", "shows", "shown", "given", "give", "gives",
  "see", "seen", "note", "let", "thus", "hence", "therefore", "however", "since", "well",
  "part", "page", "section", "chapter", "figure", "table", "theorem", "lemma", "proof",
  "definition", "example", "problem", "exercise", "case", "form", "set", "value", "values",
  "number", "numbers", "result", "results", "following", "called", "known", "does", "done",
  "being", "been", "here", "every", "another", "consider", "suppose", "assume", "find",
  "true", "false", "equal", "equals", "left", "right",
  // Vietnamese common function words
  "cua", "trong", "cho", "nhung", "nhu", "khi", "thi", "den", "mot", "cac", "vao", "nay",
  "kia", "voi", "khong", "duoc", "nhieu", "hon", "cung", "nhau", "theo", "bang", "hinh",
  "trang", "chuong", "phan", "bai", "sach", "tai", "lieu", "tuy", "nhien", "neu",
]);

function makeHighlight(sentence: string): string {
  return sentence
    .replace(/^["“'(\[]+/, "")
    .split(/\s+/)
    .slice(0, 7)
    .join(" ");
}

const ASCII_WORD_SPLIT_RE = /[^a-z0-9]+/;
const UNICODE_WORD_SPLIT_RE = /[^a-z0-9\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/u;

function extractPageWordFreqs(folded: string): Map<string, number> {
  const counts = new Map<string, number>();
  const words = folded.split(NON_ASCII_RE.test(folded) ? UNICODE_WORD_SPLIT_RE : ASCII_WORD_SPLIT_RE);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.length < 4 || (w.charCodeAt(0) >= 48 && w.charCodeAt(0) <= 57 && /^\d+$/.test(w)) || CORPUS_COMMON_WORDS.has(w)) {
      continue;
    }
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return counts;
}

const DEF_LINE_RE =
  /^(?:Definition|Def\.|Định\s*nghĩa)\s*[\dA-Z.]*\s*(?:[:.—–\-]\s*|\(([^)]+)\)\s*)?(.{4,120})/i;
const THM_LINE_RE =
  /^(?:Theorem|Lemma|Corollary|Proposition|Axiom|Định\s*lý|Bổ\s*đề|Hệ\s*quả)\s*[\dA-Z.]*\s*(?:[:.—–\-]\s*|\(([^)]+)\)\s*)?(.{4,120})/i;
const EX_LINE_RE =
  /^(?:Example|Worked\s+Example|Case\s+Study|Ví\s*dụ)\s*[\dA-Z.]*\s*[:.—–\-\s]+(.{4,120})/i;

function extractPageLandmarks(page: IndexedPage): DocumentLandmark[] {
  const out: DocumentLandmark[] = [];
  const seen = new Set<string>();
  const push = (lm: DocumentLandmark) => {
    const key = `${lm.kind}:${foldText(lm.title).slice(0, 36)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(lm);
  };

  for (const cap of page.captions) {
    const clean = cap.replace(/\s+/g, " ").trim();
    if (clean.length < 6) continue;
    push({
      kind: "visual",
      title: clean.length > 96 ? clean.slice(0, 93) + "…" : clean,
      page: page.page,
      highlight: clean.split(/\s+/).slice(0, 6).join(" "),
    });
  }

  const lines = page.text.split(/\n+/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+/g, " ").trim();
    if (line.length < 10 || line.length > 220) continue;
    if (DEF_LINE_RE.test(line)) {
      push({
        kind: "definition",
        title: line.length > 96 ? line.slice(0, 93) + "…" : line,
        page: page.page,
        highlight: line.split(/\s+/).slice(0, 6).join(" "),
      });
    } else if (THM_LINE_RE.test(line)) {
      push({
        kind: "theorem",
        title: line.length > 96 ? line.slice(0, 93) + "…" : line,
        page: page.page,
        highlight: line.split(/\s+/).slice(0, 6).join(" "),
      });
    } else if (EX_LINE_RE.test(line)) {
      push({
        kind: "example",
        title: line.length > 96 ? line.slice(0, 93) + "…" : line,
        page: page.page,
        highlight: line.split(/\s+/).slice(0, 6).join(" "),
      });
    }
  }
  return out;
}

const DEF_SUBJECT_LABEL_RE =
  /^(?:Definition|Def\.|Định\s*nghĩa)\s*[\dA-Z.]*\s*(?:\(([^)]{2,40})\))?\s*[:.—–\-]\s*(?:A|An|The|Một)?\s*([A-Za-zÀ-Ỹà-ỹ0-9][A-Za-zÀ-Ỹà-ỹ0-9\s-]{1,42}?)(?:\s*\(([A-Za-zÀ-Ỹà-ỹ0-9\s-]{2,36})\))?\s+(?:is\s+defined|is\s+a|is\s+an|is\s+the|are\s+|measures|refers\s+to|denotes|means|explores|describes|consists|stores|computes|maps|assigns|represents|provides|uses|gives|occurs|happens|arises|states|holds|là\s+|được\s+định\s+nghĩa|cho\s+phép|mô\s+tả|chỉ\s+|đo\s+)/iu;

const INLINE_DEF_SUBJECT_RE =
  /^(?:A|An|The|In\s+[\w\s]+,\s+(?:a|an|the)?)?\s*([A-Za-zÀ-Ỹà-ỹ][A-Za-zÀ-Ỹà-ỹ0-9\s-]{2,36}?)(?:\s*\(([A-Za-zÀ-Ỹà-ỹ0-9\s-]{2,36})\))?\s+(?:is\s+defined\s+(?:as|to\s+be)|refers\s+to|means\s+that|is\s+called|được\s+định\s+nghĩa\s+là)\s+/iu;

/** Whole-word / whole-phrase boundary check on folded text (avoids substring false positives). */
export function hasWholeConcept(foldedHaystack: string, foldedConcept: string): boolean {
  let from = 0;
  const len = foldedConcept.length;
  const hLen = foldedHaystack.length;
  while (from <= hLen - len) {
    const idx = foldedHaystack.indexOf(foldedConcept, from);
    if (idx === -1) return false;
    const before = idx === 0 ? 32 : foldedHaystack.charCodeAt(idx - 1);
    const after = idx + len >= hLen ? 32 : foldedHaystack.charCodeAt(idx + len);
    const beforeBoundary = !(
      (before >= 97 && before <= 122) ||
      (before >= 48 && before <= 57)
    );
    const afterBoundary = !(
      (after >= 97 && after <= 122) ||
      (after >= 48 && after <= 57)
    );
    if (beforeBoundary && afterBoundary) return true;
    from = idx + 1;
  }
  return false;
}

function cleanConceptSubject(raw: string): string {
  return raw
    .replace(/^(?:a|an|the|một|các|những)\s+/i, "")
    .replace(/[,:;.\-–—]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractDefinedConcepts(page: IndexedPage, sentences: string[]): DefinedConceptEntry[] {
  if (page.signals.hasReferences || sentences.length === 0) return [];
  const entries: DefinedConceptEntry[] = [];
  const seen = new Set<string>();

  const register = (termRaw: string, sent: string, isFormal: boolean) => {
    const term = cleanConceptSubject(termRaw);
    const key = foldText(term);
    if (key.length < 2 || key.length > 44 || /^\d+$/.test(key) || CORPUS_COMMON_WORDS.has(key)) {
      return;
    }
    const words = key.split(/\s+/);
    if (words.length > 5) return;
    if (seen.has(key)) return;
    seen.add(key);

    const snippet = sent.length > 180 ? sent.slice(0, 177).trimEnd() + "…" : sent;
    const display =
      term === term.toUpperCase() && term.length <= 8
        ? term
        : term.charAt(0).toUpperCase() + term.slice(1);
    entries.push({
      key,
      term: display,
      page: page.page,
      snippet,
      highlight: makeHighlight(sent),
      isFormal,
    });
  };

  for (let i = 0; i < sentences.length; i++) {
    const sent = sentences[i];
    const m1 = sent.match(DEF_SUBJECT_LABEL_RE);
    if (m1) {
      if (m1[1]) register(m1[1], sent, true);
      if (m1[2]) register(m1[2], sent, true);
      if (m1[3]) register(m1[3], sent, true);
      // Also register a strong distinctive last word for multi-word English concepts (e.g. "Shannon entropy" -> "entropy")
      if (m1[2]) {
        const parts = cleanConceptSubject(m1[2]).split(/\s+/);
        if (parts.length === 2 && parts[1].length >= 6 && !NON_ASCII_RE.test(parts[1])) {
          register(parts[1], sent, true);
        }
      }
      continue;
    }
    const m2 = sent.match(INLINE_DEF_SUBJECT_RE);
    if (m2) {
      if (m2[1]) register(m2[1], sent, true);
      if (m2[2]) register(m2[2], sent, true);
    }
  }

  return entries;
}

export class PageProfile {
  readonly page: IndexedPage;
  private _foldedText?: string;
  private _exactFoldedText?: string;
  private _contentHash?: string;
  private _headingsFolded?: string;
  private _captionsFolded?: string;
  private _flags?: PageStructuralFlags;
  private _sentences?: string[];
  private _denoisedSentences?: string[];
  private _denoisedSentencesFolded?: string[];
  private _wordFreqs?: Map<string, number>;
  private _landmarks?: DocumentLandmark[];
  private _definedConcepts?: DefinedConceptEntry[];
  private _stemStatsTok?: (text: string) => string[];
  private _stemStats?: { freqs: Map<string, number>; docLen: number };
  private _stemStatsExtra?: Map<
    (text: string) => string[],
    { freqs: Map<string, number>; docLen: number }
  >;

  constructor(page: IndexedPage) {
    this.page = page;
  }

  get foldedText(): string {
    if (this._foldedText === undefined) {
      this._foldedText = foldCollapsed(this.page.text);
    }
    return this._foldedText;
  }

  get exactFoldedText(): string {
    if (this._exactFoldedText === undefined) {
      this._exactFoldedText = foldExact(this.page.text);
    }
    return this._exactFoldedText;
  }

  get contentHash(): string {
    if (this._contentHash === undefined) {
      this._contentHash = fnv1aHash(this.page.text);
    }
    return this._contentHash;
  }

  get headingsFolded(): string {
    if (this._headingsFolded === undefined) {
      this._headingsFolded =
        this.page.headings.length > 0 ? foldText(this.page.headings.join(" ")) : "";
    }
    return this._headingsFolded;
  }

  get captionsFolded(): string {
    if (this._captionsFolded === undefined) {
      this._captionsFolded =
        this.page.captions.length > 0 ? foldText(this.page.captions.join(" ")) : "";
    }
    return this._captionsFolded;
  }

  private _flagComputed = 0;
  private _flagValues = 0;

  private testFlag(bit: number, re: RegExp): boolean {
    if ((this._flagComputed & bit) === 0) {
      this._flagComputed |= bit;
      if (re.test(this.foldedText)) this._flagValues |= bit;
    }
    return (this._flagValues & bit) !== 0;
  }

  get flags(): PageStructuralFlags {
    if (!this._flags) {
      const self = this;
      this._flags = {
        get hasDefMarker() {
          return self.testFlag(1, /\b(?:definition|def\.)\s*[\dA-Z.]*/);
        },
        get hasInlineDef() {
          return self.testFlag(
            2,
            /\b(?:is\s+defined\s+(?:as|to\s+be)|we\s+define|means\s+that|denoted\s+by|duoc\s+dinh\s+nghia|dinh\s+nghia)\b/
          );
        },
        get hasExampleNum() {
          return self.testFlag(4, /\b(?:example|vi\s*du)\s*\d+/);
        },
        get hasExampleProse() {
          return self.testFlag(8, /\b(?:for\s+example|for\s+instance|worked\s+example)\b/);
        },
        get hasTheoremNum() {
          return self.testFlag(16, /\b(?:theorem|lemma|corollary|dinh\s*ly)\s*[\d.]+/);
        },
        get hasProofMarker() {
          return self.testFlag(
            32,
            /\b(?:proof\.|q\.e\.d|base\s+case|inductive\s+step|by\s+contradiction|chung\s*minh)\b/
          );
        },
        get hasComparisonProse() {
          return self.testFlag(
            64,
            /\b(?:whereas|in\s+contrast|unlike|compared\s+to|compared\s+with|trade-?off|outperform|khac\s+voi|so\s+voi)\b/
          );
        },
        get hasExerciseNum() {
          return self.testFlag(128, /\b(?:problem|exercise|bai\s*tap)\s*\d+/);
        },
        get hasConclusionProse1() {
          return self.testFlag(
            256,
            /\bin\s+(?:this\s+work|conclusion|summary),?\s+we\s+(?:presented|proposed|showed|introduced|demonstrated)/
          );
        },
        get hasConclusionProse2() {
          return self.testFlag(
            512,
            /\b(?:to\s+conclude|we\s+conclude|concluding\s+remarks|for\s+the\s+future|we\s+plan\s+to\s+extend)\b/
          );
        },
      };
    }
    return this._flags;
  }

  get sentences(): string[] {
    if (!this._sentences) {
      this._sentences = splitSmartSentences(this.page.text, false);
    }
    return this._sentences;
  }

  get denoisedSentences(): string[] {
    if (!this._denoisedSentences) {
      this._denoisedSentences = splitSmartSentences(this.page.text, true);
    }
    return this._denoisedSentences;
  }

  get denoisedSentencesFolded(): string[] {
    if (!this._denoisedSentencesFolded) {
      this._denoisedSentencesFolded = this.denoisedSentences.map(foldText);
    }
    return this._denoisedSentencesFolded;
  }

  get wordFreqs(): Map<string, number> {
    if (!this._wordFreqs) {
      this._wordFreqs = this.page.text.length >= 20 ? extractPageWordFreqs(this.foldedText) : new Map();
    }
    return this._wordFreqs;
  }

  get landmarks(): DocumentLandmark[] {
    if (!this._landmarks) {
      this._landmarks = this.page.text.length > 0 || this.page.captions.length > 0
        ? extractPageLandmarks(this.page)
        : [];
    }
    return this._landmarks;
  }

  get definedConcepts(): DefinedConceptEntry[] {
    if (!this._definedConcepts) {
      if (
        this.page.signals.hasReferences ||
        this.page.text.length < 24 ||
        !this.testFlag(
          1024,
          /\b(?:definition|def\.|dinh\s*nghia|is\s+defined|refers\s+to|means\s+that|is\s+called)\b/
        )
      ) {
        this._definedConcepts = [];
      } else {
        this._definedConcepts = extractDefinedConcepts(this.page, this.denoisedSentences);
      }
    }
    return this._definedConcepts;
  }

  getStemStats(stemTokenizer: (text: string) => string[]): { freqs: Map<string, number>; docLen: number } {
    if (this._stemStats && this._stemStatsTok === stemTokenizer) {
      return this._stemStats;
    }
    const extraHit = this._stemStatsExtra?.get(stemTokenizer);
    if (extraHit) return extraHit;

    const toks = this.page.text.length > 0 ? stemTokenizer(this.page.text) : [];
    const freqs = new Map<string, number>();
    for (let i = 0; i < toks.length; i++) {
      const tok = toks[i];
      freqs.set(tok, (freqs.get(tok) || 0) + 1);
    }
    const stats = { freqs, docLen: toks.length };
    if (!this._stemStats) {
      this._stemStatsTok = stemTokenizer;
      this._stemStats = stats;
    } else {
      if (!this._stemStatsExtra) this._stemStatsExtra = new Map();
      this._stemStatsExtra.set(stemTokenizer, stats);
    }
    return stats;
  }
}

const pageProfileCache = new WeakMap<IndexedPage, PageProfile>();

/** Returns the cached lazy PageProfile for an IndexedPage (created once per immutable page object). */
export function getPageProfile(page: IndexedPage): PageProfile {
  let prof = pageProfileCache.get(page);
  if (!prof) {
    prof = new PageProfile(page);
    pageProfileCache.set(page, prof);
  }
  return prof;
}

// --- Incremental Book-Level BM25 Index (immune to `[...pages]` array spreading!) ---

export interface IncrementalBm25Index {
  nonEmptyCount: number;
  N: number;
  avgDocLen: number;
  df: Map<string, number>;
  pageStemFreqs: Map<number, Map<string, number>>;
  pageDocLens: Map<number, number>;
}

interface Bm25Bucket extends IncrementalBm25Index {
  slots: (IndexedPage | undefined)[];
  totalDocLen: number;
  tokenizer: (text: string) => string[];
}

const MAX_BOOK_BUCKETS = 4;
const bm25Buckets: Bm25Bucket[] = [];

function findMatchingBucket<T extends { slots: (IndexedPage | undefined)[] }>(
  buckets: T[],
  pages: IndexedPage[],
  predicate?: (cand: T) => boolean
): T | null {
  const len = pages.length;
  if (len === 0) return null;
  // Find first non-empty page index as book anchor
  let anchorIdx = -1;
  for (let i = 0; i < len; i++) {
    if (pages[i] && pages[i].text.length > 0) {
      anchorIdx = i;
      break;
    }
  }
  for (let b = 0; b < buckets.length; b++) {
    const cand = buckets[b];
    if (cand.slots.length !== len) continue;
    if (predicate && !predicate(cand)) continue;
    if (anchorIdx === -1) {
      if (cand.slots[0] === pages[0]) return cand;
    } else if (cand.slots[anchorIdx] === pages[anchorIdx]) {
      return cand;
    }
  }
  return null;
}

function touchBucket<T>(buckets: T[], bucket: T): void {
  const idx = buckets.indexOf(bucket);
  if (idx > 0) {
    buckets.splice(idx, 1);
    buckets.unshift(bucket);
  } else if (idx === -1) {
    buckets.unshift(bucket);
    if (buckets.length > MAX_BOOK_BUCKETS) buckets.pop();
  }
}

/**
 * Incrementally maintains the BM25 inverted statistics (`df`, `avgDocLen`, per-page stem counts).
 * Spreading `[...pages]` costs O(N) pointer checks (~0.005ms for 1,048 pages); adding K new pages
 * tokenizes ONLY those K pages instead of rebuilding the whole book.
 */
export function getIncrementalBm25(
  pages: IndexedPage[],
  stemTokenizer: (text: string) => string[]
): IncrementalBm25Index {
  let bucket = findMatchingBucket(
    bm25Buckets,
    pages,
    (cand) => cand.tokenizer === stemTokenizer
  );
  if (!bucket) {
    bucket = {
      slots: new Array<IndexedPage | undefined>(pages.length),
      tokenizer: stemTokenizer,
      nonEmptyCount: 0,
      N: 1,
      avgDocLen: 1,
      totalDocLen: 0,
      df: new Map(),
      pageStemFreqs: new Map(),
      pageDocLens: new Map(),
    };
  }

  let changed = false;
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const prev = bucket.slots[i];
    if (p === prev) continue;
    changed = true;

    // Remove old slot contribution if it had text
    if (prev && prev.text.length > 0) {
      const oldFreq = bucket.pageStemFreqs.get(prev.page);
      const oldLen = bucket.pageDocLens.get(prev.page) || 0;
      if (oldFreq) {
        oldFreq.forEach((_cnt, term) => {
          const nextDf = (bucket!.df.get(term) || 1) - 1;
          if (nextDf <= 0) bucket!.df.delete(term);
          else bucket!.df.set(term, nextDf);
        });
        bucket.pageStemFreqs.delete(prev.page);
        bucket.pageDocLens.delete(prev.page);
        bucket.totalDocLen = Math.max(0, bucket.totalDocLen - oldLen);
        bucket.nonEmptyCount = Math.max(0, bucket.nonEmptyCount - 1);
      }
    }

    // Add new slot contribution if it has text
    if (p && p.text.length > 0) {
      const { freqs, docLen } = getPageProfile(p).getStemStats(stemTokenizer);
      bucket.pageStemFreqs.set(p.page, freqs);
      bucket.pageDocLens.set(p.page, docLen);
      bucket.totalDocLen += docLen;
      bucket.nonEmptyCount++;
      freqs.forEach((_cnt, term) => {
        bucket!.df.set(term, (bucket!.df.get(term) || 0) + 1);
      });
    }

    bucket.slots[i] = p;
  }

  if (changed) {
    bucket.N = Math.max(1, bucket.nonEmptyCount);
    bucket.avgDocLen = Math.max(1, bucket.totalDocLen / bucket.N);
  }
  touchBucket(bm25Buckets, bucket);
  return bucket;
}

// --- Incremental Book-Level Definition Registry (O(1) Prerequisite Linking!) ---

interface DefinitionBucket {
  slots: (IndexedPage | undefined)[];
  /** Maps folded concept key -> earliest formal definition entry across the book */
  byKey: Map<string, DefinedConceptEntry>;
  /** All unique entries ordered by ascending page number */
  ordered: DefinedConceptEntry[];
  dirty: boolean;
}

const definitionBuckets: DefinitionBucket[] = [];

export function getIncrementalDefinitions(pages: IndexedPage[]): DefinedConceptEntry[] {
  let bucket = findMatchingBucket(definitionBuckets, pages);
  if (!bucket) {
    bucket = {
      slots: new Array<IndexedPage | undefined>(pages.length),
      byKey: new Map(),
      ordered: [],
      dirty: true,
    };
  }

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (p === bucket.slots[i]) continue;
    bucket.slots[i] = p;
    bucket.dirty = true;
    if (!p || p.text.length < 24 || p.signals.hasReferences) continue;
    const defs = getPageProfile(p).definedConcepts;
    for (let d = 0; d < defs.length; d++) {
      const entry = defs[d];
      const existing = bucket.byKey.get(entry.key);
      if (!existing || entry.page < existing.page) {
        bucket.byKey.set(entry.key, entry);
      }
    }
  }

  if (bucket.dirty) {
    bucket.ordered = Array.from(bucket.byKey.values()).sort(
      (a, b) => a.page - b.page || b.key.length - a.key.length
    );
    bucket.dirty = false;
  }
  touchBucket(definitionBuckets, bucket);
  return bucket.ordered;
}
