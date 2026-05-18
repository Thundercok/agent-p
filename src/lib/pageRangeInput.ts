export interface PageRange {
  from: number;
  to: number;
}

function parsePage(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return Number(trimmed);
}

/**
 * Page range for the export from the two raw text boxes. An empty box means
 * "from the start" / "to the end", so clearing a box to type a new number
 * never rewrites it.
 */
export function exportRange(fromRaw: string, toRaw: string, pageCount: number): PageRange {
  const last = Math.max(1, Math.floor(pageCount) || 1);
  const clamp = (n: number) => Math.max(1, Math.min(last, n));
  const a = clamp(parsePage(fromRaw) ?? 1);
  const b = clamp(parsePage(toRaw) ?? last);
  return { from: Math.min(a, b), to: Math.max(a, b) };
}
