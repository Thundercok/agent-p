import { test } from "node:test";
import assert from "node:assert/strict";
import { DIRECT_DOWNLOAD_BLOCKED, fetchRemotePdf, proxyRequestUrl } from "../src/lib/remotePdf";

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-

test("the proxy path follows the app's base path (GitHub Pages serves under /agent-p/)", () => {
  assert.equal(proxyRequestUrl("https://a.b/x.pdf", "/agent-p/"), "/agent-p/api/fetch-pdf?url=https%3A%2F%2Fa.b%2Fx.pdf");
  assert.equal(proxyRequestUrl("https://a.b/x.pdf", "/"), "/api/fetch-pdf?url=https%3A%2F%2Fa.b%2Fx.pdf");
});

test("a static build downloads the PDF directly instead of calling a server that does not exist", async () => {
  const seen: string[] = [];
  const fakeFetch = (async (url: string) => {
    seen.push(String(url));
    return new Response(PDF, { status: 200, headers: { "content-type": "application/pdf" } });
  }) as unknown as typeof fetch;
  const res = await fetchRemotePdf("https://arxiv.org/pdf/1706.03762", { base: "/agent-p/", useProxy: false, fetchImpl: fakeFetch });
  assert.equal(res.status, 200);
  assert.deepEqual(seen, ["https://arxiv.org/pdf/1706.03762"]);
});

test("when the proxy route is missing (404 page), it falls back to a direct download", async () => {
  const seen: string[] = [];
  const fakeFetch = (async (url: string) => {
    seen.push(String(url));
    if (String(url).includes("/api/fetch-pdf")) {
      return new Response("<!doctype html>404", { status: 404, headers: { "content-type": "text/html" } });
    }
    return new Response(PDF, { status: 200 });
  }) as unknown as typeof fetch;
  const res = await fetchRemotePdf("https://example.org/a.pdf", { base: "/agent-p/", useProxy: true, fetchImpl: fakeFetch });
  assert.equal(res.status, 200);
  assert.equal(seen.length, 2);
});

test("a host that blocks cross-site downloads gets a plain explanation, not 'Failed to fetch'", async () => {
  // The site answers a no-cors request, so the failure was the browser refusing the download.
  const fakeFetch = (async (_url: string, init?: RequestInit) => {
    if (init?.mode === "no-cors") return new Response(null, { status: 200 });
    throw new TypeError("Failed to fetch");
  }) as unknown as typeof fetch;
  await assert.rejects(
    fetchRemotePdf("https://example.org/a.pdf", { base: "/", useProxy: false, fetchImpl: fakeFetch }),
    (err: Error) => err.message === DIRECT_DOWNLOAD_BLOCKED
  );
});
