# PDF Reader — Describe to Flip

A minimal, fast web PDF reader built by **Huynh Nhat Huy**, powered by on-device small language models running right in your browser — zero API keys, zero cloud costs.

## What it does

1. **In-Browser Small Language Model (`SmolLM2-135M-Instruct` + `MiniLM-L6` Retrieval)**: Describe any page or question (`⌘K` or `/`), flip straight to the matching page in ~80ms with highlighted anchor text, and read a live-streamed grounded summary from `SmolLM2-135M` inside a floating Reader Lens.
2. **Highlight-to-Ask & Jump-Back Memory**: Select any paragraph or term right on the PDF page to **Explain** it locally or jump to **Where is this defined?** across a 900-page book — with a 1-click **Back to p.X** breadcrumb so you never lose your reading spot.
3. **Built for Massive PDFs**: Virtualized continuous scrolling with a native selectable PDF.js text layer, embedded Table of Contents navigation, and IndexedDB caching of opened PDFs, compact Int8 neural vectors, last-read page, zoom level, and pinned pages.

## Run Locally

```bash
npm install
npm run dev
```

No API keys or external inference servers required. Model weights cache locally in your browser on first run.
