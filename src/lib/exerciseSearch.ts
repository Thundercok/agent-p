import type { IndexedPage, PageMatch } from "../types";
import { classifyQueryZoneIntent } from "./documentZones";
import { classifyQueryIntent, contentTerms } from "./extractiveAnswer";
import { t } from "./i18n";
import { isFrontMatterQuery, isPageJumpQuery, stemmedTokens } from "./localPageLocator";

/**
 * Exercise-by-exercise search. A page of exercises covers many topics at once, so page search ranks
 * it below any page that keeps repeating the query's words. Scoring each exercise on its own finds
 * the one a vague description points at.
 */
export interface Exercise {
  page: number;
  number: number;
  text: string;
  /** Opening words exactly as printed, used to highlight the exercise on its page. */
  opening: string;
}

const MAX_EXERCISE_CHARS = 900;
const MAX_DIRECTIONS_CHARS = 300;
/** Extraction can lose a number or two; a larger jump is not the next exercise. */
const MAX_NUMBER_GAP = 4;

const ID = String.raw`\d+(?:\.\d+)*\.?[A-Z]?`;
const SET_HEADING_RE = new RegExp(
  `^(?:(?:section\\s+)?(${ID})\\s+)?(?:(?:section|review|practice|chapter|supplementary|additional)\\s+)?` +
    `(?:exercises|problems|practice\\s+test|problem\\s+set|bài\\s+tập)(?:\\s+(?:for\\s+)?(?:section\\s+)?(${ID}))?\\s*:?$`,
  "iu"
);
const SECTION_LINE_RE = /^(?:Section\s+)?(\d+(?:\.\d+)+|\d+\.?[A-Z])\s+\p{Lu}/u;
const CHAPTER_LINE_RE = /^(?:\d+\s+)?(?:Chapter|Chương)\s+(\d+)\b/iu;
const BACK_MATTER_RE =
  /^(?:answers?|solutions?|references|bibliography|index|appendix|summary|đáp\s+án|lời\s+giải)(?:\s+[^\s.]+){0,5}$/iu;
/** Starts an answer key, whose blocks repeat the headings of the exercise sets. */
const ANSWERS_RE =
  /^(?:answers?(?:\s+key)?|solutions?|answers?\s+to\s+.{0,40}(?:exercises|problems)|đáp\s+án|lời\s+giải)$/iu;
/** "For the following exercises, …": instructions shared by the exercises after it. */
const DIRECTIONS_RE = /^(?:for|in)\s+(?:the\s+following\s+)?(?:exercises|problems)\b/iu;
const BARE_NUMBERS_RE = /^\d{1,3}\s?[.)](?:\s*\d{1,3}\s?[.)])*$/u;
const HAS_WORD_RE = /\p{L}{3}/u;
const ITEM_RE =
  /^(?:(?:exercise|problem|bài|câu)\s+(?:\d+\.)?)?(\d{1,3})(?:\s?[.):]\s*(\S.*)|\s+([\p{Lu}(].*))$/iu;
