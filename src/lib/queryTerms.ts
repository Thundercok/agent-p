import type { IndexedPage, OutlineItem } from "../types";
import { foldText } from "./documentCorpus";

/**
 * Query words and section titles shared by the answer modules. Kept apart from extractiveAnswer so
 * deepReasoning and precisionQa can use them without an import cycle.
 */

export const QUESTION_GLUE = new Set([
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with",
  "by", "from", "up", "as", "is", "are", "was", "were", "be", "been", "being", "it",
  "its", "this", "that", "these", "those", "they", "them", "we", "you", "i", "he",
  "she", "do", "does", "did", "can", "could", "would", "should", "will", "about",
  "into", "over", "after", "before", "where", "which", "what", "who", "when", "how",
  "why", "explain", "explains", "define", "definition", "meaning", "compare", "comparison",
  "difference", "differences", "between", "versus", "vs", "page", "pages", "pdf", "book",
  "paper", "chapter", "section", "show", "find", "tell", "give", "me", "there", "here",
  // Vietnamese glue
  "la", "gi", "tai", "sao", "nhu", "the", "nao", "so", "sanh", "khac", "nhau", "giua",
  "va", "voi", "cua", "trong", "cho", "dinh", "nghia", "vi", "du", "chung", "minh",
  "trang", "phan", "muc", "chuong", "tim", "giai", "thich", "noi", "ve",
]);

/** The words of a question that carry its meaning (glue words like "what is the" dropped). */
export function contentTerms(text: string): string[] {
  return foldText(text)
    .split(/[^a-z0-9\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/u)
    .filter((w) => w.length >= 2 && !QUESTION_GLUE.has(w));
}

/** The outline title the page falls under, or the page's first heading. */
export function sectionTitleForPage(pageNum: number, outline: OutlineItem[], page?: IndexedPage): string {
  if (outline.length > 0) {
    let best: OutlineItem | null = null;
    for (const item of outline) {
      if (item.page <= pageNum && (!best || item.page >= best.page)) {
        best = item;
      }
    }
    if (best) return best.title;
  }
  return page?.headings[0] || "";
}
