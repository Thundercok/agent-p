# PDF Reader — Describe to Flip

A minimal, fast web PDF reader built by **Huynh Nhat Huy**, powered by on-device small language models running right in your browser — zero API keys, zero cloud costs.

## What it does

1. **In-Browser Small Language Model (`SmolLM2-135M-Instruct` + `MiniLM-L6` Retrieval)**: Describe any page or question (`⌘K` or `/`), flip straight to the matching page in ~80ms with highlighted anchor text, and read a live-streamed grounded summary from `SmolLM2-135M` inside a floating Reader Lens.
2. **Highlight-to-Ask & Jump-Back Memory**: Select any paragraph or term right on the PDF page to **Explain** it locally or jump to **Where is this defined?** across a 900-page book — with a 1-click **Back to p.X** breadcrumb so you never lose your reading spot.
3. **Built for Massive PDFs**: Virtualized continuous scrolling with a native selectable PDF.js text layer, embedded Table of Contents navigation, and IndexedDB caching of opened PDFs, compact Int8 neural vectors, last-read page, zoom level, and pinned pages.

## Try it online

https://thundercok.github.io/agent-p/ (built from `main` by `.github/workflows/pages.yml`).

GitHub Pages is static, so the online copy has no download proxy: **Open from URL** works only for hosts that allow cross-site downloads, and the demo textbook is served from the site itself. Opening local files, search, the Reader Lens and exports all run in the browser and work the same.

## Run Locally

Needs Node 22.18 or newer (the server runs as TypeScript without a build step).

```bash
bun install        # or: npm install
npm run dev        # dev server with the PDF download proxy on http://localhost:3000
npm test           # unit tests
npm run build && npm start   # production build served by the same server
```

No API keys or external inference servers required. Model weights cache locally in your browser on first run.
