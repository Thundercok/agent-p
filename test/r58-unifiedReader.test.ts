import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  classifyFile,
  isMarkdownFile,
  partitionFiles,
} from "../src/lib/unifiedFileFilter";
import {
  cleanExtractedText,
  compactForTokens,
  estimateTokens,
  formatAiContext,
  formatBatchExportText,
} from "../src/lib/aiContextPrep";
import { LocalOcrClient } from "../src/lib/ocrEngine";
import { UnifiedTextViewer } from "../src/components/UnifiedTextViewer";

test("classifyFile and partitionFiles route PDFs, raster images, and text/Markdown files", () => {
  const fPdf = { name: "paper.pdf", type: "application/pdf" } as File;
  const fPng = { name: "slide.png", type: "image/png" } as File;
  const fWebp = { name: "scan.webp", type: "" } as File;
  const fSvg = { name: "icon.svg", type: "image/svg+xml" } as File;
  const fMd = { name: "notes.md", type: "text/markdown" } as File;
  const fTxt = { name: "raw.txt", type: "text/plain" } as File;
  const fZip = { name: "archive.zip", type: "application/zip" } as File;

  assert.equal(classifyFile(fPdf), "pdf");
  assert.equal(classifyFile(fPng), "image");
  assert.equal(classifyFile(fWebp), "image");
  assert.equal(classifyFile(fSvg), "unsupported");
  assert.equal(classifyFile(fMd), "text");
  assert.equal(classifyFile(fTxt), "text");
  assert.equal(classifyFile(fZip), "unsupported");
  assert.equal(isMarkdownFile(fMd), true);
  assert.equal(isMarkdownFile(fTxt), false);

  const grouped = partitionFiles([fPdf, fPng, fWebp, fSvg, fMd, fTxt, fZip]);
  assert.equal(grouped.pdfs.length, 1);
  assert.equal(grouped.images.length, 2);
  assert.equal(grouped.texts.length, 2);
  assert.equal(grouped.unsupported.length, 2);
});

test("aiContextPrep cleans hyphenation, compacts whitespace/rules, and tracks token savings", () => {
  const raw = "Intro   line  \r\n\r\n\r\n-------------\r\ninforma-\ntion   density\n\n\n";
  assert.equal(cleanExtractedText(raw), "Intro   line\n\n-------------\ninformation   density");
  assert.equal(compactForTokens(raw), "Intro line\ninformation density");

  const compact = formatAiContext({ title: "Page 1", body: raw, mode: "compact" });
  assert.equal(compact.text, "[Page 1]\nIntro line\ninformation density");
  assert.ok(compact.tokens > 0);
  assert.ok(estimateTokens("Tiếng Việt có dấu") >= estimateTokens("Tieng Viet co dau"));

  const md = formatAiContext({ title: "Notes", body: "Hello world", mode: "markdown" });
  assert.equal(md.text, "# Notes\n\nHello world");
});

test("formatBatchExportText joins multiple extracted images cleanly in TXT and Markdown", () => {
  const items = [
    { name: "page1.png", text: "First page." },
    { name: "empty.png", text: "   " },
    { name: "page2.png", text: "Second page." },
  ];
  assert.equal(
    formatBatchExportText(items, "txt"),
    "=== page1.png ===\n\nFirst page.\n\n=== page2.png ===\n\nSecond page.\n"
  );
  assert.equal(
    formatBatchExportText(items, "md"),
    "## page1.png\n\nFirst page.\n\n---\n\n## page2.png\n\nSecond page.\n"
  );
  assert.equal(formatBatchExportText([{ name: "x.png", text: "Only one" }], "txt"), "Only one\n");
});

test("LocalOcrClient.recognizeCanvas preserves paragraph breaks and reports confidence", async () => {
  const client = new LocalOcrClient({
    idleUnloadMs: 0,
    allowDownload: () => true,
    createWorkerFn: async () => ({
      recognize: async () => ({
        data: {
          confidence: 88.4,
          blocks: [
            {
              paragraphs: [
                {
                  lines: [
                    { words: [{ text: "Hello", confidence: 90 }, { text: "world", confidence: 92 }] },
                    { words: [{ text: "line", confidence: 85 }, { text: "two", confidence: 86 }] },
                  ],
                },
                {
                  paragraphs: undefined,
                  lines: [{ words: [{ text: "Second", confidence: 91 }, { text: "paragraph", confidence: 88 }] }],
                },
              ],
            },
          ],
        },
      }),
      terminate: async () => undefined,
    }),
  });

  const res = await client.recognizeCanvas({} as HTMLCanvasElement, "eng");
  assert.equal(res.text, "Hello world\nline two\n\nSecond paragraph");
  assert.equal(res.confidence, 88);
});

test("UnifiedTextViewer renders Markdown safely without raw HTML injection", () => {
  const html = renderToStaticMarkup(
    createElement(UnifiedTextViewer, {
      fileName: "study.md",
      initialText: "# Title\n\nHello **bold** and <script>alert(1)</script>\n\n[bad](javascript:alert(1))\n\n[ok](https://example.com)",
      isMarkdown: true,
      onClose: () => {},
    })
  );
  assert.match(html, /Title/);
  assert.match(html, /<strong[^>]*>bold<\/strong>/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /href="javascript:/);
  assert.doesNotMatch(html, />bad\)</);
  assert.match(html, /href="https:\/\/example\.com\/?"/);
});
