"""Prototype: show the web desk in a floating macOS window.

Run from the repository root:

    uv run --with pyobjc-framework-WebKit python tools/float_prototype.py

It starts the web server on this Mac only, and stops it on exit. It changes no
front-end file: the floating look is a small style sheet added when the page loads.
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

import objc
from AppKit import (
    NSApp,
    NSApplication,
    NSApplicationActivationPolicyAccessory,
    NSBackingStoreBuffered,
    NSColor,
    NSFloatingWindowLevel,
    NSMakeRect,
    NSMenu,
    NSMenuItem,
    NSModalResponseOK,
    NSOpenPanel,
    NSPanel,
    NSScreen,
    NSStatusBar,
    NSVariableStatusItemLength,
    NSWindowCollectionBehaviorCanJoinAllSpaces,
    NSWindowCollectionBehaviorFullScreenAuxiliary,
    NSWindowStyleMaskBorderless,
    NSWindowStyleMaskNonactivatingPanel,
)
from Foundation import NSURL, NSObject, NSURLRequest
from PyObjCTools import AppHelper, MachSignals
from WebKit import (
    WKUserScript,
    WKUserScriptInjectionTimeAtDocumentStart,
    WKWebView,
    WKWebViewConfiguration,
)

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from agent_p.os.hotkey_chords import CHORDS, DEFAULT_CHORD  # noqa: E402

HOTKEY_HELPER = ROOT / "agent_p/bin/agent-p-hotkey"
# The page's localStorage belongs to this port, so changing it hides saved files and notes.
PORT = 3987
URL = f"http://127.0.0.1:{PORT}/"
MARGIN = 24
# The page already opens its small form and focuses the chat box on Cmd+K.
FOCUS_CHAT = "window.dispatchEvent(new KeyboardEvent('keydown', {key: 'k', metaKey: true})); null"

# Everything the shell asks of the page lives here, so another shell can replace it.
PAGE_SCRIPT = r"""
(() => {
  const style = document.createElement('style');
  style.textContent = `
    html, body, #root { background: transparent !important; }
    html, body { scrollbar-width: none; }
    .linen-sky, .mood-veil-flash { display: none !important; }
    #root > div { justify-content: flex-end !important; padding: 40px 24px 32px !important; }
    /* A long sheet scrolls on its own, so the chat box never leaves the screen.
       The limit uses the screen size: the window size would feed back into itself. */
    .sheet-stack-wrap > section { max-height: ${screen.availHeight - 290}px; overflow-y: auto; }
  `;
  document.documentElement.appendChild(style);

  const send = (msg) => window.webkit.messageHandlers.shell.postMessage(JSON.stringify(msg));
  let last = '';
  const report = () => {
    const main = document.querySelector('#root main');
    const pocket = document.querySelector('[data-testid="pocket-restore-trigger"]');
    const overlay = [...document.querySelectorAll('#root .fixed.inset-0')]
      .some((el) => getComputedStyle(el).pointerEvents !== 'none');
    let width = 0, height = 0;
    if (overlay) { width = 690; height = 720; }
    else if (pocket) { width = pocket.offsetWidth + 64; height = pocket.offsetHeight + 64; }
    else if (main) { width = 690; height = main.offsetHeight + 72; }
    else return;
    const msg = { type: 'size', width, height };
    const key = JSON.stringify(msg);
    if (key !== last) { last = key; send(msg); }
  };
  const start = () => {
    new MutationObserver(report).observe(document.body, { subtree: true, childList: true, attributes: true });
    const resize = new ResizeObserver(report);
    resize.observe(document.getElementById('root'));
    setInterval(() => { const m = document.querySelector('#root main'); if (m) resize.observe(m); report(); }, 400);
    report();
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);

  // Any part that is not a control moves the window.
  document.addEventListener('mousedown', (e) => {
    const control = 'button, input, textarea, select, a, label, p, li, [role="dialog"]';
    if (e.button === 0 && !e.target.closest(control)) send({ type: 'drag' });
  });
})();
"""


class FloatPanel(NSPanel):
    # Borderless windows refuse the keyboard by default.
    def canBecomeKeyWindow(self):
        return True


class ShellView(WKWebView):
    def acceptsFirstMouse_(self, _event):
        return True


class Shell(NSObject):
    server = None
    hotkey = None
    panel = None
    web = None

    def applicationDidFinishLaunching_(self, _note):
        self._build_menus()
        config = WKWebViewConfiguration.alloc().init()
        controller = config.userContentController()
        controller.addScriptMessageHandler_name_(self, "shell")
        controller.addUserScript_(
            WKUserScript.alloc().initWithSource_injectionTime_forMainFrameOnly_(
                PAGE_SCRIPT, WKUserScriptInjectionTimeAtDocumentStart, True
            )
        )
        area = NSScreen.mainScreen().visibleFrame()
        width, height = 690, 260
        frame = NSMakeRect(
            area.origin.x + (area.size.width - width) / 2, area.origin.y + MARGIN, width, height
        )
        self.panel = FloatPanel.alloc().initWithContentRect_styleMask_backing_defer_(
            frame,
            NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel,
            NSBackingStoreBuffered,
            False,
        )
        self.panel.setLevel_(NSFloatingWindowLevel)
        self.panel.setCollectionBehavior_(
            NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary
        )
        self.panel.setOpaque_(False)
        self.panel.setBackgroundColor_(NSColor.clearColor())
        self.panel.setHasShadow_(False)
        # Stay on screen when the user clicks another app, so files can be dragged in from Finder.
        self.panel.setHidesOnDeactivate_(False)
        self.panel.setReleasedWhenClosed_(False)

        self.web = ShellView.alloc().initWithFrame_configuration_(
            NSMakeRect(0, 0, width, height), config
        )
        # WKWebView has no public switch for a transparent page on macOS.
        self.web.setValue_forKey_(False, "drawsBackground")
        self.web.setUnderPageBackgroundColor_(NSColor.clearColor())
        self.web.setUIDelegate_(self)
        self.panel.setContentView_(self.web)
        self.web.loadRequest_(NSURLRequest.requestWithURL_(NSURL.URLWithString_(URL)))
        self.show_(None)
        self.hotkey = start_hotkey(self.toggle)

    def applicationWillTerminate_(self, _note):
        if self.hotkey is not None:
            self.hotkey.terminate()
        # Cocoa exits without running Python's cleanup, so the server stops here.
        if self.server is not None:
            stop_server(self.server)

    def _build_menus(self):
        bar = NSMenu.alloc().init()
        for title, entries in (
            ("Agent-P", [("Quit", "terminate:", "q")]),
            # WKWebView takes copy and paste shortcuts from the Edit menu.
            ("Edit", [("Undo", "undo:", "z"), ("Cut", "cut:", "x"), ("Copy", "copy:", "c"),
                      ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")]),
        ):
            menu = NSMenu.alloc().initWithTitle_(title)
            for name, action, key in entries:
                menu.addItemWithTitle_action_keyEquivalent_(name, action, key)
            item = NSMenuItem.alloc().init()
            item.setSubmenu_(menu)
            bar.addItem_(item)
        NSApp.setMainMenu_(bar)

        self.status = NSStatusBar.systemStatusBar().statusItemWithLength_(NSVariableStatusItemLength)
        self.status.button().setTitle_("🐭")
        menu = NSMenu.alloc().init()
        for name, action in (("Hiện Chuột", "show:"), ("Ẩn Chuột", "hide:")):
            item = menu.addItemWithTitle_action_keyEquivalent_(name, action, "")
            item.setTarget_(self)
        menu.addItemWithTitle_action_keyEquivalent_("Thoát", "terminate:", "")
        self.status.setMenu_(menu)

    def show_(self, _sender):
        self.panel.makeKeyAndOrderFront_(None)
        self.panel.makeFirstResponder_(self.web)

        self.web.evaluateJavaScript_completionHandler_(FOCUS_CHAT, None)

    def hide_(self, _sender):
        self.panel.orderOut_(None)

    @objc.python_method
    def toggle(self):
        """Hide the window only when the user is in it; otherwise bring it up."""
        if self.panel.isVisible() and self.panel.isKeyWindow():
            self.hide_(None)
        else:
            self.show_(None)

    def userContentController_didReceiveScriptMessage_(self, _controller, message):
        data = json.loads(message.body())
        if data["type"] == "drag":
            event = NSApp.currentEvent()
            if event is not None:
                self.panel.performWindowDragWithEvent_(event)
        elif data["type"] == "size":
            self._resize(data["width"], data["height"])

    @objc.python_method
    def _resize(self, width, height):
        """Resize around the bottom edge, so the chat box stays where the user left it."""
        area = (self.panel.screen() or NSScreen.mainScreen()).visibleFrame()
        width, height = min(width, area.size.width), min(height, area.size.height)
        old = self.panel.frame()
        x = old.origin.x + (old.size.width - width) / 2
        x = max(area.origin.x, min(x, area.origin.x + area.size.width - width))
        y = max(area.origin.y, min(old.origin.y, area.origin.y + area.size.height - height))
        self.panel.setFrame_display_(NSMakeRect(x, y, width, height), True)

    def webView_runOpenPanelWithParameters_initiatedByFrame_completionHandler_(
        self, _web, params, _frame, done
    ):
        picker = NSOpenPanel.openPanel()
        picker.setAllowsMultipleSelection_(params.allowsMultipleSelection())
        picker.setLevel_(NSFloatingWindowLevel + 1)
        done(picker.URLs() if picker.runModal() == NSModalResponseOK else None)


def start_hotkey(on_press) -> subprocess.Popen | None:
    """Start the native hotkey helper. It stops by itself if this process ends."""
    key, modifiers, label = CHORDS[DEFAULT_CHORD]
    try:
        helper = subprocess.Popen(
            [str(HOTKEY_HELPER), str(key), str(modifiers)], stdout=subprocess.PIPE, text=True
        )
    except OSError as error:
        print(f"The hotkey helper could not start: {error}", file=sys.stderr)
        return None

    def listen():
        ready = False
        for line in helper.stdout:
            if line.startswith("READY"):
                ready = True
                print(f"Hotkey ready: {label}", flush=True)
            elif line.strip() == "SELECTION":
                AppHelper.callAfter(on_press)
        if not ready:
            print(f"Hotkey {label} is not available. Another app, such as the Agent-P desk, may use it.",
                  file=sys.stderr, flush=True)

    threading.Thread(target=listen, daemon=True).start()
    return helper


def server_ready() -> bool:
    try:
        with urllib.request.urlopen(f"{URL}api/health", timeout=1) as reply:
            return json.load(reply).get("ok") is True
    except (OSError, ValueError):
        return False


def start_server() -> subprocess.Popen:
    bun = shutil.which("bun")
    if not bun:
        sys.exit("Bun was not found. Install it from https://bun.sh")
    if not (ROOT / "node_modules").is_dir():
        sys.exit("Run `bun install --frozen-lockfile` first.")
    if server_ready():
        sys.exit(f"Port {PORT} is already in use. Quit the other Agent-P window first.")
    env = {**os.environ, "PORT": str(PORT), "HOST": "127.0.0.1", "NODE_ENV": "development"}
    server = subprocess.Popen(
        [bun, "x", "tsx", "server.ts"], cwd=ROOT, env=env, start_new_session=True
    )
    for _ in range(60):
        if server_ready():
            return server
        if server.poll() is not None:
            break
        time.sleep(0.5)
    stop_server(server)
    sys.exit("The web server did not start.")


def stop_server(server: subprocess.Popen) -> None:
    try:
        os.killpg(server.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass


def main() -> None:
    server = start_server()
    try:
        app = NSApplication.sharedApplication()
        app.setActivationPolicy_(NSApplicationActivationPolicyAccessory)
        shell = Shell.alloc().init()
        app.setDelegate_(shell)
        shell.server = server
        for number in (signal.SIGINT, signal.SIGTERM):
            MachSignals.signal(number, lambda _number: NSApp.terminate_(None))
        AppHelper.runEventLoop()
    finally:
        stop_server(server)


if __name__ == "__main__":
    main()
