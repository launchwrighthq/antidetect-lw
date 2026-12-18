"""Helpers of the input checks in verify_automation.py (agent-control spec 2.5,
2.11, checks of 3.3): the input probe page, a human path planner and the X11
reads of the OS cursor and of the active window. Standard library only.
"""

import ctypes
import ctypes.util
import math
import os
import subprocess
import time

# Every event the checks read, with isTrusted and the event time. A drop
# lists its files. __unfocused and __hidden count the 20 ms samples with no
# page focus and with the page not visible. A click on the fullscreen button
# requests fullscreen for the page.
INPUT_HTML = """<!doctype html><html><head><title>input probe</title><style>
body { margin: 0; height: 2000px; }
#field { position: absolute; left: 100px; top: 100px; width: 200px;
  height: 30px; box-sizing: border-box; }
#target { position: absolute; left: 400px; top: 300px; width: 120px;
  height: 60px; background: #00aa00; }
#accept, #refuse { position: absolute; top: 450px; width: 200px;
  height: 120px; }
#accept { left: 100px; background: #ccccff; }
#refuse { left: 400px; background: #ffcccc; }
#full { position: absolute; left: 700px; top: 450px; width: 120px;
  height: 60px; background: #888888; }
</style></head><body>
<input id="field" aria-label="Type field">
<div id="target" role="button" tabindex="0" aria-label="Click target"></div>
<div id="accept" role="button" tabindex="0" aria-label="Accept zone"></div>
<div id="refuse" role="button" tabindex="0" aria-label="Refuse zone"></div>
<div id="full" role="button" tabindex="0" aria-label="Fullscreen button"></div>
<script>
window.__log = [];
window.__unfocused = 0;
window.__hidden = 0;
function record(e) {
  const target = e.target === window ? "window" :
      (e.target && (e.target.id || e.target.nodeName));
  const entry = { type: e.type, trusted: e.isTrusted, t: e.timeStamp, target };
  if ("clientX" in e) { entry.x = e.clientX; entry.y = e.clientY;
    entry.sx = e.screenX; entry.sy = e.screenY; }
  if (e.pointerType !== undefined) entry.pointerType = e.pointerType;
  if (e.key !== undefined) entry.key = e.key;
  if (e.inputType !== undefined) { entry.inputType = e.inputType;
    entry.data = e.data; }
  if (e.type === "drop") entry.files =
      Array.from(e.dataTransfer.files, f => [f.name, f.size]);
  if (e.type === "visibilitychange") entry.state = document.visibilityState;
  window.__log.push(entry);
}
document.addEventListener("visibilitychange", record);
document.getElementById("full").addEventListener("click",
    () => document.documentElement.requestFullscreen());
["mousemove", "mousedown", "mouseup", "click", "pointerdown", "pointerup",
 "keydown", "keyup", "input", "dragenter", "dragover", "dragleave", "drop",
 "wheel", "blur", "focus"].forEach(
    type => window.addEventListener(type, record, true));
const accept = document.getElementById("accept");
accept.addEventListener("dragover", e => e.preventDefault());
accept.addEventListener("drop", e => e.preventDefault());
setInterval(() => {
  if (!document.hasFocus()) window.__unfocused++;
  if (document.visibilityState !== "visible") window.__hidden++;
}, 20);
</script></body></html>"""

# A drop zone in a cross-site frame: the page at 127.0.0.1 holds a frame from
# localhost, an out-of-process frame. The rounded corners make the frame's hit
# test region irregular, so the browser asks the renderer and the drop target
# answers after the replay ends. The frame posts its drag events to the page.
OOPIF_HTML = b"""<!doctype html><html><head><title>frame drop probe</title>
<style>body { margin: 0; }
iframe { position: absolute; left: 100px; top: 120px; width: 300px;
  height: 200px; border: 0; border-radius: 24px; }</style></head><body>
<iframe id="frame" title="Frame drop" src="http://localhost:%d/zone.html">
</iframe>
<script>
window.__log = [];
window.addEventListener("message", e => window.__log.push(e.data));
</script></body></html>"""

# A page field over a cross-site frame with rounded corners. The browser asks
# the page for the target of a press there, and the first mousemove blocks the
# page for 700 ms, so that answer comes late, as from a busy page.
HELD_FIELD_HTML = b"""<!doctype html><html><head><title>held press probe</title>
<style>body { margin: 0; }
iframe { position: absolute; left: 100px; top: 120px; width: 300px;
  height: 200px; border: 0; border-radius: 24px; }
#field { position: absolute; left: 150px; top: 200px; width: 200px;
  height: 40px; z-index: 1; }</style></head><body>
<iframe title="Cover frame" src="http://localhost:%d/zone.html"></iframe>
<input id="field" aria-label="Held field">
<script>
window.addEventListener("mousemove", () => {
  const end = performance.now() + 700;
  while (performance.now() < end) {}
}, { once: true });
</script></body></html>"""

