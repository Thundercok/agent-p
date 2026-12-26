import { t } from "./i18n";
/** Small text helpers for what the on-device model writes and how its errors read. */

/**
 * The generator stops after a fixed number of tokens, which can cut a sentence in half.
 * Keeps text up to the last complete sentence; with no complete sentence, marks the cut.
 */
export function trimToSentence(text: string): string {
  const t = text.trim();
  if (!t || /[.!?…。」)"”']$/.test(t)) return t;
  const re = /[.!?…](?=["”')\]]?\s)/g;
  let last = -1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) last = m.index + 1;
  if (last >= 20) {
    const close = /^["”')\]]/.exec(t.slice(last));
    return t.slice(0, last + (close ? 1 : 0)).trim();
  }
  return `${t}…`;
}

/** Turns library error text into something a reader can act on. */
export function friendlyModelError(raw: unknown): string {
  const msg = (raw instanceof Error ? raw.message : String(raw ?? "")).toLowerCase();
  if (/fetch|network|load failed|failed to download|err_internet|offline|404|503|could not locate file/.test(msg)) {
    return t("Couldn't download the AI model. Check your connection, then press Retry.");
  }
  if (/memory|allocation|out of range|rangeerror|oom/.test(msg)) {
    return t("This device ran out of memory for the AI model. Close other tabs, then press Retry.");
  }
  if (/quota|storage/.test(msg)) {
    return t("The browser has no space left to keep the AI model. Free some space, then press Retry.");
  }
  if (/scanned|no selectable text/.test(msg)) {
    return t("This page has no selectable text (it may be a scanned image).");
  }
  return t("The AI model stopped with an error. Press Retry to try again.");
}

const VI_LETTERS = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/giu;

/** True when the text reads as Vietnamese (enough letters that only Vietnamese uses). */
export function looksVietnamese(text: string): boolean {
  const sample = text.normalize("NFC").slice(0, 4000);
  const letters = sample.match(/\p{L}/gu)?.length ?? 0;
  if (letters < 20) return false;
  const vi = sample.match(VI_LETTERS)?.length ?? 0;
  return vi / letters >= 0.03;
}

/** True when most of the first readable pages read as Vietnamese. */
export function documentLooksVietnamese(pages: ReadonlyArray<{ text: string } | undefined>): boolean {
  let seen = 0;
  let vi = 0;
  for (const p of pages) {
    if (!p || (p.text.match(/\p{L}/gu)?.length ?? 0) < 20) continue;
    seen++;
    if (looksVietnamese(p.text)) vi++;
    if (seen >= 8) break;
  }
  return seen > 0 && vi * 2 > seen;
}

/**
 * Language for OCR. The document's own text decides; the interface language is used only when the
 * document has no text to judge from.
 */
export function pickOcrLang(
  pages: ReadonlyArray<{ text: string } | undefined>,
  uiLang: string
): "eng" | "eng+vie" {
  const hasText = pages.some((p) => p && (p.text.match(/\p{L}/gu)?.length ?? 0) >= 20);
  const vi = hasText ? documentLooksVietnamese(pages) : uiLang === "vi";
  return vi ? "eng+vie" : "eng";
}
