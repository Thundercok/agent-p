/**
 * Finds which text-layer spans of a rendered page hold a saved highlight or search phrase.
 * Works on normalized span text (accents folded, lower case), so Vietnamese, CJK and long
 * multi-line highlights all map back onto the page.
 */
export interface SpanRange {
  start: number;
  end: number;
}

const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const CJK_RUNS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;

export function normalizeForMatch(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .normalize("NFC");
}

/** Words to look for; Chinese/Japanese runs (no spaces) become overlapping character pairs. */
export function phraseWords(phrase: string): string[] {
  const out: string[] = [];
  for (const word of normalizeForMatch(phrase).split(/[^\p{L}\p{N}]+/u)) {
    if (!word) continue;
    if (!CJK_CHAR.test(word)) {
      if (word.length >= 2) out.push(word);
      continue;
    }
    for (const run of word.match(CJK_RUNS) || []) {
      if (!CJK_CHAR.test(run)) {
        if (run.length >= 2) out.push(run);
        continue;
      }
      const chars = Array.from(run);
      if (chars.length === 1) out.push(run);
      for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i] + chars[i + 1]);
    }
  }
  return out;
}

function bestCluster(normSpans: string[], words: string[], from: number): SpanRange | null {
  const windowSize = Math.min(18, Math.max(2, words.length + 3));
  const exact = words.slice(0, 3).join(" ");
  let best: SpanRange | null = null;
  let bestScore = 0;
  for (let i = from; i < normSpans.length; i++) {
    if (!normSpans[i]) continue;
    let combined = "";
    // Spans glued with no space too: a word hyphenated across lines, or Chinese/Japanese text
    // given one character per span, only reads whole that way.
    let tight = "";
    const endLimit = Math.min(normSpans.length, i + windowSize);
    for (let j = i; j < endLimit; j++) {
      if (!normSpans[j]) continue;
      combined = combined ? `${combined} ${normSpans[j]}` : normSpans[j];
      tight += normSpans[j];
      let matched = 0;
      for (const w of words) if (combined.includes(w) || tight.includes(w)) matched++;
      if (matched === 0) continue;
      const exactHit = combined.includes(exact) || tight.includes(exact.replace(/ /g, ""));
      const score = (matched / words.length) * 10 + (exactHit ? 1.5 : 0) - (j - i + 1) * 0.14;
      if (score > bestScore && matched >= Math.min(2, words.length)) {
        bestScore = score;
        best = { start: i, end: j };
      }
    }
  }
  return best;
}

const EDGE_WORDS = 8;

export function findHighlightSpans(normSpans: string[], phrase: string): SpanRange | null {
  const words = phraseWords(phrase.trim());
  if (words.length === 0 || normSpans.length === 0) return null;

  if (words.length <= 14) {
    const hit = bestCluster(normSpans, words, 0);
    if (hit) return hit;
  } else {
    // Long highlight: anchor its first and last words and paint everything in between.
    const head = bestCluster(normSpans, words.slice(0, EDGE_WORDS), 0);
    if (head) {
      const tail = bestCluster(normSpans, words.slice(-EDGE_WORDS), head.start);
      if (tail && tail.end >= head.end && tail.end - head.start <= Math.max(40, words.length * 2)) {
        return { start: head.start, end: tail.end };
      }
      return head;
    }
  }

  const primary = words[0];
  const minLen = CJK_CHAR.test(primary) ? 2 : 4;
  if (primary.length < minLen) return null;
  for (let k = 0; k < normSpans.length; k++) {
    if (normSpans[k].includes(primary)) return { start: k, end: k };
  }
  return null;
}

function bestUnmaskedCluster(
  normSpans: string[],
  words: string[],
  used: Uint8Array
): SpanRange | null {
  const windowSize = Math.min(18, Math.max(2, words.length + 3));
  const exact = words.slice(0, 3).join(" ");
  const minNeeded = Math.min(2, words.length);
  let best: SpanRange | null = null;
  let bestScore = 0;

  for (let i = 0; i < normSpans.length; i++) {
    if (used[i] || !normSpans[i]) continue;
    let combined = "";
    let tight = "";
    const endLimit = Math.min(normSpans.length, i + windowSize);
    for (let j = i; j < endLimit; j++) {
      if (used[j]) break;
      if (!normSpans[j]) continue;
      combined = combined ? `${combined} ${normSpans[j]}` : normSpans[j];
      tight += normSpans[j];
      let matched = 0;
      for (const w of words) if (combined.includes(w) || tight.includes(w)) matched++;
      if (matched < minNeeded) continue;
      const coverage = matched / words.length;
      if (words.length >= 3 && coverage < 0.55) continue;
      const exactHit = combined.includes(exact) || tight.includes(exact.replace(/ /g, ""));
      const score = coverage * 10 + (exactHit ? 1.5 : 0) - (j - i + 1) * 0.14;
      if (score > bestScore) {
        bestScore = score;
        best = { start: i, end: j };
      }
    }
  }
  return best;
}

/**
 * Finds ALL non-overlapping simultaneous occurrences of `phrase` across a page's normalized spans,
 * sorted in top-to-bottom reading order. Used by ContinuousPdfViewer to render multiple simultaneous
 * search matches with a cascading entrance animation.
 */
export function findAllHighlightSpans(
  normSpans: string[],
  phrase: string,
  maxMatches = 12
): SpanRange[] {
  const words = phraseWords(phrase.trim());
  if (words.length === 0 || normSpans.length === 0 || maxMatches <= 0) return [];

  if (words.length === 1) {
    const token = words[0];
    const minLen = CJK_CHAR.test(token) ? 2 : 3;
    if (token.length < minLen) return [];
    const hits: SpanRange[] = [];
    for (let k = 0; k < normSpans.length && hits.length < maxMatches; k++) {
      if (normSpans[k] && normSpans[k].includes(token)) {
        hits.push({ start: k, end: k });
      }
    }
    return hits;
  }

  const primary = findHighlightSpans(normSpans, phrase);
  if (!primary) return [];

  const results: SpanRange[] = [primary];
  const used = new Uint8Array(normSpans.length);
  const markUsed = (r: SpanRange) => {
    for (let k = r.start; k <= r.end && k < used.length; k++) used[k] = 1;
  };
  markUsed(primary);

  const searchWords = words.length <= 8 ? words : words.slice(0, 6);
  while (results.length < maxMatches) {
    const next = bestUnmaskedCluster(normSpans, searchWords, used);
    if (!next) break;
    results.push(next);
    markUsed(next);
  }

  results.sort((a, b) => a.start - b.start);
  return results;
}

