import { test } from "node:test";
import assert from "node:assert/strict";
import { ToastTimers } from "../src/lib/toastQueue";

function fakeClock() {
  let now = 0;
  let seq = 0;
  const pending = new Map<number, { at: number; fn: () => void }>();
  return {
    timers: {
      now: () => now,
      set: (fn: () => void, ms: number) => {
        const id = ++seq;
        pending.set(id, { at: now + ms, fn });
        return id;
      },
      clear: (h: unknown) => void pending.delete(h as number),
    },
    advance(ms: number) {
      now += ms;
      for (const [id, p] of [...pending]) {
        if (p.at <= now) {
          pending.delete(id);
          p.fn();
        }
      }
    },
  };
}

test("a toast under the pointer or with focus does not expire", () => {
  const clock = fakeClock();
  const timers = new ToastTimers(clock.timers);
  let gone = false;
  timers.start(1, 6000, () => (gone = true));
  clock.advance(5000);
  timers.pause(1);
  clock.advance(60_000);
  assert.equal(gone, false);
  timers.resume(1);
  clock.advance(1400);
  assert.equal(gone, false);
  clock.advance(200);
  assert.equal(gone, true);
});

test("an untouched toast still leaves on time, and stop cancels it", () => {
  const clock = fakeClock();
  const timers = new ToastTimers(clock.timers);
  const done: number[] = [];
  timers.start(1, 1900, () => done.push(1));
  timers.start(2, 1900, () => done.push(2));
  timers.stop(2);
  clock.advance(1900);
  assert.deepEqual(done, [1]);
});
