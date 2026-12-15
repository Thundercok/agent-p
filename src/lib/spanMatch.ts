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
