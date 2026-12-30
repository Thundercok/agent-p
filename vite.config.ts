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

/**
 * What the service worker fetches at install on top of what index.html names, so a saved PDF opens
 * offline after a visit to the start screen only: the reader's lazily loaded views and pdf.js (with
 * every chunk and stylesheet they import), plus the pdf.js worker.
 */
export const OFFLINE_ENTRY_MODULES = [
  /\/src\/App\.tsx$/,
  /\/src\/components\/(ContinuousPdfViewer|ReaderLens|SplitReferencePane|ContentsSidebar|ReadingStudioMenu|ExportModal|ShortcutsModal|LibrarySearchModal|StorageDiagnostics)\.tsx$/,
  /\/pdfjs-dist\/(legacy\/)?build\/pdf\.mjs$/,
];
export const OFFLINE_ASSETS = [/^assets\/pdf\.worker[\w.-]*\.m?js$/, /^assets\/textIndexWorker[\w.-]*\.m?js$/];

type BundleChunk = {
  type: "chunk";
  fileName: string;
  moduleIds?: string[];
  imports: string[];
  viteMetadata?: { importedCss?: Set<string> };
};

/** File names of the chunks whose module matches, with their static imports and CSS. */
export function offlineClosure(bundle: Record<string, { type: string; fileName: string }>): string[] {
  const chunks = Object.values(bundle).filter((c): c is BundleChunk => c.type === "chunk");
  const byFile = new Map(chunks.map((c) => [c.fileName, c]));
  const out = new Set<string>();
  const add = (c: BundleChunk) => {
    if (out.has(c.fileName)) return;
    out.add(c.fileName);
    for (const css of c.viteMetadata?.importedCss ?? []) out.add(css);
    for (const dep of c.imports) {
      const next = byFile.get(dep);
      if (next) add(next);
    }
  };
  // Match on every module in the chunk: Rollup may merge a lazy view into a shared chunk with no facade.
  for (const c of chunks) {
    const ids = (c.moduleIds ?? []).map((id) => id.replace(/\\/g, "/"));
    if (ids.some((id) => OFFLINE_ENTRY_MODULES.some((re) => re.test(id)))) add(c);
  }
  for (const f of Object.values(bundle)) {
    if (f.type === "asset" && OFFLINE_ASSETS.some((re) => re.test(f.fileName))) out.add(f.fileName);
  }
  return [...out].sort();
}

/**
 * Stamps dist/sw.js with this build: a cache name from the hash of the built file names (they carry
 * content hashes) and the list of files to pre-cache.
 */
function serviceWorkerBuild(): Plugin {
  let outDir = "dist";
  let precache: string[] = [];
  return {
    name: "sw-build-stamp",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    generateBundle(_options, bundle) {
      precache = offlineClosure(bundle as unknown as Record<string, { type: string; fileName: string }>);
    },
    closeBundle() {
      const swPath = path.join(outDir, "sw.js");
      if (!fs.existsSync(swPath)) return;
      const files = fs.readdirSync(path.join(outDir, "assets")).map((f) => `assets/${f}`).sort();
      const html = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
      const version = crypto.createHash("sha256").update(files.join("\n")).update(html).digest("hex").slice(0, 12);
      const sw = fs
        .readFileSync(swPath, "utf8")
        .replace('const CACHE = "agentp-app-dev";', `const CACHE = "agentp-app-${version}";`)
        .replace("const PRECACHE = [];", `const PRECACHE = ${JSON.stringify(precache.filter((f) => files.includes(f)))};`);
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
  esbuild: {
    drop: ["debugger"],
    legalComments: "none",
  },
  build: {
    target: "es2022",
    minify: "esbuild",
    rollupOptions: {
      treeshake: {
        moduleSideEffects: "no-external",
        propertyReadSideEffects: false,
        tryCatchDeoptimization: false,
      },
      output: {
        manualChunks(id) {
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/scheduler/")
          ) {
            return "react-vendor";
          }
          return undefined;
        },
      },
    },
  },
  worker: {
    format: "es",
  },
  optimizeDeps: {
    exclude: ["pdfjs-dist", "@huggingface/transformers", "onnxruntime-web"],
  },
});
