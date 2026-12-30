import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UnifiedTextViewer } from "../src/components/UnifiedTextViewer";

test("PDF search input displays a match count badge inside the input box when results exist", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /matches\.length > 0 &&\s*lastSearchedQuery &&\s*query\.trim\(\) === lastSearchedQuery/);
  assert.match(app, /\{activeMatchIdx \+ 1\}\/\{matches\.length\}/);
  assert.match(app, /selectMatchIndex\(activeMatchIdx \+ 1\)/);
  // Keeps phone-header padding contract intact
  assert.match(app, /"pr-8 sm:pr-44" : "pr-8 sm:pr-24"/);
});

test("UnifiedTextViewer hides match badge when search is empty and supports reading highlights", () => {
  const html = renderToStaticMarkup(
    createElement(UnifiedTextViewer, {
      fileName: "notes.txt",
      initialText: "Gradient descent improves gradient flow.",
      isMarkdown: false,
      onClose: () => {},
    })
  );
  assert.doesNotMatch(html, /role="status"/);
  assert.match(html, /Find in document/);
});
