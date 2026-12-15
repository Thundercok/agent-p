import { t } from "./i18n";
/** Pure helpers for opening PDFs: link input and plain error wording. */

/**
 * Turns what people paste into a link the reader can download: adds https:// when the scheme is
 * missing ("arxiv.org/pdf/1706.03762"), and keeps everything else for checkLink to judge.
 */
export function normalizeLinkInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  return `https://${trimmed}`;
}

/** Plain words for the errors pdf.js gives when a file cannot be opened. */
export function friendlyOpenError(err: unknown): string {
  const name = (err as { name?: string } | null)?.name || "";
  const message = err instanceof Error ? err.message : "";
  if (name === "PasswordCancelled" || name === "PasswordException" || /password/i.test(message)) {
    return t("This PDF is locked with a password. Open it again and type the password to read it.");
  }
  if (name === "InvalidPDFException" || /invalid pdf|pdf structure|missing pdf/i.test(message)) {
    return t("This file isn't a readable PDF. It may be damaged or only partly downloaded.");
  }
  if (message) return message;
  return t("Could not read this file. Make sure it is a valid, unencrypted PDF.");
}

/** "Opening big.pdf (124 MB)…" */
export function openingLabel(fileName: string, bytes: number | null): string {
  if (!bytes || bytes <= 0) return t("Opening {name}…", { name: fileName });
  const mb = bytes / (1024 * 1024);
  const size = mb >= 1 ? `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return t("Opening {name} ({size})…", { name: fileName, size });
}