const UPPER_OR_PAREN_RE = /^[\p{Lu}(]/u;

interface ExerciseIndex {
  signature: string;
  items: Exercise[];
  stems: Map<string, number>[];
  lengths: number[];
  avgLength: number;
  df: Map<string, number>;
}

const indexCache = new WeakMap<IndexedPage[], ExerciseIndex>();

function parseExercises(pages: IndexedPage[]): Exercise[] {
  const items: Exercise[] = [];
  let open = false;
  let section = "";
  let setTitle = "";
  let chapter = "";
  let last = 0;
  let current: Exercise | null = null;
  let lastItemPage = 0;
  let directions = "";
  let directionsOpening = "";
  let readingDirections = false;
  let inAnswers = false;
  const seenSections = new Set<string>();
  const seenChapters = new Set<string>();

  const close = () => {
    open = false;
    current = null;
    directions = "";
    readingDirections = false;
  };

  for (const page of pages) {
    if (!page?.text) continue;
    if (open && page.page - lastItemPage > 1) close();

    for (const rawLine of page.text.split("\n")) {
      const printed = rawLine.trim();
      const line = printed.normalize("NFKC");
      if (!line) continue;

      const heading = SET_HEADING_RE.exec(line);
      if (heading) {
        const named = heading[1] ?? heading[2];
        const id = named ?? section;
        if (named && !seenSections.has(named)) inAnswers = false;
        if (inAnswers) continue;
        // A repeated heading on the next page is a running header; a different one starts a new set.
        const title = `${id} ${line.replace(/[\d.\s:]+/g, " ").trim().toLowerCase()}`;
        if (!open || title !== setTitle) last = 0;
        close();
        open = true;
        section = id;
        setTitle = title;
        if (named) {
          seenSections.add(named);
          seenChapters.add(named.match(/^\d+/)![0]);
        }
        lastItemPage = page.page;
        continue;
      }

      const chapterLine = CHAPTER_LINE_RE.exec(line);
      if (chapterLine) {
        if (chapterLine[1] !== chapter && !section.startsWith(chapterLine[1])) close();
        chapter = chapterLine[1];
        if (!seenChapters.has(chapter)) inAnswers = false;
        seenChapters.add(chapter);
        continue;
      }
      const sectionLine = SECTION_LINE_RE.exec(line);
      if (sectionLine) {
        if (sectionLine[1] !== section) close();
        section = sectionLine[1];
        continue;
      }
      if (ANSWERS_RE.test(line)) {
        inAnswers = true;
        close();
        continue;
      }
      if (!open) continue;
      if (BACK_MATTER_RE.test(line)) {
        close();
        continue;
      }

      if (DIRECTIONS_RE.test(line)) {
        current = null;
        directions = line;
        directionsOpening = printed;
        readingDirections = true;
        continue;
      }

      const item = ITEM_RE.exec(line);
      const n = item ? parseInt(item[1], 10) : 0;
      const body = item ? item[2] ?? item[3] : "";
      if (n > last && n <= last + MAX_NUMBER_GAP && (item![2] || UPPER_OR_PAREN_RE.test(body))) {
        // "6 . 7 . 8 .": exercises whose content is only formulas or graphs.
        last = BARE_NUMBERS_RE.test(line) ? Math.max(n, ...line.match(/\d+/g)!.map(Number)) : n;
        readingDirections = false;
        lastItemPage = page.page;
        const words = body.split(/\s+/).length;
        current = {
          page: page.page,
          number: n,
          text: directions ? `${directions} ${body}` : body,
          opening:
            directions && !HAS_WORD_RE.test(body)
              ? directionsOpening
              : printed.split(/\s+/).slice(-words).join(" "),
        };
        items.push(current);
      } else if (readingDirections && directions.length < MAX_DIRECTIONS_CHARS) {
        directions = `${directions} ${line}`.slice(0, MAX_DIRECTIONS_CHARS);
      } else if (current && current.text.length < MAX_EXERCISE_CHARS) {
        current.text = `${current.text} ${line}`.slice(0, MAX_EXERCISE_CHARS);
      }
    }
  }
  return items;
}

function getIndex(pages: IndexedPage[]): ExerciseIndex {
  // Pages are filled in place while a book is still being read, so the array alone is not a safe key.
  let chars = 0;
  for (const p of pages) chars += p?.text.length ?? 0;
  const signature = `${pages.length}:${chars}`;
  const cached = indexCache.get(pages);
  if (cached?.signature === signature) return cached;

  const items = parseExercises(pages);
  const df = new Map<string, number>();
  const lengths: number[] = [];
  const stems = items.map((item) => {
    const tokens = stemmedTokens(item.text.normalize("NFKC"));
    lengths.push(tokens.length);
    const tf = new Map<string, number>();
    for (const s of tokens) tf.set(s, (tf.get(s) ?? 0) + 1);
    for (const s of tf.keys()) df.set(s, (df.get(s) ?? 0) + 1);
    return tf;
  });
  const avgLength = lengths.reduce((a, b) => a + b, 0) / Math.max(1, items.length) || 1;
  const index = { signature, items, stems, lengths, avgLength, df };
  indexCache.set(pages, index);
  return index;
}

export function splitExercises(pages: IndexedPage[]): Exercise[] {
  return getIndex(pages).items;
}

/** BM25 over single exercises, best first, at most one per page. */
function rankExercises(query: string, pages: IndexedPage[], limit: number): Exercise[] {
  const { items, stems, lengths, avgLength, df } = getIndex(pages);
  const terms = Array.from(new Set(stemmedTokens(contentTerms(query.normalize("NFKC")).join(" "))));
  if (items.length === 0 || terms.length < 2) return [];

  const idf = terms.map((s) => {
    const n = df.get(s) ?? 0;
    return Math.log(1 + (items.length - n + 0.5) / (n + 0.5));
  });
  const scored: { item: Exercise; score: number }[] = [];
  items.forEach((item, i) => {
    let score = 0;
    let matched = 0;
    terms.forEach((s, k) => {
      const tf = stems[i].get(s);
      if (!tf) return;
      matched++;
      score += (idf[k] * tf * 2.4) / (tf + 1.4 * (0.28 + (0.72 * lengths[i]) / avgLength));
    });
    // One shared word says nothing about which exercise is meant.
    if (matched >= 2) scored.push({ item, score });
  });
  scored.sort((a, b) => b.score - a.score || a.item.page - b.item.page);

  const seen = new Set<number>();
  const out: Exercise[] = [];
  for (const { item } of scored) {
    if (seen.has(item.page)) continue;
    seen.add(item.page);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

const ASK_WORDS_RE = /\b(?:exercises?|problems?|homework)\b|bài\s*tập|bai\s*tap/giu;

/**
 * "asked": the reader wants an exercise. "maybe": the words could describe one or the theory.
 * "no": page numbers, section or problem numbers, quotes and "what is X" have their own rules.
 */
function exerciseIntent(query: string): "asked" | "maybe" | "no" {
  if (/["“”]/.test(query) || isPageJumpQuery(query) || isFrontMatterQuery(query)) return "no";
  const zone = classifyQueryZoneIntent(query);
  if (zone.locators.length > 0 || zone.problemNum) return "no";
  if (zone.hasStrongZoneIntent) return zone.primaryKinds[0] === "exercises" ? "asked" : "no";
  const intent = classifyQueryIntent(query);
  return ["definition", "comparison", "visual", "conclusion"].includes(intent) ? "no" : "maybe";
}

function toMatch(e: Exercise, base?: PageMatch): PageMatch {
  return {
    ...(base ?? { page: e.page, score: 0, role: "section" }),
    reason: t("Exercise {n}: {text}", { n: e.number, text: e.opening }),
    highlight: e.opening,
  };
}

/**
 * Adds exercises to page results. Theory and exercises share the same words, so exercises only
 * move up when the reader asks for one; otherwise the best one is offered last and the page order
 * is untouched. (Always blending dropped theorem lookups from 294 to 129 of 521 right first.)
 */
export function mergeExerciseMatches(
  query: string,
  matches: PageMatch[],
  pages: IndexedPage[],
  limit: number,
  excludePage?: number
): PageMatch[] {
  const intent = exerciseIntent(query);
  if (intent === "no") return matches;
  const topic = query.normalize("NFC").replace(ASK_WORDS_RE, " ");
  const exercises = rankExercises(topic, pages, limit + 1).filter((e) => e.page !== excludePage);
  if (exercises.length === 0) return matches;

  if (intent === "maybe") {
    const best = exercises[0];
    if (matches.some((m) => m.page === best.page)) return matches;
    if (matches.length > 0 && limit < 2) return matches;
    const kept = matches.slice(0, limit - 1);
    const lowest = kept[kept.length - 1]?.score ?? 1;
    return [...kept, { ...toMatch(best), score: lowest * 0.99 }];
  }

  const RRF_K = 25;
  const byPage = new Map<number, { match: PageMatch; fused: number }>();
  matches.forEach((match, i) => byPage.set(match.page, { match, fused: 1 / (RRF_K + i + 1) }));
  exercises.forEach((e, i) => {
    const base = byPage.get(e.page);
    byPage.set(e.page, {
      match: toMatch(e, base?.match),
      fused: (base?.fused ?? 0) + 1 / (RRF_K + i + 1),
    });
  });
  return Array.from(byPage.values())
    .sort((a, b) => b.fused - a.fused)
    .slice(0, limit)
    .map(({ match, fused }) => ({ ...match, score: fused * 1000 }));
}
