import { test } from "node:test";
import assert from "node:assert/strict";
import { ensureLangLoaded, getLang, later, setLang, t, uiText } from "../src/lib/i18n";

test("a stored message follows an English to Vietnamese switch", async () => {
  await ensureLangLoaded("vi");
  const start = getLang();
  try {
    setLang("en");
    const msg = later(() => t("No page matched. Try fewer words, or a word that appears on the page, like a heading or a key term."));
    assert.match(uiText(msg), /^No page matched/);
    setLang("vi");
    assert.doesNotMatch(uiText(msg), /No page matched/);
    assert.equal(uiText(msg), t("No page matched. Try fewer words, or a word that appears on the page, like a heading or a key term."));
  } finally {
    setLang(start);
  }
});

test("plain strings and nothing still work", () => {
  assert.equal(uiText("x"), "x");
  assert.equal(uiText(null), "");
});

test("study cards are labelled in the reader's language", async () => {
  await ensureLangLoaded("vi");
  const start = getLang();
  try {
    setLang("vi");
    assert.equal(t("Q: {text}", { text: "?" }), "Hỏi: ?");
    assert.equal(t("A: {text}", { text: "!" }), "Đáp: !");
  } finally {
    setLang(start);
  }
});
