import type { IndexedPage, MatchRole, OutlineItem } from "../types";
import { tk } from "./i18n";

export type DocumentZoneKind =
  | "front_matter"
  | "toc"
  | "body"
  | "worked_examples"
  | "exercises"
  | "answers"
  | "appendix"
  | "glossary"
  | "references"
  | "index";

export type ZoneOrdering = "numeric_section" | "alpha_section" | "alphabetical" | "none";

export interface DocumentZone {
  kind: DocumentZoneKind;
  startPage: number;
  endPage: number;
  ordering: ZoneOrdering;
  labelPrefix: string;
  confidence: number;
  title?: string;
}

export interface DocumentZoneGraph {
  totalPages: number;
  zones: DocumentZone[];
  zoneAtPage: (page: number) => DocumentZone | null;
  zonesOfKind: (...kinds: DocumentZoneKind[]) => DocumentZone[];
}

export type MonotonicLocator =
  | {
      kind: "section";
      major: number;
      minor: number | null;
      raw: string;
      problemNum?: string;
    }
  | {
      kind: "appendix";
      letter: string;
      minor: number | null;
      raw: string;
    }
  | {
      kind: "alpha";
      term: string;
      raw: string;
    };

export interface SectionTuple {
  major: number;
  minor: number | null;
  raw: string;
  isHeading: boolean;
}

export interface AppendixTuple {
  letter: string;
  minor: number | null;
  raw: string;
  isHeading: boolean;
}

export interface PageFingerprint {
  page: number;
  inferredKind: DocumentZoneKind;
  kindScores: Partial<Record<DocumentZoneKind, number>>;
  numberedItemDensity: number;
  avgLineLength: number;
  sectionTuples: SectionTuple[];
  appendixTuples: AppendixTuple[];
  alphaHeadwords: string[];
}

export interface QueryZoneIntent {
  zoneWeights: Partial<Record<DocumentZoneKind, number>>;
  primaryKinds: DocumentZoneKind[];
  locators: MonotonicLocator[];
  problemNum?: string;
  hasStrongZoneIntent: boolean;
}

export interface ZoneProbeResult {
  zone: DocumentZone;
  hitPage: number | null;
  probedPages: number[];
  extractedPages: number[];
  converged: boolean;
}

const FINGERPRINT_CACHE = new WeakMap<IndexedPage, PageFingerprint>();

function foldText(input: string): string {
  return input
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[–—]/g, "-");
}

// ─── Outline & Page-Label Zone Classifiers ────────────────────────────────────

const TOC_TITLE_RE = /^\s*(?:table\s+of\s+contents|contents|brief\s+contents|muc\s*luc)\b/i;
const FRONT_TITLE_RE =
  /^\s*(?:preface|foreword|acknowledg(?:e)?ments?|about\s+the\s+authors?|to\s+the\s+(?:student|instructor)|notation|loi\s*noi\s*dau|loi\s*mo\s*dau)\b/i;
const ANSWERS_TITLE_RE =
  /\b(?:answer\s+key|answers?\s+to\s+(?:odd|even|selected|chapter|review|exercises|problems|tests?)|selected\s+answers?|solutions?\s+(?:manual|to\s+(?:odd|even|selected|exercises|problems))|dap\s*an|loi\s*giai(?:\s+bai\s*tap)?)\b/i;
const APPENDIX_TITLE_RE =
  /^\s*(?:appendix(?:\s+[a-z0-9]+)?|appendices|phu\s*luc(?:\s+[a-z0-9]+)?)\b/i;
const GLOSSARY_TITLE_RE =
  /^\s*(?:glossary|terminology|list\s+of\s+symbols|key\s+terms|bang\s*thuat\s*ngu|thuat\s*ngu)\b/i;
const REFERENCES_TITLE_RE =
  /^\s*(?:references|bibliography|works\s+cited|further\s+reading|tai\s*lieu\s*tham\s*khao)\b/i;
const INDEX_TITLE_RE =
  /^\s*(?:index|subject\s+index|author\s+index|index\s+of\s+\w+|chi\s*muc|bang\s*tra\s*cuu)\b/i;
const EXERCISES_TITLE_RE =
  /\b(?:review\s+exercises|chapter\s+test|exercises?|problem\s+set|problems|bai\s*tap)\b/i;

const ROMAN_LABEL_RE = /^[ivxlcdm]+$/i;
const PREFIXED_LABEL_RE = /^([A-Za-z]{1,3})[- ]?(\d+)$/;

export function classifyTitleToZoneKind(title: string): DocumentZoneKind {
  const f = foldText(title).trim();
  if (!f) return "body";
  if (ANSWERS_TITLE_RE.test(f)) return "answers";
  if (INDEX_TITLE_RE.test(f)) return "index";
  if (GLOSSARY_TITLE_RE.test(f)) return "glossary";
  if (REFERENCES_TITLE_RE.test(f)) return "references";
  if (APPENDIX_TITLE_RE.test(f)) return "appendix";
  if (TOC_TITLE_RE.test(f)) return "toc";
  if (FRONT_TITLE_RE.test(f)) return "front_matter";
  if (EXERCISES_TITLE_RE.test(f)) return "exercises";
  return "body";
}

function defaultOrderingForZone(kind: DocumentZoneKind): ZoneOrdering {
  switch (kind) {
    case "body":
    case "answers":
    case "exercises":
    case "worked_examples":
      return "numeric_section";
    case "appendix":
      return "alpha_section";
    case "glossary":
    case "index":
      return "alphabetical";
    default:
      return "none";
  }
}

interface LabelRegime {
  prefix: string;
  isRoman: boolean;
  isNumeric: boolean;
  startPage: number;
  endPage: number;
}

function detectLabelRegimes(pageLabels: string[] | undefined, totalPages: number): LabelRegime[] {
  if (!pageLabels || pageLabels.length === 0 || totalPages <= 0) return [];
  const limit = Math.min(pageLabels.length, totalPages);
  const regimes: LabelRegime[] = [];

  for (let i = 0; i < limit; i++) {
    const raw = (pageLabels[i] || "").trim();
    const page = i + 1;
    let prefix = "";
    let isRoman = false;
    let isNumeric = false;

    if (ROMAN_LABEL_RE.test(raw)) {
      prefix = "roman";
      isRoman = true;
    } else {
      const m = raw.match(PREFIXED_LABEL_RE);
      if (m) {
        prefix = m[1].toUpperCase();
      } else if (/^\d+$/.test(raw)) {
        prefix = "";
        isNumeric = true;
      } else {
        prefix = "other";
      }
    }

    const last = regimes[regimes.length - 1];
    if (
      last &&
      last.prefix === prefix &&
      last.isRoman === isRoman &&
      last.isNumeric === isNumeric &&
      last.endPage === page - 1
    ) {
      last.endPage = page;
    } else {
      regimes.push({ prefix, isRoman, isNumeric, startPage: page, endPage: page });
    }
  }
  return regimes;
}

