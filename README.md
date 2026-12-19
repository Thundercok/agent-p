# PDF Reader — Describe to Flip

**Status: Completed · v1.0.0**

A browser-first PDF reader with local document retrieval, grounded explanations, and optional in-browser generation. The core reading and retrieval workflow runs without API keys or cloud inference.

## What it does

1. **Describe to Flip** — Search a document in natural language and jump to relevant pages with matching text highlighted. Retrieval combines query-aware lexical search with a compact local semantic index (potion-base-2M, 2.23 MB).
2. **Highlight-to-Ask** — Select a passage to explain it, ask where a concept is defined, or get a grounded answer with page references. Generative rewriting is an optional, explicit action using SmolLM2-135M; it is not required for normal retrieval.
3. **Built for long documents** — PDF.js text rendering, continuous virtualized scrolling, table-of-contents navigation, page labels, progressive indexing, and IndexedDB persistence for documents and retrieval vectors.
4. **Scanned-page fallback** — On-demand OCR through Tesseract.js when a page has insufficient selectable text.

## Deployment

The repository includes a GitHub Pages build workflow, but Pages is not currently enabled for this repository. The latest Pages workflow successfully installs dependencies and builds the static site, then stops at the Pages configuration step. The hosted preview is therefore not currently verified as published.

The regular production build is available locally:

```bash
bun install --frozen-lockfile
npm run lint
npm test
npm run build
```

## Run locally

Requires Node.js 22.18+ and Bun.

```bash
bun install
npm run dev
```

Open `http://localhost:3000`. The local server provides the PDF download proxy; the static Pages build does not.

No API key is needed for document reading or retrieval. The optional generative model is downloaded only when the user explicitly invokes that feature.

## Research & benchmarks

The isolated benchmark suite evaluates retrieval against 12 open-access PDFs (556 pages) and 144 verified questions. Its report documents both strengths and regressions; in particular, the current full hybrid pipeline does not consistently outperform the lexical-only configuration. See [the benchmark report](benchmarks/reports/RETRIEVAL_ABLATION.md) and [reproduction guide](benchmarks/README.md).

## License

MIT. See [LICENSE](LICENSE).
