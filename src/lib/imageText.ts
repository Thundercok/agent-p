/** Which words read out of a picture are worth keeping. */

export interface OcrWord {
  text: string;
  /** 0-100, as Tesseract reports it. */
  confidence: number;
}

export const MIN_WORD_CONFIDENCE = 60;
const MIN_WORDS = 3;
const MIN_ALNUM_CHARS = 12;

const ALNUM = /[\p{L}\p{N}]/gu;

/**
 * The text of one page's pictures: words below the confidence floor, and words with no letter or
 * digit, are dropped. When what is left is only a few characters (a drawing, a photo), the answer
 * is "" so no block is written.
 */
export function imageTextBlock(lines: OcrWord[][]): string {
  const kept = confidentLines(lines);
  return enoughText(kept) ? kept.join("\n") : "";
}

/**
 * Whether a whole page read by OCR holds real text, judged from its word confidences: enough
 * confident words made of letters or digits, and not a small share of everything read (a drawing
 * gives many unsure scraps). Uncertain words do not count against a page that passes.
 */
export function pageHasRealText(lines: OcrWord[][]): boolean {
  const all = lines.flat().filter((w) => w.text.trim());
  const real = all.filter(
    (w) => w.confidence >= MIN_WORD_CONFIDENCE && (w.text.match(ALNUM)?.length ?? 0) >= 2
  );
  const chars = real.reduce((n, w) => n + (w.text.match(ALNUM)?.length ?? 0), 0);
  return real.length >= 2 && chars >= 10 && real.length / all.length >= 0.3;
}

function confidentLines(lines: OcrWord[][]): string[] {
  const kept: string[] = [];
  for (const line of lines) {
    const ok = line.filter((w) => w.confidence >= MIN_WORD_CONFIDENCE && /[\p{L}\p{N}]/u.test(w.text));
    if (ok.length > 0) kept.push(ok.map((w) => w.text).join(" "));
  }
  return kept;
}

function enoughText(lines: string[]): boolean {
  const text = lines.join(" ");
  const words = text.split(/\s+/).filter(Boolean).length;
  return words >= MIN_WORDS && (text.match(ALNUM)?.length ?? 0) >= MIN_ALNUM_CHARS;
}

const normWord = (w: string) =>
  w
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

const wordsOf = (text: string) => text.split(/\s+/).map(normWord).filter(Boolean);

/** Share of a line's words that must sit together in the page text for the line to count as already there. */
const KNOWN_SHARE = 0.6;

/**
 * Removes OCR lines the page's own text already has. Words are compared without case, accents or
 * punctuation; a line is dropped when most of its words are found close together in the page text.
 */
export function dropKnownLines(lines: string[], pageText: string): string[] {
  const isKnown = knownLineMatcher(pageText);
  return lines.filter((line) => !isKnown(line));
}

/** Tells whether most of a line's words are found close together in the page text. */
function knownLineMatcher(pageText: string): (line: string) => boolean {
  const page = wordsOf(pageText);
  if (page.length === 0) return () => false;
  const at = new Map<string, number[]>();
  page.forEach((w, i) => {
    const list = at.get(w);
    if (list) list.push(i);
    else at.set(w, [i]);
  });
  const has = (list: number[], from: number, to: number) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid] < from) lo = mid + 1;
      else hi = mid;
    }
    return lo < list.length && list[lo] < to;
  };
  return (line) => {
    const words = wordsOf(line);
    if (words.length === 0) return false;
    const distinct = [...new Set(words)];
    const span = words.length * 2 + 4;
    let best = 0;
    for (const w of distinct) {
      for (const p of at.get(w) ?? []) {
        let n = 0;
        for (const d of distinct) {
          const list = at.get(d);
          if (list && has(list, p, p + span)) n++;
        }
        if (n > best) best = n;
      }
    }
    return best >= Math.ceil(distinct.length * KNOWN_SHARE);
  };
}

/**
 * One picture's lines against the page text. When most of its words are already there (a scan with
 * a text layer, a background under text) the known lines are dropped. Otherwise the picture is its
 * own content, like a chart whose numbers the prose also mentions, and every line stays.
 */
export function keepNewInPicture(lines: string[], pageText: string): string[] {
  const isKnown = knownLineMatcher(pageText);
  let total = 0;
  let known = 0;
  const flags = lines.map((line) => {
    const n = wordsOf(line).length;
    const k = isKnown(line);
    total += n;
    if (k) known += n;
    return k;
  });
  if (total === 0 || known * 2 <= total) return lines;
  return lines.filter((_, i) => !flags[i]);
}

/**
 * The text of a page's pictures, each picture judged alone against the page text, then the
 * confidence and "enough text" rules of {@link imageTextBlock} applied to what is left.
 */
export function pictureText(regions: OcrWord[][][], pageText: string): string {
  const out = regions.flatMap((r) => keepNewInPicture(confidentLines(r), pageText));
  return enoughText(out) ? out.join("\n") : "";
}
