/** Exact-text find across the whole PDF, for a query typed in quotes: counts every occurrence. */
import type { PageMatch } from "../types";

export interface ExactFindResult {
  phrase: string;
  total: number;
  matches: PageMatch[];
  /** Index into matches of the first page at or after the page being read, so Next goes forward. */
  startIndex: number;
}

/** The phrase inside a query that is only one quoted phrase, like "gradient clipping". */
export function quotedPhrase(query: string): string | null {
  const m = query.trim().match(/^["“”]([^"“”]{2,200})["“”]$/);
  if (!m) return null;
  const phrase = m[1].replace(/\s+/g, " ").trim();
  return phrase.length >= 2 ? phrase : null;
}

function fold(text: string): string {
  return text.normalize("NFC").toLocaleLowerCase().replace(/\s+/g, " ");
}

export function countOccurrences(haystack: string, phrase: string): number {
  const h = fold(haystack);
  const n = fold(phrase);
  if (!n) return 0;
  let count = 0;
  let from = 0;
  while (true) {
    const at = h.indexOf(n, from);
    if (at < 0) break;
    count += 1;
    from = at + n.length;
  }
  return count;
}

export function exactFind(
  pages: ReadonlyArray<{ page: number; text: string } | null | undefined>,
  phrase: string,
  currentPage: number
): ExactFindResult {
  const matches: PageMatch[] = [];
  let total = 0;
  for (const p of pages) {
    if (!p || !p.text) continue;
    const count = countOccurrences(p.text, phrase);
    if (count === 0) continue;
    total += count;
    matches.push({
      page: p.page,
      score: count,
      reason: count === 1 ? "Appears once on this page" : `Appears ${count} times on this page`,
      highlight: phrase,
    });
  }
  matches.sort((a, b) => a.page - b.page);
  const after = matches.findIndex((m) => m.page >= currentPage);
  return { phrase, total, matches, startIndex: after >= 0 ? after : 0 };
}

export function exactFindLabel(result: ExactFindResult): string {
  const pages = result.matches.length;
  const times = result.total === 1 ? "once" : `${result.total} times`;
  return `"${result.phrase}" appears ${times} on ${pages} ${pages === 1 ? "page" : "pages"}`;
}
