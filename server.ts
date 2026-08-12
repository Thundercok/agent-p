import express from "express";
import type { Request, Response } from "express";
import dns from "node:dns/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_REMOTE_PDF_BYTES = 60 * 1024 * 1024;

function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (
      lower === "::1" ||
      lower === "::" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("fe80") ||
      lower.startsWith("::ffff:127.") ||
      lower.startsWith("::ffff:10.") ||
      lower.startsWith("::ffff:192.168.") ||
      lower.startsWith("::ffff:169.254.")
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafeRemoteUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Only https:// PDF links are supported.");
  }
  if (!parsed.hostname || parsed.hostname === "localhost") {
    throw new Error("Host is not allowed.");
  }
  const records = await dns.lookup(parsed.hostname, { all: true });
  if (!records.length) {
    throw new Error("Could not resolve host.");
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error("Private or internal network addresses are blocked.");
    }
  }
  return parsed;
}

async function startServer() {
  const app = express();

  // Safe remote PDF proxy so users can open real public PDFs (e.g. arXiv papers, specs) by URL
  app.get("/api/fetch-pdf", async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === "string" ? req.query.url.trim() : "";
    if (!rawUrl) {
      res.status(400).json({ error: "Missing url parameter." });
      return;
    }

    try {
      let currentUrl = await assertSafeRemoteUrl(rawUrl);
      let upstream: globalThis.Response | null = null;

      for (let hops = 0; hops < 4; hops++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 45000);
        try {
          upstream = await fetch(currentUrl.toString(), {
            redirect: "manual",
            signal: controller.signal,
            headers: {
              "User-Agent": "PDF-Reader/1.0",
              Accept: "application/pdf,*/*;q=0.8",
            },
          });
        } finally {
          clearTimeout(timer);
        }

        if (
          upstream.status >= 300 &&
          upstream.status < 400 &&
          upstream.headers.get("location")
        ) {
          const next = new URL(upstream.headers.get("location")!, currentUrl);
          currentUrl = await assertSafeRemoteUrl(next.toString());
          continue;
        }
        break;
      }

      if (!upstream || !upstream.ok) {
        res
          .status(502)
          .json({ error: `Could not fetch remote PDF (HTTP ${upstream?.status ?? "error"}).` });
        return;
      }

      const contentLen = Number(upstream.headers.get("content-length") || 0);
      if (contentLen > MAX_REMOTE_PDF_BYTES) {
        res.status(413).json({ error: "Remote PDF exceeds 60 MB limit." });
        return;
      }

      const bodyStream = upstream.body;
      if (!bodyStream) {
        res.status(502).json({ error: "Upstream PDF returned an empty body." });
        return;
      }

      const reader = bodyStream.getReader();
      let totalReceived = 0;
      let headersSent = false;
      let firstChunkBuffer = new Uint8Array(0);

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          totalReceived += value.byteLength;
          if (totalReceived > MAX_REMOTE_PDF_BYTES) {
            await reader.cancel();
            if (!headersSent) {
              res.status(413).json({ error: "Remote PDF exceeds 60 MB limit." });
            } else {
              res.end();
            }
            return;
          }

          if (!headersSent) {
            const combined = new Uint8Array(firstChunkBuffer.byteLength + value.byteLength);
            combined.set(firstChunkBuffer, 0);
            combined.set(value, firstChunkBuffer.byteLength);
            firstChunkBuffer = combined;

            if (firstChunkBuffer.byteLength < 1024 && contentLen > 1024) {
              continue;
            }

            const head = Buffer.from(firstChunkBuffer.slice(0, 1024)).toString("latin1");
            if (!head.includes("%PDF-")) {
              await reader.cancel();
              res.status(422).json({ error: "That URL did not return a valid PDF document." });
              return;
            }

            res.setHeader("Content-Type", "application/pdf");
            res.setHeader("Cache-Control", "public, max-age=1800");
            if (contentLen > 0) {
              res.setHeader("Content-Length", String(contentLen));
            }
            headersSent = true;
            res.write(Buffer.from(firstChunkBuffer));
            firstChunkBuffer = new Uint8Array(0);
          } else {
            res.write(Buffer.from(value));
          }
        }

        if (!headersSent) {
          const head = Buffer.from(firstChunkBuffer.slice(0, 1024)).toString("latin1");
          if (!head.includes("%PDF-")) {
            res.status(422).json({ error: "That URL did not return a valid PDF document." });
            return;
          }
          res.setHeader("Content-Type", "application/pdf");
          res.setHeader("Cache-Control", "public, max-age=1800");
          res.setHeader("Content-Length", String(firstChunkBuffer.byteLength));
          res.end(Buffer.from(firstChunkBuffer));
        } else {
          res.end();
        }
      } catch (streamErr) {
        if (!headersSent) {
          const msg = streamErr instanceof Error ? streamErr.message : "Failed to stream PDF.";
          res.status(502).json({ error: msg });
        } else {
          res.end();
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch remote PDF.";
      if (!res.headersSent) {
        res.status(400).json({ error: msg });
      }
    }
  });

  if (process.env.NODE_ENV === "production") {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
    });

    // HMR is disabled in this environment; serve a zero-WebSocket Vite client shim
    // so CSS injection works normally without Vite's client throwing WebSocket errors.
    app.get("/@vite/client", (_req: Request, res: Response) => {
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  if (typeof document === "undefined") return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  if (typeof document === "undefined") return;
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) { return url; }
const BaseElement = typeof HTMLElement !== "undefined" ? HTMLElement : class {};
export class ErrorOverlay extends BaseElement {}
`);
    });

    app.use(vite.middlewares);
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`PDF Reader running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
