import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// On phones and small tablets with a PDF open the header has no room for one more button, so the
// language switch moves into the More menu there.
test("phones reach the language switch through the More menu while a PDF is open", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /\{ id: "lang", [^\n]*setLang\([^\n]*hideClass: "md:hidden" \}/);
  assert.match(app, /pdfProxy && activeMeta \? "hidden md:inline-flex" : "inline-flex"\} h-8 min-w-8/);
});

test("a language switch in another tab reaches this tab", async () => {
  const i18n = await import("../src/lib/i18n.ts");
  const start = i18n.getLang();
  i18n.setLang("en");
  i18n.followOtherTab(i18n.LANG_KEY, "vi");
  assert.equal(i18n.getLang(), "vi");
  i18n.followOtherTab("other-key", "en");
  i18n.followOtherTab(i18n.LANG_KEY, "fr");
  assert.equal(i18n.getLang(), "vi");
  i18n.setLang(start);
});
