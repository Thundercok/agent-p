import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

test("while the reader's code loads, its frame shows with the file's name instead of a bare spinner", async () => {
  const { ReaderShellFallback } = await import("../src/components/ReaderShellFallback");
  const html = renderToStaticMarkup(React.createElement(ReaderShellFallback, { fileName: "thesis-final.pdf" }));
  assert.match(html, /thesis-final\.pdf/);
  assert.match(html, /role="status"/);
  assert.match(html, /h-12/, "the bar has the reader toolbar's height, so nothing jumps when it arrives");
  assert.match(html, /aspect-\[1\/1\.414\]/, "a page-shaped placeholder stands where the page will be");
  const nameless = renderToStaticMarkup(React.createElement(ReaderShellFallback, {}));
  assert.doesNotMatch(nameless, /undefined/);
});

test("opening a sample starts loading the reader before the sample's download finishes", () => {
  const src = readFileSync(new URL("../src/StartShell.tsx", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("const openSample = useCallback("));
  const preload = body.indexOf("loadReaderApp()");
  const download = body.indexOf("await fetch(");
  assert.ok(preload > 0 && download > 0 && preload < download);
  assert.match(src, /lazy\(loadReaderApp\)/, "the same import feeds lazy(), so the code is fetched once");
});