function inferZoneFromLabelPrefix(
  prefix: string,
  regime: LabelRegime,
  totalPages: number,
  indexedPages?: IndexedPage[]
): DocumentZoneKind {
  if (regime.isRoman && regime.startPage <= Math.max(25, Math.floor(totalPages * 0.15))) {
    return "front_matter";
  }
  if (regime.isNumeric) return "body";

  // Check any already-indexed pages inside this label regime before relying on prefix heuristics
  if (indexedPages && indexedPages.length > 0) {
    const votes = new Map<DocumentZoneKind, number>();
    const step = Math.max(1, Math.floor((regime.endPage - regime.startPage + 1) / 8));
    for (let p = regime.startPage; p <= regime.endPage; p += step) {
      const pageObj = indexedPages[p - 1];
      if (!pageObj || !pageObj.text.trim()) continue;
      const fp = fingerprintPage(pageObj);
      if (fp.inferredKind !== "body") {
        votes.set(fp.inferredKind, (votes.get(fp.inferredKind) || 0) + 1);
      }
    }
    let bestKind: DocumentZoneKind | null = null;
    let bestCount = 0;
    votes.forEach((count, kind) => {
      if (count > bestCount) {
        bestCount = count;
        bestKind = kind;
      }
    });
    if (bestKind) return bestKind;
  }

  const inBackHalf = regime.startPage >= Math.max(8, Math.floor(totalPages * 0.5));
  if (!inBackHalf) return "body";

  if (prefix === "G" || prefix === "GL") return "glossary";
  if (prefix === "I" || prefix === "IN" || prefix === "IX") return "index";
  if (prefix === "R" || prefix === "REF") return "references";
  if (prefix === "A" || prefix === "SA" || prefix === "AK" || prefix === "ANS") {
    return "answers";
  }
  if (/^[B-Z]$/.test(prefix) || prefix === "APP") return "appendix";
  return "appendix";
}

function dominantPrefixInSpan(
  pageLabels: string[] | undefined,
  startPage: number,
  endPage: number
): string {
  if (!pageLabels || pageLabels.length === 0) return "";
  const counts = new Map<string, number>();
  const hi = Math.min(endPage, pageLabels.length);
  const step = Math.max(1, Math.floor((hi - startPage + 1) / 12));
  for (let p = startPage; p <= hi; p += step) {
    const raw = (pageLabels[p - 1] || "").trim();
    const m = raw.match(PREFIXED_LABEL_RE);
    const key = m ? m[1].toUpperCase() : ROMAN_LABEL_RE.test(raw) ? "roman" : "";
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  let best = "";
  let bestC = 0;
  counts.forEach((c, k) => {
    if (c > bestC) {
      bestC = c;
      best = k;
    }
  });
  return best;
}

/**
 * Builds a universal DocumentZoneGraph for ANY PDF from its outline, printed page labels,
 * and (optionally) already-extracted pages. Runs in <1ms and needs zero AI models.
 */
export function buildDocumentZoneGraph(
  outline: OutlineItem[],
  pageLabels: string[] | undefined,
  totalPages: number,
  indexedPages?: IndexedPage[]
): DocumentZoneGraph {
  const safeTotal = Math.max(0, totalPages);
  if (safeTotal === 0) {
    return {
      totalPages: 0,
      zones: [],
      zoneAtPage: () => null,
      zonesOfKind: () => [],
    };
  }

  const rawZones: DocumentZone[] = [];

  // 1. Partition via outline boundaries (prefer top-level items, plus any explicit back-matter items)
  if (outline.length > 0) {
    const minLevel = outline.reduce((m, o) => Math.min(m, o.level), Infinity);
    const boundaryItems = outline
      .filter((item) => {
        if (item.page < 1 || item.page > safeTotal) return false;
        if (item.level <= minLevel) return true;
        const k = classifyTitleToZoneKind(item.title);
        return (
          k === "answers" ||
          k === "appendix" ||
          k === "glossary" ||
          k === "references" ||
          k === "index"
        );
      })
      .sort((a, b) => a.page - b.page || a.level - b.level);

    // Deduplicate same-page entries keeping the most specific non-body kind
    const deduped: Array<{ page: number; kind: DocumentZoneKind; title: string }> = [];
    for (const item of boundaryItems) {
      const kind = classifyTitleToZoneKind(item.title);
      const prev = deduped[deduped.length - 1];
      if (prev && prev.page === item.page) {
        if (prev.kind === "body" && kind !== "body") {
          prev.kind = kind;
          prev.title = item.title;
        }
      } else {
        deduped.push({ page: item.page, kind, title: item.title });
      }
    }

    if (deduped.length > 0 && deduped[0].page > 1) {
      rawZones.push({
        kind: "front_matter",
        startPage: 1,
        endPage: deduped[0].page - 1,
        ordering: "none",
        labelPrefix: dominantPrefixInSpan(pageLabels, 1, deduped[0].page - 1),
        confidence: 0.6,
      });
    }

    for (let i = 0; i < deduped.length; i++) {
      const cur = deduped[i];
      const nextStart = i + 1 < deduped.length ? deduped[i + 1].page : safeTotal + 1;
      const endPage = Math.max(cur.page, Math.min(safeTotal, nextStart - 1));
      const prev = rawZones[rawZones.length - 1];
      // Merge consecutive body chapters (or consecutive appendices) into one searchable monotonic span
      if (
        prev &&
        prev.kind === cur.kind &&
        (cur.kind === "body" || cur.kind === "appendix" || cur.kind === "front_matter") &&
        prev.endPage + 1 >= cur.page
      ) {
        prev.endPage = Math.max(prev.endPage, endPage);
      } else {
        rawZones.push({
          kind: cur.kind,
          startPage: cur.page,
          endPage,
          ordering: defaultOrderingForZone(cur.kind),
          labelPrefix: dominantPrefixInSpan(pageLabels, cur.page, endPage),
          confidence: cur.kind === "body" ? 0.85 : 0.95,
          title: cur.title,
        });
      }
    }
  }

  // 2. Supplement or build from Page-Label regimes when outline is missing or coarse
  const regimes = detectLabelRegimes(pageLabels, safeTotal);
  if (rawZones.length === 0) {
    if (regimes.length > 0) {
      for (const reg of regimes) {
        const kind = inferZoneFromLabelPrefix(reg.prefix, reg, safeTotal, indexedPages);
        const prev = rawZones[rawZones.length - 1];
        if (prev && prev.kind === kind && prev.endPage + 1 === reg.startPage) {
          prev.endPage = reg.endPage;
        } else {
          rawZones.push({
            kind,
            startPage: reg.startPage,
            endPage: reg.endPage,
            ordering: defaultOrderingForZone(kind),
            labelPrefix: reg.prefix,
            confidence: reg.prefix ? 0.78 : 0.7,
          });
        }
      }
    } else {
      rawZones.push({
        kind: "body",
        startPage: 1,
        endPage: safeTotal,
        ordering: "numeric_section",
        labelPrefix: "",
        confidence: 0.5,
      });
    }
  } else if (regimes.length > 0) {
    // If an outline ended with a huge body span but pageLabels switch to a distinct prefixed back-matter
    // regime (e.g. A1..A187 or B1..B30) not listed in the outline, split that tail out cleanly.
    const lastZone = rawZones[rawZones.length - 1];
    for (const reg of regimes) {
      if (!reg.prefix || reg.isRoman || reg.isNumeric) continue;
      if (reg.endPage - reg.startPage + 1 < 3) continue;
      const coveredBySpecial = rawZones.some(
        (z) => z.kind !== "body" && z.startPage <= reg.endPage && z.endPage >= reg.startPage
      );
      if (!coveredBySpecial && lastZone.kind === "body" && reg.startPage > lastZone.startPage) {
        const inferred = inferZoneFromLabelPrefix(reg.prefix, reg, safeTotal, indexedPages);
        if (inferred !== "body") {
          lastZone.endPage = Math.min(lastZone.endPage, reg.startPage - 1);
          rawZones.push({
            kind: inferred,
            startPage: reg.startPage,
            endPage: reg.endPage,
            ordering: defaultOrderingForZone(inferred),
            labelPrefix: reg.prefix,
            confidence: 0.8,
          });
        }
      }
    }
  }

  // 3. Refine from already-indexed pages when outline has no back-matter zones at all
  if (indexedPages && indexedPages.length > 0) {
    const hasSpecialBackZone = rawZones.some(
      (z) =>
        z.kind === "answers" ||
        z.kind === "appendix" ||
        z.kind === "glossary" ||
        z.kind === "index" ||
        z.kind === "references"
    );
    if (!hasSpecialBackZone) {
      let runKind: DocumentZoneKind | null = null;
      let runStart = -1;
      let runEnd = -1;
      const discovered: DocumentZone[] = [];

      const flushRun = () => {
        if (runKind && runStart > 0 && runEnd >= runStart) {
          discovered.push({
            kind: runKind,
            startPage: runStart,
            endPage: runEnd,
            ordering: defaultOrderingForZone(runKind),
            labelPrefix: dominantPrefixInSpan(pageLabels, runStart, runEnd),
            confidence: 0.72,
          });
        }
        runKind = null;
        runStart = -1;
        runEnd = -1;
      };

      const scanStart = Math.max(1, Math.floor(safeTotal * 0.45));
      for (let p = scanStart; p <= safeTotal; p++) {
        const pageObj = indexedPages[p - 1];
        if (!pageObj || !pageObj.text.trim()) continue;
        const fp = fingerprintPage(pageObj);
        const k = fp.inferredKind;
        const isBackKind =
          k === "answers" ||
          k === "appendix" ||
          k === "glossary" ||
          k === "references" ||
          k === "index";
        if (isBackKind && (fp.kindScores[k] || 0) >= 0.55) {
          if (runKind === k && p - runEnd <= 4) {
            runEnd = p;
          } else {
            flushRun();
            runKind = k;
            runStart = p;
            runEnd = p;
          }
        } else if (runKind && p - runEnd > 4) {
          flushRun();
        }
      }
      flushRun();

      for (const dz of discovered) {
        // Carve discovered back-matter zone out of overlapping body zone
        const updated: DocumentZone[] = [];
        for (const z of rawZones) {
          if (z.kind !== "body" || z.endPage < dz.startPage || z.startPage > dz.endPage) {
            updated.push(z);
            continue;
          }
          if (z.startPage < dz.startPage) {
            updated.push({ ...z, endPage: dz.startPage - 1 });
          }
          if (z.endPage > dz.endPage) {
            updated.push({ ...z, startPage: dz.endPage + 1 });
          }
        }
        updated.push(dz);
        rawZones.splice(0, rawZones.length, ...updated);
      }
    }
  }

  rawZones.sort((a, b) => a.startPage - b.startPage || a.endPage - b.endPage);

  return {
    totalPages: safeTotal,
    zones: rawZones,
    zoneAtPage(page: number): DocumentZone | null {
      // Binary search over sorted zones
      let lo = 0;
      let hi = rawZones.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const z = rawZones[mid];
        if (page < z.startPage) hi = mid - 1;
        else if (page > z.endPage) lo = mid + 1;
        else return z;
      }
      return null;
    },
    zonesOfKind(...kinds: DocumentZoneKind[]): DocumentZone[] {
      const set = new Set(kinds);
      return rawZones.filter((z) => set.has(z.kind));
    },
  };
}

