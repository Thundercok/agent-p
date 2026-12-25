import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isPanPress, movedFrom } from "../src/lib/touchUi.ts";
import { shouldHandleReaderShortcut } from "../src/lib/readerKeys.ts";

const read = (p: string) => fs.readFileSync(path.resolve(p), "utf8");

test("Alt + left press and middle press pan the page, a plain left press selects text", () => {
  assert.equal(isPanPress({ button: 0, altKey: true }), true);
  assert.equal(isPanPress({ button: 1, altKey: false }), true);
  assert.equal(isPanPress({ button: 0, altKey: false }), false);
  assert.equal(isPanPress({ button: 2, altKey: true }), false);
});

test("every surface drawn over a page opts out of text selection: snip overlay, selection bar, highlight popover", () => {
  const viewer = read("src/components/ContinuousPdfViewer.tsx");
  assert.equal(viewer.match(/^\s+data-selection-ui$/gm)?.length, 3);
});

test("the selection stays visible on night paper, where multiply blending would hide it", () => {
  assert.match(read("src/index.css"), /\.pdf-night-canvas ~ \.textglide-overlay \{[^}]*mix-blend-mode: screen/);
});

test("a scroll event that changes nothing keeps the selection bar open", () => {
  // Dragging to the edge scrolls the page; that last scroll event arrives after the mouse is released.
  assert.equal(movedFrom({ left: 0, top: 500 }, { scrollLeft: 0, scrollTop: 500 }), false);
  assert.equal(movedFrom({ left: 0, top: 500 }, { scrollLeft: 0, scrollTop: 501 }), true);
  assert.equal(movedFrom({ left: 0, top: 500 }, { scrollLeft: 4, scrollTop: 500 }), true);
});

test("a key the text selection already used (Shift + arrow) does not also turn the page", () => {
  assert.equal(shouldHandleReaderShortcut(null, { alreadyHandled: true }), false);
  assert.equal(shouldHandleReaderShortcut(null, { alreadyHandled: false }), true);
});
