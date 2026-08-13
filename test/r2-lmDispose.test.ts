import { test } from "node:test";
import assert from "node:assert/strict";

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
  const client = new TinyLmClient();
  const pending = client.init();
  client.dispose();
  const outcome = await Promise.race([
    pending.then(() => "resolved", () => "rejected"),
    new Promise((r) => setTimeout(() => r("hung"), 300)),
  ]);
  assert.equal(outcome, "rejected");
});

test("a client used after dispose starts a fresh worker and re-initialises", async () => {
  const { TinyLmClient } = await import("../src/lib/tinyLmClient");
  const client = new TinyLmClient();
  const first = client.init();
  const w1 = FakeWorker.instances.at(-1)!;
  w1.emit("message", { data: { id: w1.posted[0].id, ok: true } });
  await first;
  client.dispose();
  assert.equal(client.isEncoderReady(), false, "encoder must not read as ready after dispose");
  const second = client.init();
  const w2 = FakeWorker.instances.at(-1)!;
  assert.notEqual(w2, w1);
  w2.emit("message", { data: { id: w2.posted[0].id, ok: true } });
  await second;
  assert.equal(client.isEncoderReady(), true);
});