// ─── Lazy Page Structural Fingerprinting ──────────────────────────────────────

const ANSWER_HEADER_RE =
  /answer\s+key|answers?\s+to\s+(?:odd|even|selected|chapter|review|exercises|tests?)|selected\s+answers?|\b\d+\s+answers?\b|\banswers?\s+\d+\b|solutions?\s+to\s+(?:odd|even|selected|exercises)|dap\s*an|loi\s*giai/i;
const DENSE_ODD_ANSWERS_RE = /(?:^|\n|\s)1\.\s+[\s\S]{1,180}?\b3\.\s+[\s\S]{1,180}?\b5\.\s+/;
const EXERCISE_BOILERPLATE_RE =
  /\bin\s+exercises?\s+\d+\s*[–\-—]\s*\d+|\bvocabulary\s+and\s+concept\s+check\b|\bexercises?\s*\n|\bproblem\s+set\b|\bbai\s*tap\b/i;
const WORKED_EXAMPLE_RE = /\b(?:example|vi\s*du)\s*\d+\b/i;
const WORKED_SOLUTION_RE = /\b(?:solution|loi\s*giai)\b/i;
const INDEX_LINE_RE = /^[A-Za-zÀ-ỹ][^,\n]{1,48},\s*(?:[A-Z]?\d+)(?:\s*[-–]\s*[A-Z]?\d+)?(?:\s*,\s*[A-Z]?\d+)*/;
const GLOSSARY_LINE_RE = /^[A-ZÀ-Ỹ][A-Za-zÀ-ỹ0-9\s\-/()]{1,42}(?:\s*[:—–]\s+|\s+-\s+)[A-Za-zÀ-ỹ]/;
const TOC_DOT_LEADER_RE = /\.{4,}\s*[A-Za-z]?\d+/;
const REF_ENTRY_RE = /(?:^\[\d+\]\s+|\b(?:19|20)\d{2}[a-z]?\b.*(?:\bpp?\.\s*\d+|doi:|arxiv|proceedings|journal))/i;

const EXPLICIT_SECTION_RE =
  /(?:^|\n|\s)(?:section|sec\.?|exercises?|exercise\s+set|problems?|muc|phan|bai\s*tap)\s+(\d{1,2})\.(\d{1,2})(?![.\d])/gi;
