import { test } from "node:test";
import assert from "node:assert/strict";
import { initialAutoFit } from "../src/lib/viewerLayout.ts";

test("a zoom fitted to a narrow window is not a choice: fit-width stays on", () => {
  assert.equal(initialAutoFit({ zoom: 0.62, zoomChosen: false }), true);
});

test("a zoom the reader picked keeps fit-width off, even at the old default", () => {
  assert.equal(initialAutoFit({ zoom: 1.1, zoomChosen: true }), false);
});

test("older files without zoomChosen keep the old rule", () => {
  assert.equal(initialAutoFit({}), true);
  assert.equal(initialAutoFit({ zoom: 1.1 }), true);
  assert.equal(initialAutoFit({ zoom: 1.5 }), false);
});
