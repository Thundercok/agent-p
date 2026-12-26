/**
 * Joins a page's reconstructed lines into its text. A word broken across two lines with a
 * hyphen ("trans-" / "formers") is joined back into one word so search and the model see
 * "transformers"; inside an existing compound ("state-of-the-" / "art") the hyphen is kept.
 * The hyphen is also kept after an acronym ("LLM-" / "driven"), and when the hyphenated form
 * ("data-driven", lower case) is in `knownHyphenated`, the words seen hyphenated elsewhere.
 */
export function joinPageLines(lines: string[], knownHyphenated?: ReadonlySet<string>): string {
  const out: string[] = [];
  for (const line of lines) {
    const prev = out.length > 0 ? out[out.length - 1] : null;
    if (prev !== null && /^\p{Ll}/u.test(line)) {
      const m = prev.match(/(^|\s)(\S*?)(\p{L}{2,})-$/u);
      if (m) {
        const isCompound = m[2].includes("-");
        // Leading punctuation, as in "(per-", is not part of the word being looked up.
        const word = (m[2] + m[3]).replace(/^[^\p{L}\p{N}]+/u, "");
        const isAcronym = !isCompound && /^\p{Lu}{2,}$/u.test(word);
        // The whole compound after the break: "and-repair", not just "and".
        const next = line.match(/^\p{L}+(?:-\p{L}+)*/u)?.[0] ?? "";
        const isKnown = !!knownHyphenated?.has(`${word}-${next}`.toLowerCase());
        out[out.length - 1] = isCompound || isAcronym || isKnown ? prev + line : prev.slice(0, -1) + line;
        continue;
      }
    }
    out.push(line);
  }
  return out.join("\n");
}

/** Lower-cased hyphenated words ("data-driven") found inside lines, not across a line break. */
export function collectHyphenated(lines: string[], into: Set<string> = new Set()): Set<string> {
  for (const line of lines) {
    for (const m of line.matchAll(/\p{L}+(?:-\p{L}+)+/gu)) into.add(m[0].toLowerCase());
  }
  return into;
}
