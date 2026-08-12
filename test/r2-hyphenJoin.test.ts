import { test } from "node:test";
import assert from "node:assert/strict";
import { joinPageLines } from "../src/lib/pageText";

test("a word split across two lines with a hyphen is joined back so search finds it", () => {
  assert.equal(joinPageLines(["The trans-", "formers model is fast."]), "The transformers model is fast.");
});

test("real compounds, numbers and ordinary lines are left alone", () => {
  assert.equal(joinPageLines(["a state-of-the-", "art result"]), "a state-of-the-art result");
  assert.equal(joinPageLines(["pages 3-", "4 cover it"]), "pages 3-\n4 cover it");
  assert.equal(joinPageLines(["First line", "Second line"]), "First line\nSecond line");
  assert.equal(joinPageLines(["Ends with dash -", "Next"]), "Ends with dash -\nNext");
});
