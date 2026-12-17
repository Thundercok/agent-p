/**
 * What the "go to page" box means: a PDF page number ("42", "p. 42") or a printed page label
 * ("iv", "A-3"). Anything else, such as "12abc" or "4.7", is rejected instead of being read as
 * its leading digits.
 */
export function resolvePageInput(raw: string, totalPages: number, labels: string[]): number | null {
  const clean = raw.trim();
  if (!clean || totalPages <= 0) return null;
  const numbered = clean.match(/^(?:p\.?\s*|page\s+|trang\s+)?(\d+)$/i);
  if (numbered) {
    const n = Number(numbered[1]);
    return n >= 1 && n <= totalPages ? n : null;
  }
  if (labels.length === totalPages) {
    const stripped = clean.replace(/^(?:p\.?\s*|page\s+|trang\s+)/i, "").trim().toLowerCase();
    const idx = labels.findIndex((l) => l.toLowerCase() === stripped);
    if (idx !== -1) return idx + 1;
  }
  return null;
}