const BARE_SECTION_LINE_RE =
  /(?:^|\n)\s*(\d{1,2})\.(\d{1,2})(?![.\d])(?=\s*(?:\(|[:\-—–]|\s+[A-Za-zÀ-ỹ]|(?:\n|\s+)1\.))/gm;
const CHAPTER_HEADER_RE =
  /(?:^|\n)\s*(?:chapter|chap\.?|ch\.?|chuong)\s+(\d{1,2})(?![.\d])/gi;

const APPENDIX_TUPLE_RE =
  /(?:^|\n|\s)(?:appendix|phu\s*luc)\s+([A-Z])(?:\.(\d{1,2}))?(?![.\dA-Za-z])/gi;
const APPENDIX_SEC_LINE_RE =
  /(?:^|\n)\s*([A-Z])\.(\d{1,2})(?![.\d])(?=\s+[A-Za-zÀ-ỹ])/gm;

function parseSectionTuples(page: IndexedPage): SectionTuple[] {
  const seen = new Set<string>();
  const out: SectionTuple[] = [];
  const push = (major: number, minor: number | null, raw: string, isHeading: boolean) => {
    if (major < 1 || major > 40) return;
    if (minor !== null && (minor < 0 || minor > 40)) return;
    const key = `${major}.${minor ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ major, minor, raw, isHeading });
  };

  for (const h of page.headings) {
    const clean = h.trim();
    const mSec = clean.match(
      /^(?:section|sec\.?|exercises?|muc|phan|bai\s*tap)?\s*(\d{1,2})\.(\d{1,2})(?![.\d])/i
    );
    if (mSec) {
      push(parseInt(mSec[1], 10), parseInt(mSec[2], 10), clean.slice(0, 48), true);
      continue;
    }
    const mCh = clean.match(/^(?:chapter|chap\.?|ch\.?|chuong)\s+(\d{1,2})(?![.\d])/i);
    if (mCh) {
      push(parseInt(mCh[1], 10), null, clean.slice(0, 48), true);
    }
  }

  const text = page.text || "";
  if (text) {
    let m: RegExpExecArray | null;
    EXPLICIT_SECTION_RE.lastIndex = 0;
    while ((m = EXPLICIT_SECTION_RE.exec(text)) !== null) {
      push(parseInt(m[1], 10), parseInt(m[2], 10), m[0].trim().slice(0, 48), false);
    }
    BARE_SECTION_LINE_RE.lastIndex = 0;
    while ((m = BARE_SECTION_LINE_RE.exec(text)) !== null) {
      push(parseInt(m[1], 10), parseInt(m[2], 10), `${m[1]}.${m[2]}`, false);
    }
    if (out.length === 0) {
      CHAPTER_HEADER_RE.lastIndex = 0;
      while ((m = CHAPTER_HEADER_RE.exec(text)) !== null) {
        push(parseInt(m[1], 10), null, m[0].trim().slice(0, 48), false);
      }
    }
  }

  return out;
}

function parseAppendixTuples(page: IndexedPage): AppendixTuple[] {
  const seen = new Set<string>();
  const out: AppendixTuple[] = [];
  const push = (letter: string, minor: number | null, raw: string, isHeading: boolean) => {
    const up = letter.toUpperCase();
    const key = `${up}.${minor ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ letter: up, minor, raw, isHeading });
  };

  for (const h of page.headings) {
    const clean = h.trim();
    const mApp = clean.match(/^(?:appendix|phu\s*luc)\s+([A-Z])(?:\.(\d{1,2}))?(?![.\dA-Za-z])/i);
    if (mApp) {
      push(mApp[1], mApp[2] ? parseInt(mApp[2], 10) : null, clean.slice(0, 48), true);
      continue;
    }
    const mSub = clean.match(/^([A-Z])\.(\d{1,2})(?![.\d])\s+/);
    if (mSub) {
      push(mSub[1], parseInt(mSub[2], 10), clean.slice(0, 48), true);
    }
  }

  const text = page.text || "";
  if (text) {
    let m: RegExpExecArray | null;
    APPENDIX_TUPLE_RE.lastIndex = 0;
    while ((m = APPENDIX_TUPLE_RE.exec(text)) !== null) {
      push(m[1], m[2] ? parseInt(m[2], 10) : null, m[0].trim().slice(0, 48), false);
    }
    APPENDIX_SEC_LINE_RE.lastIndex = 0;
    while ((m = APPENDIX_SEC_LINE_RE.exec(text)) !== null) {
      push(m[1], parseInt(m[2], 10), `${m[1]}.${m[2]}`, false);
    }
  }
  return out;
}

const ALPHA_HEADER_STOP = new Set([
  "index",
  "glossary",
  "subject index",
  "author index",
  "terminology",
  "chi muc",
  "thuat ngu",
  "continued",
]);

function parseAlphaHeadwords(lines: string[]): string[] {
  const out: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length < 3) continue;
    // Skip pure page headers/numbers or single-letter section dividers ("A", "B")
    if (/^[A-Z]?\d+$/.test(line) || /^[A-Z]$/.test(line)) continue;
    const headMatch = line.match(/^([A-Za-zÀ-ỹ][A-Za-zÀ-ỹ0-9\- ]{1,36}?)(?:,|:|\s+[—–-]\s+|\s+\d)/);
    if (!headMatch) continue;
    const head = foldText(headMatch[1]).replace(/\s+/g, " ").trim();
    if (head.length < 2 || ALPHA_HEADER_STOP.has(head)) continue;
    out.push(head);
  }
  return out;
}

/**
 * Computes and caches a compact structural fingerprint for an extracted PDF page.
 */
export function fingerprintPage(page: IndexedPage): PageFingerprint {
  const cached = FINGERPRINT_CACHE.get(page);
  if (cached) return cached;

  const text = page.text || "";
  const lines = text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const avgLineLength =
    lines.length > 0 ? lines.reduce((sum, l) => sum + l.length, 0) / lines.length : 0;

  let numberedItems = 0;
  let indexLines = 0;
  let glossaryLines = 0;
  let tocLeaderLines = 0;
  let refLines = 0;

  for (const line of lines) {
    if (/^\d{1,3}\.\s+/.test(line)) numberedItems++;
    if (INDEX_LINE_RE.test(line)) indexLines++;
    if (GLOSSARY_LINE_RE.test(line)) glossaryLines++;
    if (TOC_DOT_LEADER_RE.test(line)) tocLeaderLines++;
    if (REF_ENTRY_RE.test(line)) refLines++;
  }

  // Inline numbered items (e.g. multi-column answer keys flattened onto fewer lines)
  const inlineNumbered = (text.match(/(?:^|\n|\s)\d{1,3}\.\s+/g) || []).length;
  const effectiveNumbered = Math.max(numberedItems, inlineNumbered);
  const numberedItemDensity = text.length > 0 ? effectiveNumbered / Math.max(1, text.length / 220) : 0;

  const headFootFolded = foldText(
    page.headings.join(" ") + " " + text.slice(0, 280) + " " + text.slice(-160)
  );
  const fullFolded = foldText(text);

  const kindScores: Partial<Record<DocumentZoneKind, number>> = {};

  // Index
  const hasIndexHeading = page.headings.some((h) => INDEX_TITLE_RE.test(foldText(h)));
  const indexRatio = lines.length > 0 ? indexLines / lines.length : 0;
  if (hasIndexHeading || indexLines >= 4 || indexRatio >= 0.35) {
    kindScores.index = Math.min(1, (hasIndexHeading ? 0.65 : 0) + Math.min(0.6, indexRatio * 1.1));
  }

  // Glossary
  const hasGlossaryHeading = page.headings.some((h) => GLOSSARY_TITLE_RE.test(foldText(h)));
  const glossaryRatio = lines.length > 0 ? glossaryLines / lines.length : 0;
  if (hasGlossaryHeading || (glossaryLines >= 3 && glossaryRatio >= 0.3)) {
    kindScores.glossary = Math.min(
      1,
      (hasGlossaryHeading ? 0.65 : 0) + Math.min(0.55, glossaryRatio * 1.1)
    );
  }

  // TOC
  const hasTocHeading = page.headings.some((h) => TOC_TITLE_RE.test(foldText(h)));
  if (hasTocHeading || tocLeaderLines >= 3) {
    kindScores.toc = Math.min(1, (hasTocHeading ? 0.7 : 0) + Math.min(0.5, tocLeaderLines * 0.12));
  }

  // References
  const hasRefHeading =
    page.signals.hasReferences || page.headings.some((h) => REFERENCES_TITLE_RE.test(foldText(h)));
  if (hasRefHeading || refLines >= 4) {
    kindScores.references = Math.min(
      1,
      (hasRefHeading ? 0.65 : 0) + Math.min(0.5, refLines * 0.1)
    );
  }

  // Appendix
  const hasAppendixHeading =
    page.signals.hasAppendix || page.headings.some((h) => APPENDIX_TITLE_RE.test(foldText(h)));
  const appendixTuples = parseAppendixTuples(page);
  if (hasAppendixHeading || appendixTuples.some((t) => t.isHeading)) {
    kindScores.appendix = Math.min(
      1,
      (hasAppendixHeading ? 0.7 : 0.45) + (appendixTuples.length > 0 ? 0.25 : 0)
    );
  }

  // Answers vs Exercises vs Worked Examples
  const hasAnswerHeader = ANSWER_HEADER_RE.test(headFootFolded);
  const hasDenseOdd = DENSE_ODD_ANSWERS_RE.test(text);
  const hasExerciseBoilerplate = EXERCISE_BOILERPLATE_RE.test(fullFolded);
  const hasExerciseHeading = page.headings.some((h) => EXERCISES_TITLE_RE.test(foldText(h)));
  const hasWorkedExample = WORKED_EXAMPLE_RE.test(fullFolded) && WORKED_SOLUTION_RE.test(fullFolded);

  if ((hasAnswerHeader || (hasDenseOdd && !hasExerciseBoilerplate)) && !hasIndexHeading) {
    let ansScore = 0;
    if (hasAnswerHeader) ansScore += 0.65;
    if (hasDenseOdd && !hasExerciseBoilerplate) ansScore += 0.35;
    if (numberedItemDensity >= 0.8 && !hasExerciseBoilerplate) ansScore += 0.15;
    if (hasWorkedExample && !hasAnswerHeader) ansScore *= 0.45;
    kindScores.answers = Math.min(1, ansScore);
  }

  if (hasExerciseHeading || (hasExerciseBoilerplate && !hasAnswerHeader)) {
    let exScore = 0;
    if (hasExerciseHeading) exScore += 0.6;
    if (hasExerciseBoilerplate) exScore += 0.35;
    if (numberedItemDensity >= 0.6) exScore += 0.15;
    kindScores.exercises = Math.min(1, exScore);
  }

  if (hasWorkedExample && !hasAnswerHeader) {
    const exampleCount = (fullFolded.match(/\b(?:example|vi\s*du)\s*\d+\b/g) || []).length;
    kindScores.worked_examples = Math.min(1, 0.55 + Math.min(0.4, exampleCount * 0.15));
  }

  // Pick dominant inferred kind
  let inferredKind: DocumentZoneKind = "body";
  let bestScore = 0.48;
  (Object.keys(kindScores) as DocumentZoneKind[]).forEach((k) => {
    const s = kindScores[k] || 0;
    if (s > bestScore) {
      bestScore = s;
      inferredKind = k;
    }
  });

  const sectionTuples = parseSectionTuples(page);
  const alphaHeadwords =
    (kindScores.index || 0) >= 0.35 || (kindScores.glossary || 0) >= 0.35
      ? parseAlphaHeadwords(lines)
      : [];

  const fp: PageFingerprint = {
    page: page.page,
    inferredKind,
    kindScores,
    numberedItemDensity,
    avgLineLength,
    sectionTuples,
    appendixTuples,
    alphaHeadwords,
  };
  FINGERPRINT_CACHE.set(page, fp);
  return fp;
}

