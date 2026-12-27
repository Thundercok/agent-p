import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { handleFetchPdf } from "../server/fetchPdf";

function fakeRes() {
  const out: { status?: number; json?: unknown; destroyed?: boolean } = {};
  const listeners: (() => void)[] = [];
  const res = {
    status(code: number) {
      out.status = code;
      return res;
    },
    json(body: unknown) {
      out.json = body;
      listeners.forEach((l) => l());
      return res;
    },
    setHeader() {},
    write() {},
    end() {
      listeners.forEach((l) => l());
    },
    destroy() {
      out.destroyed = true;
      listeners.forEach((l) => l());
    },
    on(event: string, fn: () => void) {
      if (event === "close") listeners.push(fn);
    },
  };
  return { res, out };
}

test("a host that trickles bytes forever is cut off by the overall deadline", async () => {
  const upstream = Object.assign(new PassThrough(), { statusCode: 200, headers: {} });
  upstream.write(Buffer.from("%PDF-1.7 "));
  const { res, out } = fakeRes();
  const started = Date.now();
  await handleFetchPdf({ query: { url: "https://slow.example/a.pdf" } } as never, res as never, {
    open: async () => upstream as never,
    deadlineMs: 80,
  });
  assert.ok(Date.now() - started < 2000);
  assert.equal(out.status, 502);
  assert.deepEqual((out.json as { code?: string }).code, "TIMEOUT");
});

test("errors carry a code the app can translate", async () => {
  const { res, out } = fakeRes();
  await handleFetchPdf({ query: {} } as never, res as never);
  assert.equal(out.status, 400);
  assert.equal((out.json as { code?: string }).code, "MISSING_URL");
});
