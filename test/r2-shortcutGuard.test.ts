import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldHandleReaderShortcut } from "../src/lib/readerKeys";

test("reader shortcuts stay quiet while a dialog is open or a dropdown has focus", () => {
  assert.equal(shouldHandleReaderShortcut({ tagName: "BUTTON" }, { dialogOpen: true }), false);
  assert.equal(shouldHandleReaderShortcut({ tagName: "SELECT" }, { dialogOpen: false }), false);
  assert.equal(shouldHandleReaderShortcut({ tagName: "INPUT" }, { dialogOpen: false }), false);
  assert.equal(shouldHandleReaderShortcut({ tagName: "DIV", isContentEditable: true }, { dialogOpen: false }), false);
});

test("reader shortcuts work on the page itself", () => {
  assert.equal(shouldHandleReaderShortcut({ tagName: "DIV" }, { dialogOpen: false }), true);
  assert.equal(shouldHandleReaderShortcut(null, { dialogOpen: false }), true);
});
