import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const built = fs.existsSync(path.join(root, "dist/index.html"));

async function waitFor(url: string, ms = 15000): Promise<Response> {
  const until = Date.now() + ms;
  for (;;) {
    try {
      return await fetch(url);
    } catch {
      if (Date.now() > until) throw new Error(`server never answered at ${url}`);
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

test("`npm start` serves the production build, not the Vite dev server", { skip: !built && "run `vite build` first" }, async () => {
  const port = String(4300 + Math.floor(Math.random() * 500));
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: port };
  delete env.NODE_ENV;
  const child = spawn("npm", ["start"], { cwd: root, env, stdio: "ignore", detached: true });
  try {
    const res = await waitFor(`http://127.0.0.1:${port}/`);
    const html = await res.text();
    assert.ok(!html.includes("/@vite/client"), "got the dev server's page");
    assert.match(html, /assets\/index-[\w-]+\.js/);
  } finally {
    try {
      process.kill(-child.pid!, "SIGTERM");
    } catch {
      // already gone
    }
  }
});
