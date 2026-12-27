import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import crypto from "node:crypto";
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

/** Files the service worker fetches at install on top of what index.html names: opening a saved PDF offline needs them. */
export const OFFLINE_PRECACHE = [/^assets\/pdf-[\w-]+\.js$/, /^assets\/pdf\.worker[\w.-]*\.m?js$/, /^assets\/(ExportModal|ShortcutsModal)-[\w-]+\.js$/];

/**
 * Stamps dist/sw.js with this build: a cache name from the hash of the built file names (they carry
 * content hashes) and the list of files to pre-cache.
 */
function serviceWorkerBuild(): Plugin {
  let outDir = "dist";
  return {
    name: "sw-build-stamp",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const swPath = path.join(outDir, "sw.js");
      if (!fs.existsSync(swPath)) return;
      const files = fs.readdirSync(path.join(outDir, "assets")).map((f) => `assets/${f}`).sort();
      const html = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
      const version = crypto.createHash("sha256").update(files.join("\n")).update(html).digest("hex").slice(0, 12);
      const precache = files.filter((f) => OFFLINE_PRECACHE.some((re) => re.test(f)));
      const sw = fs
        .readFileSync(swPath, "utf8")
        .replace('const CACHE = "agentp-app-dev";', `const CACHE = "agentp-app-${version}";`)
        .replace("const PRECACHE = [];", `const PRECACHE = ${JSON.stringify(precache)};`);
      fs.writeFileSync(swPath, sw);
    },
  };
}

// GitHub Pages serves a project site under /<repo>/; the Pages workflow sets BASE_PATH.
const base = process.env.BASE_PATH || "/";

export default defineConfig({
  base,
  plugins: [react(), tailwindcss(), pdfjsAssets(), serviceWorkerBuild()],
  server: {
    // Local only unless HOST is set (e.g. HOST=0.0.0.0 for a cloud preview).
    host: process.env.HOST || "localhost",
    port: 3000,
    allowedHosts: process.env.HOST ? true : undefined,
    hmr: false,
  },
  worker: {
    format: "es",
  },
  optimizeDeps: {
    exclude: ["pdfjs-dist", "@huggingface/transformers", "onnxruntime-web"],
  },
});
