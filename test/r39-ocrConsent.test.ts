import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalOcrClient, OcrConsentRequiredError } from "../src/lib/ocrEngine";
import { getModelConsent, setModelConsent } from "../src/lib/modelConsent";

type TesseractWorkerLike = Awaited<ReturnType<NonNullable<ConstructorParameters<typeof LocalOcrClient>[0]>["createWorkerFn"] & {}>>;

function fakeWorker(): TesseractWorkerLike {
  return {
    recognize: async () => ({ data: { text: "", confidence: 0, blocks: [] } }),
    terminate: async () => undefined,
  } as unknown as TesseractWorkerLike;
}

test("the OCR engine is not downloaded while the reader has not agreed", async () => {
  let created = 0;
  const client = new LocalOcrClient({
    idleUnloadMs: 0,
    allowDownload: () => false,
    createWorkerFn: async () => {
      created++;
      return fakeWorker();
    },
  });
  await assert.rejects(client.preload("eng"), OcrConsentRequiredError);
  assert.equal(created, 0);
  assert.equal(client.getState().phase, "idle");
  client.dispose();
});

test("after a yes, the same client loads the engine", async () => {
  let ok = false;
  let created = 0;
  const client = new LocalOcrClient({
    idleUnloadMs: 0,
    allowDownload: () => ok,
    createWorkerFn: async () => {
      created++;
      return fakeWorker();
    },
  });
  await assert.rejects(client.preload("eng"));
  ok = true;
  await client.preload("eng");
  assert.equal(created, 1);
  assert.ok(client.isReady());
  client.dispose();
});

test("OCR has its own remembered consent, unset by default", () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  assert.equal(getModelConsent("ocr", storage), "unset");
  setModelConsent("ocr", "yes", storage);
  assert.equal(getModelConsent("ocr", storage), "yes");
  assert.equal(getModelConsent("search", storage), "unset");
});
