# PDF Reader — Describe to Flip

A minimal, fast web PDF reader built by **Huynh Nhat Huy**. Zero LLMs, zero API keys.

## What it solves

1. **Zero-LLM Describe-to-Flip Search (`⌘K` or `/`)**: Describe what a page is about in English or Vietnamese (e.g. `"the page that it concludes"`, `"table comparing complexity"`, `"chương 6 phần khóa chết"`) and jump straight to the matching page with highlighted anchor text. Powered 100% locally by font-size heading detection, caption extraction, structural intent & positional priors, bilingual EN↔VI synonym expansion, Okapi BM25, and typo-tolerant fuzzy matching.
2. **Built for 900-Page PDFs**: Virtualized continuous scrolling renders only visible pages with a native selectable PDF.js text layer, progressive background layout indexing, and embedded Table of Contents navigation.
3. **Automatic Reading Memory**: Opened PDFs, their rich page index, last-read page, zoom level, and pinned pages are cached locally in IndexedDB so you reopen right where you left off.

## Run Locally

```bash
npm install
npm run dev
```

No API keys or external services required.
