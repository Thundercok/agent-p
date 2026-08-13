import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesStudyQuery } from "../src/lib/studyFilter";

test("filtering study items by page number matches that page, not every page containing the digit", () => {
  assert.equal(matchesStudyQuery("3", { page: 3 }), true);
  assert.equal(matchesStudyQuery("3", { page: 13 }), false);
  assert.equal(matchesStudyQuery("3", { page: 30 }), false);
  assert.equal(matchesStudyQuery("p.12", { page: 12 }), true);
  assert.equal(matchesStudyQuery("page 12", { page: 120 }), false);
});

test("printed page labels and text still match", () => {
  assert.equal(matchesStudyQuery("iv", { page: 6, label: "iv" }), true);
  assert.equal(matchesStudyQuery("12", { page: 20, label: "12" }), true);
  assert.equal(matchesStudyQuery("entropy", { page: 4, texts: ["Entropy is defined…"] }), true);
  assert.equal(matchesStudyQuery("3 ideas", { page: 3, texts: ["three ideas"] }), false);
  assert.equal(matchesStudyQuery("3 ideas", { page: 9, texts: ["Top 3 ideas"] }), true);
});
