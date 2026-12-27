import { test } from "node:test";
import assert from "node:assert/strict";
import { pdfFitsInStorage } from "../src/lib/pdfStorage";

const MB = 1024 * 1024;

test("a PDF bigger than the storage left is caught before the write", async () => {
  const storage = { estimate: async () => ({ usage: 90 * MB, quota: 100 * MB }) };
  assert.deepEqual(await pdfFitsInStorage(40 * MB, storage), { fits: false, freeBytes: 10 * MB });
  assert.equal((await pdfFitsInStorage(1 * MB, storage)).fits, true);
});

test("no estimate (older browsers, private mode) never blocks saving", async () => {
  assert.equal((await pdfFitsInStorage(500 * MB, undefined)).fits, true);
  assert.equal((await pdfFitsInStorage(500 * MB, { estimate: async () => { throw new Error("x"); } })).fits, true);
  assert.equal((await pdfFitsInStorage(500 * MB, { estimate: async () => ({}) })).fits, true);
});
