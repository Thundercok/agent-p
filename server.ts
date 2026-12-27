import express from "express";
import type { Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleFetchPdf } from "./server/fetchPdf.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const app = express();

  // Safe remote PDF proxy so users can open real public PDFs (e.g. arXiv papers, specs) by URL
  app.get("/api/fetch-pdf", (req, res) => handleFetchPdf(req, res));

  const production =
    process.env.NODE_ENV === "production" || process.argv.includes("--production");
  if (production) {
    const distDir = path.resolve(__dirname, "dist");
    if (!fs.existsSync(path.join(distDir, "index.html"))) {
      throw new Error("No production build in dist/. Run `npm run build` first.");
    }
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

  // The download helper fetches any https link for whoever can reach it: by default only this
  // computer can. Set HOST=0.0.0.0 to share it on a network you trust.
  const HOST = process.env.HOST || "127.0.0.1";
  app.listen(PORT, HOST, () => {
    console.log(`PDF Reader running at http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