ZONE_HTML = b"""<!doctype html><html><head><title>frame zone</title>
<style>body { margin: 0; } #zone { position: absolute; left: 0; top: 0;
  width: 100%; height: 100%; background: #ccffcc; }</style></head><body>
<div id="zone" role="button" tabindex="0" aria-label="Frame zone"></div>
<script>
function record(e) {
  const entry = { type: e.type, trusted: e.isTrusted, target: "frame",
    x: e.clientX, y: e.clientY, sx: e.screenX, sy: e.screenY };
  if (e.type === "drop") entry.files =
      Array.from(e.dataTransfer.files, f => [f.name, f.size]);
  parent.postMessage(entry, "*");
}
const zone = document.getElementById("zone");
["dragenter", "dragover", "drop"].forEach(
    type => zone.addEventListener(type, record));
zone.addEventListener("dragover", e => e.preventDefault());
zone.addEventListener("drop", e => e.preventDefault());
</script></body></html>"""


def human_path(start, end, samples=20, duration_ms=320.0):
    """A bowed path from start to end with eased timing, in the shape of
    app/engine-host/src/input/humanMousePath.ts. The last sample is end."""
    (x0, y0), (x1, y1) = start, end
    dx, dy = x1 - x0, y1 - y0
    length = math.hypot(dx, dy) or 1.0
    bow = min(40.0, 0.15 * length)
    cx, cy = x0 + dx / 2 - dy / length * bow, y0 + dy / 2 + dx / length * bow
    path = []
    for i in range(samples):
        u = i / (samples - 1)
        t = u * u * (3 - 2 * u)
        x = (1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t * t * x1
        y = (1 - t) ** 2 * y0 + 2 * (1 - t) * t * cy + t * t * y1
        path.append({"x": round(x, 2), "y": round(y, 2),
                     "offsetMs": round(u * duration_ms, 2)})
    path[-1].update({"x": x1, "y": y1})
    return path


def centre(element):
    box = element["box"]
    return (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)


class _ClientMessage(ctypes.Structure):
    _fields_ = [("type", ctypes.c_int), ("serial", ctypes.c_ulong),
                ("send_event", ctypes.c_int), ("display", ctypes.c_void_p),
                ("window", ctypes.c_ulong), ("message_type", ctypes.c_ulong),
                ("format", ctypes.c_int), ("data", ctypes.c_long * 5)]


class _XEvent(ctypes.Union):
    _fields_ = [("client", _ClientMessage), ("pad", ctypes.c_long * 24)]


_X_ERROR_HANDLER = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_void_p,
                                    ctypes.c_void_p)
_IGNORE_X_ERRORS = _X_ERROR_HANDLER(lambda display, error: 0)


