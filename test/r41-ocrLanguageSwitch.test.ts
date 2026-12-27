import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalOcrClient, type OcrLangCode } from "../src/lib/ocrEngine";

// The reader's auto-OCR and "OCR this page" share one client and can ask for different languages
// (English document, Vietnamese UI). A second language asked for while the first is still loading
// must not leave two workers alive or hand back the wrong one.

test("asking for another OCR language while one is loading ends with one worker, in the last language", async () => {
  const created: { lang: OcrLangCode; terminated: boolean }[] = [];
  const pending: (() => void)[] = [];
  const client = new LocalOcrClient({
    idleUnloadMs: 0,
    createWorkerFn: (lang) =>
      new Promise((resolve) => {
        pending.push(() => {
          const rec = { lang, terminated: false };
          created.push(rec);
          resolve({
            lang,
            recognize: async () => ({ data: { text: lang } }),
            terminate: async () => {
              rec.terminated = true;
            },
          } as never);
        });
      }),
  });

  const first = client.preload("eng");
  const second = client.preload("eng+vie");
  // Let both calls reach the point where they wait.
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(pending.length, 1, "the second language waits for the first load instead of starting its own");
  pending[0]();
  assert.equal(((await first) as unknown as { lang: string }).lang, "eng");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(pending.length, 2);
  pending[1]();
  const w2 = (await second) as unknown as { lang: string };
  assert.equal(w2.lang, "eng+vie");

  assert.deepEqual(
    created.map((c) => [c.lang, c.terminated]),
    [
      ["eng", true],
      ["eng+vie", false],
    ]
  );
  // The live worker is the Vietnamese one: asking again creates nothing new.
  assert.equal(((await client.preload("eng+vie")) as unknown as { lang: string }).lang, "eng+vie");
  assert.equal(created.length, 2);
  client.dispose();
});
