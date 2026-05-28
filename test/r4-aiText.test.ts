import { test } from "node:test";
import assert from "node:assert/strict";
import { friendlyModelError, looksVietnamese, trimToSentence } from "../src/lib/aiText";
import { EXPLAIN_MODEL_BYTES, SEARCH_MODEL_BYTES, formatModelSize, getModelConsent, setModelConsent } from "../src/lib/modelConsent";

test("an answer cut mid-sentence is trimmed back to the last full sentence", () => {
  assert.equal(
    trimToSentence("This page defines a graph. It then proves that every tree with n vertices has n minus"),
    "This page defines a graph."
  );
  assert.equal(trimToSentence("Complete answer."), "Complete answer.");
});

test("a cut with no earlier sentence end is marked instead of silently ending", () => {
  assert.equal(trimToSentence("The page lists the main results of the"), "The page lists the main results of the…");
});

test("model errors become plain advice instead of library text", () => {
  assert.match(friendlyModelError(new Error("TypeError: Failed to fetch")), /download the AI model/);
  assert.match(friendlyModelError(new Error("RangeError: Array buffer allocation failed")), /memory/);
  assert.match(friendlyModelError(new Error("Session already started ort::xyz")), /Retry/);
  assert.doesNotMatch(friendlyModelError(new Error("ort::xyz")), /ort::/);
});

test("Vietnamese text is recognised, English and short text are not", () => {
  assert.equal(looksVietnamese("Định lý Pitago nói rằng tổng bình phương hai cạnh góc vuông bằng bình phương cạnh huyền."), true);
  assert.equal(looksVietnamese("The Pythagorean theorem says the squares of the two legs add up to the square of the hypotenuse."), false);
  assert.equal(looksVietnamese("Định lý"), false);
});

test("consent is remembered per model and sizes are shown in MB", () => {
  const store = new Map<string, string>();
  const s = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  assert.equal(getModelConsent("search", s), "unset");
  setModelConsent("search", "yes", s);
  assert.equal(getModelConsent("search", s), "yes");
  assert.equal(getModelConsent("explain", s), "unset");
  assert.equal(formatModelSize(SEARCH_MODEL_BYTES), "2.2 MB");
  assert.equal(formatModelSize(EXPLAIN_MODEL_BYTES), "147 MB");
});