// ─── Universal Query Zone-Intent Classifier ───────────────────────────────────

const ANSWER_INTENT_RE =
  /\b(?:solutions?|solns?|answers?|answer\s*key|odd\s+answers?|dap\s*an|loi\s*giai|giai\s*bai\s*tap|giai\s*bt|giai)\b/i;
const EXERCISE_INTENT_RE = /\b(?:exercises?|problem\s*set|problems?|homework|bai\s*tap|bt)\b/i;
const EXAMPLE_INTENT_RE = /\b(?:example|examples|worked\s+example|sample\s+problem|vi\s*du|vd)\b/i;
const APPENDIX_INTENT_RE = /\b(?:appendix|appendices|phu\s*luc)\b/i;
const GLOSSARY_INTENT_RE = /\b(?:glossary|terminology|thuat\s*ngu|bang\s*thuat\s*ngu)\b/i;
const INDEX_INTENT_RE = /\b(?:index|subject\s+index|chi\s*muc|tra\s*cuu)\b/i;
const REFERENCES_INTENT_RE = /\b(?:references?|bibliography|works\s+cited|tai\s*lieu\s*tham\s*khao)\b/i;

const QUERY_SECTION_RE = /(?:^|[^a-z0-9.])(\d{1,2})\.(\d{1,2})(?![.\d])/g;
const QUERY_CHAPTER_RE = /\b(?:chapter|chap\.?|ch\.?|chuong|phan|part)\s*(\d{1,2})(?![.\d])/gi;
const QUERY_PROBLEM_RE = /(?:#|no\.?|number|problem|prob\.?|exercise|ex\.?|cau|bai)\s*(\d{1,3})\b/i;
const QUERY_APPENDIX_RE =
  /\b(?:appendix|phu\s*luc)\s+([a-z])(?:\.(\d{1,2}))?(?![.\da-z])|\b([A-Z])\.(\d{1,2})(?![.\d])/gi;

const ALPHA_QUERY_STOP = new Set([
  "index",
  "glossary",
  "terminology",
  "in",
  "of",
  "for",
  "the",
  "a",
  "an",
  "find",
  "lookup",
  "look",
  "up",
  "where",
  "is",
  "cua",
  "trong",
  "chi",
  "muc",
  "thuat",
  "ngu",
  "tra",
  "cuu",
]);

/**
 * Classifies a user query into a continuous Zone-Intent Compatibility profile + monotonic
 * locator keys (`section`, `appendix`, `alpha`) for generalized ranking & binary-search probing.
 */
/** With a section number, "questions" means its exercises, and books print answers to the odd ones only. */
const SECTION_NUMBER_RE = /(?:^|[^\d.])\d{1,2}\.\d{1,2}(?![\d]|\.\d)/;
const QUESTIONS_RE = /\b(?:questions?|cau\s*hoi)\b/i;
const ODD_QUESTIONS_RE = /\bodd(?:[\s-]+number(?:ed|s)?)?\s+(?:questions?|problems?|exercises?)\b/i;

export function classifyQueryZoneIntent(rawQuery: string): QueryZoneIntent {
  const clean = rawQuery.trim();
  const folded = foldText(clean);

  const wantsExample = EXAMPLE_INTENT_RE.test(folded);
  const namesSection = SECTION_NUMBER_RE.test(folded);
  const wantsAnswer =
    (ANSWER_INTENT_RE.test(folded) || (namesSection && ODD_QUESTIONS_RE.test(folded))) && !wantsExample;
  const wantsExercises =
    (EXERCISE_INTENT_RE.test(folded) || (namesSection && QUESTIONS_RE.test(folded))) && !wantsExample;
  const wantsAppendix = APPENDIX_INTENT_RE.test(folded);
  const wantsGlossary = GLOSSARY_INTENT_RE.test(folded);
  const wantsIndex = INDEX_INTENT_RE.test(folded);
  const wantsReferences = REFERENCES_INTENT_RE.test(folded);

  const locators: MonotonicLocator[] = [];
  const seenLoc = new Set<string>();

  const probMatch = folded.match(QUERY_PROBLEM_RE);
  const problemNum = probMatch ? probMatch[1] : undefined;

  // Appendix locators ("Appendix C.2", "Appendix B", "B.1")
  let m: RegExpExecArray | null;
  QUERY_APPENDIX_RE.lastIndex = 0;
  while ((m = QUERY_APPENDIX_RE.exec(clean)) !== null) {
    const letter = (m[1] || m[3] || "").toUpperCase();
    const minorStr = m[2] || m[4];
    if (!letter) continue;
    const minor = minorStr ? parseInt(minorStr, 10) : null;
    const key = `app:${letter}.${minor ?? ""}`;
    if (!seenLoc.has(key)) {
      seenLoc.add(key);
      locators.push({
        kind: "appendix",
        letter,
        minor,
        raw: minor !== null ? `${letter}.${minor}` : `Appendix ${letter}`,
      });
    }
  }

  // Numeric section locators ("4.3", "Section 4.3")
  QUERY_SECTION_RE.lastIndex = 0;
  while ((m = QUERY_SECTION_RE.exec(folded)) !== null) {
    const major = parseInt(m[1], 10);
    const minor = parseInt(m[2], 10);
    if (major >= 1 && major <= 40 && minor >= 0 && minor <= 40) {
      const key = `sec:${major}.${minor}`;
      if (!seenLoc.has(key)) {
        seenLoc.add(key);
        locators.push({
          kind: "section",
          major,
          minor,
          raw: `${major}.${minor}`,
          problemNum,
        });
      }
    }
  }

  // Chapter locators when no finer section tuple was given ("solutions chapter 4")
  if (!locators.some((l) => l.kind === "section")) {
    QUERY_CHAPTER_RE.lastIndex = 0;
    while ((m = QUERY_CHAPTER_RE.exec(folded)) !== null) {
      const major = parseInt(m[1], 10);
      if (major >= 1 && major <= 40) {
        const key = `sec:${major}.`;
        if (!seenLoc.has(key)) {
          seenLoc.add(key);
          locators.push({
            kind: "section",
            major,
            minor: null,
            raw: String(major),
            problemNum,
          });
        }
      }
    }
  }

  // Alphabetical headword locator for glossary / index queries ("index Fourier", "glossary eigenvalue")
  if (wantsGlossary || wantsIndex) {
    const words = folded
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !ALPHA_QUERY_STOP.has(w) && !/^\d+$/.test(w));
    if (words.length > 0) {
      const term = words.slice(0, 3).join(" ");
      locators.push({ kind: "alpha", term, raw: term });
    }
  }

  const zoneWeights: Partial<Record<DocumentZoneKind, number>> = {};
  const primaryKinds: DocumentZoneKind[] = [];

  if (wantsAnswer) {
    zoneWeights.answers = 2.4;
    zoneWeights.exercises = 1.25;
    zoneWeights.body = 0.65;
    zoneWeights.worked_examples = 0.32;
    zoneWeights.toc = 0.25;
    zoneWeights.index = 0.3;
    primaryKinds.push("answers", "exercises");
  } else if (wantsExercises) {
    zoneWeights.exercises = 2.1;
    zoneWeights.answers = 1.35;
    zoneWeights.body = 0.85;
    zoneWeights.worked_examples = 0.5;
    zoneWeights.toc = 0.3;
    primaryKinds.push("exercises", "answers");
  } else if (wantsExample) {
    zoneWeights.worked_examples = 2.0;
    zoneWeights.body = 1.35;
    zoneWeights.answers = 0.4;
    zoneWeights.toc = 0.3;
    primaryKinds.push("worked_examples", "body");
  }

  if (wantsAppendix || locators.some((l) => l.kind === "appendix")) {
    zoneWeights.appendix = Math.max(zoneWeights.appendix ?? 0, 2.3);
    zoneWeights.body = zoneWeights.body ?? 0.7;
    zoneWeights.toc = 0.3;
    if (!primaryKinds.includes("appendix")) primaryKinds.push("appendix");
  }

  if (wantsGlossary) {
    zoneWeights.glossary = 2.3;
    zoneWeights.body = zoneWeights.body ?? 0.8;
    zoneWeights.toc = 0.3;
    if (!primaryKinds.includes("glossary")) primaryKinds.push("glossary");
  }

  if (wantsIndex) {
    zoneWeights.index = 2.3;
    zoneWeights.toc = 0.35;
    if (!primaryKinds.includes("index")) primaryKinds.push("index");
  }

  if (wantsReferences) {
    zoneWeights.references = 2.1;
    zoneWeights.toc = 0.35;
    if (!primaryKinds.includes("references")) primaryKinds.push("references");
  }

  // If user gave a numeric section without a special zone keyword (e.g. "Section 4.3" or "Chapter 8"),
  // body is still probeable by binary search, without imposing strong zone penalties.
  const hasStrongZoneIntent = primaryKinds.length > 0;

  return {
    zoneWeights,
    primaryKinds,
    locators,
    problemNum,
    hasStrongZoneIntent,
  };
}

