import { test } from "node:test";
import assert from "node:assert/strict";

type Listener = (ev: any) => void;

class FakeWorker {
  static instances: FakeWorker[] = [];
  listeners: Record<string, Listener[]> = {};
  posted: any[] = [];
  terminated = false;
  constructor() {
    FakeWorker.instances.push(this);
  }
  addEventListener(type: string, fn: Listener) {
    (this.listeners[type] ||= []).push(fn);
  }
  postMessage(msg: any) {
    this.posted.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  emit(type: string, ev: any) {
    for (const fn of this.listeners[type] || []) fn(ev);
  }
}

test("after the model worker crashes, the next request starts a fresh worker instead of hanging", async () => {
  (globalThis as Record<string, unknown>).Worker = FakeWorker;
  const { TinyLmClient } = await import("../src/lib/tinyLmClient");
  const client = new TinyLmClient({}, { generatorIdleMs: 0 });

  const first = client.loadGenerator();
  const w1 = FakeWorker.instances[0];
  w1.emit("error", { message: "Out of memory while loading model" });
  await assert.rejects(first, /Out of memory/);

  const second = client.loadGenerator();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(FakeWorker.instances.length, 2, "a crashed worker must be replaced, not reused");
  assert.ok(w1.terminated, "the crashed worker should be terminated");
  const w2 = FakeWorker.instances[1];
  const initMsg = w2.posted.find((m) => m.type === "init");
  assert.ok(initMsg, "init must be sent to the new worker");
  w2.emit("message", { data: { id: initMsg.id, ok: true } });
  w2.emit("message", { data: { type: "generatorReady" } });
  await second;
  assert.equal(client.isGeneratorReady(), true);
});
