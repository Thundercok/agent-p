import { test } from "node:test";
import assert from "node:assert/strict";
import { isPrivateOrReservedIp } from "../server/ssrf";

test("the PDF proxy refuses private and reserved addresses in every spelling", () => {
  const blocked = [
    "10.0.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.1.1",
    "198.18.0.1", // benchmarking range
    "192.0.0.8", // IETF protocol assignments
    "::1",
    "fe80::1",
    "fd00::1",
    "ff02::1", // multicast
    "::ffff:172.16.0.1", // IPv4-mapped, dotted
    "::ffff:a00:1", // IPv4-mapped 10.0.0.1, hex form
    "::ffff:7f00:1", // IPv4-mapped 127.0.0.1, hex form
    "::ffff:a9fe:a9fe", // IPv4-mapped 169.254.169.254 (cloud metadata)
    "64:ff9b::a9fe:a9fe", // NAT64 to 169.254.169.254
    "2002:7f00:1::", // 6to4 wrapping 127.0.0.1
  ];
  for (const ip of blocked) {
    assert.equal(isPrivateOrReservedIp(ip), true, `${ip} should be blocked`);
  }
});

test("ordinary public addresses still pass", () => {
  for (const ip of ["93.184.216.34", "151.101.1.140", "2606:4700::6810:84e5", "::ffff:93.184.216.34"]) {
    assert.equal(isPrivateOrReservedIp(ip), false, `${ip} should be allowed`);
  }
});

test("a host that resolves to an internal address is refused when connecting (DNS rebinding)", async () => {
  const { makeSafeLookup } = await import("../server/ssrf");
  const { openUpstream } = await import("../server/fetchPdf");
  const https = await import("node:https");
  // First answer public, then private: a pre-check followed by a second resolution would be fooled.
  let calls = 0;
  const rebinding = makeSafeLookup((_host, _opts, cb) => {
    calls++;
    cb(null, [{ address: calls === 1 ? "93.184.216.34" : "127.0.0.1", family: 4 }]);
  });
  rebinding("evil.example", { all: true }, () => undefined); // the "pre-check"
  await assert.rejects(
    openUpstream("https://evil.example/paper.pdf", https.get, rebinding),
    /Private or internal network addresses are blocked/
  );
});

test("literal private IPs and credentials in the link are refused before any request", async () => {
  const { parseRemotePdfUrl } = await import("../server/ssrf");
  assert.throws(() => parseRemotePdfUrl("https://[::ffff:a9fe:a9fe]/x.pdf"), /blocked/);
  assert.throws(() => parseRemotePdfUrl("https://169.254.169.254/x.pdf"), /blocked/);
  assert.throws(() => parseRemotePdfUrl("http://example.com/x.pdf"), /https/);
  assert.equal(parseRemotePdfUrl("https://arxiv.org/pdf/1706.03762").hostname, "arxiv.org");
});
