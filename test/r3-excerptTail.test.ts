import { test } from "node:test";
import assert from "node:assert/strict";
import { installAutoWorker, lastGenerateExcerpt } from "./support/autoWorker";
import { filler, page } from "./helpers";

test("when the answer sits at the bottom of a long page, the model still gets a full-length excerpt", async () => {
  installAutoWorker(() => ({ ok: true, text: "ok" }));
  const { TinyLmClient } = await import("../src/lib/tinyLmClient");
  const client = new TinyLmClient();
  const body = Array.from({ length: 30 }, (_, i) => filler(i)).join(" ");
  const p = page(10, `${body} In conclusion, the proposed method beats every baseline we tried.`);
  await client.streamFlipBrief("conclusion", p, () => undefined);
  const excerpt = lastGenerateExcerpt();
  assert.ok(excerpt.includes("In conclusion"), "excerpt must contain the hit");
  assert.ok(excerpt.length >= 1000, `excerpt is only ${excerpt.length} characters`);
});
