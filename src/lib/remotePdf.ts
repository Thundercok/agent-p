import { t, tk } from "./i18n";
/**
 * Where "Open PDF from link" downloads from.
 *
 * With the bundled Node server (`npm run dev` / `npm start`) the app asks its own
 * /api/fetch-pdf proxy, resolved against the page's base path so it also works when the app is
 * served from a sub-path. A static build (GitHub Pages) has no server, so it downloads the PDF
 * directly; that only works for hosts that allow cross-origin downloads (CORS).
 */
export interface RemotePdfOptions {
  /** import.meta.env.BASE_URL, e.g. "/" or "/agent-p/" */
  base: string;
  /** false for static builds without the Node proxy */
  useProxy: boolean;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  /** For tests; defaults to navigator.onLine. */
  online?: () => boolean;
}

export const OFFLINE_LINK = tk("You're offline. Connect to the internet to open a PDF from a link. PDFs you opened before are under Resume reading.");

function isOffline(opts: RemotePdfOptions): boolean {
  if (opts.online) return !opts.online();
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export const DIRECT_DOWNLOAD_BLOCKED = tk(
  "This site doesn't let browsers download its PDFs directly. Download the file to your device, then open it with the Open PDF button."
);

export const SITE_UNREACHABLE = tk(
  "Couldn't reach that site. Check the link and your connection, then try again."
);

/** Reader-facing text for an error code from the download helper (server/fetchPdf.ts). */
export function proxyErrorMessage(data: { code?: unknown; status?: unknown }, httpStatus: number): string {
  switch (data.code) {
    case "MISSING_URL":
    case "BAD_LINK":
      return t("That doesn't look like a PDF link. Links must start with https://.");
    case "BLOCKED_HOST":
      return t("That link points to a private or local address, which can't be opened from here.");
    case "HOST_NOT_FOUND":
      return t("No site was found at that address. Check the link for typos.");
    case "TIMEOUT":
      return t("That site took too long to answer. Try again later.");
    case "TOO_MANY_REDIRECTS":
      return t("That link redirects too many times to reach a PDF.");
    case "UPSTREAM_STATUS":
      return typeof data.status === "number" && data.status > 0 ? httpFailureMessage(data.status) : t(SITE_UNREACHABLE);
    case "TOO_LARGE":
      return t("That PDF is over 200 MB, too big to open from a link. Download it, then open the file.");
    case "NOT_PDF":
      return t("That link opens a web page, not a PDF. Open the page and look for its PDF download link.");
    case "UNREACHABLE":
      return t(SITE_UNREACHABLE);
    default:
      return httpFailureMessage(httpStatus);
  }
}

/**
 * The browser reports a CORS refusal and an unreachable site as the same bare TypeError. A no-cors
 * request tells them apart: it gets an (opaque) answer from a reachable site whatever its CORS rules.
 */
async function siteAnswers(url: string, opts: RemotePdfOptions): Promise<boolean> {
  const doFetch = opts.fetchImpl ?? fetch;
  try {
    await doFetch(url, { method: "HEAD", mode: "no-cors", credentials: "omit", signal: opts.signal });
    return true;
  } catch {
    return false;
  }
}

export function proxyRequestUrl(rawUrl: string, base: string): string {
  const prefix = base.endsWith("/") ? base : `${base}/`;
  return `${prefix}api/fetch-pdf?url=${encodeURIComponent(rawUrl)}`;
}

function checkLink(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(t("That doesn't look like a link."));
  }
  if (parsed.protocol !== "https:") {
    throw new Error(t("Only https:// PDF links are supported."));
  }
  return parsed;
}

/** What a failed download means for the reader, by HTTP status. */
export function httpFailureMessage(status: number): string {
  if (status === 404 || status === 410) {
    return t("There's no PDF at that link anymore (error {status}). Check the link, or find a newer one.", { status });
  }
  if (status === 401 || status === 403) {
    return t("That site only lets signed-in visitors download this PDF (error {status}). Download it in your browser, then open it with the Open PDF button.", { status });
  }
  if (status === 429) return t("That site is getting too many requests right now. Wait a minute, then try again.");
  if (status >= 500) return t("That site had a problem sending the PDF (error {status}). Try again later.", { status });
  return t("Could not fetch the PDF (HTTP {status}).", { status });
}