// ─── Monotonic Comparison & O(log N) Binary-Search Zone Prober ────────────────

function compareSectionTuples(
  a: { major: number; minor: number | null },
  b: { major: number; minor: number | null }
): number {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor === null || b.minor === null) return 0;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  return 0;
}

function compareAppendixTuples(
  a: { letter: string; minor: number | null },
  b: { letter: string; minor: number | null }
): number {
  if (a.letter !== b.letter) return a.letter < b.letter ? -1 : 1;
  if (a.minor === null || b.minor === null) return 0;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  return 0;
}

/**
 * Compares an extracted page's monotonic keys against a target locator.
 * Returns:
 *   0  -> target lies on (or within the monotonic range of) this page (HIT!)
 *  -1  -> page is BEFORE target (search right: lo = mid + 1)
 *  +1  -> page is AFTER target (search left: hi = mid - 1)
 * null -> page has no readable monotonic keys for this locator
 */
export function comparePageToLocator(
  fp: PageFingerprint,
  locator: MonotonicLocator
): -1 | 0 | 1 | null {
  if (locator.kind === "section") {
    if (fp.sectionTuples.length === 0) return null;
    let minT = fp.sectionTuples[0];
    let maxT = fp.sectionTuples[0];
    for (const tup of fp.sectionTuples) {
      if (compareSectionTuples(tup, locator) === 0) return 0;
      if (compareSectionTuples(tup, minT) < 0) minT = tup;
      if (compareSectionTuples(tup, maxT) > 0) maxT = tup;
    }
    if (compareSectionTuples(maxT, locator) < 0) return -1;
    if (compareSectionTuples(minT, locator) > 0) return 1;
    return 0;
  }

  if (locator.kind === "appendix") {
    if (fp.appendixTuples.length === 0) return null;
    let minT = fp.appendixTuples[0];
    let maxT = fp.appendixTuples[0];
    for (const tup of fp.appendixTuples) {
      if (compareAppendixTuples(tup, locator) === 0) return 0;
      if (compareAppendixTuples(tup, minT) < 0) minT = tup;
      if (compareAppendixTuples(tup, maxT) > 0) maxT = tup;
    }
    if (compareAppendixTuples(maxT, locator) < 0) return -1;
    if (compareAppendixTuples(minT, locator) > 0) return 1;
    return 0;
  }

  // Alphabetical glossary / index comparison
  if (fp.alphaHeadwords.length === 0) return null;
  const target = locator.term.toLowerCase();
  for (const hw of fp.alphaHeadwords) {
    if (hw === target || hw.startsWith(target) || target.startsWith(hw)) return 0;
  }
  // Use sorted first & last headwords on the page (trimming single outlier if >= 4 entries)
  const sorted = [...fp.alphaHeadwords].sort();
  const minW = sorted.length >= 4 ? sorted[1] : sorted[0];
  const maxW = sorted.length >= 4 ? sorted[sorted.length - 2] : sorted[sorted.length - 1];
  if (maxW < target) return -1;
  if (minW > target) return 1;
  return 0;
}

export interface BinaryProbeOptions {
  zone: DocumentZone;
  locator: MonotonicLocator;
  getPage: (pageNum: number) => Promise<IndexedPage | null>;
  isPageReady?: (pageNum: number) => boolean;
  signal?: AbortSignal;
  maxProbes?: number;
  windowRadius?: number;
}

/**
 * O(log N) monotonic binary-search prober over any sorted document zone
 * (`answers`, `body`, `appendix`, `glossary`, `index`).
 *
 * Extracts only ~6-10 probe pages + a tight ±windowRadius neighborhood around convergence,
 * cutting worst-case on-demand extraction on 1,000-page PDFs by ~10x compared to linear scans.
 */
