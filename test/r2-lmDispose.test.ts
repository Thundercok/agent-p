import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeStaticModel } from "./support/fakeStaticModel";

type Listener = (ev: any) => void;
class FakeWorker {
  static instances: FakeWorker[] = [];
  listeners: Record<string, Listener[]> = {};
  posted: any[] = [];
  terminated = false;
  constructor() { FakeWorker.instances.push(this); }
  addEventListener(type: string, fn: Listener) { (this.listeners[type] ||= []).push(fn); }
  postMessage(msg: any) { this.posted.push(msg); }
  terminate() { this.terminated = true; }
  emit(type: string, ev: any) { for (const fn of this.listeners[type] || []) fn(ev); }
}

test("disposing the model client fails pending requests instead of leaving them hanging", async () => {
  (globalThis as Record<string, unknown>).Worker = FakeWorker;
  const { TinyLmClient } = await import("../src/lib/tinyLmClient");
  const client = new TinyLmClient({}, { loadSearchModel: () => new Promise(() => undefined) });
  const pendingSearch = client.init();
  const pendingAi = client.loadGenerator();
  client.dispose();
  for (const pending of [pendingSearch, pendingAi]) {
    const outcome = await Promise.race([
      pending.then(() => "resolved", () => "rejected"),
      new Promise((r) => setTimeout(() => r("hung"), 300)),
    ]);
    assert.equal(outcome, "rejected");
  }
});

test("a client used after dispose loads the search model again and starts a fresh worker", async () => {
  (globalThis as Record<string, unknown>).Worker = FakeWorker;
  const { TinyLmClient } = await import("../src/lib/tinyLmClient");
  let loads = 0;
  const client = new TinyLmClient({}, {
    loadSearchModel: async () => {
      loads++;
      return fakeStaticModel({ word: [1] });
    },
  });
  await client.init();
  const ai = client.loadGenerator();
  const w1 = FakeWorker.instances.at(-1)!;
  w1.emit("message", { data: { id: w1.posted[0].id, ok: true } });
  await ai;
  client.dispose();
  assert.equal(client.isEncoderReady(), false, "search model must not read as ready after dispose");
  await client.init();
  assert.equal(loads, 2);
  assert.equal(client.isEncoderReady(), true);
  const ai2 = client.loadGenerator();
  const w2 = FakeWorker.instances.at(-1)!;
  assert.notEqual(w2, w1);
  w2.emit("message", { data: { id: w2.posted[0].id, ok: true } });
  await ai2;
  client.dispose();
});
