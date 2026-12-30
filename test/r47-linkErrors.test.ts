import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchRemotePdf, proxyErrorMessage } from "../src/lib/remotePdf";
import { connectErrorCode } from "../server/fetchPdf";
import { setLang, getLang } from "../src/lib/i18n";

test("an unreachable site (DNS, TLS) is not blamed on the site's download rules", async () => {
  const fetchImpl = (async () => {
    throw new TypeError("Failed to fetch");
  }) as unknown as typeof fetch;
  await assert.rejects(
    fetchRemotePdf("https://no-such-host.example/a.pdf", { useProxy: false, base: "/", fetchImpl, online: () => true }),
    /Couldn't reach that site/
  );
});

test("the download helper's English errors reach the reader translated, by code", async () => {
  const { ensureLangLoaded } = await import("../src/lib/i18n");
  await ensureLangLoaded("vi");
  const start = getLang();
  setLang("vi");
  try {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: "Could not resolve host.", code: "HOST_NOT_FOUND" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    await assert.rejects(
      fetchRemotePdf("https://typo.example/a.pdf", { useProxy: true, base: "/", fetchImpl }),
      (err: Error) => /Không tìm thấy trang/.test(err.message) && !/resolve host/.test(err.message)
    );
  } finally {
    setLang(start);
  }
});

test("every helper error code has its own plain message", () => {
  assert.match(proxyErrorMessage({ code: "TOO_LARGE" }, 413), /200 MB/);
  assert.match(proxyErrorMessage({ code: "NOT_PDF" }, 422), /web page, not a PDF/);
  assert.match(proxyErrorMessage({ code: "BLOCKED_HOST" }, 400), /private or local/);
  assert.match(proxyErrorMessage({ code: "UPSTREAM_STATUS", status: 404 }, 502), /no PDF at that link/);
  assert.match(proxyErrorMessage({}, 500), /had a problem/);
});

test("the helper tags connection errors with a code", () => {
  assert.equal(connectErrorCode(Object.assign(new Error("Could not resolve host."), { code: "ENOTFOUND" })), "HOST_NOT_FOUND");
  assert.equal(connectErrorCode(Object.assign(new Error("Private or internal network addresses are blocked."), { code: "EBLOCKED" })), "BLOCKED_HOST");
  assert.equal(connectErrorCode(new Error("The PDF host did not answer in time.")), "TIMEOUT");
  assert.equal(connectErrorCode(new Error("Too many redirects.")), "TOO_MANY_REDIRECTS");
  assert.equal(connectErrorCode(new Error("Only https:// PDF links are supported.")), "BAD_LINK");
  assert.equal(connectErrorCode(new Error("socket hang up")), "UNREACHABLE");
});
