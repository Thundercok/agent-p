import { test } from "node:test";
import assert from "node:assert/strict";
import { openWithPassword, SinglePasswordPrompt } from "../src/lib/pdfPassword";

test("a second password question answers the first as cancelled and replaces it", async () => {
  const prompt = new SinglePasswordPrompt();
  let shown: string | null = null;
  const answers: ((p: string | null) => void)[] = [];
  const first = prompt.ask((a) => ((shown = "first"), answers.push(a)), () => (shown = null));
  const second = prompt.ask((a) => ((shown = "second"), answers.push(a)), () => (shown = null));
  assert.equal(await first, null);
  assert.equal(shown, "second");
  answers[0]("late"); // the old prompt's button does nothing now
  answers[1]("secret");
  assert.equal(await second, "secret");
  assert.equal(shown, null);
});

test("cancelling (Cancel while opening, or another file) closes the prompt and frees the loading task", async () => {
  const prompt = new SinglePasswordPrompt();
  let visible = false;
  let destroyed = false;
  let onPassword: ((update: (p: string) => void, reason: number) => void) | undefined;
  const task = {
    promise: new Promise<never>(() => undefined),
    destroy: async () => void (destroyed = true),
    set onPassword(fn: typeof onPassword) {
      onPassword = fn;
    },
  };
  const opened = openWithPassword(task as never, () =>
    prompt.ask(() => (visible = true), () => (visible = false))
  );
  onPassword?.(() => undefined, 1);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(visible, true);
  prompt.cancel(() => (visible = false));
  await assert.rejects(opened, { name: "PasswordCancelled" });
  assert.equal(visible, false);
  assert.equal(destroyed, true);
});