class X11:
    """The OS cursor and the active window, read through libX11. Each call
    returns None when no X display is reachable."""

    def __init__(self):
        self.lib = None
        self.display = None
        name = ctypes.util.find_library("X11")
        if not name or not os.environ.get("DISPLAY"):
            return
        self.lib = ctypes.cdll.LoadLibrary(name)
        self.lib.XOpenDisplay.restype = ctypes.c_void_p
        self.lib.XOpenDisplay.argtypes = [ctypes.c_char_p]
        self.lib.XDefaultRootWindow.restype = ctypes.c_ulong
        self.lib.XDefaultRootWindow.argtypes = [ctypes.c_void_p]
        self.lib.XCreateSimpleWindow.restype = ctypes.c_ulong
        self.lib.XCreateSimpleWindow.argtypes = [
            ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_int,
            ctypes.c_uint, ctypes.c_uint, ctypes.c_uint, ctypes.c_ulong,
            ctypes.c_ulong]
        self.lib.XInternAtom.restype = ctypes.c_ulong
        self.lib.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p,
                                         ctypes.c_int]
        self.lib.XSetInputFocus.argtypes = [ctypes.c_void_p, ctypes.c_ulong,
                                            ctypes.c_int, ctypes.c_ulong]
        self.lib.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
        self.lib.XSetErrorHandler.argtypes = [_X_ERROR_HANDLER]
        for name in ("XMapRaised", "XDestroyWindow", "XRaiseWindow"):
            getattr(self.lib, name).argtypes = [ctypes.c_void_p,
                                                ctypes.c_ulong]
        self.lib.XStoreName.argtypes = [ctypes.c_void_p, ctypes.c_ulong,
                                        ctypes.c_char_p]
        self.lib.XSendEvent.argtypes = [ctypes.c_void_p, ctypes.c_ulong,
                                        ctypes.c_int, ctypes.c_long,
                                        ctypes.c_void_p]
        self.lib.XFlush.argtypes = [ctypes.c_void_p]
        self.lib.XCloseDisplay.argtypes = [ctypes.c_void_p]
        self.lib.XQueryPointer.argtypes = [
            ctypes.c_void_p, ctypes.c_ulong] + [ctypes.c_void_p] * 7
        self.display = self.lib.XOpenDisplay(None)

    def cursor(self):
        if not self.display:
            return None
        root = self.lib.XDefaultRootWindow(self.display)
        windows = [ctypes.c_ulong(), ctypes.c_ulong()]
        ints = [ctypes.c_int() for _ in range(4)]
        mask = ctypes.c_uint()
        if not self.lib.XQueryPointer(
                self.display, root, *[ctypes.byref(w) for w in windows],
                *[ctypes.byref(i) for i in ints], ctypes.byref(mask)):
            return None
        return (ints[0].value, ints[1].value)

    def active_window(self):
        if not self.display:
            return None
        out = subprocess.run(["xprop", "-root", "_NET_ACTIVE_WINDOW"],
                             capture_output=True, text=True, check=False)
        return int(out.stdout.rsplit(" ", 1)[-1], 16) if out.returncode == 0 \
            else None

    def client_windows(self, pid):
        """The client windows of the window manager that process pid owns,
        or None with no display."""
        if not self.display:
            return None
        out = subprocess.run(["xprop", "-root", "_NET_CLIENT_LIST"],
                             capture_output=True, text=True, check=False)
        if out.returncode != 0 or "#" not in out.stdout:
            return set()
        owned = set()
        for window in out.stdout.split("#", 1)[1].split(","):
            owner = subprocess.run(
                ["xprop", "-id", window.strip(), "_NET_WM_PID"],
                capture_output=True, text=True, check=False)
            if owner.stdout.rstrip().endswith("= %d" % pid):
                owned.add(window.strip())
        return owned

    def open_focused_window(self, tries=6, size=(320, 200)):
        """Maps a window of size at (40, 40) and asks the window manager to
        activate it until it is the active window. Returns its id, or None
        with no display."""
        if not self.display:
            return None
        root = self.lib.XDefaultRootWindow(self.display)
        window = self.lib.XCreateSimpleWindow(self.display, root, 40, 40,
                                              size[0], size[1], 0, 0,
                                              0xFFFFFF)
        self.lib.XStoreName(self.display, window, b"antidetect focus thief")
        self.lib.XMapRaised(self.display, window)
        self.lib.XFlush(self.display)
        for _ in range(tries):
            time.sleep(0.5)
            self._activate(root, window)
            time.sleep(0.5)
            if self.active_window() == window:
                break
        return window

    def _activate(self, root, window):
        # As a pager asks (EWMH _NET_ACTIVE_WINDOW, source 2), then the X
        # focus itself. The ignoring error handler keeps a BadMatch of an
        # unmapped window from ending the process.
        self.lib.XSetErrorHandler(_IGNORE_X_ERRORS)
        event = _XEvent()
        event.client.type = 33  # ClientMessage
        event.client.send_event = 1
        event.client.window = window
        event.client.message_type = self.lib.XInternAtom(
            self.display, b"_NET_ACTIVE_WINDOW", 0)
        event.client.format = 32
        event.client.data[0] = 2
        # SubstructureNotifyMask | SubstructureRedirectMask
        self.lib.XSendEvent(self.display, root, 0, (1 << 19) | (1 << 20),
                            ctypes.byref(event))
        self.lib.XRaiseWindow(self.display, window)
        self.lib.XSetInputFocus(self.display, window, 2, 0)  # RevertToParent
        self.lib.XSync(self.display, 0)

    def stacking(self):
        """The client windows of the window manager, bottom first."""
        if not self.display:
            return None
        out = subprocess.run(["xprop", "-root", "_NET_CLIENT_LIST_STACKING"],
                             capture_output=True, text=True, check=False)
        if out.returncode != 0 or "#" not in out.stdout:
            return []
        return [w.strip() for w in out.stdout.split("#", 1)[1].split(",")]

    def activate(self, window):
        """Asks the window manager to activate the window with this id."""
        if self.display:
            self._activate(self.lib.XDefaultRootWindow(self.display),
                           int(window, 16))

    def close_window(self, window):
        if self.display and window:
            self.lib.XDestroyWindow(self.display, window)
            self.lib.XFlush(self.display)

    def close(self):
        if self.display:
            self.lib.XCloseDisplay(self.display)
            self.display = None