export async function probeZoneWithBinarySearch(
  options: BinaryProbeOptions
): Promise<ZoneProbeResult> {
  const {
    zone,
    locator,
    getPage,
    isPageReady,
    signal,
    maxProbes = 10,
    windowRadius = 3,
  } = options;

  const probedPages: number[] = [];
  const extractedPages: number[] = [];
  const probedSet = new Set<number>();

  const readPage = async (p: number): Promise<IndexedPage | null> => {
    if (signal?.aborted) return null;
    if (p < zone.startPage || p > zone.endPage) return null;
    const wasReady = isPageReady ? isPageReady(p) : false;
    const pageObj = await getPage(p);
    if (!probedSet.has(p)) {
      probedSet.add(p);
      probedPages.push(p);
      if (!wasReady && pageObj) extractedPages.push(p);
    }
    return pageObj;
  };

  const extractWindow = async (center: number) => {
    const start = Math.max(zone.startPage, center - windowRadius);
    const end = Math.min(zone.endPage, center + windowRadius);
    const toFetch: number[] = [];
    for (let p = start; p <= end; p++) {
      if (!probedSet.has(p) && !(isPageReady && isPageReady(p))) {
        toFetch.push(p);
      }
    }
    await Promise.all(toFetch.map((p) => readPage(p)));
  };

  // Tiny zones (<= 2 * windowRadius + 2 pages): just extract directly
  const spanLen = zone.endPage - zone.startPage + 1;
  if (spanLen <= windowRadius * 2 + 2) {
    const all = Array.from({ length: spanLen }, (_, i) => zone.startPage + i);
    let hitPage: number | null = null;
    await Promise.all(
      all.map(async (p) => {
        const pageObj = await readPage(p);
        if (pageObj && hitPage === null) {
          if (comparePageToLocator(fingerprintPage(pageObj), locator) === 0) {
            hitPage = p;
          }
        }
      })
    );
    return { zone, hitPage, probedPages, extractedPages, converged: hitPage !== null };
  }

  let lo = zone.startPage;
  let hi = zone.endPage;
  let probesUsed = 0;
  let unkeyedMisses = 0;
  let hitPage: number | null = null;

  while (lo <= hi && probesUsed < maxProbes && !signal?.aborted) {
    const mid = (lo + hi) >>> 1;
    const pageObj = await readPage(mid);
    probesUsed++;

    let cmp = pageObj ? comparePageToLocator(fingerprintPage(pageObj), locator) : null;
    let resolvedMid = mid;

    // Continuation page with no section header? Peek at immediate neighbor (±1) before giving up.
    if (cmp === null && probesUsed < maxProbes && !signal?.aborted) {
      for (const delta of [1, -1]) {
        const alt = mid + delta;
        if (alt < lo || alt > hi || probedSet.has(alt)) continue;
        const altPage = await readPage(alt);
        probesUsed++;
        const altCmp = altPage ? comparePageToLocator(fingerprintPage(altPage), locator) : null;
        if (altCmp !== null) {
          cmp = altCmp;
          resolvedMid = alt;
          break;
        }
        if (probesUsed >= maxProbes) break;
      }
    }

    if (cmp === 0) {
      hitPage = resolvedMid;
      await extractWindow(resolvedMid);
      return { zone, hitPage, probedPages, extractedPages, converged: true };
    }

    if (cmp === -1) {
      lo = Math.max(lo + 1, resolvedMid + 1);
      unkeyedMisses = 0;
    } else if (cmp === 1) {
      hi = Math.min(hi - 1, resolvedMid - 1);
      unkeyedMisses = 0;
    } else {
      unkeyedMisses++;
      if (unkeyedMisses >= 2) break; // Zone isn't monotonically keyed — fall back cleanly
      lo = mid + 1;
    }
  }

  // Converged between `hi` and `lo` (e.g. target sits on a narrow page between 4.2 and 4.4)
  if (!signal?.aborted && unkeyedMisses < 2) {
    const center = Math.max(zone.startPage, Math.min(zone.endPage, Math.round((lo + hi) / 2)));
    await extractWindow(center);
    // Check if the neighborhood revealed an exact match
    for (
      let p = Math.max(zone.startPage, center - windowRadius);
      p <= Math.min(zone.endPage, center + windowRadius);
      p++
    ) {
      const pageObj = await getPage(p);
      if (pageObj && comparePageToLocator(fingerprintPage(pageObj), locator) === 0) {
        hitPage = p;
        break;
      }
    }
    return { zone, hitPage, probedPages, extractedPages, converged: hitPage !== null };
  }

  // Graceful bounded fallback for non-monotonic zones: sample at most 4 evenly spaced pages
  const fallbackBudget = Math.min(4, Math.max(1, maxProbes - probesUsed));
  const step = Math.max(1, Math.floor(spanLen / (fallbackBudget + 1)));
  for (let i = 1; i <= fallbackBudget && !signal?.aborted; i++) {
    const p = Math.min(zone.endPage, zone.startPage + i * step);
    const pageObj = await readPage(p);
    if (pageObj && comparePageToLocator(fingerprintPage(pageObj), locator) === 0) {
      hitPage = p;
      await extractWindow(p);
      break;
    }
  }

  return { zone, hitPage, probedPages, extractedPages, converged: hitPage !== null };
}

/**
 * Selects candidate unindexed zones to probe on demand for a query.
 * Works across answers, appendices, glossaries, indexes, exercises, and main body chapters.
 */
export function selectZonesToProbe(
  graph: DocumentZoneGraph,
  intent: QueryZoneIntent
): Array<{ zone: DocumentZone; locator: MonotonicLocator }> {
  if (intent.locators.length === 0 || graph.zones.length === 0) return [];
  const primaryLocator = intent.locators[0];
  const pairs: Array<{ zone: DocumentZone; locator: MonotonicLocator }> = [];

  if (intent.hasStrongZoneIntent) {
    for (const kind of intent.primaryKinds) {
      const matching = graph.zonesOfKind(kind);
      for (const z of matching) {
        pairs.push({ zone: z, locator: primaryLocator });
      }
      if (pairs.length >= 2) break;
    }
    // If user explicitly asked for answers/appendix/glossary/index on a large PDF with no outline
    // or label regimes, probe the back 25% of the document where back matter lives.
    if (pairs.length === 0 && graph.totalPages >= 50) {
      const fallbackKind = intent.primaryKinds[0];
      pairs.push({
        zone: {
          kind: fallbackKind,
          startPage: Math.max(1, Math.floor(graph.totalPages * 0.75)),
          endPage: graph.totalPages,
          ordering: defaultOrderingForZone(fallbackKind),
          labelPrefix: "",
          confidence: 0.45,
        },
        locator: primaryLocator,
      });
    }
  } else if (primaryLocator.kind === "section" || primaryLocator.kind === "appendix") {
    // Even without a special zone keyword (e.g. "Section 4.3" or "Appendix C.2"), probe body/appendix
    const targetKind: DocumentZoneKind = primaryLocator.kind === "appendix" ? "appendix" : "body";
    const zones = graph.zonesOfKind(targetKind);
    for (const z of zones.slice(0, 1)) {
      pairs.push({ zone: z, locator: primaryLocator });
    }
  }

  return pairs.slice(0, 2);
}

// ─── Unified Zone-Intent Compatibility Scorer ─────────────────────────────────

