import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const app = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "App.tsx"), "utf8");

// A 360px phone with a PDF open: the header used to hold page form, Pin, Export, More,
// Night paper, Dark mode and Open PDF, leaving the search box about 0-35px wide.
test("phone header: secondary buttons move into More below 640px", () => {
  for (const label of ['aria-label={t("Pin current page")}', 'aria-label={t("Export study summary")}', 'aria-label={t("Toggle night paper contrast")}']) {
    const at = app.indexOf(label);
    assert.ok(at > 0, label);
    const cls = app.slice(at, at + 200);
    assert.match(cls, /hidden sm:inline-flex/, `${label} should hide below sm`);
  }
  assert.match(app, /onClick=\{handleToggleTheme\}[\s\S]{0,200}hidden sm:inline-flex/);
  for (const id of ["pin", "export", "night", "theme"]) {
    assert.match(app, new RegExp(`id: "${id}",[^\\n]*hideClass: "sm:hidden"`), `More menu item ${id}`);
  }
});

test("phone header: search box can shrink and keeps its width for typing", () => {
  assert.match(app, /className="flex min-w-0 flex-1 max-w-2xl items-center gap-2"/);
  assert.match(app, /className="relative flex min-w-0 flex-1 items-center"/);
  assert.match(app, /"pr-8 sm:pr-44" : "pr-8 sm:pr-24"/);
  assert.match(app, /className="hidden sm:inline font-code text-xs[^"]*">\s*\/ \{pdfProxy\.numPages\}/);
});
