/**
 * Local-only context preparation for copying clean, low-token text into external AI tools.
 * Zero network calls, zero API keys.
 */
export type AiContextMode = "clean" | "compact" | "markdown";

export interface PreparedAiContext {
  text: string;
  chars: number;
  words: number;
  tokens: number;
  rawTokens: number;
  savedPct: number;
}

/**
 * Rough client-side token estimate tuned for English, Vietnamese, and Markdown/code.
 * Avoids shipping a multi-MB tokenizer while staying within ~15% of BPE counts.
 */
export function estimateTokens(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  const wordChunks = clean.split(/\s+/).filter(Boolean);
  // Punctuation/symbols and accented Vietnamese words split slightly more than plain ASCII words.
  const nonAscii = (clean.match(/[^\x00-\x7F]/g) || []).length;
  const byChars = Math.ceil((clean.length + nonAscii * 0.45) / 4);
  const byWords = Math.ceil(wordChunks.length * 1.32);
  return Math.max(1, Math.round((byChars + byWords) / 2));
}

export function cleanExtractedText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    // Rejoin simple OCR/PDF line-end hyphenated English words ("informa-\ntion" -> "information").
    .replace(/([A-Za-z]{2,})-\n([a-z]{2,})/g, "$1$2")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, "").replace(/\t/g, "  "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function compactForTokens(raw: string): string {
  const cleaned = cleanExtractedText(raw);
  if (!cleaned) return "";
  return cleaned
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    // Drop purely decorative horizontal rules/separators that waste tokens.
    .filter((line) => line.length > 0 && !/^[-_=*─—]{3,}$/.test(line))
    .join("\n")
    .trim();
}

export function formatAiContext(input: {
  title: string;
  body: string;
  mode: AiContextMode;
}): PreparedAiContext {
  const rawTokens = estimateTokens(input.body);
  let text = "";
  const title = input.title.trim();

  if (input.mode === "compact") {
    const body = compactForTokens(input.body);
    text = title && body ? `[${title}]\n${body}` : body;
  } else if (input.mode === "markdown") {
    const body = cleanExtractedText(input.body);
    text = title && body ? `# ${title}\n\n${body}` : body;
  } else {
    text = cleanExtractedText(input.body);
  }

  const tokens = estimateTokens(text);
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  const savedPct =
    rawTokens > 0 && tokens < rawTokens
      ? Math.round(((rawTokens - tokens) / rawTokens) * 100)
      : 0;

  return {
    text,
    chars: text.length,
    words,
    tokens,
    rawTokens,
    savedPct,
  };
}

export function formatBatchExportText(
  items: ReadonlyArray<{ name: string; text: string }>,
  format: "txt" | "md"
): string {
  const nonEmpty = items.filter((item) => item.text.trim().length > 0);
  if (nonEmpty.length === 0) return "";
  if (nonEmpty.length === 1 && format === "txt") {
    return nonEmpty[0].text.trim() + "\n";
  }
  if (format === "md") {
    return (
      nonEmpty
        .map((item) => `## ${item.name}\n\n${item.text.trim()}`)
        .join("\n\n---\n\n") + "\n"
    );
  }
  return (
    nonEmpty
      .map((item) => `=== ${item.name} ===\n\n${item.text.trim()}`)
      .join("\n\n") + "\n"
  );
}
