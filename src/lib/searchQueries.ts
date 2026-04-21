/**
 * Query for "Find definition" on a selected term. The old wording ("definition and introduction
 * of …") switched on the Introduction intent and sent readers to the first pages; quoting the
 * term instead favours pages that contain it word for word.
 */
export function definitionQuery(selectedText: string): string {
  const term = selectedText
    .replace(/["“”]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100)
    .trim();
  return `"${term}" definition defined`;
}
