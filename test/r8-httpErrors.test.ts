import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchRemotePdf, httpFailureMessage } from "../src/lib/remotePdf";

test("a failed link download says what happened in plain words", () => {
  assert.match(httpFailureMessage(404), /no PDF at that link/);
  assert.match(httpFailureMessage(403), /signed-in/);
  assert.match(httpFailureMessage(429), /too many requests/);
  assert.match(httpFailureMessage(503), /had a problem/);
  assert.match(httpFailureMessage(418), /HTTP 418/);
});

test("a direct download that answers 404 reports the friendly message", async () => {
  const fetchImpl = (async () => new Response("nope", { status: 404 })) as typeof fetch;
  await assert.rejects(fetchRemotePdf("https://example.com/a.pdf", { useProxy: false, base: "/", fetchImpl }), /no PDF at that link/);
});

test("opening a link while offline says so, instead of blaming the site", async () => {
  const fetchImpl = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  await assert.rejects(
    fetchRemotePdf("https://example.com/a.pdf", { useProxy: false, base: "/", fetchImpl, online: () => false }),
    /You're offline/
  );
  await assert.rejects(
    fetchRemotePdf("https://example.com/a.pdf", { useProxy: true, base: "/", fetchImpl, online: () => false }),
    /You're offline/
  );
  await assert.rejects(
    fetchRemotePdf("https://example.com/a.pdf", { useProxy: false, base: "/", fetchImpl, online: () => true }),
    // Online, but even a no-cors request fails: the site is unreachable, not refusing downloads.
    /Couldn't reach that site/
  );
});
