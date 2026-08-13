import { test } from "node:test";
import assert from "node:assert/strict";
import { isFileDrag } from "../src/lib/dragFiles";

test("dragging selected text does not show the 'drop a PDF' overlay", () => {
  assert.equal(isFileDrag(["text/plain", "text/html"]), false);
});

test("dragging a file does", () => {
  assert.equal(isFileDrag(["Files"]), true);
  assert.equal(isFileDrag(["application/x-moz-file", "Files"]), true);
});
