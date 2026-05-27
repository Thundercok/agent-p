import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Phone keyboards label their Enter key from enterKeyHint: Search, Go, Send.
test("phone keyboards show the right action on Enter for each input", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const lens = readFileSync(new URL("../src/components/ReaderLens.tsx", import.meta.url), "utf8");
  assert.match(app, /ref=\{searchInputRef\}\s+enterKeyHint="search"/);
  assert.match(app, /aria-label=\{t\("Current page"\)\}\s+enterKeyHint="go"/);
  assert.match(app, /aria-label=\{t\("PDF link"\)\}\s+enterKeyHint="go"/);
  assert.match(lens, /Ask a follow-up about page \{n\}"[^\n]*\n\s+enterKeyHint="send"/);
});

test("on phones the keyboard-shortcut badge does not float over the page", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const badge = app.slice(app.indexOf("Subtle Bottom Colophon"), app.indexOf("Show keyboard shortcuts"));
  assert.match(badge, /className="fixed bottom-2\.5 right-4 z-10 hidden [^"]*md:flex/);
});
