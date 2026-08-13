import { test } from "node:test";
import assert from "node:assert/strict";
import { demoBookUrl } from "../src/lib/remotePdf";

test("a static build without its own copy of the demo book hides the demo instead of offering a link that cannot load", () => {
  assert.equal(demoBookUrl({ demoPdf: "", base: "/agent-p/", pageHref: "https://u.github.io/agent-p/", useProxy: false }), null);
  assert.equal(demoBookUrl({ demoPdf: undefined, base: "/agent-p/", pageHref: "https://u.github.io/agent-p/", useProxy: false }), null);
});

test("the mirrored copy is used when present, and the server build keeps the original link", () => {
  assert.equal(
    demoBookUrl({ demoPdf: "demo/mcs.pdf", base: "/agent-p/", pageHref: "https://u.github.io/agent-p/", useProxy: false }),
    "https://u.github.io/agent-p/demo/mcs.pdf"
  );
  assert.equal(
    demoBookUrl({ demoPdf: "", base: "/", pageHref: "http://localhost:3000/", useProxy: true }),
    "https://courses.csail.mit.edu/6.042/spring18/mcs.pdf"
  );
});
