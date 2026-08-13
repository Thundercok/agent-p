import { test } from "node:test";
import assert from "node:assert/strict";
import { focusTrapTarget, isApplePlatform, shortcutLabel } from "../src/lib/readerKeys";

test("shortcut labels say Ctrl on Windows and Linux and ⌘ on Apple devices", () => {
  assert.equal(isApplePlatform({ platform: "MacIntel" }), true);
  assert.equal(isApplePlatform({ userAgentData: { platform: "macOS" } }), true);
  assert.equal(isApplePlatform({ platform: "iPhone" }), true);
  assert.equal(isApplePlatform({ platform: "Win32" }), false);
  assert.equal(isApplePlatform({ platform: "Linux x86_64" }), false);
  assert.equal(shortcutLabel("Mod+K", false), "Ctrl+K");
  assert.equal(shortcutLabel("Mod+K", true), "⌘K");
  assert.equal(shortcutLabel("Mod++", false), "Ctrl++");
  assert.equal(shortcutLabel("Alt+←", true), "Alt+←");
});

test("Tab wraps around inside a dialog instead of reaching the page behind it", () => {
  assert.equal(focusTrapTarget(4, 3, false), 0, "Tab on the last control goes to the first");
  assert.equal(focusTrapTarget(4, 0, true), 3, "Shift+Tab on the first goes to the last");
  assert.equal(focusTrapTarget(4, 1, false), null, "in the middle, Tab moves normally");
  assert.equal(focusTrapTarget(4, -1, false), 0, "focus outside the dialog comes back in");
  assert.equal(focusTrapTarget(0, -1, false), null);
});
