import { test } from "node:test";
import assert from "node:assert/strict";
import { openWithPassword } from "../src/lib/pdfPassword";
import { friendlyOpenError } from "../src/lib/openText";

/** A stand-in for a pdf.js loading task that unlocks with "secret". */
function lockedTask() {
  let resolve!: (v: string) => void;
  const task = {
    promise: new Promise<string>((r) => (resolve = r)),
    onPassword: null as null | ((update: (p: string) => void, reason: number) => void),
    destroyed: false,
    destroy: async () => {
      task.destroyed = true;
    },
    start() {
      const tryPw = (pw: string) => (pw === "secret" ? resolve("opened") : task.onPassword?.(tryPw, 2));
      queueMicrotask(() => task.onPassword?.(tryPw, 1));
    },
  };
  return task;
}

test("a locked PDF opens after a wrong try, telling the reader the first try was wrong", async () => {
  const task = lockedTask();
  const asked: boolean[] = [];
  const answers = ["nope", "secret"];
  const p = openWithPassword(task, async (wrong) => {
    asked.push(wrong);
    return answers.shift() ?? null;
  });
  task.start();
  assert.equal(await p, "opened");
  assert.deepEqual(asked, [false, true]);
});

test("cancelling the password stops opening with a plain message", async () => {
  const task = lockedTask();
  const p = openWithPassword(task, async () => null);
  task.start();
  await assert.rejects(p, (err: Error) => {
    assert.match(friendlyOpenError(err), /locked with a password\. Open it again/);
    return true;
  });
  assert.equal(task.destroyed, true);
});
