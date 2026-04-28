import { test } from "node:test";
import assert from "node:assert/strict";
import { activeOutlineIndex, effectiveRotation, shouldScrollToMatch } from "../src/lib/viewerLayout";
import fs from "node:fs";
import path from "node:path";

test("a page that carries its own rotation keeps it when the reader rotates too", () => {
  assert.equal(effectiveRotation(90, 0), 90);
  assert.equal(effectiveRotation(90, 90), 180);
  assert.equal(effectiveRotation(270, 180), 90);
  assert.equal(effectiveRotation(0, 270), 270);
});

test("the text layer is rotated with the page, so selection and highlights line up at 90/180/270", () => {
  const css = fs.readFileSync(path.resolve(import.meta.dirname, "../src/index.css"), "utf8");
  for (const deg of ["90", "180", "270"]) {
    assert.match(css, new RegExp(`\\.textLayer\\[data-main-rotation="${deg}"\\]\\s*\\{[^}]*rotate\\(${deg}deg\\)`));
  }
});

test("the view jumps to a search match once, not again when that page re-renders", () => {
  assert.equal(shouldScrollToMatch(null, 3, true, "entropy"), true);
  assert.equal(shouldScrollToMatch(3, 3, true, "entropy"), false, "re-render of the same jump");
  assert.equal(shouldScrollToMatch(3, 4, true, "entropy"), true, "a new jump");
  assert.equal(shouldScrollToMatch(null, 4, false, "entropy"), false);
  assert.equal(shouldScrollToMatch(null, 4, true, "  "), false);
});

test("the Contents entry shown as current is right when the outline is not in page order", () => {
  const outline = [{ page: 5 }, { page: 300 }, { page: 20 }, { page: 20 }];
  assert.equal(activeOutlineIndex(outline, 25), 3, "chapter 2 (p.20), its later same-page entry");
  assert.equal(activeOutlineIndex(outline, 10), 0);
  assert.equal(activeOutlineIndex(outline, 2), -1);
  assert.equal(activeOutlineIndex(outline, 400), 1);
});
