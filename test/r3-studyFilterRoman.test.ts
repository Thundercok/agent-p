import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesStudyQuery } from "../src/lib/studyFilter";

test("filtering notes for words like 'pill' or 'pi' searches their text", () => {
  assert.equal(matchesStudyQuery("pill", { page: 3, texts: ["Take one pill a day with food"] }), true);
  assert.equal(matchesStudyQuery("pi", { page: 3, texts: ["the value of pi to five places"] }), true);
  assert.equal(matchesStudyQuery("pic", { page: 3, texts: ["the pic microcontroller"] }), true);
});

test("'p. iv', 'p iv' and 'page iv' still filter to printed page iv", () => {
  for (const q of ["p. iv", "p iv", "page iv"]) {
    assert.equal(matchesStudyQuery(q, { page: 4, label: "iv", texts: ["x"] }), true, q);
    assert.equal(matchesStudyQuery(q, { page: 5, label: "v", texts: ["x"] }), false, q);
  }
});
