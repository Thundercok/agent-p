/**
 * Joins a page's reconstructed lines into its text. A word broken across two lines with a
 * hyphen ("trans-" / "formers") is joined back into one word so search and the model see
 * "transformers"; inside an existing compound ("state-of-the-" / "art") the hyphen is kept.
 */
export function joinPageLines(lines: string[]): string {
  const out: string[] = [];
  for (const line of lines) {
    const prev = out.length > 0 ? out[out.length - 1] : null;
    if (prev !== null && /^\p{Ll}/u.test(line)) {
      const m = prev.match(/(^|\s)(\S*?)(\p{L}{2,})-$/u);
      if (m) {
        const isCompound = m[2].includes("-");
        out[out.length - 1] = isCompound ? prev + line : prev.slice(0, -1) + line;
        continue;
      }
    }
    out.push(line);
  }
  return out.join("\n");
}
