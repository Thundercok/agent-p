import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_TOASTS, pushToast, removeToast, type QueuedToast } from "../src/lib/toastQueue";

const undo = () => undefined;

test("a Copied toast does not hide the Undo of a deleted highlight", () => {
  let list: QueuedToast[] = [];
  list = pushToast(list, { id: 1, message: "Highlight deleted", onUndo: undo });
  list = pushToast(list, { id: 2, message: "Copied to clipboard" });
  assert.deepEqual(list.map((t) => t.id), [1, 2]);
  list = pushToast(list, { id: 3, message: "Copied to clipboard" });
  assert.deepEqual(list.map((t) => t.id), [1, 3], "the older plain toast is replaced");
  list = removeToast(list, 1);
  assert.deepEqual(list.map((t) => t.id), [3]);
});

test("the stack never grows past its limit", () => {
  let list: QueuedToast[] = [];
  for (let i = 1; i <= 6; i += 1) list = pushToast(list, { id: i, message: `deleted ${i}`, onUndo: undo });
  assert.equal(list.length, MAX_TOASTS);
  assert.equal(list[list.length - 1].id, 6);
});
