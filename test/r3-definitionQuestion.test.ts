import { test } from "node:test";
import assert from "node:assert/strict";
import { lensQuestion } from "../src/lib/searchQueries";

test("moving to another match in 'Where defined?' keeps asking where the full term is defined", () => {
  const term = "a long selected term that is longer than the lens label can show at once";
  assert.equal(lensQuestion("definition", term), `Where is "${term}" defined?`);
});

test("other lens modes ask the reader's own words", () => {
  assert.equal(lensQuestion("flip", "proof of the main theorem"), "proof of the main theorem");
});