async function fetchDirect(rawUrl: string, opts: RemotePdfOptions): Promise<Response> {
  const doFetch = opts.fetchImpl ?? fetch;
  let res: Response;
  const url = checkLink(rawUrl).toString();
  try {
    res = await doFetch(url, {
      signal: opts.signal,
      mode: "cors",
      credentials: "omit",
      redirect: "follow",
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    if (isOffline(opts)) throw new Error(t(OFFLINE_LINK));
    if (!(await siteAnswers(url, opts))) throw new Error(t(SITE_UNREACHABLE));
    // The site answers, so the browser refused the download (CORS).
    throw new Error(t(DIRECT_DOWNLOAD_BLOCKED));
  }
  if (!res.ok) throw new Error(httpFailureMessage(res.status));
  return res;
}

export async function fetchRemotePdf(rawUrl: string, opts: RemotePdfOptions): Promise<Response> {
  if (!opts.useProxy) return fetchDirect(rawUrl, opts);

  const doFetch = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(proxyRequestUrl(rawUrl, opts.base), { signal: opts.signal });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    if (isOffline(opts)) throw new Error(t(OFFLINE_LINK));
    throw new Error(t("Couldn't reach the download helper. Check your connection, then try again."));
  }
  const type = res.headers.get("content-type") || "";
  // A static host answers a missing /api route with 404 or with the SPA's index.html.
  if (res.status === 404 || res.status === 405 || type.includes("text/html")) {
    return fetchDirect(rawUrl, opts);
  }
  if (!res.ok) {
    // The helper's own words are English: show the translated text for its error code instead.
    const errData = (await res.json().catch(() => ({}))) as { code?: unknown; status?: unknown };
    throw new Error(proxyErrorMessage(errData, res.status));
  }
  return res;
}

/** A readable file name for a PDF opened from a link ("Attention%20Is.pdf" -> "Attention Is.pdf"). */
export function fileNameFromUrl(rawUrl: string): string {
  let last: string;
  try {
    last = new URL(rawUrl).pathname.split("/").pop() || "";
  } catch {
    return "document.pdf";
  }
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {
    // keep the raw segment when it holds a broken escape
  }
  name = name.replace(/[\\/]/g, "_").replace(/[\u0000-\u001f]/g, "").trim();
  if (!name) return "document.pdf";
  return name.toLowerCase().endsWith(".pdf") ? name : `${name}.pdf`;
}

export const ORIGINAL_DEMO_BOOK_URL = "https://courses.csail.mit.edu/6.042/spring18/mcs.pdf";

/**
 * Where the demo book loads from, or null when it cannot load: a static build has no proxy and
 * the original host does not allow cross-site downloads, so it needs its own mirrored copy.
 */
export function demoBookUrl(opts: {
  demoPdf: string | undefined;
  base: string;
  pageHref: string;
  useProxy: boolean;
}): string | null {
  if (opts.demoPdf) return new URL(`${opts.base}${opts.demoPdf}`, opts.pageHref).href;
  return opts.useProxy ? ORIGINAL_DEMO_BOOK_URL : null;
}

/** Largest PDF the reader downloads from a link (a local file has no limit). */
export const MAX_LINK_PDF_BYTES = 200 * 1024 * 1024;

function tooLarge(maxBytes: number): Error {
  return new Error(
    t("This PDF is too large to open from a link (over {mb} MB). Download it to your device, then open it with the Open PDF button.", { mb: Math.round(maxBytes / (1024 * 1024)) })
  );
}

/**
 * Reads a downloaded PDF into memory, reporting progress and stopping as soon as it passes
 * `maxBytes`, so a huge or endless download cannot exhaust the tab's memory. A response that is
 * not a PDF (a sign-in or error page) is refused with a plain message.
 */
export async function readPdfBody(
  res: Response,
  opts: { maxBytes: number; onProgress?: (received: number, total: number) => void }
): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length") || 0);
  if (declared > opts.maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw tooLarge(opts.maxBytes);
  }
  const chunks: Uint8Array[] = [];
  let received = 0;
  if (res.body) {
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      received += value.byteLength;
      if (received > opts.maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge(opts.maxBytes);
      }
      chunks.push(value);
      opts.onProgress?.(received, declared);
    }
  } else {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > opts.maxBytes) throw tooLarge(opts.maxBytes);
    chunks.push(buf);
    received = buf.byteLength;
    opts.onProgress?.(received, declared);
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (!looksLikePdf(bytes)) throw new Error(t(NOT_A_PDF));
  return bytes;
}

export const NOT_A_PDF = tk(
  "That link returned a web page or another file, not a PDF. Open the link in your browser to check it, or download the PDF and open it with the Open PDF button."
);

/** PDF files start with "%PDF-" within their first kilobyte (the proxy applies the same check). */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 1024);
  for (let i = 0; i + 4 < head.length; i++) {
    if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 && head[i + 3] === 0x46 && head[i + 4] === 0x2d) {
      return true;
    }
  }
  return false;
}
