// Audit 2026-12-28: PDF proxy SSRF spellings, redirects and size limits (AP-07, AP-08). Style of test/ssrf.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { isPrivateOrReservedIp, makeSafeLookup, parseRemotePdfUrl } from "../server/ssrf";
import { MAX_REMOTE_PDF_BYTES, openUpstream } from "../server/fetchPdf";
import { readFileSync } from "node:fs";

test("legacy IPv4 spellings are normalised by URL and refused before any request", () => {
  for (const raw of [
    "https://2130706433/x.pdf", // decimal 127.0.0.1
    "https://0x7f.0.0.1/x.pdf", // hex octet
    "https://0177.0.0.1/x.pdf", // octal octet
    "https://127.1/x.pdf", // short form
    "https://0/x.pdf", // 0.0.0.0
    "https://169.254.169.254./x.pdf", // trailing dot
    "https://[::ffff:127.0.0.1]/x.pdf",
    "https://[0:0:0:0:0:ffff:a9fe:a9fe]/x.pdf",
    "https://[::]/x.pdf",
    "https://[64:ff9b::7f00:1]/x.pdf",
    "https://[2002:a9fe:a9fe::1]/x.pdf",
  ]) {
    assert.throws(() => parseRemotePdfUrl(raw), /blocked|not allowed|Invalid/, raw);
  }
});

test("localhost names in any case are refused", () => {
  for (const raw of ["https://LOCALHOST/x.pdf", "https://a.b.localhost/x.pdf"]) {
    assert.throws(() => parseRemotePdfUrl(raw), /not allowed/, raw);
  }
});

test("AP-08: Teredo (2001::/32) addresses that wrap a private client IPv4 are refused", () => {
  // Teredo client address = bitwise NOT of the last 32 bits. ~127.0.0.1 = 80ff:fffe, ~10.0.0.1 = f5ff:fffe.
  assert.equal(isPrivateOrReservedIp("2001:0:4136:e378:8000:63bf:80ff:fffe"), true);
  assert.equal(isPrivateOrReservedIp("2001:0:4136:e378:8000:63bf:f5ff:fffe"), true);
});

test("a name that resolves to both a public and a private address is refused (no first-address race)", async () => {
  const lookup = makeSafeLookup((_h, _o, cb) =>
    cb(null, [
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.5", family: 4 },
    ])
  );
  const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => lookup("x.example", { all: true }, (e) => resolve(e)));
  assert.equal(err?.code, "EBLOCKED");
});

/** A fake https.get that answers from a script of responses, recording the URLs it was asked for. */
function scriptedGet(responses: Array<{ status: number; location?: string }>, asked: string[]) {
  return ((url: URL, _opts: unknown, cb: (res: unknown) => void) => {
    asked.push(url.toString());
    const next = responses.shift() ?? { status: 200 };
    const res = Object.assign(new PassThrough(), {
      statusCode: next.status,
      headers: next.location ? { location: next.location } : {},
    });
    queueMicrotask(() => cb(res));
    const req = new EventEmitter() as EventEmitter & { destroy: (e?: Error) => void };
    req.destroy = () => undefined;
    return req;
  }) as unknown as typeof import("node:https").get;
}

test("redirects to http:, to a private literal, or past the hop limit are refused", async () => {
  const lookup = makeSafeLookup((_h, _o, cb) => cb(null, [{ address: "93.184.216.34", family: 4 }]));
  let asked: string[] = [];
  await assert.rejects(openUpstream("https://a.example/x.pdf", scriptedGet([{ status: 302, location: "http://a.example/x.pdf" }], asked), lookup), /https/);
  asked = [];
  await assert.rejects(
    openUpstream("https://a.example/x.pdf", scriptedGet([{ status: 301, location: "https://[::ffff:a9fe:a9fe]/latest/meta-data" }], asked), lookup),
    /blocked/
  );
  assert.deepEqual(asked, ["https://a.example/x.pdf"], "the private target is never requested");
  asked = [];
  const loop = Array.from({ length: 10 }, (_, i) => ({ status: 302, location: `https://a.example/${i}.pdf` }));
  await assert.rejects(openUpstream("https://a.example/x.pdf", scriptedGet(loop, asked), lookup), /Too many redirects/);
  assert.equal(asked.length, 5, "1 request + 4 redirects");
});

test("AP-07: the proxy cap and the client's link cap agree (proxy refuses 60-200 MB PDFs the UI promises to open)", () => {
  // Read from source: src/lib/remotePdf.ts imports i18n -> react, which these server tests must not need.
  const src = readFileSync(new URL("../src/lib/remotePdf.ts", import.meta.url), "utf8");
  const m = src.match(/MAX_LINK_PDF_BYTES\s*=\s*([\d\s*_]+);/);
  assert.ok(m, "MAX_LINK_PDF_BYTES not found");
  const clientCap = m[1].split("*").reduce((a, b) => a * Number(b.trim().replace(/_/g, "")), 1);
  assert.equal(MAX_REMOTE_PDF_BYTES, clientCap);
});
