import { test } from "node:test";
import assert from "node:assert/strict";
import { keyActivatesControl, overlayOpen, OVERLAY_SELECTOR } from "../src/lib/readerKeys";

const el = (tagName: string, role?: string) => ({ tagName, getAttribute: (n: string) => (n === "role" ? role ?? null : null) });

test("Space stays with a focused button, link, tab or checkbox", () => {
  assert.equal(keyActivatesControl(el("BUTTON")), true);
  assert.equal(keyActivatesControl(el("A")), true);
  assert.equal(keyActivatesControl(el("DIV", "button")), true);
  assert.equal(keyActivatesControl(el("DIV", "menuitem")), true);
  assert.equal(keyActivatesControl(el("SPAN", "tab")), true);
  assert.equal(keyActivatesControl(el("DIV", "checkbox")), true);
});

test("Space on the page itself still pages the PDF", () => {
  assert.equal(keyActivatesControl(el("DIV")), false);
  assert.equal(keyActivatesControl(el("BODY")), false);
  assert.equal(keyActivatesControl(el("CANVAS", "img")), false);
  assert.equal(keyActivatesControl(null), false);
});

test("an open menu, popover or dialog stops the reader shortcuts", () => {
  const seen: string[] = [];
  const docWith = (found: boolean) => ({ querySelector: (s: string) => (seen.push(s), found ? {} : null) });
  assert.equal(overlayOpen(docWith(true)), true);
  assert.equal(overlayOpen(docWith(false)), false);
  assert.equal(overlayOpen(null), false);
  for (const role of ["dialog", "menu", "alertdialog"]) assert.ok(OVERLAY_SELECTOR.includes(`[role="${role}"]`));
});
