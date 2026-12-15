import { test } from "node:test";
import assert from "node:assert/strict";
import { isPrivateOrReservedIp } from "../server/ssrf";

test("the download proxy also blocks local-use NAT64 (64:ff9b:1::/48) and translated IPv4 (::ffff:0:a.b.c.d)", () => {
  for (const ip of ["64:ff9b:1::a9fe:a9fe", "64:ff9b:1:abcd::1", "::ffff:0:7f00:1", "::ffff:0:a9fe:a9fe"]) {
    assert.equal(isPrivateOrReservedIp(ip), true, `${ip} should be blocked`);
  }
  assert.equal(isPrivateOrReservedIp("::ffff:0:808:808"), false, "translated public 8.8.8.8 stays allowed");
  assert.equal(isPrivateOrReservedIp("2606:4700::1111"), false);
});
