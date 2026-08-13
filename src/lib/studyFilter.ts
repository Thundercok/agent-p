function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().trim();
}

/**
 * Filter for pins, highlights and notes. A page reference ("3", "p.3", "page 3", a printed label
 * such as "iv") matches that page exactly instead of every page whose number contains the digit;
 * anything else is searched in the item's text.
 */
export function matchesStudyQuery(
  rawQuery: string,
  item: { page: number; label?: string; texts?: string[] }
): boolean {
  const q = fold(rawQuery).replace(/\s+/g, " ");
  if (!q) return true;
  // "pi" or "pill" are words to search for, not "p" + a Roman page label.
  const ref = q.match(/^(?:(?:p\.|page|trang)\s*|p\s+)?(\d+|[ivxlcdm]+)$/) || q.match(/^p(\d+)$/);
  if (ref) {
    const token = ref[1];
    if (/^\d+$/.test(token) && Number(token) === item.page) return true;
    if (item.label && fold(item.label) === token) return true;
    if (/^\d+$/.test(token) || q !== token) return false;
  }
  return (item.texts || []).some((t) => fold(t).replace(/\s+/g, " ").includes(q));
}