export interface ZoneCompatibilityResult {
  effectiveZone: DocumentZoneKind;
  multiplier: number;
  additiveBonus: number;
  matchedLocatorQuote?: string;
  matchedRole?: MatchRole;
  matchedReasonKey?: string;
  matchedLocator: boolean;
}

const ZONE_REASON_KEYS: Partial<Record<DocumentZoneKind, string>> = {
  answers: tk("Answers for the section you asked about"),
  exercises: tk("Exercises for the section you asked about"),
  appendix: tk("Appendix section matching your query"),
  glossary: tk("Glossary entry matching your query"),
  index: tk("Index entry matching your query"),
  references: tk("References section"),
};

const ZONE_ROLE_MAP: Partial<Record<DocumentZoneKind, MatchRole>> = {
  answers: "answer",
  exercises: "section",
  appendix: "section",
  glossary: "definition",
  index: "section",
  references: "section",
  worked_examples: "example",
};

function effectiveZoneForPage(
  page: IndexedPage,
  graph: DocumentZoneGraph,
  fp: PageFingerprint
): DocumentZoneKind {
  const graphZone = graph.zoneAtPage(page.page);
  // Strong page-level structural cues refine coarse body zones (e.g., worked_examples or exercises inside body,
  // or an answer-key / appendix page in a PDF with no outline).
  if (!graphZone || graphZone.kind === "body") {
    if (fp.inferredKind !== "body" && (fp.kindScores[fp.inferredKind] || 0) >= 0.52) {
      return fp.inferredKind;
    }
    return graphZone?.kind ?? "body";
  }
  // Never let front TOC pages masquerade as answers/appendix
  if (graphZone.kind === "toc" || graphZone.kind === "front_matter") {
    return graphZone.kind;
  }
  // Inside an outline-declared back-matter zone, trust the structural zone unless a stronger
  // contradictory zone heading (like Index inside an unsplit A-prefix run) overrides it.
  if (
    graphZone.kind === "answers" &&
    fp.inferredKind === "index" &&
    (fp.kindScores.index || 0) >= 0.65
  ) {
    return "index";
  }
  return graphZone.kind;
}

function pageMatchesLocator(
  page: IndexedPage,
  fp: PageFingerprint,
  locator: MonotonicLocator,
  inTargetZone: boolean
): string | null {
  if (locator.kind === "section") {
    for (const tup of fp.sectionTuples) {
      if (tup.major === locator.major && (locator.minor === null || tup.minor === locator.minor)) {
        return tup.raw || `Section ${locator.raw}`;
      }
    }
    if (inTargetZone && page.text) {
      const esc = locator.raw.replace(/\./g, "\\.");
      const broadRe =
        locator.minor !== null
          ? new RegExp(
              `(?:^|\\n|\\s)(?:(?:section|sec\\.?|exercises?|problems?|muc|phan|bai\\s*tap)\\s*${esc}(?![.\\d])|${esc}(?![.\\d])\\s*(?:\\(|[:\\-—–]|(?:\\n|\\s+)(?:1\\.|\\(a\\)|a\\.)))`,
              "i"
            )
          : new RegExp(
              `(?:^|\\n|\\s)(?:(?:chapter|chap\\.?|ch\\.?|chuong)\\s*${esc}(?![.\\d])|(?:section|sec\\.?)?\\s*${esc}\\.1(?![.\\d]))`,
              "i"
            );
      const m = page.text.match(broadRe);
      if (m) return m[0].trim().slice(0, 48);
    }
    return null;
  }

  if (locator.kind === "appendix") {
    for (const tup of fp.appendixTuples) {
      if (tup.letter === locator.letter && (locator.minor === null || tup.minor === locator.minor)) {
        return tup.raw || `Appendix ${locator.raw}`;
      }
    }
    if (inTargetZone && page.text) {
      const pat =
        locator.minor !== null
          ? new RegExp(`\\b(?:appendix\\s+)?${locator.letter}\\.${locator.minor}(?![.\\d])`, "i")
          : new RegExp(`\\b(?:appendix|phu\\s*luc)\\s+${locator.letter}\\b`, "i");
      const m = page.text.match(pat);
      if (m) return m[0].trim().slice(0, 48);
    }
    return null;
  }

  // Alpha locator (glossary / index headword)
  const target = locator.term.toLowerCase();
  for (const hw of fp.alphaHeadwords) {
    if (hw === target || hw.startsWith(target) || hw.includes(target)) {
      return hw;
    }
  }
  if (inTargetZone && foldText(page.text || "").includes(target)) {
    return locator.raw;
  }
  return null;
}

/**
 * Evaluates a smooth Zone-Intent Compatibility score for a page against a query's zone intent.
 * Replaces hardcoded single-feature bonuses with one universal mechanism across all zone kinds.
 */
export function evaluatePageZoneCompatibility(
  page: IndexedPage,
  graph: DocumentZoneGraph,
  intent: QueryZoneIntent
): ZoneCompatibilityResult {
  const fp = fingerprintPage(page);
  const effectiveZone = effectiveZoneForPage(page, graph, fp);

  if (!intent.hasStrongZoneIntent) {
    return {
      effectiveZone,
      multiplier: 1,
      additiveBonus: 0,
      matchedLocator: false,
    };
  }

  const weight = intent.zoneWeights[effectiveZone] ?? 0.8;
  const isPrimaryZone = intent.primaryKinds[0] === effectiveZone;
  const isPreferredZone = intent.primaryKinds.includes(effectiveZone);

  let matchedQuote: string | undefined;
  let matchedLocator = false;

  if (intent.locators.length > 0) {
    for (const loc of intent.locators) {
      const q = pageMatchesLocator(page, fp, loc, isPreferredZone);
      if (q) {
        matchedQuote = q;
        matchedLocator = true;
        break;
      }
    }
  }

  // Continuous compatibility bonus: scales naturally with zone weight and locator hit
  let additiveBonus = 0;
  if (isPreferredZone && matchedLocator) {
    additiveBonus = isPrimaryZone ? Math.round(64 * weight) : Math.round(48 * weight);
    // An answer key may also answer in-text practice under the section's title; its exercises block wins.
    if (effectiveZone === "answers" && matchedQuote && EXERCISE_INTENT_RE.test(foldText(matchedQuote))) {
      additiveBonus += 25;
    }
    if (intent.problemNum && page.text) {
      const probRe = new RegExp(`(?:^|\\n|\\s)${intent.problemNum}\\.\\s+`);
      if (probRe.test(page.text)) {
        additiveBonus += 55;
      }
    }
  } else if (isPrimaryZone && intent.locators.length === 0) {
    // Pure zone query without a specific locator (e.g. "glossary", "answer key", "appendix")
    additiveBonus = Math.round(28 * weight);
  }

  return {
    effectiveZone,
    multiplier: weight,
    additiveBonus,
    matchedLocatorQuote: matchedQuote,
    matchedRole: isPreferredZone ? ZONE_ROLE_MAP[effectiveZone] : undefined,
    matchedReasonKey:
      isPreferredZone && (matchedLocator || intent.locators.length === 0)
        ? ZONE_REASON_KEYS[effectiveZone]
        : undefined,
    matchedLocator,
  };
}

/**
 * Returns the highest-priority structural back-matter zone ranges (answers, appendix, glossary)
 * so progressive background indexing warms up zone anchors right after the reader's current window.
 */
export function getPriorityZoneRanges(
  graph: DocumentZoneGraph
): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  for (const kind of ["answers", "appendix", "glossary"] as DocumentZoneKind[]) {
    for (const z of graph.zonesOfKind(kind)) {
      ranges.push({ start: z.startPage, end: z.endPage });
    }
  }
  return ranges;
}
