import https from "node:https";
import type { IncomingMessage } from "node:http";
import type { Request, Response } from "express";
import { makeSafeLookup, parseRemotePdfUrl } from "./ssrf.ts";

// Same cap as the app's MAX_LINK_PDF_BYTES (src/lib/remotePdf.ts): the body is streamed, never buffered.
export const MAX_REMOTE_PDF_BYTES = 200 * 1024 * 1024;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 45_000;

type Requester = typeof https.get;

/** Opens the remote PDF, following up to four redirects; every hop is checked at connect time. */
export async function openUpstream(
  rawUrl: string,
  get: Requester = https.get,
  lookup = makeSafeLookup()
): Promise<IncomingMessage> {
  let current = parseRemotePdfUrl(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const upstream = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = get(
        current,
        {
          lookup,
          timeout: TIMEOUT_MS,
          headers: { "User-Agent": "PDF-Reader/1.0", Accept: "application/pdf,*/*;q=0.8" },
        },
        resolve
      );
      req.on("timeout", () => req.destroy(new Error("The PDF host did not answer in time.")));
      req.on("error", reject);
    });
    const status = upstream.statusCode ?? 0;
    const location = upstream.headers.location;
    if (status >= 300 && status < 400 && location) {
      upstream.resume();
      current = parseRemotePdfUrl(new URL(location, current).toString());
      continue;
    }
    return upstream;
  }
  throw new Error("Too many redirects.");
}

export async function handleFetchPdf(req: Request, res: Response): Promise<void> {
  const rawUrl = typeof req.query.url === "string" ? req.query.url.trim() : "";
  if (!rawUrl) {
    res.status(400).json({ error: "Missing url parameter." });
    return;
  }

  let upstream: IncomingMessage;
  try {
    upstream = await openUpstream(rawUrl);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to fetch remote PDF." });
    return;
  }

  const status = upstream.statusCode ?? 0;
  if (status < 200 || status >= 300) {
    upstream.resume();
    res.status(502).json({ error: `Could not fetch remote PDF (HTTP ${status || "error"}).` });
    return;
  }

  const contentLen = Number(upstream.headers["content-length"] || 0);
  if (contentLen > MAX_REMOTE_PDF_BYTES) {
    upstream.destroy();
    res.status(413).json({ error: "Remote PDF exceeds 200 MB limit." });
    return;
  }

  res.on("close", () => upstream.destroy());

  let head = Buffer.alloc(0);
  let headersSent = false;
  let total = 0;
  const startStreaming = (): boolean => {
    if (!head.subarray(0, 1024).toString("latin1").includes("%PDF-")) {
      upstream.destroy();
      res.status(422).json({ error: "That URL did not return a valid PDF document." });
      return false;
    }
    res.setHeader("Content-Type", "application/pdf");
    // Upstream bytes are only checked for "%PDF-" in the first 1 KB: never let a browser sniff them as HTML.
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", "attachment");
    res.setHeader("Cache-Control", "public, max-age=1800");
    if (contentLen > 0) res.setHeader("Content-Length", String(contentLen));
    headersSent = true;
    res.write(head);
    head = Buffer.alloc(0);
    return true;
  };

  try {
    for await (const chunk of upstream as AsyncIterable<Buffer>) {
      total += chunk.byteLength;
      if (total > MAX_REMOTE_PDF_BYTES) {
        upstream.destroy();
        if (!headersSent) res.status(413).json({ error: "Remote PDF exceeds 200 MB limit." });
        else res.destroy();
        return;
      }
      if (headersSent) {
        res.write(chunk);
        continue;
      }
      head = Buffer.concat([head, chunk]);
      if (head.byteLength < 1024 && (contentLen === 0 || contentLen > head.byteLength)) continue;
      if (!startStreaming()) return;
    }
    if (!headersSent) {
      if (!startStreaming()) return;
    }
    res.end();
  } catch (err) {
    if (!headersSent) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Failed to stream PDF." });
    } else {
      res.destroy();
    }
  }
}
