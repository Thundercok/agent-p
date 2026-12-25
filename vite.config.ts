import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const pdfjsDir = path.join(root, "node_modules", "pdfjs-dist");
const PDFJS_ASSET_DIRS = ["cmaps", "standard_fonts"];

/** Serves pdf.js CMaps and standard fonts at <base>pdfjs/ in dev and copies them into the build. */
function pdfjsAssets(): Plugin {
  let outDir = "dist";
  let base = "/";
  return {
    name: "pdfjs-assets",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      base = config.base;
    },
    configureServer(server) {
      const prefix = `${base}pdfjs/`;
      server.middlewares.use((req, res, next) => {
        const url = (req.url || "").split("?")[0];
        if (!url.startsWith(prefix)) return next();
        const rel = decodeURIComponent(url.slice(prefix.length));
        const [dir, file] = rel.split("/");
        if (!PDFJS_ASSET_DIRS.includes(dir) || !file || file.includes("..")) return next();
        const full = path.join(pdfjsDir, dir, file);
        if (!fs.existsSync(full)) return next();
        res.setHeader("Content-Type", "application/octet-stream");
        fs.createReadStream(full).pipe(res);
      });
    },
    closeBundle() {
      for (const dir of PDFJS_ASSET_DIRS) {
        fs.cpSync(path.join(pdfjsDir, dir), path.join(outDir, "pdfjs", dir), { recursive: true });
      }
    },
  };
}

// GitHub Pages serves a project site under /<repo>/; the Pages workflow sets BASE_PATH.
const base = process.env.BASE_PATH || "/";

export default defineConfig({
  base,
  plugins: [react(), tailwindcss(), pdfjsAssets()],
  server: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
    hmr: false,
  },
  worker: {
    format: "es",
  },
  optimizeDeps: {
    exclude: ["pdfjs-dist", "@huggingface/transformers", "onnxruntime-web"],
  },
});
