"""The engine checks of agent-control spec 3.3 on a compiled engine.

  python3 -I verify_automation.py <chrome-binary> [--headful] [--only a,b]
  python3 -I verify_automation.py <chrome-binary> --hidden
      [--backend default|vulkan] [--only a,b]

--hidden runs every engine windowed on a private kwin_wayland --virtual
screen with the GPU on (private_compositor.py), instead of Xvfb. The checks
in WAYLAND_SKIPS read X11 state and skip there by name. The checks
minimized_window and desktop_presence run there only: they drive KWin.

On macOS (verify_automation_mac.py runs it there) every engine runs headless,
no private desktop starts, and --headful is refused.

On Windows (verify_automation_win.py runs it there) every engine runs
headless too, and --headful and --hidden are refused.

Each check prints PASS or FAIL with its name. The run stops at the first
failure and exits 1. --only runs the named checks alone. A check is one
function in CHECKS, in run order, so a later check can extend the list. The probes are file:// pages, and an http
server on 127.0.0.1 serves the cookie probe and collects probe reports.
"""

import base64
import ctypes
import hashlib
import http.server
import json
import math
import os
import pathlib
import re
import shutil
import signal
import socket
import ssl
import stat
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from automation_client import (ENGINE_MAJOR, EngineClient, EngineError,  # noqa: E402
                               endpoint_path, launch_engine, stop_engine,
                               wait_for_socket)
from capture_probe import CAPTURE_CHECKS, CaptureServer  # noqa: E402
from file_probe import FILE_HTML, DialogWatch, make_files  # noqa: E402
from form_fill_probe import (BUBBLE_PIXELS, FILL_STATE,  # noqa: E402
                             LoginServer, covered_pixels)
from fake_proxy import FakeProxy  # noqa: E402
from input_probe import (HELD_FIELD_HTML, INPUT_HTML,  # noqa: E402
                         OOPIF_HTML, X11, ZONE_HTML, _XEvent, centre,
                         human_path)
from leader_probe import (LEADER_HTML, XtePerson,  # noqa: E402
                          capture_skips_replay, input_capture,
                          password_redacted)
from mac_desktop import MacDesktop  # noqa: E402
from page_probe import (PAGE_CHECKS, PageServer,  # noqa: E402
                        scaled_frame_press)
from png_codec import decode_png, png_bytes  # noqa: E402
from private_desktop import PrivateDesktop  # noqa: E402
from proxy_route_probe import ROUTE_CHECKS, Probe, RoutePerson  # noqa: E402
from replay_probe import REPLAY_CHECKS  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, "packages/device-catalog/python"))
from antidetect_device_catalog import get_device, render  # noqa: E402

DEVICE = "dell-xps-15-9530-win11"
PHONE = "google-pixel-9-android15"
CONTRACT = os.path.join(ROOT, "contracts/src/engineIpc.ts")
MAC = sys.platform == "darwin"
# verify_automation_win.py runs it on Windows, headless only.
WIN = sys.platform == "win32"
# The windows and OS focus of the desktop the engines run on.
Desktop = MacDesktop if MAC else X11
# A regular file that every host has, for the calls that need one.
SYSTEM_FILE = (os.path.join(os.environ.get("SystemRoot", r"C:\Windows"),
                            "System32", "drivers", "etc", "hosts")
               if WIN else "/etc/hosts")


def file_url(path):
    """The URL that the engine reports for a local file: file:///tmp/a on
    POSIX, file:///C:/a on Windows."""
    return pathlib.Path(path).as_uri()


def openssl_tool():
    """openssl of PATH. A Windows host has it in Git for Windows."""
    found = shutil.which("openssl")
    if found or not WIN:
        return found or "openssl"
    return os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"),
                        "Git", "usr", "bin", "openssl.exe")

def device_config(device_id):
    """One catalog device rendered at the engine major."""
    return render(get_device(device_id), ENGINE_MAJOR)


class CheckFailed(Exception):
    pass


class CheckSkipped(Exception):
    pass


def expect(condition, detail):
    if not condition:
        raise CheckFailed(detail)


def expect_error(code, call, *args):
    try:
        call(*args)
    except EngineError as error:
        expect(error.code == code, "want %s, got %s" % (code, error))
        return
    raise CheckFailed("want error %s, got a result" % code)


# Probe pages ---------------------------------------------------------------

PROBE_HTML = """<!doctype html><html><head><title>automation probe</title>
<style>
body { margin: 0; height: 3000px; }
#name, #other { position: absolute; left: 100px; width: 150px; height: 30px;
  box-sizing: border-box; }
#name { top: 200px; } #other { top: 260px; }
#red { position: absolute; left: 300px; top: 200px; width: 80px;
  height: 40px; background: #ff0000; }
#go { position: absolute; left: 100px; top: 320px; }
</style></head><body>
<h1 style="position:absolute;left:10px;top:0;margin:0">Probe heading</h1>
<input id="name" aria-label="Name field" autofocus>
<input id="other" aria-label="Other field">
<div id="red" role="img" aria-label="Red box"></div>
<button id="go">Go button</button>
<img src="pixel.png" alt="pixel" style="position:absolute;left:0;top:400px">
<script>
window.pageGlobal = "page-value";
window.__calls = { stringify: 0, toString: 0 };
const realStringify = JSON.stringify;
JSON.stringify = function () {
  window.__calls.stringify++;
  return realStringify.apply(this, arguments);
};
const realToString = Function.prototype.toString;
Function.prototype.toString = function () {
  window.__calls.toString++;
  return realToString.apply(this, arguments);
};
console.log("probe-console-marker");
console.warn("probe-warn-marker");
</script></body></html>"""

# The automation-signal probe: the values a page reads when a DevTools agent
# or a CDP client is attached. It posts them to the report server.
SIGNAL_HTML = """<!doctype html><html><head><title>signal probe</title></head>
<body><script>
(async function () {
  const query = new URLSearchParams(location.search);
  const out = { webdriver: navigator.webdriver };
  let getterCalls = 0;
  const watched = {};
  Object.defineProperty(watched, "probe", { enumerable: true,
    get() { getterCalls++; return 1; } });
  console.log(watched);
  let stackCalls = 0;
  const error = new Error("probe");
  Object.defineProperty(error, "stack", { get() { stackCalls++; return "x"; } });
  console.log(error);
  const started = performance.now();
  debugger;
  out.debuggerPaused = performance.now() - started > 100;
  await new Promise(function (done) { setTimeout(done, 300); });
  out.consoleGetterCalls = getterCalls;
  out.stackGetterCalls = stackCalls;
  fetch(query.get("report") + "?run=" + query.get("run"),
        { method: "POST", mode: "no-cors", body: JSON.stringify(out) });
})();
</script></body></html>"""

COOKIE_HTML = b"""<!doctype html><html><head><title>cookie probe</title></head>
<body><script>
window.__cookieReads = 0;
const cookieDescriptor =
    Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
Object.defineProperty(document, "cookie", {
  get() { window.__cookieReads++; return cookieDescriptor.get.call(document); },
  set(value) { cookieDescriptor.set.call(document, value); } });
</script></body></html>"""


class ReportServer:
    """Serves the cookie probe and the pages of `pages`, and keeps the reports
    of the signal probe. Every GET is kept in `requests` with its Cookie
    header. A path under /plain/ serves the cookie probe with no-store and no
    Set-Cookie, so each load reaches the server."""

    def __init__(self):
        self.reports = {}
        self.pages = {}
        self.page_requests = 0
        self.requests = []
        server = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                if self.path.startswith("/favicon"):
                    self.send_response(404)
                    self.end_headers()
                    return
                server.requests.append(
                    (self.path, self.headers.get("Cookie", "")))
                if self.path.startswith("/plain/"):
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html")
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    self.wfile.write(COOKIE_HTML)
                    return
                if self.path in server.pages:
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html")
                    self.end_headers()
                    self.wfile.write(server.pages[self.path])
                    return
                server.page_requests += 1
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.send_header(
                    "Set-Cookie",
                    "probe=cookie-value; HttpOnly; Path=/; SameSite=Lax; "
                    "Max-Age=3600")
                self.end_headers()
                self.wfile.write(COOKIE_HTML)

            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"]))
                run = self.path.split("run=", 1)[-1]
                server.reports[run] = json.loads(body)
                self.send_response(204)
                self.end_headers()

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def first_cookie_header(self, path, timeout=30):
        """The Cookie header of the first GET of `path`."""
        deadline = time.time() + timeout
        while time.time() < deadline:
            for seen, header in list(self.requests):
                if seen == path:
                    return header
            time.sleep(0.1)
        raise CheckFailed("no request for " + path)

    def wait_report(self, run, timeout=20):
        deadline = time.time() + timeout
        while time.time() < deadline:
            if run in self.reports:
                return self.reports[run]
            time.sleep(0.1)
        raise CheckFailed("no probe report for " + run)


class Run:
    def __init__(self, binary, headful, wayland=False):
        self.binary = binary
        self.headful = headful
        self.wayland = wayland
        self.work = tempfile.mkdtemp(prefix="antidetect-automation-")
        # A folder that does not exist yet, so the endpoint creates it.
        self.socket = endpoint_path(os.path.join(self.work, "ipc"),
                                    "engine.sock")
        self.config = device_config(DEVICE)
        self.server = ReportServer()
        self.base = "http://127.0.0.1:%d/" % self.server.port
        with open(os.path.join(self.work, "probe.html"), "w") as handle:
            handle.write(PROBE_HTML)
        with open(os.path.join(self.work, "signal.html"), "w") as handle:
            handle.write(SIGNAL_HTML)
        with open(os.path.join(self.work, "pixel.png"), "wb") as handle:
            handle.write(png_bytes(4, 4, (0, 0, 255)))
        with open(os.path.join(self.work, "input.html"), "w") as handle:
            handle.write(INPUT_HTML)
        self.probe_url = file_url(os.path.join(self.work, "probe.html"))
        self.input_url = file_url(os.path.join(self.work, "input.html"))
        self.server.pages["/files.html"] = FILE_HTML
        self.file_url = self.base + "files.html"
        self.engine = None
        self.client = None
        self.capture = None
        self.pages = None

    def capture_server(self):
        if self.capture is None:
            self.capture = CaptureServer()
        return self.capture

    def page_server(self):
        if self.pages is None:
            self.pages = PageServer()
        return self.pages

    def signal_url(self, run):
        return "%s?report=%sreport&run=%s" % (
            file_url(os.path.join(self.work, "signal.html")), self.base, run)

    def start(self):
        self.engine = launch_engine(self.binary,
                                    os.path.join(self.work, "profile"),
                                    self.socket, self.config, self.headful)
        wait_for_socket(self.socket, self.engine)
        self.client = EngineClient(self.socket)

    def call(self, method, params=None):
        return self.client.call(method, params)

    def evaluate(self, script, world=None):
        params = {"script": script}
        if world:
            params["world"] = world
        return self.call("evaluate", params)

    def load(self, url):
        result = self.call("navigate", {"url": url})
        for _ in range(100):
            if self.evaluate("document.readyState")["json"] == "complete":
                return result
            time.sleep(0.05)
        raise CheckFailed("the page did not finish loading: " + url)

    def element(self, snapshot, name):
        for element in snapshot["elements"]:
            if element["name"] == name:
                return element
        raise CheckFailed("the snapshot has no element named " + name)

    def close(self):
        if self.client:
            self.client.close()
        if self.engine:
            stop_engine(self.engine)
        if self.capture:
            self.capture.close()
        if self.pages:
            self.pages.close()
        shutil.rmtree(self.work, ignore_errors=True)


def print_engine_log(log):
    """Prints the stderr tail of an engine that failed to start."""
    with open(log, errors="replace") as handle:
        lines = handle.readlines()[-120:]
    print("ENGINE LOG %s (last %d lines):" % (log, len(lines)))
    print("".join(lines), end="")


# The component build of the local tree can die at startup in glibc's
# _dl_resize_dtv, where PartitionAlloc reports a double free (SIGTRAP). The
# core dumps show it on a pool thread before any endpoint code.
# Windows has no SIGTRAP.
STARTUP_TRAP = -signal.SIGTRAP if hasattr(signal, "SIGTRAP") else None


def spawn_engine(run, name, config, headful, extra):
    """Launches an engine and waits for its socket. An engine that dies with
    STARTUP_TRAP before the socket answers starts once more, with a NOTE."""
    path = endpoint_path(run.work, name + ".sock")
    log = os.path.join(run.work, name + ".log")
    for attempt in (1, 2):
        engine = launch_engine(run.binary, os.path.join(run.work, name), path,
                               config, headful, extra, log=log)
        try:
            wait_for_socket(path, engine)
            return engine, path, log
        except BaseException:
            if engine.poll() != STARTUP_TRAP or attempt == 2:
                stop_engine(engine)
                print_engine_log(log)
                raise
            print("NOTE %s: the engine died with SIGTRAP at startup, the "
                  "component-build TLS crash; it starts again" % name)
            shutil.rmtree(os.path.join(run.work, name), ignore_errors=True)


def start_engine(run, name, config=None, extra=(), headful=None):
    """Starts one more engine with its own profile and an agent session. The
    caller stops it with stop_extra."""
    config = config or run.config
    headful = run.headful if headful is None else headful
    engine, path, log = spawn_engine(run, name, config, headful, extra)
    try:
        client = EngineClient(path)
        client.call("launch", {"deviceConfig": config, "proxy": None,
                               "userDataDir": run.work})
    except BaseException:
        stop_engine(engine)
        print_engine_log(log)
        raise
    return engine, client


def stop_extra(engine, client):
    if client:
        client.close()
    stop_engine(engine)


# Checks --------------------------------------------------------------------


def check_no_session_signal(run):
    """The signal probe with the endpoint up and no agent attached."""
    other = launch_engine(run.binary, os.path.join(run.work, "plain"),
                          endpoint_path(run.work, "plain.sock"), run.config,
                          run.headful, [run.signal_url("nosession")])
    try:
        run.baseline = run.server.wait_report("nosession")
    finally:
        stop_engine(other)
    expect(run.baseline["debuggerPaused"] is False,
           "the debugger statement paused with no session")


def check_socket_access(run):
    run.start()
    if WIN:
        raise CheckSkipped("the socket file modes are POSIX; a Windows pipe "
                           "has a user-only DACL instead")
    mode = stat.S_IMODE(os.stat(run.socket).st_mode)
    expect(mode == 0o600, "socket mode %o, want 600" % mode)
    folder = stat.S_IMODE(os.stat(os.path.dirname(run.socket)).st_mode)
    expect(folder == 0o700, "socket folder mode %o, want 700" % folder)
    second = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    second.settimeout(5)
    second.connect(run.socket)
    data = b""
    while True:
        chunk = second.recv(4096)
        if not chunk:
            break
        data += chunk
    second.close()
    frame = json.loads(data.split(b"\n")[0])
    expect(frame.get("ok") is False and frame["error"]["code"] == "busy",
           "the second client got %r, want one busy frame" % data)
    check_open_folder_refused(run)


def check_open_folder_refused(run):
    """The endpoint refuses a socket folder with a group or other bit."""
    folder = os.path.join(run.work, "open-ipc")
    os.makedirs(folder)
    os.chmod(folder, 0o755)
    path = os.path.join(folder, "engine.sock")
    log = os.path.join(run.work, "open-ipc.log")
    engine = launch_engine(run.binary, os.path.join(run.work, "open"), path,
                           run.config, run.headful, log=log)
    try:
        deadline = time.time() + 30
        text = ""
        while time.time() < deadline and "refusing to listen" not in text:
            time.sleep(0.2)
            with open(log, errors="replace") as handle:
                text = handle.read()
        expect("refusing to listen" in text,
               "no refusal in the engine log for a 0755 socket folder")
        expect(not os.path.exists(path),
               "the engine made a socket in a 0755 folder")
    finally:
        stop_engine(engine)


def check_launch_first(run):
    expect_error("not_launched", run.call, "snapshot")
    changed = json.loads(json.dumps(run.config))
    changed["navigator"]["hardwareConcurrency"] += 2
    expect_error("config_mismatch", run.call, "launch",
                 {"deviceConfig": changed, "proxy": None,
                  "userDataDir": run.work})
    expect_error("not_launched", run.call, "snapshot")
    result = run.call("launch", {"deviceConfig": run.config, "proxy": None,
                                 "userDataDir": run.work})
    expect(isinstance(result.get("sessionId"), str) and result["sessionId"],
           "launch gave no sessionId: %r" % result)
    run.session_id = result["sessionId"]


def check_reconnect(run):
    """A disconnect ends the session, and the next client is accepted, also
    right after a readiness probe that connects and closes at once."""
    run.client.close()
    for _ in range(5):
        wait_for_socket(run.socket, run.engine)
        run.client = EngineClient(run.socket)
        expect_error("not_launched", run.call, "readConsole")
        run.client.close()
    run.client = EngineClient(run.socket)
    expect_error("not_launched", run.call, "readConsole")
    run.call("launch", {"deviceConfig": run.config, "proxy": None,
                        "userDataDir": run.work})


def check_fingerprint(run):
    presented = run.call("readFingerprint")
    want = dict(run.config)
    want.pop("noiseSeeds", None)
    expect("noiseSeeds" not in presented, "readFingerprint shows noiseSeeds")
    expect(presented == want, "readFingerprint differs from the config")


def check_navigate(run):
    result = run.load(run.probe_url)
    expect(result["url"] == run.probe_url, "navigate gave %r" % result)
    expect_error("navigation_failed", run.call, "navigate",
                 {"url": "http://127.0.0.1:1/"})
    run.load(run.probe_url)


class SilentServer:
    """A TCP server on 127.0.0.1 that accepts each connection and never sends
    a byte, so a navigation to it never finishes."""

    def __init__(self):
        self.listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.listener.bind(("127.0.0.1", 0))
        self.listener.listen(8)
        self.listener.settimeout(0.2)
        self.url = "http://127.0.0.1:%d/" % self.listener.getsockname()[1]
        self.connections = []
        self.stopped = threading.Event()
        self.thread = threading.Thread(target=self.accept, daemon=True)
        self.thread.start()

    def accept(self):
        while not self.stopped.is_set():
            try:
                connection, _ = self.listener.accept()
            except socket.timeout:
                continue
            self.connections.append(connection)

    def close(self):
        self.stopped.set()
        # accept() must return before the listener closes, or it fails EBADF.
        self.thread.join()
        self.listener.close()
        for connection in self.connections:
            connection.close()


# The navigate deadline of check_navigate_deadline. The test-only switch
# --antidetect-test-navigate-deadline-ms shortens the 60 s of the engine.
NAVIGATE_DEADLINE_MS = 3000


def check_navigate_deadline(run):
    """A navigation to a server that never responds fails with ERR_TIMED_OUT
    at the deadline, and the next navigate of the profile works."""
    server = SilentServer()
    engine, client = None, None
    try:
        engine, client = start_engine(
            run, "deadline",
            extra=["--antidetect-test-navigate-deadline-ms=%d" %
                   NAVIGATE_DEADLINE_MS])
        started = time.time()
        try:
            client.call("navigate", {"url": server.url})
        except EngineError as error:
            elapsed = time.time() - started
            expect(error.code == "navigation_failed" and
                   "ERR_TIMED_OUT" in error.message,
                   "want navigation_failed with ERR_TIMED_OUT, got %s" % error)
        else:
            raise CheckFailed("navigate to a silent server gave a result")
        deadline = NAVIGATE_DEADLINE_MS / 1000
        expect(deadline - 0.2 <= elapsed <= deadline + 5,
               "navigate failed after %.1f s, want the %.1f s deadline" %
               (elapsed, deadline))
        expect(server.connections, "the engine never connected to the server")
        result = client.call("navigate", {"url": run.probe_url})
        expect(result["url"] == run.probe_url,
               "the navigate after the deadline gave %r" % result)
    finally:
        if engine:
            stop_extra(engine, client)
        server.close()


def check_stable_refs(run):
    first = run.call("snapshot")
    for key in ("url", "title", "tree", "elements"):
        expect(key in first, "the snapshot has no " + key)
    expect(first["title"] == "automation probe", "title %r" % first["title"])
    tree = first["tree"]
    for key in ("ref", "role", "name", "children"):
        expect(key in tree, "the tree root has no " + key)
    for element in first["elements"]:
        for key in ("ref", "role", "name", "box", "focusable", "editable"):
            expect(key in element, "an element has no " + key)
    expect(all(e["role"] != "document" for e in first["elements"]),
           "the document root is listed as an element")
    second = run.call("snapshot")
    refs = [e["ref"] for e in first["elements"]]
    expect(refs == [e["ref"] for e in second["elements"]],
           "two snapshots of an unchanged page gave different refs")
    name = run.element(first, "Name field")
    expect(name["role"] == "textbox" and name["editable"],
           "Name field reads %r" % name)
    box = name["box"]
    expect(abs(box["x"] - 100) < 1.5 and abs(box["y"] - 200) < 1.5 and
           abs(box["width"] - 150) < 1.5 and abs(box["height"] - 30) < 1.5,
           "Name field box %r, want 100,200 150x30" % box)
    expect(first.get("focusedRef") == name["ref"],
           "focusedRef %r, want %s" % (first.get("focusedRef"), name["ref"]))
    run.evaluate("document.getElementById('other').focus()")
    other = run.element(run.call("snapshot"), "Other field")
    focused = run.call("snapshot").get("focusedRef")
    expect(focused == other["ref"], "focusedRef %r after focus, want %s" %
           (focused, other["ref"]))
    run.evaluate("window.scrollTo(0, 100)", "main")
    scrolled = run.element(run.call("snapshot"), "Name field")
    run.evaluate("window.scrollTo(0, 0)", "main")
    expect(abs(scrolled["box"]["y"] - 100) < 1.5,
           "Name field y %r after a 100 px scroll, want 100" %
           scrolled["box"]["y"])
    expect(scrolled["ref"] == name["ref"], "the ref changed on scroll")
    run.red_ref = run.element(first, "Red box")["ref"]


def check_contenteditable_snapshot(run):
    # The value of a contenteditable is computed in the browser, and a
    # standalone AXTree cannot compute it: a contenteditable composer field
    # crashed here.
    run.evaluate(
        "const box = document.createElement('div');"
        "box.id = 'composer'; box.contentEditable = 'true';"
        "box.setAttribute('role', 'textbox');"
        "box.setAttribute('aria-label', 'Composer field');"
        "box.textContent = 'hello from a composer';"
        "document.body.append(box)", "main")
    try:
        composer = run.element(run.call("snapshot"), "Composer field")
        expect(composer["role"] == "textbox" and composer["editable"],
               "Composer field reads %r" % composer)
    finally:
        run.evaluate("document.getElementById('composer').remove()", "main")


STATE_FIELDS = ("checked", "pressed", "disabled", "expanded", "selected")
STATES_HTML = """
<input type="checkbox" aria-label="Checked box" checked>
<input type="checkbox" id="unchecked-box" aria-label="Unchecked box">
<input type="checkbox" id="mixed-box" aria-label="Mixed box">
<button aria-pressed="true">Pressed toggle</button>
<button disabled>Disabled button</button>
<button>Enabled button</button>
<details open><summary>Open summary</summary>Details body</details>
<button aria-expanded="false">Collapsed button</button>
<div role="tablist" aria-label="State tabs">
<div role="tab" aria-selected="true" tabindex="0">First tab</div>
<div role="tab" aria-selected="false" tabindex="-1">Second tab</div>
</div>
<p>Plain paragraph</p>"""
# The state fields of each control in STATES_HTML, exact: a field outside
# the dict must be absent (spec 3.3).
WANT_STATES = {
    "Checked box": {"checked": True},
    "Unchecked box": {"checked": False},
    "Mixed box": {"checked": "mixed"},
    "Pressed toggle": {"pressed": True},
    "Disabled button": {"disabled": True},
    "Enabled button": {},
    "Open summary": {"expanded": True},
    "Collapsed button": {"expanded": False},
    "First tab": {"selected": True},
    "Second tab": {"selected": False},
}


def tree_nodes(node):
    """Every node of a snapshot tree, depth first."""
    yield node
    for child in node.get("children", []):
        yield from tree_nodes(child)


def state_fields(run, snapshot, name):
    """The state fields of the element named `name`, after a check that its
    tree node of the same ref carries the same fields."""
    element = run.element(snapshot, name)
    nodes = [n for n in tree_nodes(snapshot["tree"])
             if n.get("ref") == element["ref"]]
    expect(len(nodes) == 1, "the tree has %d nodes with ref %s of %s" %
           (len(nodes), element["ref"], name))
    listed = {k: element[k] for k in STATE_FIELDS if k in element}
    in_tree = {k: nodes[0][k] for k in STATE_FIELDS if k in nodes[0]}
    expect(listed == in_tree, "%s: elements entry %r, tree node %r" %
           (name, listed, in_tree))
    return listed


def check_snapshot_states(run):
    # The function scope keeps the names out of the page's global scope, where
    # an earlier check's `const box` makes a second declaration a SyntaxError.
    added = run.evaluate(
        "(() => {"
        "const states = document.createElement('div');"
        "states.id = 'states';"
        "states.style.cssText = 'position:fixed;left:500px;top:0;"
        "background:#fff';"
        "states.innerHTML = %s;"
        "document.body.append(states);"
        "document.getElementById('mixed-box').indeterminate = true;"
        "return 'added'; })()"
        % json.dumps(STATES_HTML), "main")
    expect(added.get("json") == "added", "adding the controls gave %r" % added)
    try:
        snapshot = run.call("snapshot")
        for name, want in WANT_STATES.items():
            got = state_fields(run, snapshot, name)
            expect(got == want, "%s has states %r, want %r" % (name, got, want))
        paragraphs = [n for n in tree_nodes(snapshot["tree"])
                      if n.get("role") == "paragraph" and
                      any(c.get("name") == "Plain paragraph"
                          for c in n.get("children", []))]
        expect(len(paragraphs) == 1, "the tree has %d paragraphs with the "
               "text Plain paragraph" % len(paragraphs))
        extra = [k for k in STATE_FIELDS if k in paragraphs[0]]
        expect(not extra, "the plain paragraph has state fields %r" % extra)
        target = run.element(snapshot, "Unchecked box")
        run.call("click", {"ref": target["ref"], "humanInput": False})
        deadline = time.time() + 5
        while True:
            got = state_fields(run, run.call("snapshot"), "Unchecked box")
            if got == {"checked": True} or time.time() > deadline:
                break
            time.sleep(0.1)
        dom = run.evaluate("document.getElementById('unchecked-box').checked",
                           "main")["json"]
        expect(got == {"checked": True}, "the clicked box has states %r, "
               "want checked true (the DOM checked is %r)" % (got, dom))
    finally:
        run.evaluate("document.getElementById('states').remove()", "main")


def check_screenshot(run):
    full = run.call("screenshot")
    expect(full["format"] == "png" and full["width"] > 0 and full["height"] > 0,
           "screenshot shape %r" % {k: full[k] for k in full if k != "dataBase64"})
    width, height, _ = decode_png(base64.b64decode(full["dataBase64"]))
    expect((width, height) == (full["width"], full["height"]),
           "the PNG size differs from width and height")
    crop = run.call("screenshot", {"ref": run.red_ref})
    width, height, rows = decode_png(base64.b64decode(crop["dataBase64"]))
    expect(abs(width / height - 2) < 0.2, "crop %dx%d, want 2:1" % (width, height))
    red = rows[height // 2][width // 2]
    expect(red[0] > 200 and red[1] < 60 and red[2] < 60,
           "the crop centre is %r, want red" % (red,))
    expect_error("no_such_ref", run.call, "screenshot", {"ref": "f0n0"})


def check_console(run):
    messages = run.call("readConsole")["messages"]
    texts = {(m["level"], m["text"]) for m in messages}
    expect(("log", "probe-console-marker") in texts,
           "readConsole has no log marker: %r" % sorted(texts)[:10])
    expect(("warn", "probe-warn-marker") in texts, "readConsole has no warn")
    expect(all(isinstance(m["timestamp"], (int, float)) for m in messages),
           "a console message has no timestamp")


def check_network(run):
    requests = run.call("readNetwork")["requests"]
    documents = [r for r in requests if r["url"] == run.probe_url and
                 r["resourceType"] == "document"]
    expect(documents and "endedAt" in documents[-1],
           "readNetwork has no finished document for the probe")
    images = [r for r in requests if r["url"].endswith("/pixel.png")]
    expect(images and images[-1]["resourceType"] == "image",
           "readNetwork has no image request: %r" % requests[-5:])
    for request in requests:
        for key in ("requestId", "method", "url", "resourceType", "startedAt"):
            expect(key in request, "a request has no " + key)
    ids = [r["requestId"] for r in requests]
    expect(len(ids) == len(set(ids)), "two requests share a requestId")


def check_isolated_evaluate(run):
    result = run.evaluate("window.__agentGlobal = 7; ({ a: 1, b: [1, 2] })")
    expect(result == {"kind": "script", "world": "isolated", "ok": True,
                      "json": {"a": 1, "b": [1, 2]}}, "evaluate gave %r" % result)
    dom = run.evaluate("document.getElementById('name').getAttribute('aria-label')")
    expect(dom["json"] == "Name field", "the isolated world cannot read the DOM")
    expect(run.evaluate("Promise.resolve(5)")["json"] == 5,
           "a promise result did not resolve")
    thrown = run.evaluate("throw new Error('boom')")
    expect(thrown["ok"] is False and "boom" in thrown.get("error", ""),
           "a throw gave %r" % thrown)
    page = run.evaluate("typeof window.__agentGlobal", "main")
    expect(page["json"] == "undefined", "the page sees the agent global")
    calls = run.evaluate("window.__calls", "main")["json"]
    expect(calls == {"stringify": 0, "toString": 0},
           "the page recorded calls %r" % calls)


def check_main_evaluate(run):
    main = run.evaluate("window.pageGlobal", "main")
    expect(main["world"] == "main" and main["json"] == "page-value",
           "main-world evaluate gave %r" % main)
    isolated = run.evaluate("window.pageGlobal")
    expect(isolated["world"] == "isolated" and isolated.get("json") is None,
           "the default world reads the page global: %r" % isolated)


def check_cookies(run):
    run.load(run.base + "cookie")
    before = run.server.page_requests
    cookies = run.call("getCookies", {"urls": [run.base]})["cookies"]
    probe = [c for c in cookies if c["name"] == "probe"]
    expect(probe, "getCookies has no probe cookie: %r" % cookies)
    cookie = probe[0]
    expect(cookie["value"] == "cookie-value" and cookie["httpOnly"] is True and
           cookie["domain"] == "127.0.0.1" and cookie["path"] == "/" and
           cookie["secure"] is False and cookie["sameSite"] == "Lax" and
           cookie["expires"] > time.time(), "the cookie reads %r" % cookie)
    everything = run.call("getCookies")["cookies"]
    expect(any(c["name"] == "probe" for c in everything),
           "getCookies with no urls misses the probe cookie")
    elsewhere = run.call("getCookies", {"urls": ["http://other.invalid/"]})
    expect(not elsewhere["cookies"], "the urls filter let other cookies in")
    expect(run.server.page_requests == before,
           "getCookies sent a request to the page server")
    reads = run.evaluate("window.__cookieReads", "main")["json"]
    expect(reads == 0, "the page recorded %r cookie reads" % reads)
    check_secure_cookie_scheme(run)


class TlsServer:
    """An https server for host with a throwaway certificate. With no handler,
    each GET sets a Secure cookie and a plain cookie."""

    def __init__(self, work, host="secure.test", handler=None):
        self.host = host
        cert = os.path.join(work, "tls-cert.pem")
        key = os.path.join(work, "tls-key.pem")
        subprocess.run(
            [openssl_tool(), "req", "-x509", "-newkey", "rsa:2048", "-nodes",
             "-keyout", key, "-out", cert, "-days", "1",
             "-subj", "/CN=" + host,
             "-addext", "subjectAltName=DNS:" + host],
            check=True, capture_output=True)
        public = subprocess.run([openssl_tool(), "x509", "-pubkey", "-noout",
                                 "-in", cert], check=True,
                                capture_output=True).stdout
        der = subprocess.run([openssl_tool(), "pkey", "-pubin", "-outform", "der"],
                             input=public, check=True,
                             capture_output=True).stdout
        self.spki = base64.b64encode(hashlib.sha256(der).digest()).decode()

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.send_header("Set-Cookie",
                                 "secure=s-value; Secure; HttpOnly; Path=/; "
                                 "SameSite=None; Max-Age=3600")
                self.send_header("Set-Cookie",
                                 "plain=p-value; Path=/; Max-Age=3600")
                self.end_headers()
                self.wfile.write(b"<!doctype html><title>tls probe</title>")

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0),
                                                     handler or Handler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        self.httpd.socket = context.wrap_socket(self.httpd.socket,
                                                server_side=True)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def engine_args(self):
        """The engine switches that send host to this server and trust its
        certificate."""
        return ["--host-resolver-rules=MAP %s 127.0.0.1" % self.host,
                "--ignore-certificate-errors-spki-list=" + self.spki]

    def url(self, path):
        return "https://%s:%d%s" % (self.host, self.port, path)

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


def check_secure_cookie_scheme(run):
    """getCookies with urls follows the scheme: an http URL of a host that
    is not localhost gets no Secure cookie, its https URL does."""
    server = TlsServer(run.work)
    engine, client = None, None
    try:
        engine, client = start_engine(run, "tls", extra=server.engine_args())
        client.call("navigate", {"url": server.url("/")})

        def names(urls):
            params = {"urls": urls} if urls else {}
            return sorted(c["name"] for c in
                          client.call("getCookies", params)["cookies"])

        expect(names(["https://secure.test/"]) == ["plain", "secure"],
               "https URL cookies %r" % names(["https://secure.test/"]))
        expect(names(["http://secure.test/"]) == ["plain"],
               "an http URL got %r, want no Secure cookie" %
               names(["http://secure.test/"]))
        expect(names([]) == ["plain", "secure"],
               "getCookies with no urls gave %r" % names([]))
    finally:
        if engine:
            stop_extra(engine, client)
        server.close()


def check_session_signal(run):
    run.load(run.signal_url("session"))
    with_session = run.server.wait_report("session")
    expect(with_session == run.baseline,
           "with a session %r, without %r" % (with_session, run.baseline))


# Cookie-file checks (cookie-import-export spec 3.3) --------------------------


def launch_params(run):
    return {"deviceConfig": run.config, "proxy": None, "userDataDir": run.work}


def presented_config(run):
    """The readFingerprint answer the config of the run gives."""
    want = dict(run.config)
    want.pop("noiseSeeds", None)
    return want


def chip(value, site, cross_site):
    """A partitioned cookie of 127.0.0.1 in the partition of `site`."""
    return {"name": "chip", "value": value, "domain": "127.0.0.1",
            "path": "/", "secure": True, "sameSite": "None",
            "expires": time.time() + 3600,
            "partitionKey": {"topLevelSite": site,
                             "hasCrossSiteAncestor": cross_site}}


def check_cookie_partitions(run):
    """R10: setCookies writes into the named partition, getCookies answers
    partitionKey, and the per-URL read keeps one name in two partitions as
    two cookies. A refused key and a partitioned cookie without Secure fail
    with their reasons."""
    engine, client = start_engine(run, "cookie-partitions")
    try:
        bad_key = chip("bad", "https://a.test", True)
        bad_key["partitionKey"]["topLevelSite"] = "not a site"
        insecure = chip("insecure", "https://a.test", True)
        insecure["secure"] = False
        results = client.call("setCookies", {"cookies": [
            chip("in-a", "https://a.test", True),
            chip("in-b", "https://b.test", False),
            bad_key, insecure,
            {"name": "plain", "value": "p", "domain": "127.0.0.1",
             "path": "/"}]})["results"]
        expect([r["ok"] for r in results] == [True, True, False, False, True],
               "setCookies gave %r" % results)
        expect(results[2]["reason"] == "INVALID_INPUT: partitionKey",
               "a refused key gave %r" % results[2])
        expect("EXCLUDE_INVALID_PARTITIONED" in results[3]["reason"],
               "a partitioned cookie without Secure gave %r" % results[3])
        want = {("in-a", "https://a.test", True),
                ("in-b", "https://b.test", False)}
        for params in ({"urls": ["https://127.0.0.1/"]}, {}):
            cookies = client.call("getCookies", params)["cookies"]
            chips = {(c["value"], c["partitionKey"]["topLevelSite"],
                      c["partitionKey"]["hasCrossSiteAncestor"])
                     for c in cookies if c["name"] == "chip"}
            expect(chips == want and len(
                [c for c in cookies if c["name"] == "chip"]) == 2,
                "getCookies %r gave chips %r" % (params, chips))
            plain = [c for c in cookies if c["name"] == "plain"]
            expect(plain and "partitionKey" not in plain[0],
                   "an unpartitioned cookie reads %r" % plain)
    finally:
        stop_extra(engine, client)


def check_cookie_write(run):
    """R5: an httpOnly cookie that setCookies writes goes out with the next
    request."""
    engine, client = start_engine(run, "cookie-write")
    try:
        results = client.call("setCookies", {"cookies": [
            {"name": "session", "value": "imported-value",
             "domain": "127.0.0.1", "path": "/", "httpOnly": True,
             "sameSite": "Lax", "expires": time.time() + 3600}]})["results"]
        expect(results[0]["ok"] is True, "setCookies gave %r" % results)
        client.call("navigate", {"url": run.base + "plain/write"})
        header = run.server.first_cookie_header("/plain/write")
        expect("session=imported-value" in header,
               "the request after setCookies sent Cookie %r" % header)
    finally:
        stop_extra(engine, client)


def check_cookie_no_signal(run):
    """R24: an import and an export run no page script, send no request and
    leave readFingerprint as it was. With the baseline of
    no_session_signal, the signal probe still reads as with no session."""
    engine, client = start_engine(run, "cookie-signal")
    try:
        client.call("navigate", {"url": run.base + "plain/signal"})
        # navigate answers at the commit, before the probe script has run.
        client.call("waitForLoadState", {"state": "load", "timeoutMs": 10000})
        before = client.call("readFingerprint")
        sent = len(run.server.requests)
        client.call("setCookies", {"cookies": [
            {"name": "quiet", "value": "q", "domain": "127.0.0.1",
             "path": "/", "httpOnly": True}]})
        client.call("getCookies", {"urls": [run.base]})
        client.call("getCookies")
        expect(len(run.server.requests) == sent,
               "the import or the export sent a request")
        reads = client.call("evaluate", {"script": "window.__cookieReads",
                                         "world": "main"})["json"]
        expect(reads == 0, "the page recorded %r cookie reads" % reads)
        after = client.call("readFingerprint")
        expect(before == after == presented_config(run),
               "readFingerprint changed across the import")
        if hasattr(run, "baseline"):
            client.call("navigate", {"url": run.signal_url("cookies")})
            report = run.server.wait_report("cookies")
            expect(report == run.baseline,
                   "after an import %r, with no session %r" %
                   (report, run.baseline))
    finally:
        stop_extra(engine, client)


def jar_entries(cookies):
    """A jar in a stable order, with expiry rounded to the millisecond."""
    return sorted((c["name"], c["domain"], c["path"], c["value"],
                   round(c["expires"], 3), c["httpOnly"], c["secure"],
                   c["sameSite"], json.dumps(c.get("partitionKey"),
                                             sort_keys=True))
                  for c in cookies)


def check_cookie_round_trip(run):
    """R3, the engine part: the jar that getCookies exports goes into an
    empty profile through setCookies and reads back the same."""
    month = time.time() + 30 * 86400
    jar = [
        {"name": "host", "value": "h", "domain": "jar.test", "path": "/",
         "expires": month, "sameSite": "Lax"},
        {"name": "wide", "value": "w", "domain": ".jar.test", "path": "/a",
         "expires": month, "httpOnly": True, "sameSite": "Strict"},
        {"name": "visit", "value": "v", "domain": "sub.jar.test",
         "path": "/"},
        {"name": "safe", "value": "s", "domain": "jar.test", "path": "/",
         "secure": True, "sameSite": "None", "expires": month},
        chip("parted", "https://top.test", True),
    ]
    source, source_client = start_engine(run, "cookie-export")
    try:
        results = source_client.call("setCookies", {"cookies": jar})["results"]
        expect(all(r["ok"] for r in results), "setCookies gave %r" % results)
        exported = source_client.call("getCookies")["cookies"]
    finally:
        stop_extra(source, source_client)
    expect(len(exported) == len(jar), "the export holds %r" % exported)
    target, target_client = start_engine(run, "cookie-reimport")
    try:
        results = target_client.call("setCookies",
                                     {"cookies": exported})["results"]
        expect(all(r["ok"] for r in results),
               "the reimport gave %r" % results)
        again = target_client.call("getCookies")["cookies"]
    finally:
        stop_extra(target, target_client)
    expect(jar_entries(again) == jar_entries(exported),
           "the reimported jar %r differs from the export %r" %
           (again, exported))


def write_handoff(path, handoff):
    """Writes the handoff file with mode 0600, as the core does."""
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w") as handle:
        json.dump(handoff, handle)


def check_cookie_startup_import(run):
    """R6: with --antidetect-cookie-import, the first request of a restored
    tab carries the imported cookie, mode replace removed the old one, the
    file is gone, and the first launch alone answers cookieImport."""
    name = "cookie-startup"
    restore = ["--restore-last-session"]
    engine, path, log = spawn_engine(run, name, run.config, run.headful,
                                     restore)
    client = None
    try:
        client = EngineClient(path)
        client.call("launch", launch_params(run))
        client.call("setCookies", {"cookies": [
            {"name": "old", "value": "old-value", "domain": "127.0.0.1",
             "path": "/", "expires": time.time() + 3600}]})
        client.call("navigate", {"url": run.base + "plain/restore"})
        expect(client.call("close") == {"ok": True}, "close did not answer ok")
        try:
            engine.wait(timeout=20)
        except subprocess.TimeoutExpired:
            raise CheckFailed("the engine still runs 20 s after close")
    finally:
        if client:
            client.close()
        stop_engine(engine)
    handoff = os.path.join(run.work, "cookie-import.json")
    write_handoff(handoff, {"mode": "replace", "cookies": [
        {"name": "imported", "value": "startup-value", "domain": "127.0.0.1",
         "path": "/", "httpOnly": True, "expires": time.time() + 3600},
        chip("parted", "https://top.test", True),
        {"name": "wrong", "value": "x", "domain": "other.test",
         "url": "http://127.0.0.1/"}]})
    del run.server.requests[:]
    socket_path = endpoint_path(run.work, name + "-import.sock")
    log = os.path.join(run.work, name + "-import.log")
    engine = launch_engine(run.binary, os.path.join(run.work, name),
                           socket_path, run.config, run.headful,
                           restore + ["--antidetect-cookie-import=" + handoff],
                           log=log)
    client = None
    try:
        wait_for_socket(socket_path, engine)
        expect(not os.path.exists(handoff), "the engine kept the handoff file")
        header = run.server.first_cookie_header("/plain/restore")
        expect("imported=startup-value" in header and "old=" not in header,
               "the restored tab's first request sent Cookie %r" % header)
        client = EngineClient(socket_path)
        imported = client.call("launch", launch_params(run)).get(
            "cookieImport")
        expect(imported and [r["ok"] for r in imported] == [True, True, False]
               and imported[2]["reason"] == "EXCLUDE_INVALID_DOMAIN",
               "launch answered cookieImport %r" % imported)
        expect("cookieImport" not in client.call("launch", launch_params(run)),
               "a second launch answered cookieImport again")
        expect(client.call("readFingerprint") == presented_config(run),
               "readFingerprint differs after the startup import")
    except BaseException:
        print_engine_log(log)
        raise
    finally:
        if client:
            client.close()
        stop_engine(engine)


# Input checks (spec 2.5, 2.11) -----------------------------------------------


def load_input(client, url):
    """Loads the input probe and returns its snapshot."""
    client.call("navigate", {"url": url})
    for _ in range(100):
        state = client.call("evaluate", {"script": "document.readyState"})
        if state["json"] == "complete":
            return client.call("snapshot")
        time.sleep(0.05)
    raise CheckFailed("the input probe did not finish loading")


def page_value(client, script):
    return client.call("evaluate", {"script": script, "world": "main"})["json"]


def find(snapshot, name):
    for element in snapshot["elements"]:
        if element["name"] == name:
            return element
    raise CheckFailed("the snapshot has no element named " + name)


def pointer_gesture(kind, path, touch=False):
    return {"gesture": {"type": "pointer", "touch": touch,
                        "pointer": {"kind": kind, "button": "left",
                                    "path": path}}}


def keys_gesture(strokes):
    return {"gesture": {"type": "keys", "keys": {"strokes": [
        {"key": key, "dwellMs": dwell, "flightMs": flight}
        for key, dwell, flight in strokes]}}}


def near(event, point, tolerance=1.5):
    return (abs(event["x"] - point[0]) <= tolerance and
            abs(event["y"] - point[1]) <= tolerance)


def expect_trail(log, point, target):
    """A trusted mousemove trail that ends on point, then mousedown, mouseup
    and click on target, in that order."""
    names = [e["type"] for e in log]
    expect("mousedown" in names, "no mousedown in %r" % names[-12:])
    down = names.index("mousedown")
    moves = [e for e in log[:down] if e["type"] == "mousemove"]
    expect(len(moves) >= 3, "only %d mousemoves before mousedown" % len(moves))
    expect(all(e["trusted"] for e in moves), "an untrusted mousemove")
    expect(near(moves[-1], point), "the trail ends at %r, want %r" %
           ((moves[-1]["x"], moves[-1]["y"]), point))
    expect(moves[-1]["t"] - moves[0]["t"] > 100,
           "the trail took %.1f ms, want a human path" %
           (moves[-1]["t"] - moves[0]["t"]))
    tail = [e for e in log[down:] if e["type"] in ("mousedown", "mouseup",
                                                  "click")]
    expect([e["type"] for e in tail][:3] == ["mousedown", "mouseup", "click"],
           "the press reads %r" % [e["type"] for e in tail])
    for event in tail[:3]:
        expect(event["trusted"] and event["target"] == target and
               near(event, point), "%s reads %r" % (event["type"], event))


def check_human_click(run):
    snapshot = load_input(run.client, run.input_url)
    target = find(snapshot, "Click target")
    point = centre(target)
    x11 = Desktop()
    # A desk user who moves the mouse during a try moves the cursor too, so
    # the cursor half passes when one of three tries reads it unchanged.
    readings = []
    for _ in range(3):
        page_value(run.client, "window.__log = []; 0")
        before = x11.cursor()
        run.call("dispatchGesture",
                 pointer_gesture("click", human_path((40, 40), point)))
        expect(run.call("click", {"ref": target["ref"], "humanInput": True})
               == {"ok": True}, "a human click did not answer ok")
        time.sleep(0.3)
        expect_trail(page_value(run.client, "window.__log"), point, "target")
        readings.append((before, x11.cursor()))
        if before == readings[-1][1]:
            break
    x11.close()
    if readings[0][0] is None:
        print("NOTE human_click: the OS cursor was not read (%s)" % (
            "no window server session" if MAC else "no X display"))
    else:
        expect(readings[-1][0] == readings[-1][1],
               "the OS cursor moved in every try: %r" % readings)
    slow = pointer_gesture("move", human_path(point, (60, 60),
                                              duration_ms=600))
    first = run.client.send("dispatchGesture", slow)
    second = run.client.send("dispatchGesture", slow)
    expect_error("gesture_in_progress", run.client.wait, second)
    run.client.wait(first)
    # The renderer sends the last coalesced mousemove with the next frame.
    time.sleep(0.2)
    page_value(run.client, "window.__log = []; 0")
    run.call("click", {"ref": target["ref"], "humanInput": False})
    time.sleep(0.3)
    log = page_value(run.client, "window.__log")
    clicks = [e for e in log if e["type"] == "click"]
    expect(clicks and clicks[0]["trusted"] and near(clicks[0], point),
           "a direct click gave %r" % log)
    names = [e["type"] for e in log]
    before_press = names[:names.index("mousedown")] if "mousedown" in names \
        else names
    expect(before_press.count("mousemove") <= 1,
           "a direct click sent a path: %r" %
           [(e["type"], e.get("x"), e.get("y"), e["t"]) for e in log])


def check_key_timing(run):
    snapshot = load_input(run.client, run.input_url)
    field = find(snapshot, "Type field")
    run.call("click", {"ref": field["ref"], "humanInput": False})
    time.sleep(0.2)
    page_value(run.client, "window.__log = []; 0")
    strokes = [("a", 40, 0), ("b", 75, 60), ("c", 110, 45), ("D", 55, 70)]
    run.call("dispatchGesture", keys_gesture(strokes))
    time.sleep(0.3)
    value = run.evaluate("document.getElementById('field').value")["json"]
    expect(value == "abcD", "the field reads %r, want abcD" % value)
    log = page_value(run.client, "window.__log")
    for key, dwell, _ in strokes:
        downs = [e for e in log if e["type"] == "keydown" and e["key"] == key]
        ups = [e for e in log if e["type"] == "keyup" and e["key"] == key]
        expect(downs and ups, "no keydown and keyup for %r" % key)
        expect(downs[0]["trusted"] and ups[0]["trusted"],
               "an untrusted key event for %r" % key)
        held = ups[0]["t"] - downs[0]["t"]
        expect(abs(held - dwell) <= 5, "%r stayed down %.2f ms, planned %d" %
               (key, held, dwell))
    expect(run.call("type", {"ref": field["ref"], "text": "abcD",
                             "humanInput": True}) == {"ok": True},
           "a human type did not answer ok")
    if MAC:
        expect_mac_keys(run)


def human_type(client, field, text):
    """The engine host's human type: the focusing click, then the keys with
    the first one at once."""
    client.call("dispatchGesture",
                pointer_gesture("click", human_path((0, 0), centre(field))))
    client.call("click", {"ref": field["ref"], "humanInput": True})
    client.call("dispatchGesture", keys_gesture(
        [(key, 60, 0 if index == 0 else 80) for index, key in enumerate(text)]))
    client.call("type", {"ref": field["ref"], "text": text,
                         "humanInput": True})


TYPED_TEXT = "typed by agent"


def held_field_value(client, url):
    """The field of HELD_FIELD_HTML after a human type."""
    client.call("navigate", {"url": url})
    wait_page(client, "document.readyState === 'complete'")
    # The frame draws, so its hit test region reaches the browser.
    time.sleep(0.5)
    human_type(client, find(client.call("snapshot"), "Held field"),
               TYPED_TEXT)
    return page_value(client, "document.getElementById('field').value")


def check_type_first_chars(run):
    """A human type on a fresh page lands every character, also when the
    focusing press waits in the browser for its target while the keys go to
    the focused page at once."""
    values = []
    for _ in range(5):
        field = find(load_input(run.client, run.input_url), "Type field")
        human_type(run.client, field, TYPED_TEXT)
        values.append(run.evaluate(
            "document.getElementById('field').value")["json"])
    expect(values == [TYPED_TEXT] * 5,
           "the field reads %r, want %r each time" % (values, TYPED_TEXT))
    run.server.pages["/held.html"] = HELD_FIELD_HTML % run.server.port
    run.server.pages["/zone.html"] = ZONE_HTML
    engine, client = start_engine(run, "held", extra=["--site-per-process"])
    try:
        values = [held_field_value(client, run.base + "held.html")
                  for _ in range(5)]
    finally:
        stop_extra(engine, client)
    expect(values == [TYPED_TEXT] * 5,
           "the field over the frame reads %r, want %r each time" %
           (values, TYPED_TEXT))


# The key events with their modifier state, for expect_mac_keys.
MODIFIER_LOG = """window.__mods = [];
["keydown", "keyup"].forEach(type => window.addEventListener(type, e =>
    window.__mods.push({type: e.type, key: e.key, trusted: e.isTrusted,
      ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey,
      caps: e.getModifierState("CapsLock")}), true)); 0"""


def expect_mac_keys(run):
    """macOS: a modifier key is a flags-changed event that holds its modifier
    while it is down, and a key that no Mac keyboard has is refused."""
    page_value(run.client, MODIFIER_LOG)
    run.call("dispatchGesture", keys_gesture(
        [("Control", 40, 0), ("Alt", 40, 30), ("Meta", 40, 30),
         ("CapsLock", 40, 30)]))
    time.sleep(0.3)
    mods = page_value(run.client, "window.__mods")
    for key, flag in (("Control", "ctrl"), ("Alt", "alt"), ("Meta", "meta"),
                      ("CapsLock", "caps")):
        downs = [m for m in mods if m["type"] == "keydown" and m["key"] == key]
        ups = [m for m in mods if m["type"] == "keyup" and m["key"] == key]
        expect(downs and ups and downs[0]["trusted"] and downs[0][flag] and
               not ups[0][flag], "%s gave %r" % (key, mods))
    for key in ("Pause", "NumLock", "F21", "ContextMenu"):
        try:
            run.call("dispatchGesture", keys_gesture([(key, 40, 0)]))
        except EngineError as error:
            expect(error.code == "invalid_params" and key in error.message,
                   "%s gave %s" % (key, error))
            continue
        raise CheckFailed("%s was not refused" % key)


# Three wheel steps that scroll 300 px in all.
WHEEL_300 = {"gesture": {"type": "scroll", "touch": False, "scroll": {"steps": [
    {"deltaX": 0, "deltaY": 120, "offsetMs": 0},
    {"deltaX": 0, "deltaY": 120.4, "offsetMs": 35},
    {"deltaX": 0, "deltaY": 59.6, "offsetMs": 70}]}}}


def check_human_scroll(run):
    page_value(run.client, "window.__log = []; window.scrollTo(0, 0); 0")
    run.call("dispatchGesture", WHEEL_300)
    run.call("scroll", {"deltaX": 0, "deltaY": 300, "humanInput": True})
    time.sleep(1.0)
    wheels = [e for e in page_value(run.client, "window.__log")
              if e["type"] == "wheel"]
    expect(len(wheels) == 3 and all(e["trusted"] for e in wheels),
           "the scroll gave %d wheel events" % len(wheels))
    offset = page_value(run.client, "window.scrollY")
    expect(abs(offset - 300) <= 2, "the page scrolled to %r, want 300" % offset)
    page_value(run.client, "window.scrollTo(0, 0); 0")


def check_emoji_text(run):
    page_value(run.client, "window.__log = []; 0")
    run.call("dispatchGesture", keys_gesture([("\U0001F600", 40, 0)]))
    time.sleep(0.3)
    log = page_value(run.client, "window.__log")
    inputs = [e for e in log if e["type"] == "input"]
    expect(inputs and inputs[-1]["inputType"] == "insertText" and
           inputs[-1]["data"] == "\U0001F600" and inputs[-1]["trusted"],
           "the emoji gave %r" % inputs)
    value = run.evaluate("document.getElementById('field').value")["json"]
    expect(value.endswith("\U0001F600"), "the field reads %r" % value)
    page_value(run.client, "document.activeElement.blur(); 0")
    # The renderer reports the text input state to the browser after a frame.
    time.sleep(0.3)
    started = time.time()
    expect_error("text_input_unavailable", run.call, "dispatchGesture",
                 keys_gesture([("\U0001F600", 40, 0)]))
    waited = time.time() - started
    expect(0.45 <= waited < 2, "text_input_unavailable came after %.2f s, "
           "want about 0.5 s" % waited)


def check_omnibox_click(run):
    """A replayed click into a page field takes focus from the omnibox, as a
    real press does, and the next keys land in the field."""
    if MAC:
        expect_mac_omnibox_click(run)
        return
    snapshot = load_input(run.client, run.input_url)
    field = find(snapshot, "Type field")
    target = find(snapshot, "Click target")
    # On the private KWin screen the only engine window is the active one.
    if run.headful and not run.wayland:
        x11 = Desktop()
        activate_window(x11, run.engine.pid)
        x11.close()
    run.call("click", {"ref": target["ref"], "humanInput": False})
    expect(wait_focus(run.client, True),
           "the page has no focus after a click on it")
    # F6 rotates the views focus from the page to the toolbar pane.
    run.call("dispatchGesture", keys_gesture([("F6", 40, 0)]))
    expect(wait_focus(run.client, False),
           "F6 did not move the focus out of the page")
    page_value(run.client, "document.getElementById('field').value = ''; 0")
    run.call("dispatchGesture", pointer_gesture(
        "click", human_path((30, 30), centre(field))))
    expect(wait_focus(run.client, True),
           "the replayed click left the focus in the browser toolbar")
    run.call("dispatchGesture", keys_gesture([("q", 40, 0), ("w", 40, 30)]))
    time.sleep(0.3)
    value = run.evaluate("document.getElementById('field').value")["json"]
    expect(value == "qw", "the keys after the click gave %r, want qw" % value)


def expect_mac_omnibox_click(run):
    """macOS has no F6 pane key (it is Cmd+Ctrl+Down there), so the start
    tab of a new engine gives the omnibox the focus, and navigate leaves the
    focus where it is."""
    if not run.headful:
        raise CheckSkipped("needs --headful: the omnibox takes the focus in a "
                           "key window")
    engine, client = start_engine(run, "omnibox")
    x11 = Desktop()
    try:
        activate_window(x11, engine.pid)
        field = find(load_input(client, run.input_url), "Type field")
        expect(wait_focus(client, False),
               "the page took the focus from the omnibox at its load")
        client.call("dispatchGesture", pointer_gesture(
            "click", human_path((30, 30), centre(field))))
        expect(wait_focus(client, True),
               "the replayed click left the focus in the omnibox")
        client.call("dispatchGesture",
                    keys_gesture([("q", 40, 0), ("w", 40, 30)]))
        time.sleep(0.3)
        value = client.call("evaluate", {
            "script": "document.getElementById('field').value"})["json"]
        expect(value == "qw", "the keys after the click gave %r, want qw" %
               value)
    finally:
        x11.close()
        stop_extra(engine, client)


def wait_focus(client, want, timeout=3):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if page_value(client, "document.hasFocus()") is want:
            return True
        time.sleep(0.05)
    return False


def check_drop(run):
    files = []
    for name, size in (("photo.txt", 5), ("clip.bin", 11)):
        path = os.path.join(run.work, name)
        with open(path, "wb") as handle:
            handle.write(b"x" * size)
        files.append(path)
    snapshot = load_input(run.client, run.input_url)
    accept = centre(find(snapshot, "Accept zone"))
    run.call("dropFiles", {"ref": find(snapshot, "Accept zone")["ref"],
                           "paths": files,
                           "path": human_path((0, accept[1]), accept)})
    time.sleep(0.3)
    log = page_value(run.client, "window.__log")
    for kind in ("dragenter", "dragover", "drop"):
        events = [e for e in log if e["type"] == kind and
                  e["target"] == "accept"]
        expect(events and all(e["trusted"] for e in events),
               "no trusted %s on the accepting zone: %r" %
               (kind, [e["type"] for e in log][-10:]))
    drop = [e for e in log if e["type"] == "drop"][0]
    expect(drop["files"] == [["photo.txt", 5], ["clip.bin", 11]],
           "the drop holds %r" % drop["files"])
    drags = [e for e in log if e["type"] in ("dragenter", "dragover", "drop")]
    offsets = {(round(e["sx"] - e["x"], 1), round(e["sy"] - e["y"], 1))
               for e in drags}
    expect(len(offsets) == 1, "screenX - clientX differs between drag events: "
           "%r" % [(e["type"], e["sx"] - e["x"], e["sy"] - e["y"])
                   for e in drags])
    page_value(run.client, "window.__log = []; 0")
    refuse = find(snapshot, "Refuse zone")
    expect_error("drop_rejected", run.call, "dropFiles",
                 {"ref": refuse["ref"], "paths": files,
                  "path": human_path((0, centre(refuse)[1]), centre(refuse))})
    log = page_value(run.client, "window.__log")
    expect(not [e for e in log if e["type"] == "drop"],
           "the refusing zone got a drop")


def check_frame_drop(run):
    """A drop into a cross-site frame, whose hit test answers after the
    replay ends, reports the screen point of its sample as the drag over
    does, and not the OS cursor."""
    run.server.pages["/oopif.html"] = OOPIF_HTML % run.server.port
    run.server.pages["/zone.html"] = ZONE_HTML
    path = os.path.join(run.work, "frame.txt")
    with open(path, "wb") as handle:
        handle.write(b"x" * 7)
    engine, client = start_engine(run, "oopif", extra=["--site-per-process"])
    try:
        client.call("navigate", {"url": run.base + "oopif.html"})
        zone = None
        deadline = time.time() + 10
        while zone is None and time.time() < deadline:
            elements = client.call("snapshot")["elements"]
            zone = next((e for e in elements if e["name"] == "Frame zone"),
                        None)
            time.sleep(0.2)
        expect(zone, "the frame zone never reached the snapshot")
        point = centre(zone)
        client.call("dropFiles", {"ref": zone["ref"], "paths": [path],
                                  "path": human_path((0, point[1]), point)})
        log = wait_page(client, "window.__log.some(e => e.type === 'drop') "
                        "&& window.__log")
        drags = [e for e in log if e["type"] in ("dragenter", "dragover",
                                                 "drop")]
        expect(all(e["trusted"] for e in drags), "an untrusted drag event")
        drop = [e for e in drags if e["type"] == "drop"][0]
        expect(drop["files"] == [["frame.txt", 7]],
               "the frame drop holds %r" % drop["files"])
        offsets = {(round(e["sx"] - e["x"], 1), round(e["sy"] - e["y"], 1))
                   for e in drags}
        expect(len(offsets) == 1, "screenX - clientX differs between drag "
               "events in the frame: %r" %
               [(e["type"], e["sx"] - e["x"], e["sy"] - e["y"])
                for e in drags])
    finally:
        stop_extra(engine, client)


# File chooser checks (spec 2.6) ---------------------------------------------


def upload(client, element, paths, wait_ms=5000):
    """set_input_files as the core runs it: arm, a human click, the outcome."""
    client.call("armFileChooser", {"paths": paths})
    client.call("dispatchGesture",
                pointer_gesture("click", human_path((30, 30), centre(element))))
    return client.call("fileChooserOutcome", {"waitMs": wait_ms})


def wait_page(client, script, timeout=10):
    """Polls a main-world value until it is truthy."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        value = page_value(client, script)
        if value:
            return value
        time.sleep(0.1)
    raise CheckFailed("the page never gave " + script)


def input_events(client, target):
    return [e for e in page_value(client, "window.__events")
            if e["target"] == target]


def check_arm_paths(run):
    """armFileChooser refuses what the core refuses, before any slot."""
    folder = os.path.join(run.work, "upload")
    os.makedirs(folder, exist_ok=True)
    for paths, code in (([], "invalid_paths"), (["photo.jpg"], "invalid_paths"),
                        ([folder], "not_a_file"),
                        ([os.path.join(folder, "missing.jpg")], "not_a_file")):
        expect_error(code, run.call, "armFileChooser", {"paths": paths})
    expect(run.call("fileChooserOutcome", {"waitMs": 0}) == {"state": "expired"},
           "a refused arm left a slot")


def check_upload_hidden(run):
    """A button calls input.click() on a hidden multiple input."""
    paths = make_files(os.path.join(run.work, "upload"),
                       (("photo.jpg", 1234), ("clip.mp4", 4321)))
    snapshot = load_input(run.client, run.file_url)
    x11 = X11()
    watch = DialogWatch(x11, run.engine.pid)
    try:
        # upload arms again, and the second arm replaces this slot.
        run.call("armFileChooser", {"paths": paths[:1]})
        outcome = upload(run.client, find(snapshot, "Add photos"), paths)
        changes = []
        for _ in range(30):
            changes = [e for e in input_events(run.client, "hidden")
                       if e["type"] == "change"]
            if changes:
                break
            time.sleep(0.1)
    finally:
        dialogs = watch.stop()
        x11.close()
    expect(outcome == {"state": "consumed", "files": [
        {"name": "photo.jpg", "size": 1234}, {"name": "clip.mp4", "size": 4321}]},
        "the outcome reads %r" % outcome)
    clicks = page_value(run.client, "window.__clicks")
    expect(clicks and clicks[0] == {"target": "pick", "trusted": True},
           "the button click reads %r" % clicks)
    expect(changes and changes[0]["trusted"],
           "no trusted change event: %r" % input_events(run.client, "hidden"))
    files = changes[0]["files"]
    expect([f[:2] for f in files] == [["photo.jpg", 1234], ["clip.mp4", 4321]],
           "input.files holds %r" % files)
    expect(files[0][2] == "image/jpeg" and files[1][2] == "video/mp4",
           "the file types read %r" % [f[2] for f in files])
    modified = os.stat(paths[0]).st_mtime * 1000
    expect(abs(files[0][3] - modified) < 1000,
           "lastModified %r, the disk says %r" % (files[0][3], modified))
    # A headless dialog cancels at once, so the files prove no dialog ran.
    expect(not dialogs, "a dialog opened: %r" % dialogs)


def check_single_two_paths(run):
    paths = make_files(os.path.join(run.work, "upload"),
                       (("photo.jpg", 1234), ("clip.mp4", 4321)))
    snapshot = load_input(run.client, run.file_url)
    single = find(snapshot, "Single file: No file chosen")
    outcome = upload(run.client, single, paths)
    expect(outcome == {"state": "refused", "code": "multiple_not_allowed"},
           "the outcome reads %r" % outcome)
    time.sleep(0.3)
    events = input_events(run.client, "single")
    expect(not [e for e in events if e["type"] == "change"],
           "the single input changed: %r" % events)
    count = page_value(run.client,
                       "document.getElementById('single').files.length")
    expect(count == 0, "the single input holds %r files" % count)


def check_no_chooser(run):
    """A ref that opens nothing expires the slot, and the next chooser goes to
    the normal dialog instead of a stale slot. It runs on its own headless
    engine, whose normal dialog cancels at once. A desktop dialog would stay
    open on the desk and block the next chooser of the tab."""
    path = endpoint_path(run.work, "chooser.sock")
    engine = launch_engine(run.binary, os.path.join(run.work, "chooser"), path,
                           run.config, False)
    client = None
    launch = {"deviceConfig": run.config, "proxy": None,
              "userDataDir": run.work}
    try:
        wait_for_socket(path, engine)
        client = EngineClient(path)
        client.call("launch", launch)
        paths = make_files(os.path.join(run.work, "upload"),
                           (("photo.jpg", 1234),))
        snapshot = load_input(client, run.file_url)
        started = time.time()
        outcome = upload(client, find(snapshot, "Does nothing"), paths, 1500)
        waited = time.time() - started
        expect(outcome == {"state": "expired"},
               "the outcome reads %r" % outcome)
        expect(waited >= 1.5,
               "the outcome came after %.2f s, want 1.5" % waited)
        expect_clear_slot(client)
        client.call("dispatchGesture", pointer_gesture(
            "click", human_path((30, 30), centre(find(snapshot, "Add photos")))))
        events = []
        for _ in range(30):
            events = input_events(client, "hidden")
            if events:
                break
            time.sleep(0.1)
        expect([e["type"] for e in events] == ["cancel"],
               "the next chooser gave %r, want the dialog's cancel" % events)
        # A disconnect clears an armed slot.
        client.call("armFileChooser", {"paths": paths})
        client.close()
        time.sleep(0.3)
        client = EngineClient(path)
        client.call("launch", launch)
        expect_clear_slot(client)
    finally:
        if client:
            client.close()
        stop_engine(engine)


def expect_clear_slot(client):
    """An armed slot holds this call for 3 s; a clear one answers at once."""
    started = time.time()
    outcome = client.call("fileChooserOutcome", {"waitMs": 3000})
    expect(outcome == {"state": "expired"} and time.time() - started < 1,
           "the slot is still armed: %r after %.2f s" %
           (outcome, time.time() - started))


def check_large_upload(run):
    """Twenty files, one of them a sparse 512 MB file, in one arm."""
    specs = [("file-%02d.txt" % i, 100 + i) for i in range(19)]
    specs.append(("large.bin", 512 << 20))
    paths = make_files(os.path.join(run.work, "large"), specs)
    snapshot = load_input(run.client, run.file_url)
    outcome = upload(run.client, find(snapshot, "Add photos"), paths)
    want = [{"name": name, "size": size} for name, size in specs]
    expect(outcome == {"state": "consumed", "files": want},
           "the outcome reads %r" % outcome)
    changes = wait_page(
        run.client, "window.__events.filter(e => e.type === 'change')")
    expect([f[:2] for f in changes[0]["files"]] ==
           [[name, size] for name, size in specs],
           "input.files holds %r" % [f[:2] for f in changes[0]["files"]])


def check_file_picker(run):
    """showOpenFilePicker takes the slot too (D13)."""
    paths = make_files(os.path.join(run.work, "upload"),
                       (("photo.jpg", 1234), ("clip.mp4", 4321)))
    snapshot = load_input(run.client, run.file_url)
    button = find(snapshot, "Open picker")
    outcome = upload(run.client, button, paths)
    expect(outcome["state"] == "consumed", "the outcome reads %r" % outcome)
    picked = wait_page(run.client, "window.__picked")
    expect(picked == {"ok": True, "handles": [
        ["file", "photo.jpg", "photo.jpg", 1234],
        ["file", "clip.mp4", "clip.mp4", 4321]]}, "the picker gave %r" % picked)
    page_value(run.client, "window.__multiple = false; 0")
    outcome = upload(run.client, button, paths)
    expect(outcome == {"state": "refused", "code": "multiple_not_allowed"},
           "a single picker gave %r" % outcome)
    picked = wait_page(run.client, "window.__picked")
    expect(picked == {"ok": False, "name": "AbortError"},
           "a refused pick gave %r" % picked)


# The hold window of the page focus check. The test-only switch
# --antidetect-test-focus-hold-ms shortens the 30 s of spec 2.5.
FOCUS_HOLD_MS = 3000
# A hold shorter than the long gesture of check_long_gesture_hold.
SHORT_HOLD_MS = 1500


def activate_window(x11, pid, timeout=10):
    """Gives the engine window of pid the OS focus on the private display."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        windows = x11.client_windows(pid) or set()
        active = x11.active_window()
        if active is not None and "0x%x" % active in windows:
            return
        for window in windows:
            x11.activate(window)
        time.sleep(0.3)
    raise CheckFailed("the engine window did not take the OS focus")


def focus_window(x11, pid, client, timeout=10):
    """Gives the engine window of pid the OS focus on the private display and
    waits until its page has focus."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        if page_value(client, "document.hasFocus()") is True:
            return
        for window in x11.client_windows(pid) or ():
            x11.activate(window)
        time.sleep(0.3)
    raise CheckFailed("the engine window did not take the OS focus")


def blurs(client):
    return [e for e in page_value(client, "window.__log")
            if e["type"] == "blur" and e["target"] == "window"]


def wait_blur(client, timeout):
    deadline = time.time() + timeout
    while time.time() < deadline:
        found = blurs(client)
        if found:
            return found
        time.sleep(0.05)
    return []


def check_page_focus(run):
    if not run.headful:
        raise CheckSkipped("needs --headful: new headless has no OS focus")
    x11 = Desktop()
    # A start URL gets the page focus at startup, as when a person opens it.
    # A navigate call leaves the focus where it is: the omnibox of a new tab.
    engine, client = start_engine(
        run, "focus", extra=["--antidetect-test-focus-hold-ms=%d" %
                             FOCUS_HOLD_MS, run.input_url])
    try:
        wait_page(client, "document.readyState === 'complete' && "
                  "location.href === %s" % json.dumps(run.input_url))
        field = find(client.call("snapshot"), "Type field")
        # With no gesture since launch the page follows its window.
        focus_window(x11, engine.pid, client)
        page_value(client, "window.__log = []; 0")
        window = x11.open_focused_window()
        try:
            expect(x11.active_window() == window,
                   "the window manager did not activate the test window")
            expect(wait_blur(client, 3),
                   "no blur with no gesture when another window took focus")
        finally:
            x11.close_window(window)
        # A gesture holds the focus while another window has it.
        focus_window(x11, engine.pid, client)
        client.call("click", {"ref": field["ref"], "humanInput": False})
        time.sleep(0.2)
        page_value(client, "window.__log = []; window.__unfocused = 0; 0")
        window = x11.open_focused_window()
        try:
            expect(x11.active_window() == window,
                   "the window manager did not activate the test window")
            client.call("dispatchGesture", keys_gesture(
                [("x", 50, 0), ("y", 50, 40), ("z", 50, 40)]))
            time.sleep(0.3)
            expect(page_value(client, "document.hasFocus()") is True,
                   "document.hasFocus() is false while another window has "
                   "focus")
            expect(page_value(client, "window.__unfocused") == 0,
                   "the probe saw the page without focus")
            expect(not blurs(client), "a blur fired during the hold")
            value = client.call("evaluate", {
                "script": "document.getElementById('field').value"})["json"]
            expect(value.endswith("xyz"), "the keys did not land: %r" % value)
            # The hold ends its window after the last gesture.
            last_key = max(e["t"] for e in page_value(client, "window.__log")
                           if e["type"] == "keyup")
            found = wait_blur(client, FOCUS_HOLD_MS / 1000 + 5)
            expect(found, "no blur after the hold window")
            held = found[0]["t"] - last_key
            expect(FOCUS_HOLD_MS - 100 <= held <= FOCUS_HOLD_MS + 1500,
                   "the hold ended %.0f ms after the last key, want %d" %
                   (held, FOCUS_HOLD_MS))
        finally:
            x11.close_window(window)
        # A disconnect ends the hold, so the page follows the OS window.
        focus_window(x11, engine.pid, client)
        client.call("click", {"ref": field["ref"], "humanInput": False})
        page_value(client, "window.__log = []; 0")
        window = x11.open_focused_window()
        try:
            time.sleep(0.3)
            expect(not blurs(client), "a blur fired during the hold")
            client.close()
            client = None
            time.sleep(0.5)
            client = EngineClient(os.path.join(run.work, "focus.sock"))
            client.call("launch", {"deviceConfig": run.config, "proxy": None,
                                   "userDataDir": run.work})
            expect(wait_blur(client, 3), "no blur after the session ended")
        finally:
            x11.close_window(window)
    finally:
        stop_extra(engine, client)
        x11.close()


def start_held_engine(run, name, hold_ms, extra=()):
    """An engine on the input probe with a hold window of hold_ms."""
    engine, client = start_engine(
        run, name, extra=["--antidetect-test-focus-hold-ms=%d" % hold_ms,
                          *extra, run.input_url])
    try:
        wait_page(client, "document.readyState === 'complete' && "
                  "location.href === %s" % json.dumps(run.input_url))
    except BaseException:
        stop_extra(engine, client)
        raise
    return engine, client


def check_long_gesture_hold(run):
    """A gesture longer than the hold window keeps the page focused and
    visible to its last key; the window starts when the gesture ends."""
    if not run.headful:
        raise CheckSkipped("needs --headful: new headless has no OS focus")
    x11 = Desktop()
    engine, client = start_held_engine(run, "long", SHORT_HOLD_MS)
    try:
        field = find(client.call("snapshot"), "Type field")
        # With no gesture, a window over the whole screen blurs the page, and
        # it hides the page where the window manager reports the cover.
        focus_window(x11, engine.pid, client)
        page_value(client, "window.__log = []; 0")
        window = x11.open_focused_window(size=(1600, 1000))
        try:
            expect(wait_blur(client, 3), "no blur with no gesture when a "
                   "covering window took focus")
            time.sleep(0.5)
            occludes = page_value(client, "document.visibilityState") \
                == "hidden"
        finally:
            x11.close_window(window)
        focus_window(x11, engine.pid, client)
        client.call("click", {"ref": field["ref"], "humanInput": False})
        page_value(client, "document.getElementById('field').value = ''; "
                   "window.__log = []; window.__unfocused = 0; "
                   "window.__hidden = 0; 0")
        # About 4.4 s of keys. The covering window takes focus while they
        # play, after the start of the gesture and before the hold window.
        text = "thequickbrownfoxjumpsoverthelazydogpackmybox"
        request = client.send("dispatchGesture", keys_gesture(
            [(key, 40, 0 if i == 0 else 60) for i, key in enumerate(text)]))
        window = x11.open_focused_window(size=(1600, 1000))
        try:
            expect(x11.active_window() == window,
                   "the window manager did not activate the covering window")
            client.wait(request)
            log = page_value(client, "window.__log")
            keyups = [e["t"] for e in log if e["type"] == "keyup"]
            expect(len(keyups) == len(text), "%d keyups for %d keys" %
                   (len(keyups), len(text)))
            expect(keyups[-1] - keyups[0] > SHORT_HOLD_MS + 500,
                   "the gesture took %.0f ms, want more than the hold" %
                   (keyups[-1] - keyups[0]))
            expect(page_value(client, "document.hasFocus()") is True,
                   "document.hasFocus() is false at the last key")
            expect(not blurs(client), "a blur fired during the gesture")
            expect(page_value(client, "window.__unfocused") == 0,
                   "the probe saw the page without focus during the gesture")
            expect(page_value(client, "window.__hidden") == 0,
                   "the probe saw the page hidden during the gesture")
            value = client.call("evaluate", {
                "script": "document.getElementById('field').value"})["json"]
            expect(value == text, "the keys gave %r" % value)
            found = wait_blur(client, SHORT_HOLD_MS / 1000 + 5)
            expect(found, "no blur after the hold window")
            held = found[0]["t"] - keyups[-1]
            expect(SHORT_HOLD_MS - 100 <= held <= SHORT_HOLD_MS + 1500,
                   "the hold ended %.0f ms after the last key, want %d" %
                   (held, SHORT_HOLD_MS))
            if occludes:
                expect(wait_page(client, "document.visibilityState === "
                                 "'hidden'", timeout=3),
                       "the covered page stayed visible after the hold")
            else:
                print("NOTE long_gesture_hold: the window manager reported "
                      "no cover, so visibility was not tested")
        finally:
            x11.close_window(window)
    finally:
        stop_extra(engine, client)
        x11.close()


def viewport(client):
    return tuple(page_value(client, "[innerWidth, innerHeight]"))


def wait_viewport(client, test, timeout=5):
    deadline = time.time() + timeout
    while time.time() < deadline:
        size = viewport(client)
        if test(size):
            return size
        time.sleep(0.1)
    return viewport(client)


def fullscreen_click(client, button):
    client.call("dispatchGesture", pointer_gesture(
        "click", human_path((60, 60), centre(button))))


def check_fullscreen_hold(run):
    """A page that the hold keeps visible enters stock fullscreen: the
    viewport grows as with a person, and it stays stock after the release."""
    # New headless gives an 800x600 screen that the window fills, so its
    # fullscreen would keep the tab size. This screen has the Xvfb size.
    extra = () if run.headful else ("--screen-info={1600x1000}",)
    engine, client = start_held_engine(run, "full", SHORT_HOLD_MS, extra)
    try:
        button = find(client.call("snapshot"), "Fullscreen button")
        tab = viewport(client)

        def grown(size):
            return size[0] >= tab[0] and size[1] > tab[1]

        fullscreen_click(client, button)
        size = wait_viewport(client, grown)
        expect(page_value(client, "!!document.fullscreenElement"),
               "the click did not enter fullscreen")
        expect(grown(size), "fullscreen during the hold kept the tab size "
               "%r: fullscreen-within-tab" % (size,))
        time.sleep(SHORT_HOLD_MS / 1000 + 1)
        size = viewport(client)
        expect(page_value(client, "!!document.fullscreenElement") and
               grown(size), "after the release the page reads %r, "
               "fullscreen %r" % (size, page_value(
                   client, "!!document.fullscreenElement")))
        page_value(client, "document.exitFullscreen(); 0")
        size = wait_viewport(client, lambda s: s == tab)
        expect(size == tab and
               not page_value(client, "!!document.fullscreenElement"),
               "the exit left %r, want the tab size %r" % (size, tab))
        fullscreen_click(client, button)
        size = wait_viewport(client, grown)
        expect(grown(size), "a second fullscreen kept the tab size %r" %
               (size,))
        page_value(client, "document.exitFullscreen(); 0")
        expect(wait_viewport(client, lambda s: s == tab) == tab,
               "the second exit did not restore the tab size")
    finally:
        stop_extra(engine, client)


def check_covered_window(run):
    """A window that another engine window covers stays visible while an
    agent drives it, and its probe records the full trail."""
    if not run.headful:
        raise CheckSkipped("needs --headful: new headless has no windows")
    x11 = Desktop()
    engine, client = start_engine(run, "cover")
    try:
        lower = x11.client_windows(run.engine.pid)
        deadline = time.time() + 10
        upper = set()
        while time.time() < deadline and not upper:
            upper = x11.client_windows(engine.pid)
            time.sleep(0.2)
        stack = x11.stacking()
        expect(lower and upper and
               max(stack.index(w) for w in lower) <
               min(stack.index(w) for w in upper),
               "the second engine window is not above the first: %r" % stack)
        point = centre(find(load_input(run.client, run.input_url),
                            "Click target"))
        before = page_value(run.client, "document.visibilityState")
        page_value(run.client, "window.__log = []; 0")
        run.call("dispatchGesture",
                 pointer_gesture("click", human_path((30, 30), point)))
        time.sleep(0.3)
        state = page_value(run.client, "document.visibilityState")
        expect(state == "visible", "the covered page is %s while driven "
               "(it was %s before the gesture)" % (state, before))
        expect_trail(page_value(run.client, "window.__log"), point, "target")
        print("NOTE covered_window: the covered page was %s before the gesture"
              % before)
    finally:
        stop_extra(engine, client)
        x11.close()


MIN_FRAME_RATE = 30
SCREENSHOT_LIMIT_S = 5
RAF_COUNTER = """window.__raf = 0;
if (!window.__rafOn) {
  window.__rafOn = 1;
  (function frame() { window.__raf++; requestAnimationFrame(frame); })();
}
0"""


def expect_draws(client, label, seconds=2):
    """The page runs requestAnimationFrame MIN_FRAME_RATE times per second
    or more."""
    page_value(client, RAF_COUNTER)
    time.sleep(seconds)
    rate = page_value(client, "window.__raf") / seconds
    expect(rate >= MIN_FRAME_RATE, "%s: %.1f frames per second, want %d or "
           "more" % (label, rate, MIN_FRAME_RATE))
    return rate


def expect_screenshot(client, label):
    """A screenshot answers with an image in under SCREENSHOT_LIMIT_S."""
    start = time.time()
    image = client.call("screenshot", timeout=20)
    seconds = time.time() - start
    expect(image["width"] > 0 and image["height"] > 0 and
           seconds < SCREENSHOT_LIMIT_S, "%s: a %sx%s screenshot in %.1f s" %
           (label, image["width"], image["height"], seconds))
    return seconds


def expect_click_trail(client, point, label):
    page_value(client, "window.__log = []; 0")
    client.call("dispatchGesture",
                pointer_gesture("click", human_path((30, 30), point)))
    time.sleep(0.3)
    try:
        expect_trail(page_value(client, "window.__log"), point, "target")
    except CheckFailed as error:
        raise CheckFailed("%s: %s" % (label, error))


def expect_wheel_scroll(client, label):
    page_value(client, "window.scrollTo(0, 0); 0")
    client.call("dispatchGesture", WHEEL_300)
    time.sleep(1.0)
    offset = page_value(client, "window.scrollY")
    expect(abs(offset - 300) <= 2, "%s: the page scrolled to %r, want 300" %
           (label, offset))
    page_value(client, "window.scrollTo(0, 0); 0")


def set_minimized(run, minimized):
    count, total = run.desktop.set_minimized(minimized)
    expect(total > 0 and count == (total if minimized else 0),
           "KWin reports %d of %d windows minimized, want %s" %
           (count, total, "all" if minimized else "none"))


def check_minimized_window(run):
    """Frameless-windows spec 3.3: a minimized Wayland window draws for a
    screenshot with no gesture before it, during the hold, and after a
    restore."""
    if not run.wayland:
        raise CheckSkipped("needs --hidden: it minimizes through KWin "
                           "scripting")
    engine, client = start_engine(run, "minimized")
    try:
        point = centre(find(load_input(client, run.input_url),
                            "Click target"))
        shown = expect_draws(client, "shown")
        set_minimized(run, True)
        first = expect_screenshot(client, "minimized, no gesture, first")
        second = expect_screenshot(client, "minimized, no gesture, second")
        idle = expect_draws(client, "minimized, after two screenshots")
        expect_click_trail(client, point, "minimized")
        held = expect_draws(client, "minimized, during the hold")
        expect_wheel_scroll(client, "minimized")
        third = expect_screenshot(client, "minimized, during the hold")
        set_minimized(run, False)
        restored = expect_draws(client, "restored")
        expect_click_trail(client, point, "restored")
        print("NOTE minimized_window: frames per second shown %.0f, after "
              "two screenshots %.0f, in the hold %.0f, restored %.0f; "
              "screenshots took %.2f, %.2f and %.2f s" %
              (shown, idle, held, restored, first, second, third))
    finally:
        run.desktop.set_minimized(False)
        stop_extra(engine, client)


# The presence_probe.py runs of check_desktop_presence: Wayland, X11 through
# the private Xwayland, and the smaller desktop of agent-display spec L3.
PRESENCE_RUNS = (
    ("--platform", "wayland"),
    ("--platform", "x11"),
    ("--platform", "wayland", "--size", "1280x720", "--only", "smaller_desktop"),
    ("--platform", "x11", "--size", "1280x720", "--only", "smaller_desktop"),
)


def check_desktop_presence(run):
    """Agent-display spec 3.3: the live move off a private desktop and back.
    presence_probe.py starts its own private KWin for each run."""
    if not run.wayland:
        raise CheckSkipped("needs --hidden: the move runs on a private KWin")
    failed = []
    for extra in PRESENCE_RUNS:
        command = [sys.executable, "-I", os.path.join(HERE, "presence_probe.py"),
                   run.desktop.chrome, "--backend", run.desktop.backend,
                   *extra]
        done = subprocess.run(command, capture_output=True, text=True,
                              timeout=900)
        print(done.stdout, end="")
        if done.returncode:
            failed.append(" ".join(extra) + ": " + done.stderr[-2000:])
    expect(not failed, "presence_probe.py failed: %s" % "; ".join(failed))


NO_FRAME_MESSAGE = ("the window drew no frame in 5 s; is it minimized or on "
                    "a sleeping display?")


def check_no_frame(run):
    """Frameless-windows spec 3.3: a screenshot whose copy never answers
    fails with no_frame at the 5 s limit, and the tab answers the next
    calls. The test switch makes the engine start no copy for its first
    screenshot, so the check proves the timer and not a compositor stall."""
    engine, client = start_engine(
        run, "no-frame",
        extra=["--antidetect-test-drop-screenshot-copies=1", run.probe_url])
    try:
        wait_page(client, "document.readyState === 'complete' && "
                  "location.href === %s" % json.dumps(run.probe_url))
        start = time.time()
        try:
            client.call("screenshot", timeout=20)
        except EngineError as error:
            seconds = time.time() - start
            expect(error.code == "no_frame" and
                   error.message == NO_FRAME_MESSAGE,
                   "want no_frame with its message, got %s" % error)
        else:
            raise CheckFailed("the screenshot with no copy gave an image")
        expect(4.5 <= seconds <= 6,
               "no_frame came after %.1f s, want 4.5 to 6" % seconds)
        expect(page_value(client, "1 + 1") == 2,
               "evaluate gave no answer after no_frame")
        expect_screenshot(client, "the screenshot after no_frame")
        print("NOTE no_frame: the error came after %.2f s" % seconds)
    finally:
        stop_extra(engine, client)


# The saved login of the form_fill check. Every value is a fake, kept in a
# profile of the run folder.
SAVED_USER = "probe-user"
SAVED_PASS = "probe-pass-1"
NO_FILL = {"user": "", "pass": "", "userAutofill": False,
           "passAutofill": False}
# Saves a login as the Add button of chrome://password-manager does.
ADD_LOGIN = """new Promise(done => chrome.passwordsPrivate.addPassword(%s)
    .then(() => done("saved"), error => done(String(error))))"""
PASSWORD_MANAGER_URL = "chrome://password-manager/passwords"


# The switch of engineCommand.ts for a launch with formFill false.
FORM_FILL_OFF_SWITCH = "--antidetect-form-fill-off"
SESSION_RESTORE = ["--restore-last-session", "--hide-crash-restore-bubble"]


# Ctrl+Alt+3, Ctrl+Alt+PageDown, and Ctrl+Alt+1 held through its key repeat.
BAR_KEY_STROKES = ["keydown Control_L", "keydown Alt_L", "key 3", "key Next",
                   "keydown 1", "sleep 1", "keyup 1", "keyup Alt_L",
                   "keyup Control_L"]
BAR_KEY_ACTIONS = [{"action": "index", "index": 3}, {"action": "next"},
                   {"action": "index", "index": 1}]


def bar_events(client, since, want, timeout=5):
    """The profile bar key events above since, once want of them came or at
    the timeout."""
    events = []
    deadline = time.time() + timeout
    while len(events) < want and time.time() < deadline:
        found = client.call("readProfileBarKeys",
                            {"since": since, "waitMs": 500})
        events += found["events"]
        since = found["cursor"]
    return events, since


def page_bar_keys(client):
    """The keydown and keyup events of the reserved keys that the page got."""
    return [e for e in page_value(client, "window.__log")
            if e["type"] in ("keydown", "keyup") and
            e.get("key") in ("1", "3", "PageDown")]


def expect_bar_keys(run, engine, client, x11, cursor):
    """With the keys on, the XTest strokes reach the ring once per press and
    never the page. With the keys off, the page gets them and the ring
    nothing."""
    wait_page(client, "document.readyState === 'complete' && "
              "location.href === %s" % json.dumps(run.input_url))
    focus_window(x11, engine.pid, client)
    page_value(client, "window.__log = []; 0")
    subprocess.run(["xte"] + BAR_KEY_STROKES, check=True)
    events, cursor = bar_events(client, cursor, len(BAR_KEY_ACTIONS))
    time.sleep(0.5)
    events += client.call("readProfileBarKeys", {"since": cursor})["events"]
    actions = [{k: v for k, v in e.items() if k not in ("seq", "at")}
               for e in events]
    expect(actions == BAR_KEY_ACTIONS, "the keys on gave %r, want %r" %
           (actions, BAR_KEY_ACTIONS))
    expect(all(e["seq"] > 0 and e["at"] > 0 for e in events),
           "an event has no seq or at: %r" % events)
    expect(page_bar_keys(client) == [], "the page got reserved keys: %r" %
           page_bar_keys(client))
    cursor = events[-1]["seq"]
    expect(client.call("setProfileBarKeys", {"enabled": False}) ==
           {"enabled": False}, "setProfileBarKeys did not turn the keys off")
    page_value(client, "window.__log = []; 0")
    subprocess.run(["xte"] + BAR_KEY_STROKES[:4] + BAR_KEY_STROKES[-2:],
                   check=True)
    time.sleep(0.5)
    late = client.call("readProfileBarKeys", {"since": cursor})["events"]
    expect(late == [], "the keys off gave events %r" % late)
    downs = [e["key"] for e in page_bar_keys(client) if e["type"] == "keydown"]
    expect(downs == ["3", "PageDown"], "the keys off gave the page %r" % downs)


def expect_activates_covered(run, engine, client, x11):
    """A second engine window covers the first; activateWindow on the first
    makes it the active window again (one-window-in-engine spec 2.4, step
    3)."""
    cover, cover_client = start_engine(run, "bar-cover")
    try:
        deadline = time.time() + 10
        while time.time() < deadline:
            active = x11.active_window()
            if active is not None and "0x%x" % active in (
                    x11.client_windows(cover.pid) or set()):
                break
            time.sleep(0.2)
        else:
            raise CheckFailed("the cover window did not take the focus")
        result = client.call("activateWindow")
        active = x11.active_window()
        expect(result == {"activated": True} and active is not None and
               "0x%x" % active in x11.client_windows(engine.pid),
               "activateWindow gave %r and the active window is %r" %
               (result, active))
    finally:
        stop_extra(cover, cover_client)


def kwin_active_pid(run):
    """The pid of the active window of the private KWin, 0 with none."""
    return int(run.desktop.run_script(
        'print("active " + (workspace.activeWindow ? '
        'workspace.activeWindow.pid : 0));').split()[1])


def expect_wayland_token(run, engine, client):
    """One-window-in-engine spec 2.4 on the private KWin: a reserved key of
    a person gives an event with an activationToken, and activateWindow of
    another engine with that token makes its window the active one."""
    from eis_keys import (KEY_3, KEY_LEFTALT, KEY_LEFTCTRL,  # noqa: E402
                          EisKeyboard, EisUnavailable)
    try:
        keyboard = EisKeyboard(run.desktop.bus[0])
    except EisUnavailable as reason:
        print("NOTE profile_bar: no key token check on the private KWin: %s" %
              reason)
        return
    cover, cover_client = start_engine(run, "bar-token-cover",
                                       extra=[run.input_url])
    try:
        deadline = time.time() + 10
        while kwin_active_pid(run) != cover.pid and time.time() < deadline:
            time.sleep(0.2)
        expect(kwin_active_pid(run) == cover.pid,
               "the cover window did not take the focus on KWin")
        cover_client.call("setProfileBarKeys", {"enabled": True})
        keyboard.chord([KEY_LEFTCTRL, KEY_LEFTALT, KEY_3])
        events, _ = bar_events(cover_client, 0, 1)
        expect(len(events) == 1 and events[0]["action"] == "index" and
               events[0]["index"] == 3,
               "the KWin key Ctrl+Alt+3 gave %r" % events)
        token = events[0].get("activationToken")
        expect(isinstance(token, str) and token != "",
               "the key event has no activationToken: %r" % events[0])
        result = client.call("activateWindow", {"token": token})
        active = kwin_active_pid(run)
        expect(result == {"activated": True} and active == engine.pid,
               "activateWindow with the key token gave %r, and KWin has pid "
               "%d active, want %d" % (result, active, engine.pid))
        # KWin also activates a window on a token of its own engine, so only
        # GNOME (L2) shows that the token is needed.
        print("NOTE profile_bar: a KWin key press gave a token of %d "
              "characters, and activateWindow of another engine with it took "
              "the front" % len(token))
    finally:
        keyboard.close()
        stop_extra(cover, cover_client)


# activateWindow takes it as a token of another client. No compositor
# knows it.
MADE_UP_TOKEN = "antidetect-made-up-token"


def check_profile_bar(run):
    """One-window-in-engine spec 2.4 and 2.12 (D3, D12) on the engine:
    activateWindow answers
    activated, also with a made-up token, and the profile bar keys answer
    from their own ring with a wait that holds no other call. Headful on the
    private Xvfb, the keys of XTest reach the ring and not the page, and
    activateWindow brings a covered window to the front. On the private KWin,
    a key press gives a token that activates another engine."""
    # A start URL gets the page focus, where a navigate leaves it in the
    # omnibox.
    engine, client = start_engine(run, "bar", extra=[run.input_url])
    x11 = None
    try:
        result = client.call("activateWindow")
        expect(set(result) == {"activated"} and
               isinstance(result["activated"], bool),
               "activateWindow gave %r" % result)
        result = client.call("activateWindow", {"token": MADE_UP_TOKEN})
        expect(set(result) == {"activated"} and
               isinstance(result["activated"], bool),
               "activateWindow with a made-up token gave %r" % result)
        expect_error("invalid_params", client.call, "activateWindow",
                     {"token": 7})
        expect_error("invalid_argument", client.call, "activateWindow",
                     {"window": "no-such-window"})
        expect_error("invalid_params", client.call, "setProfileBarKeys", {})
        expect(client.call("setProfileBarKeys", {"enabled": True}) ==
               {"enabled": True}, "setProfileBarKeys did not turn the keys on")
        first = client.call("readProfileBarKeys", {"waitMs": 0})
        expect(set(first) == {"events", "cursor"} and first["events"] == [] and
               isinstance(first["cursor"], (int, float)),
               "readProfileBarKeys gave %r" % first)
        expect_error("invalid_argument", client.call, "readProfileBarKeys",
                     {"waitMs": 30001})
        started = time.time()
        read = client.send("readProfileBarKeys",
                           {"since": first["cursor"], "waitMs": 1000})
        client.call("getWindowBounds")
        between = time.time() - started
        waited = client.wait(read)
        took = time.time() - started
        expect(between < 0.5 and waited["events"] == [] and took >= 0.9,
               "a call answered %.2f s into the wait, the wait took %.2f s "
               "and gave %r" % (between, took, waited))
        if run.headful and not run.wayland and not MAC:
            x11 = X11()
            expect_bar_keys(run, engine, client, x11, first["cursor"])
            expect_activates_covered(run, engine, client, x11)
            print("NOTE profile_bar: XTest keys and a covered window checked "
                  "on the private X11 display")
        if run.wayland:
            expect_wayland_token(run, engine, client)
        expect(client.call("setProfileBarKeys", {"enabled": False}) ==
               {"enabled": False}, "setProfileBarKeys did not turn the keys off")
    finally:
        stop_extra(engine, client)
        if x11:
            x11.close()


# One-window-in-engine checks (spec 3.3) -----------------------------------

ONE_WINDOW_APP_ID = "antidetect-lw-profiles"
# PROFILE_BAR_HEIGHT and PROFILE_BAR_SIDE_WIDTH of contracts/src/profileBar.ts.
BAR_HEIGHT = 40
BAR_SIDE_WIDTH = 200
BAR_DOCKS = ("bottom", "top", "left", "right")
SHOW_MAIN_PATH = "/__antidetect-engine/show-main"
# The bar page reports the size of its view at the load and at each resize,
# and asks for the home screen on a mouse press, as the bar page of app/ui.
BAR_HTML = ("""<!doctype html><html><head><title>bar probe</title></head>
<body style="margin:0;height:100vh;background:#203040"><script>
const run = location.pathname.slice(1, -5);
function report() {
  fetch("/report?run=" + run, {method: "POST",
      body: JSON.stringify({width: innerWidth, height: innerHeight})});
}
addEventListener("load", report);
addEventListener("resize", report);
addEventListener("mousedown", () => window.open("%s"));
</script></body></html>""" % SHOW_MAIN_PATH).encode()
PAGE_METRICS = ("({innerWidth, innerHeight, outerWidth, outerHeight, "
                "screenX, screenY})")
# A profile with the GTK theme and the title bar of the desktop: kSystemTheme
# (1 is ui::SystemTheme::kGtk) and kUseCustomChromeFrame of
# chrome/common/pref_names.h.
THEME_PREFS = {"extensions": {"theme": {"system_theme": 1}},
               "browser": {"custom_chrome_frame": False}}


def bar_page(run, dock):
    """The URL of the bar page of one dock side, served by the ReportServer."""
    path = "/one-window-bar-%s.html" % dock
    run.server.pages[path] = BAR_HTML
    return run.base + path[1:]


def one_window_params(url, dock):
    return {"enabled": True, "barUrl": url, "dock": dock,
            "appId": ONE_WINDOW_APP_ID}


def expect_one_window(client, params):
    result = client.call("setOneWindow", params)
    expect(set(result) == {"enabled", "onDesktop"} and
           result["enabled"] is params["enabled"] and
           isinstance(result["onDesktop"], bool),
           "setOneWindow %r gave %r" % (params, result))
    return result


def expect_one_window_refusals(client, url):
    """The contract refusals of setOneWindow."""
    full = one_window_params(url, "bottom")
    refused = [{}, {"enabled": "yes"}, {"enabled": True}]
    for field in ("barUrl", "dock", "appId"):
        refused.append({k: v for k, v in full.items() if k != field})
        refused.append(dict(full, **{field: ""}))
    for params in refused:
        expect_error("invalid_params", client.call, "setOneWindow", params)


def page_metrics(client):
    return page_value(client, PAGE_METRICS)


def wait_metrics(client, test, label, timeout=5):
    """Polls the page metrics until test(metrics) holds."""
    deadline = time.time() + timeout
    while True:
        metrics = page_metrics(client)
        if test(metrics):
            return metrics
        if time.time() >= deadline:
            raise CheckFailed("%s: the page reads %r" % (label, metrics))
        time.sleep(0.1)


def wait_bar(run, dock, test, timeout=10):
    """The last size report of the bar page of dock once test(report) holds."""
    name = "one-window-bar-" + dock
    deadline = time.time() + timeout
    while time.time() < deadline:
        report = run.server.reports.get(name)
        if report and test(report):
            return report
        time.sleep(0.1)
    raise CheckFailed("the bar page of dock %s reported %r" % (
        dock, run.server.reports.get(name)))


def bar_takes(dock):
    """The width and height that the bar takes from the page area."""
    side = dock in ("left", "right")
    return (BAR_SIDE_WIDTH if side else 0, 0 if side else BAR_HEIGHT)


def expect_page_leaves_bar_out(by_dock):
    """One-window-in-engine spec 2.9 (D9), from the page values of the four
    docks. The page area loses the bar on its side. The outer size less the
    page area, and the screen place, read as for the same window with no bar.
    On Linux the window takes Chrome's frame in one-window mode (D7), so the
    docks compare with each other, not with the window before the mode."""
    bottom, top = by_dock["bottom"], by_dock["top"]
    left, right = by_dock["left"], by_dock["right"]
    expect(bottom["innerWidth"] == top["innerWidth"] ==
           left["innerWidth"] + BAR_SIDE_WIDTH ==
           right["innerWidth"] + BAR_SIDE_WIDTH and
           left["innerHeight"] == right["innerHeight"] ==
           bottom["innerHeight"] + BAR_HEIGHT ==
           top["innerHeight"] + BAR_HEIGHT,
           "the page areas by dock are %r" % {
               d: (m["innerWidth"], m["innerHeight"]) for d, m in by_dock.items()})
    for outer, inner in (("outerWidth", "innerWidth"),
                         ("outerHeight", "innerHeight")):
        frames = {d: m[outer] - m[inner] for d, m in by_dock.items()}
        expect(len(set(frames.values())) == 1,
               "%s - %s differs by dock: %r" % (outer, inner, frames))
    for dock, (dx, dy) in (("top", (0, BAR_HEIGHT)),
                           ("left", (BAR_SIDE_WIDTH, 0)),
                           ("right", (0, 0))):
        want = (bottom["screenX"] + dx, bottom["screenY"] + dy)
        got = (by_dock[dock]["screenX"], by_dock[dock]["screenY"])
        expect(got == want, "dock %s: screenX, screenY are %r, want %r" % (
            dock, got, want))


def expect_no_bar_target(client, profile, url):
    """D10: no listTabs entry and no CDP target shows the bar page."""
    tabs = client.call("listTabs")["tabs"]
    expect(not any(t["url"].startswith(url) for t in tabs),
           "listTabs lists the bar: %r" % tabs)
    port_file = os.path.join(profile, "DevToolsActivePort")
    deadline = time.time() + 10
    while not os.path.exists(port_file) and time.time() < deadline:
        time.sleep(0.1)
    with open(port_file) as handle:
        port = int(handle.readline())
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open("http://127.0.0.1:%d/json/list" % port,
                     timeout=5) as answer:
        targets = json.loads(answer.read())
    expect(not any(t.get("url", "").startswith(url) for t in targets),
           "a CDP target shows the bar: %r" % targets)


def x11_property(window, name):
    return subprocess.run(["xprop", "-id", window, name], capture_output=True,
                          text=True, check=False).stdout


def wm_decorated(window):
    """False when _MOTIF_WM_HINTS asks for no frame of the window manager:
    Chrome draws its own frame then (flags MWM_HINTS_DECORATIONS, 2, and
    decorations 0)."""
    values = [int(v, 16) for v in
              re.findall(r"0x[0-9a-f]+", x11_property(window,
                                                      "_MOTIF_WM_HINTS"))]
    return len(values) < 3 or not values[0] & 2 or values[2] != 0


def wm_class(window):
    return re.findall(r'"([^"]*)"', x11_property(window, "WM_CLASS"))


def desktop_file(window):
    """The desktop entry that _KDE_NET_WM_DESKTOP_FILE names, or None."""
    found = re.findall(r'"([^"]*)"', x11_property(window,
                                                  "_KDE_NET_WM_DESKTOP_FILE"))
    return found[0] if found else None


def engine_window(x11, pid, timeout=10):
    """The one client window of the engine pid on the private display."""
    deadline = time.time() + timeout
    while True:
        windows = sorted(x11.client_windows(pid) or ())
        if len(windows) == 1:
            return windows[0]
        if time.time() >= deadline:
            raise CheckFailed("the engine has X11 windows %r, want 1" %
                              windows)
        time.sleep(0.2)


def wait_decorated(window, want, label, timeout=5):
    deadline = time.time() + timeout
    while wm_decorated(window) != want:
        if time.time() >= deadline:
            raise CheckFailed("%s: _MOTIF_WM_HINTS is %r" % (
                label, x11_property(window, "_MOTIF_WM_HINTS").strip()))
        time.sleep(0.1)


def presence_round_trip(client, x11, pid):
    """Takes the engine off the desktop and back, where a window takes its
    app id (spec 2.5). Returns the window."""
    client.call("setDesktopPresence", {"onDesktop": False})
    client.call("setDesktopPresence", {"onDesktop": True})
    return engine_window(x11, pid)


def x11_delete_window(x11, window):
    """Sends WM_DELETE_WINDOW to window, as the window manager does for its
    close button and Alt+F4."""
    event = _XEvent()
    event.client.type = 33  # ClientMessage
    event.client.send_event = 1
    event.client.window = int(window, 16)
    event.client.message_type = x11.lib.XInternAtom(x11.display,
                                                    b"WM_PROTOCOLS", 0)
    event.client.format = 32
    event.client.data[0] = x11.lib.XInternAtom(x11.display,
                                               b"WM_DELETE_WINDOW", 0)
    x11.lib.XSendEvent(x11.display, int(window, 16), 0, 0,
                       ctypes.byref(event))
    x11.lib.XFlush(x11.display)


def ring_actions(client, since, want, timeout=5):
    events, since = bar_events(client, since, want, timeout)
    return [e["action"] for e in events], since


def expect_kept_close(engine, client, cursor, label, close):
    """D6: a close by the person gives windowClose, and the engine keeps
    running with its window."""
    close()
    actions, cursor = ring_actions(client, cursor, 1)
    expect(actions == ["windowClose"], "%s gave the events %r" % (label,
                                                                  actions))
    time.sleep(1)
    expect(engine.poll() is None, "%s stopped the engine" % label)
    tabs = client.call("listTabs")["tabs"]
    expect(len(tabs) == 1, "after %s listTabs gives %r" % (label, tabs))
    return cursor, tabs[0]


def expect_bar_click(run, engine, client, x11, cursor):
    """A mouse press in the bar gives barInput, and the window.open of
    ENGINE_SHOW_MAIN_PATH that it makes gives showMain and opens nothing."""
    bounds = client.call("getWindowBounds")["bounds"]
    point = (bounds["x"] + bounds["width"] // 2,
             bounds["y"] + bounds["height"] - BAR_HEIGHT // 2)
    tabs = len(client.call("listTabs")["tabs"])
    subprocess.run(["xte", "mousemove %d %d" % point, "mousedown 1",
                    "mouseup 1"], check=True)
    actions, cursor = ring_actions(client, cursor, 2)
    expect(actions == ["barInput", "showMain"],
           "a press in the bar gave the events %r" % actions)
    time.sleep(1)
    expect(len(client.call("listTabs")["tabs"]) == tabs and
           len(x11.client_windows(engine.pid) or ()) == 1,
           "the show-main request opened a tab or a window")
    return cursor


def expect_closes_kept(run, engine, client, x11, cursor):
    """Each close path of spec 2.6 keeps the engine; the last tab leaves one
    new tab page. The bar click left the focus in the bar, so Ctrl+Shift+W
    also shows that a key the bar page does not take reaches the window."""
    window = engine_window(x11, engine.pid)
    cursor, _ = expect_kept_close(
        engine, client, cursor, "WM_DELETE_WINDOW",
        lambda: x11_delete_window(x11, window))
    activate_window(x11, engine.pid)
    cursor, _ = expect_kept_close(
        engine, client, cursor, "Ctrl+Shift+W",
        lambda: subprocess.run(["xte", "keydown Control_L", "keydown Shift_L",
                                "key w", "keyup Shift_L", "keyup Control_L"],
                               check=True))
    activate_window(x11, engine.pid)
    cursor, tab = expect_kept_close(
        engine, client, cursor, "Ctrl+W on the last tab",
        lambda: subprocess.run(["xte", "keydown Control_L", "key w",
                                "keyup Control_L"], check=True))
    expect(tab["url"].startswith(("chrome://newtab", "chrome://new-tab-page",
                                  "about:blank")),
           "the last tab close left %r" % tab)
    return cursor


def expect_bar_docks(run, client, base, bounds):
    """D1 and D9 for each dock side, each from a fresh bar view."""
    by_dock = {}
    for dock in BAR_DOCKS:
        url = bar_page(run, dock)
        expect_one_window(client, one_window_params(url, dock))
        width, height = bar_takes(dock)
        wait_bar(run, dock, lambda r, w=width, h=height:
                 (r["width"] == w) if w else (r["height"] == h))
        by_dock[dock] = wait_metrics(
            client, lambda m, w=width, h=height:
            m["innerWidth"] <= base["innerWidth"] - w and
            m["innerHeight"] <= base["innerHeight"] - h, "dock " + dock)
        time.sleep(0.5)
        by_dock[dock] = page_metrics(client)
        now = client.call("getWindowBounds")["bounds"]
        expect(now == bounds, "dock %s: the window bounds moved from %r to "
               "%r" % (dock, bounds, now))
        expect_one_window(client, {"enabled": False})
        wait_metrics(client, lambda m: m == base, "dock %s off" % dock,
                     timeout=15)
    expect_page_leaves_bar_out(by_dock)


def expect_dock_move(run, client, base):
    """A new dock moves the bar of the same view at once (spec 2.2)."""
    url = bar_page(run, "move")
    expect_one_window(client, one_window_params(url, "bottom"))
    wait_bar(run, "move", lambda r: r["height"] == BAR_HEIGHT)
    at_bottom = wait_metrics(client, lambda m: m["innerHeight"] <
                             base["innerHeight"], "dock bottom")
    time.sleep(0.5)
    at_bottom = page_metrics(client)
    expect_one_window(client, one_window_params(url, "right"))
    wait_metrics(client, lambda m: m["innerWidth"] ==
                 at_bottom["innerWidth"] - BAR_SIDE_WIDTH and
                 m["innerHeight"] == at_bottom["innerHeight"] + BAR_HEIGHT,
                 "dock bottom to right")
    expect_one_window(client, one_window_params(url, "bottom"))
    wait_metrics(client, lambda m: m == at_bottom, "dock right to bottom")
    return url


def write_theme_prefs(profile):
    folder = os.path.join(profile, "Default")
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, "Preferences"), "w") as handle:
        json.dump(THEME_PREFS, handle)


def expect_theme_prefs_kept(profile):
    """D7: the engine writes no theme setting of the profile."""
    with open(os.path.join(profile, "Default", "Preferences")) as handle:
        prefs = json.load(handle)
    kept = (prefs.get("extensions", {}).get("theme", {}).get("system_theme"),
            prefs.get("browser", {}).get("custom_chrome_frame"))
    expect(kept == (1, False), "the profile theme prefs changed to %r" %
           (kept,))


WINDOW_FIELDS = {"bounds", "workArea", "positioned", "state", "minimized",
                 "restoredBounds"}


def expect_show_state(client, windowed):
    """getWindowBounds gives the show state, and setWindowBounds sets the
    normal bounds, then the state (spec 2.4, step 2). The state round trip
    runs on the private X11 display, where the window manager maximizes."""
    answer = client.call("getWindowBounds")
    expect(set(answer) == WINDOW_FIELDS and answer["state"] == "normal" and
           answer["minimized"] is False and
           answer["restoredBounds"] == answer["bounds"],
           "getWindowBounds gave %r" % answer)
    expect_error("invalid_argument", client.call, "setWindowBounds",
                 {"bounds": answer["bounds"], "state": "sideways"})
    if not windowed:
        return
    normal = dict(answer["bounds"], width=answer["bounds"]["width"] - 50)
    client.call("setWindowBounds", {"bounds": normal, "state": "maximized"})
    deadline = time.time() + 5
    while True:
        shown = client.call("getWindowBounds")
        if shown["state"] == "maximized" or time.time() >= deadline:
            break
        time.sleep(0.1)
    expect(shown["state"] == "maximized" and shown["restoredBounds"] == normal,
           "setWindowBounds maximized over %r gave %r" % (normal, shown))
    client.call("setWindowBounds", {"bounds": answer["bounds"]})
    deadline = time.time() + 5
    while True:
        shown = client.call("getWindowBounds")
        if shown["bounds"] == answer["bounds"] or time.time() >= deadline:
            break
        time.sleep(0.1)
    expect(shown["state"] == "normal" and shown["bounds"] == answer["bounds"],
           "setWindowBounds normal gave %r, want the bounds %r" % (
               shown, answer["bounds"]))


def settled_metrics(run, client):
    """The page values once the first layout of a bar ended the size that the
    desktop config holds at a launch (agent-display spec 2.6): one bar on and
    off, then two equal reads."""
    expect_one_window(client, one_window_params(bar_page(run, "settle"),
                                                "bottom"))
    wait_bar(run, "settle", lambda r: r["height"] == BAR_HEIGHT)
    expect_one_window(client, {"enabled": False})
    last = None
    deadline = time.time() + 5
    while time.time() < deadline:
        time.sleep(0.5)
        now = page_metrics(client)
        if now == last:
            return now
        last = now
    raise CheckFailed("the page values do not settle: %r" % last)


def one_window_windowed(run, engine, client, x11, profile, proxy):
    """The parts of check_one_window_bar on the private X11 display."""
    base = settled_metrics(run, client)
    bounds = client.call("getWindowBounds")["bounds"]
    cursor = client.call("readProfileBarKeys", {"waitMs": 0})["cursor"]
    expect_bar_docks(run, client, base, bounds)
    url = expect_dock_move(run, client, base)
    hits = [r for r in proxy.requests if r[3].startswith("/one-window-bar") or
            r[3].startswith("/report")]
    expect(not hits, "the bar went through the proxy: %r" % hits)
    expect(any(path.startswith("/one-window-bar")
               for path, _ in run.server.requests),
           "the bar request did not reach the server")
    expect_no_bar_target(client, profile, run.base + "one-window-bar")
    window = presence_round_trip(client, x11, engine.pid)
    expect(ONE_WINDOW_APP_ID in wm_class(window),
           "the member window has WM_CLASS %r" % wm_class(window))
    expect(desktop_file(window) == ONE_WINDOW_APP_ID,
           "the member window names the desktop entry %r" %
           desktop_file(window))
    cursor = expect_bar_click(run, engine, client, x11, cursor)
    expect_closes_kept(run, engine, client, x11, cursor)
    client.call("navigate", {"url": run.input_url})
    wait_page(client, "document.readyState === 'complete' && location.href "
              "=== %s" % json.dumps(run.input_url))
    expect_one_window(client, {"enabled": False})
    wait_metrics(client, lambda m: m["innerHeight"] == base["innerHeight"] and
                 m["innerWidth"] == base["innerWidth"], "one window off")
    window = presence_round_trip(client, x11, engine.pid)
    expect(ONE_WINDOW_APP_ID not in wm_class(window),
           "the window keeps the app id off one-window mode: %r" %
           wm_class(window))
    expect(desktop_file(window) != ONE_WINDOW_APP_ID,
           "the window keeps the desktop entry of the group off one-window "
           "mode: %r" % desktop_file(window))
    print("NOTE one_window_bar: docks, page values, isolation, app id, bar "
          "click and close paths checked on the private X11 display with %s"
          % url)


def one_window_gui(run, client, profile, proxy):
    """The docks, the page values and the isolation of the bar on a macOS or
    Windows engine with real windows (D1, D9, D10). The engine starts with a
    window smaller than the claimed screen: the renderer keeps a window inside
    the claimed available screen, so a full-height window would read another
    place once the bar takes its height."""
    base = settled_metrics(run, client)
    bounds = client.call("getWindowBounds")["bounds"]
    expect_bar_docks(run, client, base, bounds)
    url = expect_dock_move(run, client, base)
    hits = [r for r in proxy.requests if r[3].startswith("/one-window-bar")]
    expect(not hits, "the bar went through the proxy: %r" % hits)
    expect_no_bar_target(client, profile, run.base + "one-window-bar")
    expect_one_window(client, {"enabled": False})
    wait_metrics(client, lambda m: m["innerHeight"] == base["innerHeight"] and
                 m["innerWidth"] == base["innerWidth"], "one window off")
    print("NOTE one_window_bar: docks, page values and isolation checked in "
          "the GUI session with %s" % url)


def expect_one_window_frame(run):
    """D7 on its own engine, since the frame changes the outer size that the
    dock checks compare: a GTK theme profile with the title bar of the
    desktop gets Chrome's frame in one-window mode and its own frame after,
    and its theme prefs stay as they were."""
    profile = os.path.join(run.work, "one-window-theme")
    write_theme_prefs(profile)
    engine, client = start_engine(run, "one-window-theme",
                                  extra=[run.input_url], headful=True)
    x11 = X11()
    try:
        window = engine_window(x11, engine.pid)
        expect(wm_decorated(window), "the GTK theme profile with the system "
               "title bar has no frame of the window manager")
        expect_one_window(client, one_window_params(bar_page(run, "theme"),
                                                    "bottom"))
        window = presence_round_trip(client, x11, engine.pid)
        wait_decorated(window, False, "the one-window frame")
        expect_one_window(client, {"enabled": False})
        window = presence_round_trip(client, x11, engine.pid)
        wait_decorated(window, True, "the profile frame after one-window mode")
    finally:
        stop_extra(engine, client)
        x11.close()
    expect_theme_prefs_kept(profile)


def check_one_window_bar(run):
    """One-window-in-engine spec 3.3 on the engine. Every platform: the
    setOneWindow refusals and answers. Linux X11 headful on the private Xvfb
    (it starts its own headful engine, so it gates in a headless run): the
    bar view on each dock side (D1), the page values (D9), no CDP target and
    no proxy for the bar (D10), the app id (D4), the classic frame of a GTK
    theme profile with no pref write (D7), the barInput and showMain events,
    and the close paths that keep the engine (D6)."""
    windowed = not (MAC or WIN)
    # A run in the GUI session of a macOS or Windows host: the parts that need
    # no X11 tool.
    gui = (MAC or WIN) and run.headful
    if windowed and not (shutil.which("xte") and shutil.which("xprop")):
        raise CheckFailed("the check needs xte (xautomation) and xprop on PATH")
    profile = os.path.join(run.work, "one-window")
    proxy = FakeProxy("one-window", {})
    extra = [run.input_url, "--remote-debugging-port=0",
             "--proxy-server=http://127.0.0.1:%d" % proxy.port,
             "--proxy-bypass-list=<-loopback>"]
    # A window inside the claimed available screen: the renderer keeps the
    # page window inside it, so a larger window reads clamped values.
    extra.append("--window-size=1000,600")
    engine, client = start_engine(run, "one-window", extra=extra,
                                  headful=windowed or gui)
    x11 = X11() if windowed else None
    try:
        wait_tab(client, default_tab(client)["id"], run.input_url)
        expect_one_window_refusals(client, bar_page(run, "bottom"))
        expect_show_state(client, windowed)
        expect_one_window(client, {"enabled": False})
        if windowed:
            one_window_windowed(run, engine, client, x11, profile, proxy)
        elif gui:
            one_window_gui(run, client, profile, proxy)
        else:
            url = bar_page(run, "bottom")
            expect_one_window(client, one_window_params(url, "bottom"))
            expect_no_bar_target(client, profile, url)
            expect_one_window(client, {"enabled": False})
            print("NOTE one_window_bar: only the method answers and the "
                  "target list run on a headless engine here")
    finally:
        stop_extra(engine, client)
        proxy.close()
        if x11:
            x11.close()
    if windowed:
        expect_one_window_frame(run)


def start_form_fill_engine(run, form_fill, extra=(), settle=0):
    """An engine on the profile of the form_fill check. None sends a launch
    with no formFill field. The launch waits `settle` seconds, so restored
    tabs load first."""
    engine, path, log = spawn_engine(run, "form-fill", run.config,
                                     run.headful, list(extra))
    try:
        time.sleep(settle)
        client = EngineClient(path)
        params = launch_params(run)
        if form_fill is not None:
            params["formFill"] = form_fill
        client.call("launch", params)
    except BaseException:
        stop_engine(engine)
        print_engine_log(log)
        raise
    return engine, client


def save_login(client, origin):
    client.call("navigate", {"url": PASSWORD_MANAGER_URL})
    wait_page(client, "document.readyState === 'complete'")
    login = {"url": origin, "username": SAVED_USER, "password": SAVED_PASS,
             "note": "", "useAccountStore": False}
    answer = page_value(client, ADD_LOGIN % json.dumps(login))
    expect(answer == "saved", "the password manager refused the login: %r" %
           answer)


def load_login(client, server):
    client.call("navigate", {"url": server.login_url})
    wait_page(client, "document.readyState === 'complete'")


def wait_fill(client, label, timeout=10):
    """Waits until both fields match :autofill. A page reads no filled value
    before the first input of a person, so the values come after a click."""
    deadline = time.time() + timeout
    while True:
        state = page_value(client, FILL_STATE)
        if state["userAutofill"] and state["passAutofill"]:
            return
        expect(time.time() < deadline, "%s: the saved login did not fill in "
               "%d s: %r" % (label, timeout,
                             {**state, "pass": len(state["pass"])}))
        time.sleep(0.2)


def click_named(client, name):
    point = centre(find(client.call("snapshot"), name))
    client.call("dispatchGesture",
                pointer_gesture("click", human_path((30, 30), point)))


def expect_filled(client, label):
    """The saved login fills the form at load, and a click shows its values
    to the page."""
    wait_fill(client, label)
    click_named(client, "Password field")
    time.sleep(0.5)
    state = page_value(client, FILL_STATE)
    expect(state["user"] == SAVED_USER and state["pass"] == SAVED_PASS,
           "%s: the form reads %r after a click" %
           (label, {**state, "pass": len(state["pass"])}))


def type_into(client, name, text):
    click_named(client, name)
    client.call("dispatchGesture",
                keys_gesture([(key, 30, 40) for key in text]), timeout=60)


def sign_in(client, server, user, password):
    """Types a login that the profile has not saved, and submits it."""
    load_login(client, server)
    type_into(client, "User field", user)
    type_into(client, "Password field", password)
    click_named(client, "Sign in")
    wait_page(client, "document.title === 'signed in'")


def save_bubble_opens(x11, pid, wait_s):
    """True when browser UI covers the page of the engine window within
    wait_s. The page after a sign-in is white, and the save bubble opens
    over it."""
    window = sorted(x11.client_windows(pid))[0]
    deadline = time.time() + wait_s
    while time.time() < deadline:
        if covered_pixels(window) >= BUBBLE_PIXELS:
            return True
        time.sleep(0.5)
    return False


def form_fill_stage(run, server, form_fill, body):
    """Runs body(client, x11, pid) on an engine of the form_fill profile.
    x11 is None where the run has no X11 windows."""
    engine, client = start_form_fill_engine(run, form_fill)
    x11 = Desktop() if run.headful and not run.wayland and not MAC else None
    try:
        load_login(client, server)
        body(client, x11, engine.pid)
    finally:
        if x11:
            x11.close()
        stop_extra(engine, client)


def form_fill_restore(run, server, switch):
    """The first start after a change from on to off. The engine restores
    the login tab before the launch message, and FORM_FILL_OFF_SWITCH keeps
    it empty."""
    engine, client = start_form_fill_engine(run, True, SESSION_RESTORE)
    try:
        load_login(client, server)
        expect_filled(client, "formFill true before the restore")
        expect(client.call("close") == {"ok": True}, "close did not answer ok")
        try:
            engine.wait(timeout=20)
        except subprocess.TimeoutExpired:
            raise CheckFailed("the engine still runs 20 s after close")
    finally:
        stop_extra(engine, client)
    engine, client = start_form_fill_engine(
        run, False, SESSION_RESTORE + switch, settle=4)
    try:
        restored = [tab for tab in client.call("listTabs")["tabs"]
                    if tab["url"] == server.login_url]
        expect(restored, "the second start restored no login tab")
        state = tab_value(client, restored[0]["id"], FILL_STATE)
        expect(state == NO_FILL, "the restored tab reads %r" %
               {**state, "pass": len(state["pass"])})
    finally:
        stop_extra(engine, client)


def check_form_fill(run):
    """Frameless-windows spec 3.3, the formFill engine row. One profile
    runs three engines: a launch with no formFill saves a login and fills
    it, a launch with formFill false fills nothing, and a launch with
    formFill true fills again. A windowed X11 run also reads the pixels of
    the engine window after a sign-in: the save bubble covers the page with
    the fill on, and nothing covers it with the fill off."""
    server = LoginServer()
    observed = []

    def stock(client, x11, pid):
        if x11:
            sign_in(client, server, "new-user", "new-pass-1")
            expect(save_bubble_opens(x11, pid, 10),
                   "formFill absent: no save bubble opened after a sign-in")
            observed.append("the save bubble")
        save_login(client, server.origin)
        load_login(client, server)
        expect_filled(client, "formFill absent")

    def off(client, x11, pid):
        time.sleep(3)
        for name in (None, "User field", "Password field"):
            if name:
                click_named(client, name)
                time.sleep(1.5)
            state = page_value(client, FILL_STATE)
            expect(state == NO_FILL, "formFill false: the form reads %r "
                   "after %s" % ({**state, "pass": len(state["pass"])},
                                 "a click in the " + name if name else
                                 "the load"))
        if x11:
            sign_in(client, server, "third-user", "third-pass-1")
            expect(not save_bubble_opens(x11, pid, 6),
                   "formFill false: browser UI covers the page after a "
                   "sign-in")

    def on_again(client, x11, pid):
        expect_filled(client, "formFill true after false")

    try:
        form_fill_stage(run, server, None, stock)
        form_fill_stage(run, server, False, off)
        form_fill_stage(run, server, True, on_again)
        if run.headful:
            form_fill_restore(run, server, [FORM_FILL_OFF_SWITCH])
        else:
            print("NOTE form_fill: a headless engine restores no session, so "
                  "this run skips the restored tab")
    finally:
        server.close()
    if not observed:
        print("NOTE form_fill: this run has no X11 windows, so it did not "
              "observe the save bubble; --headful does")


def check_key_redispatch(run):
    """macOS: a key that a page leaves unhandled in a window that is not key
    stays in that page. AppKit gives a redispatched key to the key window,
    which here holds another tab of the same engine."""
    if not run.headful:
        raise CheckSkipped("needs --headful: a key window")
    engine, client = start_tab_engine(run, "redispatch")
    x11 = Desktop()
    try:
        key_tab = default_tab(client)["id"]
        focus_window(x11, engine.pid, client)
        other = client.call("newTab", {"url": run.input_url})["tab"]["id"]
        wait_tab(client, other, run.input_url)
        expect(tab_value(client, key_tab, "document.hasFocus()") is True,
               "the first window lost the key status to the new window")
        for tab in (key_tab, other):
            tab_value(client, tab, "document.activeElement.blur(); "
                      "window.__log = []; 0")
        tab_call(client, other, "dispatchGesture",
                 keys_gesture([("q", 40, 0), ("w", 40, 40)]))
        time.sleep(0.5)
        driven = [e["key"] for e in tab_value(client, other, "window.__log")
                  if e["type"] == "keydown" and e["trusted"]]
        expect(driven == ["q", "w"], "the driven page recorded %r" % driven)
        leaked = [(e["type"], e.get("key"))
                  for e in tab_value(client, key_tab, "window.__log")
                  if e["type"] in ("keydown", "keyup")]
        expect(not leaked, "the key window's page got %r" % leaked)
    finally:
        x11.close()
        stop_extra(engine, client)


# A click on the probe's target takes a pointer lock.
LOCK_ON_CLICK = """document.getElementById('target').addEventListener(
    'click', () => document.body.requestPointerLock()); 0"""


def check_pointer_lock_release(run):
    """macOS: a pointer lock that a page takes after an agent click ends when
    its window stops being key, also while the page focus hold keeps the page
    focused, so the person's cursor never stays locked."""
    if not run.headful:
        raise CheckSkipped("needs --headful: a key window")
    engine, client = start_held_engine(run, "lock", FOCUS_HOLD_MS)
    x11 = Desktop()
    window = None
    try:
        focus_window(x11, engine.pid, client)
        page_value(client, LOCK_ON_CLICK)
        target = find(client.call("snapshot"), "Click target")
        client.call("click", {"ref": target["ref"], "humanInput": False})
        wait_page(client, "!!document.pointerLockElement", timeout=3)
        window = x11.open_focused_window()
        expect(x11.active_window() == window,
               "the test window did not take the OS focus")
        wait_page(client, "!document.pointerLockElement", timeout=3)
        expect(page_value(client, "document.hasFocus()") is True,
               "the page lost its focus during the hold")
    finally:
        if window is not None:
            x11.close_window(window)
        x11.close()
        stop_extra(engine, client)


def check_two_engines(run):
    path = endpoint_path(run.work, "second.sock")
    engine = launch_engine(run.binary, os.path.join(run.work, "second"), path,
                           run.config, run.headful)
    other = None
    try:
        wait_for_socket(path, engine)
        other = EngineClient(path)
        other.call("launch", {"deviceConfig": run.config, "proxy": None,
                              "userDataDir": run.work})
        clients = [run.client, other]
        points = [centre(find(load_input(c, run.input_url), "Click target"))
                  for c in clients]
        sent = [c.send("dispatchGesture",
                       pointer_gesture("click", human_path(start, point)))
                for c, start, point in zip(clients, ((30, 30), (600, 40)),
                                           points)]
        for client, request in zip(clients, sent):
            client.wait(request)
        time.sleep(0.3)
        for client, point in zip(clients, points):
            expect_trail(page_value(client, "window.__log"), point, "target")
    finally:
        if other:
            other.close()
        stop_engine(engine)


# Tab checks (spec 2.13) ------------------------------------------------------

# A tab id that no tab of a run takes.
UNKNOWN_TAB = "tab-2147483000"
# The methods of ENGINE_METHODS that take no tab param.
PROFILE_METHODS = {"launch", "close", "readFingerprint", "getCookies",
                   "setCookies", "clearCookies", "listTabs", "newTab",
                   "startInputCapture", "readInputEvents", "stopInputCapture",
                   "getWindowBounds", "setWindowBounds", "setDesktopPresence",
                   "activateWindow", "setOneWindow", "setProfileBarKeys",
                   "readProfileBarKeys", "loadExtensions",
                   "setExtensionPolicy", "setProxyRoutes",
                   "readTabProxyRequests"}
# The extension methods refuse on the switch before they read a tab;
# verify-extension-automation.sh checks them (extension-automation spec 2.2).
EXTENSION_METHODS = {"setExtensionAutomation", "listExtensions",
                     "runExtensionAction", "openExtensionPage",
                     "openExtensionSidePanel", "evaluateExtensionBackground",
                     "readExtensionPrompts", "answerExtensionPrompt",
                     "setExtensionSiteAccess", "runExtensionCommand",
                     "listExtensionMenuItems", "runExtensionMenuItem",
                     "unloadExtensions"}
# The params that a tab-scoped method checks before it reads its tab.
TAB_CALL_PARAMS = {
    "navigate": {"url": "about:blank"},
    "evaluate": {"script": "1"},
    "armFileChooser": {"paths": [SYSTEM_FILE]},
    "fileChooserOutcome": {"waitMs": 0},
    "setTabProxy": {"rule": None},
    "dropFiles": {"ref": "f0n0", "paths": [SYSTEM_FILE],
                  "path": [{"x": 0, "y": 0, "offsetMs": 0}]},
    "setDownloadPolicy": {"policy": "memory"},
    "startDownload": {"url": "about:blank"},
    "readDownloadBody": {"downloadId": "dl-0"},
    "waitForDownload": {"waitMs": 0},
    "cancelDownload": {"downloadId": "dl-0"},
}


def engine_methods():
    with open(CONTRACT) as handle:
        source = handle.read()
    block = re.search(r"ENGINE_METHODS[^=]*=\s*\[(.*?)\]", source, re.S).group(1)
    return re.findall(r'"(\w+)"', block)


def tab_call(client, tab, method, params=None):
    return client.call(method, dict(params or {}, tab=tab))


def tab_value(client, tab, script):
    return tab_call(client, tab, "evaluate",
                    {"script": script, "world": "main"})["json"]


def wait_tab(client, tab, url, timeout=10):
    """Waits until the tab shows url, loaded."""
    script = "document.readyState === 'complete' && location.href === %s" % (
        json.dumps(url))
    deadline = time.time() + timeout
    while time.time() < deadline:
        if tab_value(client, tab, script):
            return
        time.sleep(0.1)
    raise CheckFailed("%s did not load %s" % (tab, url))


def default_tab(client):
    tabs = [t for t in client.call("listTabs")["tabs"] if t["default"]]
    expect(len(tabs) == 1, "listTabs gives %d default tabs" % len(tabs))
    return tabs[0]


def start_tab_engine(run, name, headful=None):
    """An engine with an agent session on the input probe."""
    engine, path, log = spawn_engine(
        run, name, run.config, run.headful if headful is None else headful,
        [run.input_url])
    client = None
    try:
        client = EngineClient(path)
        client.call("launch", {"deviceConfig": run.config, "proxy": None,
                               "userDataDir": run.work})
        wait_tab(client, default_tab(client)["id"], run.input_url)
    except BaseException:
        stop_extra(engine, client)
        print_engine_log(log)
        raise
    return engine, client


def check_tab_lifecycle(run):
    engine, client = start_tab_engine(run, "tabs")
    try:
        tabs = client.call("listTabs")["tabs"]
        expect(len(tabs) == 1 and tabs[0]["active"] and tabs[0]["default"] and
               re.match(r"tab-\d+$", tabs[0]["id"]) and
               tabs[0]["url"] == run.input_url and
               tabs[0]["title"] == "input probe",
               "the launch tab reads %r" % tabs)
        first = tabs[0]
        # New headless has no OS focus to take.
        x11 = Desktop() if run.headful else None
        focused = x11.active_window() if x11 else None
        windowed = client.call("newTab", {"url": run.input_url})["tab"]
        if x11:
            time.sleep(0.5)
            expect(x11.active_window() == focused,
                   "the new window took the OS focus from 0x%x" %
                   (focused or 0))
            x11.close()
        expect(windowed["active"] and windowed["default"] and
               windowed["windowId"] != first["windowId"] and
               windowed["id"] != first["id"],
               "newTab in a window gave %r" % windowed)
        background = client.call("newTab", {"window": False})["tab"]
        expect(not background["active"] and not background["default"] and
               background["windowId"] == windowed["windowId"],
               "newTab in the background gave %r" % background)
        listed = {t["id"]: t for t in client.call("listTabs")["tabs"]}
        expect(set(listed) == {first["id"], windowed["id"], background["id"]},
               "listTabs gives %r" % sorted(listed))
        expect([t["id"] for t in listed.values() if t["default"]] ==
               [windowed["id"]], "the default tab is not the new window's")
        expect(listed[first["id"]]["active"] and
               listed[windowed["id"]]["active"] and
               not listed[background["id"]]["active"],
               "listTabs gives the active flags %r" %
               {k: t["active"] for k, t in listed.items()})
        expect(listed[first["id"]]["windowId"] == first["windowId"],
               "the launch tab moved to %r" % listed[first["id"]])
        wait_tab(client, windowed["id"], run.input_url)
        for method in engine_methods():
            if method in PROFILE_METHODS or method in EXTENSION_METHODS:
                continue
            params = dict(TAB_CALL_PARAMS.get(method) or
                          INPUT_PARAMS.get(method) or
                          MISSING_PARAMS.get(method, (None, {}))[1])
            expect_error("no_such_tab", tab_call, client, UNKNOWN_TAB, method,
                         params)
        expect(client.call("closeTab", {"tab": background["id"]}) ==
               {"ok": True}, "closeTab did not answer ok")
        expect(client.call("closeTab", {"tab": windowed["id"]}) ==
               {"ok": True}, "closeTab of a window's last tab did not "
               "answer ok")
        tabs = client.call("listTabs")["tabs"]
        expect([t["id"] for t in tabs] == [first["id"]] and
               tabs[0]["default"] and tabs[0]["active"],
               "after closeTab listTabs gives %r" % tabs)
        expect_error("last_tab", client.call, "closeTab", {"tab": first["id"]})
        expect_error("no_such_tab", client.call, "closeTab",
                     {"tab": windowed["id"]})
        expect(page_value(client, "location.href") == run.input_url,
               "a call with no tab no longer reaches the launch tab")
    finally:
        stop_extra(engine, client)


# The TabInfo fields that a pin or a move changes.
PLACE_FIELDS = ("windowId", "index", "pinned", "active")


def placed(client, answer):
    """The listTabs entry of the tab of a pinTab or moveTab answer. It holds
    the same place as the answer."""
    tab = answer["tab"]
    listed = {t["id"]: t for t in client.call("listTabs")["tabs"]}
    expect(tab["id"] in listed, "%s left listTabs" % tab["id"])
    entry = listed[tab["id"]]
    expect({k: entry.get(k) for k in PLACE_FIELDS} ==
           {k: tab.get(k) for k in PLACE_FIELDS},
           "the answer %r and listTabs %r disagree" % (tab, entry))
    return entry


def window_order(client, window_id):
    return [(t["id"], t["pinned"]) for t in sorted(
        (t for t in client.call("listTabs")["tabs"]
         if t["windowId"] == window_id), key=lambda t: t["index"])]


def check_tab_pin_move(run):
    """Engine check E1 of the tab pin and move spec: a pin, an unpin, a move
    inside a window, a move to another window and a move to a new window.
    Each answer agrees with the next listTabs."""
    engine, client = start_tab_engine(run, "pin-move")
    try:
        first = default_tab(client)
        home = first["windowId"]
        a = first["id"]
        b, c = [client.call("newTab", {"window": False})["tab"]["id"]
                for _ in range(2)]
        expect(window_order(client, home) ==
               [(a, False), (b, False), (c, False)],
               "the new tabs read %r" % window_order(client, home))
        pin = placed(client, tab_call(client, c, "pinTab", {"pinned": True}))
        expect(pin["pinned"] and pin["index"] == 0 and not pin["active"],
               "pinTab gave %r" % pin)
        again = placed(client, tab_call(client, c, "pinTab", {"pinned": True}))
        expect(again["index"] == 0, "a second pin moved the tab: %r" % again)
        placed(client, tab_call(client, b, "pinTab", {"pinned": True}))
        unpin = placed(client, tab_call(client, c, "pinTab",
                                        {"pinned": False}))
        expect(not unpin["pinned"] and unpin["index"] == 1,
               "unpinTab gave %r" % unpin)
        expect(window_order(client, home) ==
               [(b, True), (c, False), (a, False)],
               "after the pins the window reads %r" %
               window_order(client, home))
        # An unpinned tab clamps to the first place after the pinned tabs.
        clamped = placed(client, tab_call(client, a, "moveTab", {"index": 0}))
        expect(clamped["index"] == 1, "index 0 gave %r" % clamped)
        end = placed(client, tab_call(client, a, "moveTab", {"index": 99}))
        expect(end["index"] == 2 and end["active"],
               "index 99 gave %r" % end)
        expect_error("invalid_argument", tab_call, client, a, "moveTab")
        expect_error("invalid_argument", tab_call, client, a, "moveTab",
                     {"index": -1})
        expect_error("no_such_window", tab_call, client, a, "moveTab",
                     {"window": "window-2147483000"})
        other = client.call("newTab", {"url": run.input_url})["tab"]
        wait_tab(client, other["id"], run.input_url)
        # A held button or key keeps the tab in its window (spec D9).
        tab_call(client, a, "dispatchGesture",
                 pointer_gesture("down", at((40, 40))))
        expect_error("button_held", tab_call, client, a, "moveTab",
                     {"window": other["windowId"]})
        tab_call(client, a, "dispatchGesture",
                 pointer_gesture("up", at((40, 40))))
        tab_call(client, a, "dispatchGesture", stroke("Shift", "down"))
        expect_error("key_held", tab_call, client, a, "moveTab",
                     {"window": "new"})
        tab_call(client, a, "dispatchGesture", stroke("Shift", "up"))
        url = tab_value(client, b, "location.href")
        moved = placed(client, tab_call(client, b, "moveTab",
                                        {"window": other["windowId"]}))
        expect(moved["windowId"] == other["windowId"] and moved["pinned"] and
               moved["index"] == 0 and not moved["active"],
               "the move to another window gave %r" % moved)
        expect(tab_value(client, b, "location.href") == url,
               "the moved tab lost its page")
        expect(window_order(client, other["windowId"]) ==
               [(b, True), (other["id"], False)],
               "the other window reads %r" %
               window_order(client, other["windowId"]))
        listed = {t["id"]: t for t in client.call("listTabs")["tabs"]}
        expect(listed[other["id"]]["active"],
               "the active tab of the other window changed")
        alone = placed(client, tab_call(client, a, "moveTab",
                                        {"window": "new"}))
        expect(alone["windowId"] not in (home, other["windowId"]) and
               alone["active"] and alone["index"] == 0,
               "the move to a new window gave %r" % alone)
        same = placed(client, tab_call(client, a, "moveTab",
                                       {"window": "new", "index": 3}))
        expect(same["windowId"] == alone["windowId"],
               "the only tab of a window moved to %r" % same)
        last = placed(client, tab_call(client, c, "moveTab",
                                       {"window": other["windowId"],
                                        "index": 0}))
        expect(last["windowId"] == other["windowId"] and
               last["index"] == 1 and not last["pinned"],
               "the move of a window's last tab gave %r" % last)
        deadline = time.time() + 5
        while time.time() < deadline and any(
                t["windowId"] == home
                for t in client.call("listTabs")["tabs"]):
            time.sleep(0.1)
        expect(window_order(client, home) == [],
               "the emptied window still lists %r" %
               window_order(client, home))
        expect(tab_value(client, a, "location.href") == run.input_url,
               "the tab in the new window lost its page")
    finally:
        stop_extra(engine, client)


def on_path(event, path, tolerance=2.0):
    return any(near(event, (p["x"], p["y"]), tolerance) for p in path)


def check_two_agents(run):
    """Two tabs in two windows of one profile take a click and typed text at
    the same time, and each page keeps focus during the gestures."""
    engine, client = start_tab_engine(run, "agents")
    try:
        first = default_tab(client)["id"]
        second = client.call("newTab", {"url": run.input_url})["tab"]["id"]
        wait_tab(client, second, run.input_url)
        plan = {first: ((30, 30), "abc"), second: ((600, 40), "xyz")}
        fields, paths = {}, {}
        for tab, (start, _) in plan.items():
            fields[tab] = centre(find(tab_call(client, tab, "snapshot"),
                                      "Type field"))
            paths[tab] = human_path(start, fields[tab], duration_ms=600)
            # A first gesture starts the page focus hold of the tab.
            tab_call(client, tab, "dispatchGesture", pointer_gesture(
                "move", [{"x": start[0], "y": start[1], "offsetMs": 0}]))
        time.sleep(0.3)
        for tab in plan:
            tab_value(client, tab, "window.__log = []; "
                      "window.__unfocused = 0; 0")
        sent = [client.send("dispatchGesture", dict(
            pointer_gesture("click", paths[tab]), tab=tab)) for tab in plan]
        for request in sent:
            client.wait(request)
        sent = [client.send("dispatchGesture", dict(keys_gesture(
            [(key, 60, 0 if i == 0 else 80) for i, key in enumerate(text)]),
            tab=tab)) for tab, (_, text) in plan.items()]
        for request in sent:
            client.wait(request)
        time.sleep(0.3)
        for tab, (start, text) in plan.items():
            log = tab_value(client, tab, "window.__log")
            expect_trail(log, fields[tab], "field")
            # Headful, the resting OS cursor can add a move of its own, a
            # known limit in engine/channel.md. A move of the other tab's
            # path is the interference this check looks for.
            other = [p for t, p in paths.items() if t != tab][0]
            stray = [(e["x"], e["y"]) for e in log
                     if e["type"] == "mousemove" and on_path(e, other) and
                     not on_path(e, paths[tab])]
            expect(not stray, "%s recorded moves of the other tab: %r" %
                   (tab, stray[:5]))
            keys = [e["key"] for e in log if e["type"] == "keydown"]
            expect(keys == list(text) and
                   all(e["trusted"] for e in log if e["type"] == "keydown"),
                   "%s recorded the keys %r, want %r" % (tab, keys, text))
            value = tab_value(client, tab,
                              "document.getElementById('field').value")
            expect(value == text, "%s holds %r, want %r" % (tab, value, text))
            unfocused = tab_value(client, tab, "window.__unfocused")
            expect(unfocused == 0 and
                   tab_value(client, tab, "document.hasFocus()") is True,
                   "%s lost page focus during the gestures (%d samples)" %
                   (tab, unfocused))
    finally:
        stop_extra(engine, client)


def check_background_tab(run):
    """A gesture on a background tab activates it in its tab strip first."""
    engine, client = start_tab_engine(run, "background")
    try:
        first = default_tab(client)["id"]
        tab = client.call("newTab", {"url": run.input_url,
                                     "window": False})["tab"]["id"]
        wait_tab(client, tab, run.input_url)
        state = tab_value(client, tab, "document.visibilityState")
        expect(state == "hidden", "the background tab reads %s" % state)
        point = centre(find(tab_call(client, tab, "snapshot"), "Click target"))
        tab_value(client, tab, "window.__log = []; 0")
        tab_call(client, tab, "dispatchGesture",
                 pointer_gesture("click", human_path((30, 30), point)))
        time.sleep(0.3)
        state = tab_value(client, tab, "document.visibilityState")
        expect(state == "visible", "the driven tab reads %s" % state)
        expect_trail(tab_value(client, tab, "window.__log"), point, "target")
        listed = {t["id"]: t for t in client.call("listTabs")["tabs"]}
        expect(listed[tab]["active"] and listed[tab]["default"] and
               not listed[first]["active"],
               "after the gesture listTabs gives %r" % listed)
        state = tab_value(client, first, "document.visibilityState")
        expect(state == "hidden", "the tab it replaced reads %s" % state)
    finally:
        stop_extra(engine, client)


def switch_tab_by_hand(x11, pid):
    """Presses Ctrl+Tab on the engine window through XTest, as a person who
    moves to the next tab of the window."""
    activate_window(x11, pid)
    subprocess.run(["xte", "keydown Control_L", "key Tab", "keyup Control_L"],
                   check=True)


def drop_offsets(client, tab):
    log = tab_value(client, tab, "window.__log")
    drags = [e for e in log if e["type"] in ("dragenter", "dragover", "drop")]
    drops = [e for e in drags if e["type"] == "drop"]
    return ({(round(e["sx"] - e["x"], 1), round(e["sy"] - e["y"], 1))
             for e in drags}, drops)


# The page's own switch of the macOS lane check: a trusted k opens a tab.
OPEN_TAB_ON_K = """document.getElementById('field').addEventListener(
    'keydown', e => { if (e.key === 'k') window.open('about:blank'); }); 0"""


def check_one_window_lane(run):
    """The tabs of a window share one input lane, and no hidden page gets
    input. It runs headful on the private display in both modes, since the
    tab switch by hand is a key press on the engine window. macOS runs it
    headless, where no OS key reaches the window: there a trusted key makes
    the page open a foreground tab, which ends the replayed tab's turn as
    the active tab of its window in the same way."""
    if not MAC and not shutil.which("xte"):
        raise CheckFailed("the check needs xte (xautomation) on PATH")
    engine, client = start_tab_engine(run, "lane", headful=not MAC)
    x11 = None if MAC else X11()
    try:
        first = default_tab(client)["id"]
        second = client.call("newTab", {"url": run.input_url,
                                        "window": False})["tab"]["id"]
        wait_tab(client, second, run.input_url)
        snapshot = tab_call(client, first, "snapshot")
        target, field = (centre(find(snapshot, name))
                         for name in ("Click target", "Type field"))
        # A second tab of the window waits for the lane.
        tab_value(client, first, "window.__log = []; 0")
        slow = client.send("dispatchGesture", dict(pointer_gesture(
            "click", human_path((30, 30), target, duration_ms=900)),
            tab=first))
        time.sleep(0.2)
        expect_error("gesture_in_progress", tab_call, client, second,
                     "dispatchGesture",
                     pointer_gesture("click", human_path((30, 30), target)))
        client.wait(slow)
        time.sleep(0.3)
        expect_trail(tab_value(client, first, "window.__log"), target,
                     "target")
        listed = {t["id"]: t for t in client.call("listTabs")["tabs"]}
        expect(listed[first]["active"] and not listed[second]["active"],
               "the refused gesture changed the active tab: %r" % listed)
        expect(tab_value(client, second, "document.visibilityState") ==
               "hidden", "the refused tab turned visible")
        # A tab switch by hand stops the replay of the hidden tab.
        tab_call(client, first, "click",
                 {"ref": find(snapshot, "Type field")["ref"],
                  "humanInput": False})
        time.sleep(0.2)
        tab_value(client, first, "window.__log = []; 0")
        text = "thequickbrownfoxjumpsoverthelazydog"
        if MAC:
            tab_value(client, first, OPEN_TAB_ON_K)
        keys = client.send("dispatchGesture", dict(keys_gesture(
            [(key, 40, 0 if i == 0 else 80) for i, key in enumerate(text)]),
            tab=first))
        if not MAC:
            time.sleep(0.8)
            switch_tab_by_hand(x11, engine.pid)
        expect_error("tab_hidden", client.wait, keys)
        log = tab_value(client, first, "window.__log")
        hidden = [i for i, e in enumerate(log)
                  if e["type"] == "visibilitychange" and e["state"] == "hidden"]
        expect(hidden, "the page saw no switch: %r" %
               [e["type"] for e in log][-8:])
        late = [e["type"] for e in log[hidden[0]:]
                if e["type"] not in ("visibilitychange", "blur", "focus")]
        expect(not late, "the hidden page got %r after the switch" % late)
        typed = [e["key"] for e in log if e["type"] == "keydown" and
                 e["key"] != "Control"]
        expect(typed and len(typed) < len(text),
               "the replay typed %d of %d keys before the switch" %
               (len(typed), len(text)))
        listed = {t["id"]: t for t in client.call("listTabs")["tabs"]}
        if MAC:
            expect(not listed[first]["active"],
                   "the opened tab left %r" % listed)
        else:
            expect(listed[second]["active"], "Ctrl+Tab left %r" % listed)
        # A read does not activate a tab, and a hidden tab gives no picture.
        expect_error("tab_hidden", tab_call, client, first, "screenshot")
        # Two drops in two windows each keep their own drag state.
        third = client.call("newTab", {"url": run.input_url})["tab"]["id"]
        wait_tab(client, third, run.input_url)
        files = make_files(os.path.join(run.work, "drops"),
                           (("photo.txt", 5),))
        sent = []
        for tab in (second, third):
            zone = find(tab_call(client, tab, "snapshot"), "Accept zone")
            tab_value(client, tab, "window.__log = []; 0")
            sent.append(client.send("dropFiles", {
                "tab": tab, "ref": zone["ref"], "paths": files,
                "path": human_path((0, centre(zone)[1]), centre(zone),
                                   duration_ms=600)}))
        for request in sent:
            client.wait(request)
        time.sleep(0.3)
        for tab in (second, third):
            offsets, drops = drop_offsets(client, tab)
            expect(len(drops) == 1 and drops[0]["files"] == [["photo.txt", 5]],
                   "%s got the drops %r" % (tab, drops))
            expect(len(offsets) == 1, "%s reads screenX - clientX %r" %
                   (tab, offsets))
    finally:
        if x11:
            x11.close()
        stop_extra(engine, client)


def check_per_tab_state(run):
    """Refs, the armed file selection and the console belong to one tab. It
    runs headless, whose normal file dialog cancels at once."""
    engine, client = start_tab_engine(run, "pertab", headful=False)
    try:
        first = default_tab(client)["id"]
        tab_call(client, first, "navigate", {"url": run.file_url})
        wait_tab(client, first, run.file_url)
        second = client.call("newTab", {"url": run.file_url})["tab"]["id"]
        wait_tab(client, second, run.file_url)
        snapshots = {t: tab_call(client, t, "snapshot")
                     for t in (first, second)}
        ref = find(snapshots[first], "Add photos")["ref"]
        expect(ref not in {e["ref"] for e in snapshots[second]["elements"]},
               "the ref %s of %s is also a ref of %s" % (ref, first, second))
        expect_error("no_such_ref", tab_call, client, second, "click",
                     {"ref": ref, "humanInput": False})
        paths = make_files(os.path.join(run.work, "upload"),
                           (("photo.jpg", 1234),))
        tab_call(client, first, "armFileChooser", {"paths": paths})
        button = centre(find(snapshots[second], "Add photos"))
        tab_call(client, second, "dispatchGesture",
                 pointer_gesture("click", human_path((30, 30), button)))
        events = []
        for _ in range(30):
            events = [e for e in tab_value(client, second, "window.__events")
                      if e["target"] == "hidden"]
            if events:
                break
            time.sleep(0.1)
        expect([e["type"] for e in events] == ["cancel"],
               "the chooser of the other tab gave %r, want the dialog's "
               "cancel" % events)
        tab_call(client, first, "dispatchGesture",
                 pointer_gesture("click", human_path((30, 30), button)))
        outcome = tab_call(client, first, "fileChooserOutcome",
                           {"waitMs": 5000})
        expect(outcome == {"state": "consumed",
                           "files": [{"name": "photo.jpg", "size": 1234}]},
               "the armed tab's chooser gave %r" % outcome)
        tab_value(client, first, "console.log('tab-a-marker'); 0")
        time.sleep(0.3)

        def texts(tab):
            return [m["text"] for m in
                    tab_call(client, tab, "readConsole")["messages"]]
        expect("tab-a-marker" in texts(first),
               "the marker is missing from its own tab's console")
        expect("tab-a-marker" not in texts(second),
               "the marker of %s shows in %s" % (first, second))
    finally:
        stop_extra(engine, client)


# Start page checks (organisation spec 2.9, 3.3) ------------------------------

# The tab Chrome opens on a launch with no restored session.
EMPTY_TAB_URLS = ("about:blank", "chrome://newtab/")
# The request headers of a URL typed in the address bar.
TYPED_HEADERS = {"sec-fetch-site": "none", "sec-fetch-user": "?1",
                 "sec-fetch-mode": "navigate", "sec-fetch-dest": "document"}


class StartPageServer:
    """An https server for start.test that records the headers of each GET
    by path."""

    def __init__(self, work):
        self.requests = {}
        self.lock = threading.Lock()
        server = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                headers = {k.lower(): v for k, v in self.headers.items()}
                with server.lock:
                    server.requests.setdefault(self.path, []).append(headers)
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.end_headers()
                self.wfile.write(b"<!doctype html><title>start page</title>")

        self.tls = TlsServer(work, "start.test", Handler)

    def url(self, path):
        return self.tls.url(path)

    def first_request(self, path, timeout=10):
        deadline = time.time() + timeout
        while time.time() < deadline:
            with self.lock:
                if self.requests.get(path):
                    return self.requests[path][0]
            time.sleep(0.1)
        raise CheckFailed("start.test got no request for %s" % path)

    def close(self):
        self.tls.close()


def without_fragment(url):
    return url.split("#", 1)[0]


def open_start_pages(client, pages):
    """The steps of openStartPages in app/core/src/startPages.ts, without its
    time limit. Gives the opened tabs and the skipped URLs."""
    tabs = client.call("listTabs")["tabs"]
    shown = {without_fragment(t["url"]) for t in tabs}
    opened, skipped = [], []
    for url in pages:
        if without_fragment(url) in shown:
            skipped.append(url)
            continue
        opened.append(client.call("newTab", {
            "url": url, "window": False, "foreground": not opened})["tab"])
        shown.add(without_fragment(url))
    if len(tabs) == 1 and tabs[0]["url"] in EMPTY_TAB_URLS and opened:
        client.call("closeTab", {"tab": tabs[0]["id"]})
    return opened, skipped


def check_foreground_tab(run):
    """newTab with window false and foreground true adds the active tab of
    the last active window, which becomes the default tab (D10)."""
    engine, client = start_tab_engine(run, "foreground")
    try:
        first = default_tab(client)
        tab = client.call("newTab", {"url": run.input_url, "window": False,
                                     "foreground": True})["tab"]
        expect(tab["active"] and tab["default"] and
               tab["windowId"] == first["windowId"],
               "newTab in the foreground gave %r" % tab)
        listed = {t["id"]: t for t in client.call("listTabs")["tabs"]}
        expect(not listed[first["id"]]["active"] and
               not listed[first["id"]]["default"],
               "the launch tab still reads %r" % listed[first["id"]])
        wait_tab(client, tab["id"], run.input_url)
        expect(page_value(client, "location.href") == run.input_url,
               "a call with no tab does not reach the foreground tab")
        expect_error("invalid_params", client.call, "newTab",
                     {"window": False, "foreground": "yes"})
    finally:
        stop_extra(engine, client)


def check_start_page_headers(run):
    """Start pages opened as the core opens them send the request headers of
    a typed URL, and each page reads no referrer ("Start pages", R3)."""
    server = StartPageServer(run.work)
    engine, client = None, None
    try:
        engine, client = start_engine(run, "start-headers",
                                      extra=server.tls.engine_args())
        # A page of the same site first, so a leaked referrer would show.
        client.call("navigate", {"url": server.url("/origin")})
        paths = ["/start-one", "/start-two?q=1"]
        pages = [server.url(path) for path in paths]
        opened, skipped = open_start_pages(client, pages)
        expect(len(opened) == 2 and not skipped,
               "the start pages opened %r and skipped %r" % (opened, skipped))
        expect(opened[0]["active"] and opened[0]["default"],
               "the first start page is %r" % opened[0])
        for tab, url, path in zip(opened, pages, paths):
            wait_tab(client, tab["id"], url)
            headers = server.first_request(path)
            got = {k: headers.get(k) for k in TYPED_HEADERS}
            expect(got == TYPED_HEADERS,
                   "%s sent %r, want %r" % (path, got, TYPED_HEADERS))
            expect("referer" not in headers,
                   "%s sent Referer %r" % (path, headers.get("referer")))
            # The reading that profile-organisation R3 records.
            print("NOTE start_page_headers %s: %s, no Referer" % (
                path, ", ".join("%s: %s" % item for item in sorted(
                    got.items()))))
            referrer = tab_value(client, tab["id"], "document.referrer")
            expect(referrer == "", "%s reads document.referrer %r" %
                   (path, referrer))
            kind = tab_value(client, tab["id"], "performance.getEntriesBy"
                             "Type('navigation')[0].type")
            expect(kind == "navigate", "%s reads the entry type %r" %
                   (path, kind))
    finally:
        if engine:
            stop_extra(engine, client)
        server.close()


def wait_restored(client, pages, timeout=15):
    deadline = time.time() + timeout
    tabs = []
    while time.time() < deadline:
        tabs = client.call("listTabs")["tabs"]
        if {without_fragment(p) for p in pages} <= {
                without_fragment(t["url"]) for t in tabs}:
            return tabs
        time.sleep(0.2)
    raise CheckFailed("the second launch restored %r, want %r" %
                      ([t["url"] for t in tabs], pages))


def check_start_page_restore(run):
    """A second launch on the same profile folder restores both start pages,
    and the open step then opens no tab ("Start page restore"). Both engines
    take the session switches of engineCommand.ts and run windowed."""
    server = StartPageServer(run.work)
    extra = ["--restore-last-session", "--hide-crash-restore-bubble",
             *server.tls.engine_args()]
    headful = run.headful or not MAC
    pages = [server.url("/restore-one"), server.url("/restore-two")]
    engine, client = None, None
    try:
        engine, client = start_engine(run, "start-restore", extra=extra,
                                      headful=headful)
        launch_tabs = client.call("listTabs")["tabs"]
        opened, skipped = open_start_pages(client, pages)
        expect(len(opened) == 2 and not skipped,
               "the first launch opened %r and skipped %r" % (opened, skipped))
        for tab, url in zip(opened, pages):
            wait_tab(client, tab["id"], url)
        urls = sorted(t["url"] for t in client.call("listTabs")["tabs"])
        if len(launch_tabs) == 1 and launch_tabs[0]["url"] in EMPTY_TAB_URLS:
            expect(urls == sorted(pages),
                   "the empty start tab stayed open: %r" % urls)
        else:
            print("NOTE start_page_restore: the launch tabs were %r, so no "
                  "empty tab closed" % [t["url"] for t in launch_tabs])
        expect(client.call("close") == {"ok": True}, "close did not answer ok")
        try:
            engine.wait(timeout=20)
        except subprocess.TimeoutExpired:
            raise CheckFailed("the first engine still runs 20 s after close")
        client.close()
        engine, client = None, None
        engine, client = start_engine(run, "start-restore", extra=extra,
                                      headful=headful)
        restored = wait_restored(client, pages)
        opened, skipped = open_start_pages(client, pages)
        expect(not opened and skipped == pages,
               "the second launch opened %r and skipped %r" %
               (opened, skipped))
        after = client.call("listTabs")["tabs"]
        expect(len(after) == len(restored),
               "the second launch has %d tabs, %d before the start pages" %
               (len(after), len(restored)))
    finally:
        if engine:
            stop_extra(engine, client)
        server.close()


def check_touch_profile(run):
    phone = device_config(PHONE)
    path = endpoint_path(run.work, "touch.sock")
    engine = launch_engine(run.binary, os.path.join(run.work, "touch"), path,
                           phone, run.headful)
    client = None
    try:
        wait_for_socket(path, engine)
        client = EngineClient(path)
        client.call("launch", {"deviceConfig": phone, "proxy": None,
                               "userDataDir": run.work})
        snapshot = load_input(client, run.input_url)
        target = find(snapshot, "Click target")
        point = centre(target)
        client.call("dispatchGesture", pointer_gesture(
            "click", human_path((40, 40), point), touch=True))
        time.sleep(0.4)
        log = page_value(client, "window.__log")
        downs = [e for e in log if e["type"] == "pointerdown"]
        expect(downs and downs[0]["pointerType"] == "touch" and
               downs[0]["trusted"] and downs[0]["target"] == "target" and
               near(downs[0], point, 2.5),
               "the tap gave %r" % downs)
        expect(not [e for e in log if e["type"] == "mousemove" and
                    e["t"] < downs[0]["t"]], "a finger sent a hover trail")
        expect_error("hover_not_supported_on_touch", client.call, "hover",
                     {"ref": target["ref"], "humanInput": True})
        expect_error("hover_not_supported_on_touch", client.call,
                     "dispatchGesture",
                     pointer_gesture("hover", human_path((40, 40), point),
                                     touch=True))
        expect_error("hover_not_supported_on_touch", client.call, "dropFiles",
                     {"ref": target["ref"], "paths": [SYSTEM_FILE],
                      "path": human_path((0, 0), point)})
    finally:
        if client:
            client.close()
        stop_engine(engine)


# Held input checks (input-gaps spec 2.8 to 2.10, 2.14, A2, A3) --------------

# The events of the held input checks, with the button and modifier state.
HELD_LOG = """window.__held = [];
["mousedown", "mousemove", "mouseup", "click", "keydown", "keyup",
 "beforeinput", "input", "touchstart", "touchmove", "touchend",
 "touchcancel"].forEach(type => window.addEventListener(type, e =>
    window.__held.push({type: e.type, trusted: e.isTrusted, t: e.timeStamp,
      buttons: e.buttons, shift: e.shiftKey, key: e.key, repeat: e.repeat,
      inputType: e.inputType, data: e.data,
      touches: e.touches ? e.touches.length : undefined}), true)); 0"""


def held_log(client):
    time.sleep(0.3)
    return page_value(client, "window.__held")


def at(point):
    return [{"x": point[0], "y": point[1], "offsetMs": 0}]


def stroke(key, kind="press", text=None):
    entry = {"key": key, "dwellMs": 0, "flightMs": 0, "type": kind}
    if text is not None:
        entry["text"] = text
    return {"gesture": {"type": "keys", "keys": {"strokes": [entry]}}}


def held_page(client, url):
    """Loads the input probe with the held log and returns its snapshot."""
    snapshot = load_input(client, url)
    page_value(client, HELD_LOG)
    return snapshot


def check_mouse_down_up(run):
    """A button held across calls: one mousedown, moves with buttons 1, one
    mouseup, and the errors of a second down and of an up with no down."""
    snapshot = held_page(run.client, run.input_url)
    point = centre(find(snapshot, "Click target"))
    run.call("dispatchGesture",
             pointer_gesture("down", human_path((40, 40), point)))
    expect_error("button_held", run.call, "dispatchGesture",
                 pointer_gesture("down", at(point)))
    end = (point[0] + 40, point[1] + 15)
    run.call("dispatchGesture", pointer_gesture("move",
                                                human_path(point, end)))
    run.call("dispatchGesture", pointer_gesture("up", at(end)))
    expect_error("button_not_held", run.call, "dispatchGesture",
                 pointer_gesture("up", at(end)))
    log = held_log(run.client)
    names = [e["type"] for e in log]
    downs = [e for e in log if e["type"] == "mousedown"]
    ups = [e for e in log if e["type"] == "mouseup"]
    expect(len(downs) == 1 and len(ups) == 1 and downs[0]["trusted"] and
           ups[0]["trusted"], "the press reads %r" % names)
    first, last = names.index("mousedown"), names.index("mouseup")
    held = [e for e in log[first:last] if e["type"] == "mousemove"]
    expect(held and all(e["buttons"] == 1 and e["trusted"] for e in held),
           "the moves while held read %r" % [e["buttons"] for e in held])
    before = [e for e in log[:first] if e["type"] == "mousemove"]
    expect(all(e["buttons"] == 0 for e in before),
           "a move before the down carried a button")


def check_key_down_up(run):
    """A key held across calls, and a held Shift on a later click."""
    snapshot = held_page(run.client, run.input_url)
    field = find(snapshot, "Type field")
    point = centre(find(snapshot, "Click target"))
    run.call("click", {"ref": field["ref"], "humanInput": False})
    time.sleep(0.2)
    page_value(run.client, "document.getElementById('field').value = ''; "
               "window.__held = []; 0")
    run.call("dispatchGesture", stroke("a", "down"))
    expect_error("key_held", run.call, "dispatchGesture", stroke("a", "down"))
    time.sleep(0.1)
    run.call("dispatchGesture", stroke("a", "up"))
    expect_error("key_not_held", run.call, "dispatchGesture",
                 stroke("a", "up"))
    log = held_log(run.client)
    keys = [(e["type"], e["key"]) for e in log
            if e["type"] in ("keydown", "keyup")]
    expect(keys == [("keydown", "a"), ("keyup", "a")] and
           all(e["trusted"] for e in log if e["type"].startswith("key")),
           "the held key reads %r" % keys)
    value = run.evaluate("document.getElementById('field').value")["json"]
    expect(value == "a", "the field reads %r, want a" % value)
    page_value(run.client, "window.__held = []; 0")
    run.call("dispatchGesture", stroke("Shift", "down"))
    run.call("dispatchGesture",
             pointer_gesture("click", human_path((40, 40), point)))
    run.call("dispatchGesture", stroke("Shift", "up"))
    log = held_log(run.client)
    clicks = [e for e in log if e["type"] == "click"]
    expect(clicks and clicks[0]["shift"] and clicks[0]["trusted"],
           "the click under a held Shift reads %r" % clicks)
    names = [(e["type"], e.get("key")) for e in log]
    expect(names.index(("keydown", "Shift")) < names.index(("click", None)) <
           names.index(("keyup", "Shift")), "the order reads %r" % names)
    page_value(run.client, "window.__held = []; 0")
    run.call("dispatchGesture",
             pointer_gesture("click", human_path(point, (60, 60))))
    clicks = [e for e in held_log(run.client) if e["type"] == "click"]
    expect(clicks and not clicks[0]["shift"],
           "the click after the Shift up reads %r" % clicks)


def check_insert_text(run):
    """A text that names a key goes in as one IME text with no key event."""
    snapshot = held_page(run.client, run.input_url)
    field = find(snapshot, "Type field")
    run.call("click", {"ref": field["ref"], "humanInput": False})
    time.sleep(0.2)
    page_value(run.client, "document.getElementById('field').value = ''; "
               "window.__held = []; 0")
    run.call("dispatchGesture", stroke("", text="Tab"))
    log = held_log(run.client)
    inputs = [e for e in log if e["type"] == "input"]
    expect(len(inputs) == 1 and inputs[0]["inputType"] == "insertText" and
           inputs[0]["data"] == "Tab" and inputs[0]["trusted"],
           "the text gave %r" % inputs)
    expect(not [e for e in log if e["type"] in ("keydown", "keyup")],
           "the text sent key events: %r" % [e["type"] for e in log])
    value = run.evaluate("document.getElementById('field').value")["json"]
    expect(value == "Tab", "the field reads %r, want Tab" % value)
    expect_error("invalid_params", run.call, "dispatchGesture",
                 stroke("a", text="Tab"))


def check_held_release_on_navigation(run):
    """A navigation of the tab releases a held button, so the next down
    plays and an up with no down fails."""
    snapshot = held_page(run.client, run.input_url)
    point = centre(find(snapshot, "Click target"))
    run.call("dispatchGesture", pointer_gesture("down", at(point)))
    run.call("dispatchGesture", stroke("Shift", "down"))
    held_page(run.client, run.input_url)
    expect_error("button_not_held", run.call, "dispatchGesture",
                 pointer_gesture("up", at(point)))
    expect_error("key_not_held", run.call, "dispatchGesture",
                 stroke("Shift", "up"))
    run.call("dispatchGesture", pointer_gesture("down", at(point)))
    run.call("dispatchGesture", pointer_gesture("up", at(point)))
    names = [e["type"] for e in held_log(run.client)]
    expect(names.count("mousedown") == 1 and names.count("mouseup") == 1,
           "the press after the navigation reads %r" % names)


# Spec A2: a hold this long plays to its end with no engine cap.
LONG_HOLD_MS = 120000


def check_long_hold(run):
    """One drag gesture that holds the button for LONG_HOLD_MS."""
    snapshot = held_page(run.client, run.input_url)
    point = centre(find(snapshot, "Click target"))
    path = [{"x": point[0], "y": point[1], "offsetMs": 0},
            {"x": point[0], "y": point[1], "offsetMs": LONG_HOLD_MS}]
    started = time.time()
    result = run.client.call("dispatchGesture", pointer_gesture("drag", path),
                             timeout=LONG_HOLD_MS / 1000 + 30)
    expect(result == {"ok": True}, "the long hold gave %r" % result)
    log = held_log(run.client)
    downs = [e["t"] for e in log if e["type"] == "mousedown"]
    ups = [e["t"] for e in log if e["type"] == "mouseup"]
    expect(len(downs) == 1 and len(ups) == 1,
           "the long hold reads %r" % [e["type"] for e in log])
    held = ups[0] - downs[0]
    expect(LONG_HOLD_MS <= held < LONG_HOLD_MS + 2000,
           "the button stayed down %.0f ms, want %d" % (held, LONG_HOLD_MS))
    print("NOTE long_hold: the call took %.1f s" % (time.time() - started))


# The page of the D10 probe: a draggable card, a zone that takes the drop and
# a zone that refuses it. Each event goes to window.__dnd.
PAGE_DROP_HTML = """<!doctype html><html><body style="margin:0">
<div id="card" draggable="true" style="position:absolute;left:60px;top:60px;
  width:120px;height:60px;background:#cde">drag me</div>
<div id="accept" style="position:absolute;left:400px;top:40px;width:200px;
  height:120px;background:#edc">drop here</div>
<div id="refuse" style="position:absolute;left:400px;top:240px;width:200px;
  height:120px;background:#ddd">no drop</div>
<script>
window.__dnd = [];
const log = (e, extra) => window.__dnd.push(Object.assign({type: e.type,
  target: e.currentTarget.id || "page", trusted: e.isTrusted,
  x: e.clientX, y: e.clientY}, extra || {}));
const card = document.getElementById("card");
card.addEventListener("dragstart", e => {
  e.dataTransfer.setData("text/plain", "card-1");
  e.dataTransfer.effectAllowed = "copyMove";
  log(e);
});
card.addEventListener("dragend", e =>
  log(e, {dropEffect: e.dataTransfer.dropEffect}));
const accept = document.getElementById("accept");
["dragenter", "dragover"].forEach(type => accept.addEventListener(type, e => {
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  log(e);
}));
accept.addEventListener("drop", e => {
  e.preventDefault();
  log(e, {data: e.dataTransfer.getData("text/plain")});
});
const refuse = document.getElementById("refuse");
["dragenter", "dragover", "drop"].forEach(
  type => refuse.addEventListener(type, e => log(e)));
["mousedown", "mouseup"].forEach(
  type => document.addEventListener(type, e => log(e)));
</script></body></html>"""


def page_drop_box(client, element_id):
    return page_value(client, (
        "(() => { const r = document.getElementById(%s)"
        ".getBoundingClientRect(); return [r.x + r.width / 2, "
        "r.y + r.height / 2]; })()") % json.dumps(element_id))


def page_drop_log(client):
    """The events up to the card's dragend, which ends each drag."""
    wait_page(client, "window.__dnd.some(e => e.type === 'dragend')", 5)
    time.sleep(0.2)
    return page_value(client, "window.__dnd")


def expect_page_drop(log, effect):
    """A trusted dragstart, then dragenter, dragover and drop on the
    accepting zone with the card's data, then dragend with `effect`."""
    names = [(e["type"], e["target"]) for e in log]
    expect(all(e["trusted"] for e in log), "an untrusted event in %r" % names)
    for name in (("dragstart", "card"), ("dragenter", "accept"),
                 ("dragover", "accept"), ("drop", "accept"),
                 ("dragend", "card")):
        expect(name in names, "no %s on %s in %r" % (name + (names,)))
    order = [names.index(name) for name in (
        ("dragstart", "card"), ("dragenter", "accept"), ("drop", "accept"),
        ("dragend", "card"))]
    expect(order == sorted(order), "the drag events read %r" % names)
    drop = log[names.index(("drop", "accept"))]
    expect(drop["data"] == "card-1", "the drop holds %r" % drop["data"])
    end = log[names.index(("dragend", "card"))]
    expect(end["dropEffect"] == effect, "dragend reads dropEffect %r, want %r"
           % (end["dropEffect"], effect))


def check_page_drop(run):
    """D10: a drag gesture from a draggable card fires the page's own drop on
    the accepting zone, then dragend. A refusing zone ends with dragend and
    dropEffect none and the call is ok. A down, move and up across calls
    drops too, and the page takes a click after the drags."""
    path = os.path.join(run.work, "page_drop.html")
    with open(path, "w") as handle:
        handle.write(PAGE_DROP_HTML)
    load_input(run.client, file_url(path))
    card = page_drop_box(run.client, "card")
    accept = page_drop_box(run.client, "accept")
    refuse = page_drop_box(run.client, "refuse")
    result = run.call("dispatchGesture",
                      pointer_gesture("drag", human_path(card, accept)))
    expect(result == {"ok": True}, "the drag gave %r" % result)
    expect_page_drop(page_drop_log(run.client), "move")

    page_value(run.client, "window.__dnd = []; 0")
    result = run.call("dispatchGesture",
                      pointer_gesture("drag", human_path(card, refuse)))
    expect(result == {"ok": True}, "the refused drag gave %r" % result)
    log = page_drop_log(run.client)
    names = [(e["type"], e["target"]) for e in log]
    expect(("dragenter", "refuse") in names and
           not [e for e in log if e["type"] == "drop"],
           "the refused drag reads %r" % names)
    end = [e for e in log if e["type"] == "dragend"][0]
    expect(end["trusted"] and end["dropEffect"] == "none",
           "the refused dragend reads %r" % end)

    page_value(run.client, "window.__dnd = []; 0")
    run.call("dispatchGesture",
             pointer_gesture("down", human_path((20, 20), card)))
    run.call("dispatchGesture",
             pointer_gesture("move", human_path(card, accept)))
    run.call("dispatchGesture", pointer_gesture("up", at(accept)))
    expect_page_drop(page_drop_log(run.client), "move")

    page_value(run.client, "window.__dnd = []; 0")
    run.call("dispatchGesture",
             pointer_gesture("click", human_path(accept, refuse)))
    time.sleep(0.3)
    names = [e["type"] for e in page_value(run.client, "window.__dnd")
             if e["trusted"]]
    expect("mousedown" in names and "mouseup" in names,
           "the click after the drags reads %r" % names)


def finger(start, end, duration_ms=400, samples=10):
    return [{"x": round(start[0] + (end[0] - start[0]) * i / (samples - 1), 2),
             "y": round(start[1] + (end[1] - start[1]) * i / (samples - 1), 2),
             "offsetMs": round(duration_ms * i / (samples - 1), 2)}
            for i in range(samples)]


def touch_gesture(fingers):
    return {"gesture": {"type": "touch", "touch": {"fingers": fingers}}}


def ease_in_out(u):
    return 2 * u * u if u < 0.5 else 1 - (2 - 2 * u) ** 2 / 2


def two_fingers(place, duration_ms=400, steps=25):
    """Two finger paths with the same sample times, eased and rounded to
    0.01 px as app/engine-host/src/input/humanTouch.ts plans them.
    place(t, side) gives the point of the finger on side -1 or 1 at
    progress t."""
    def sample(i, side):
        x, y = place(ease_in_out(i / steps), side)
        return {"x": round(x, 2), "y": round(y, 2),
                "offsetMs": round(duration_ms * i / steps, 2)}
    return [[sample(i, side) for i in range(steps + 1)] for side in (-1, 1)]


def pinch_fingers(centre, scale, page_scale=1, steps=25):
    """The pinch of touch_pinch at its smallest gaps in screen pixels: a zoom
    in from 70 to 125 times the scale, a zoom out from 130 over the scale plus
    30 to 130. page_scale is the screen pixels per CSS pixel of the page."""
    start, end = (70, 125 * scale) if scale >= 1 else (130 / scale + 30, 130)
    return two_fingers(lambda t, side: (
        centre[0] + side * (start + (end - start) * t) / 2 / page_scale,
        centre[1]), steps=steps)


def rotate_fingers(centre, degrees):
    """The rotate of touch_rotate at the smallest radius, 50 px."""
    def place(t, side):
        angle = math.radians(degrees) * t + (0 if side < 0 else math.pi)
        return (centre[0] + 50 * math.cos(angle),
                centre[1] + 50 * math.sin(angle))
    return two_fingers(place)


# Counts the contextmenu events of the page and keeps the menu closed.
MENU_COUNT = """window.__menus = 0;
window.addEventListener("contextmenu", e => {
  window.__menus++; e.preventDefault(); }, true); 0"""


def check_two_finger_touch(run):
    """A pinch of two fingers on the phone config: the page reads a second
    touchstart with two touches and touchend down to none. No pinch or rotate
    fires contextmenu, as on Chrome Android. Then one finger held across down,
    move and up calls."""
    engine, client = start_engine(run, "fingers", config=device_config(PHONE))
    try:
        held_page(client, run.input_url)
        page_value(client, MENU_COUNT)
        width, height = page_value(client, "[innerWidth, innerHeight]")
        cx, cy = width / 2, height / 2
        client.call("dispatchGesture", touch_gesture(
            [finger((cx - 30, cy), (cx - 70, cy)),
             finger((cx + 30, cy), (cx + 70, cy))]))
        log = held_log(client)
        starts = [e for e in log if e["type"] == "touchstart"]
        moves = [e for e in log if e["type"] == "touchmove"]
        ends = [e for e in log if e["type"] == "touchend"]
        expect(len(starts) == 2 and starts[1]["touches"] == 2 and
               all(e["trusted"] for e in starts),
               "the touchstarts read %r" % starts)
        expect(moves and max(e["touches"] for e in moves) == 2,
               "the touchmoves read %r" % moves)
        expect(len(ends) == 2 and ends[-1]["touches"] == 0,
               "the touchends read %r" % ends)
        expect(not [e for e in log if e["type"] == "touchcancel"],
               "a touch was cancelled")
        # A finger that rests repeats its point. Aura drops a touch move
        # that moves no finger, so the engine must skip it.
        resting = [finger((cx - 20, cy), (cx - 20, cy)),
                   finger((cx + 20, cy), (cx + 40, cy))]
        menus = {}
        for name, fingers in (("pinch 2", pinch_fingers((cx, cy), 2)),
                              ("pinch 1.1", pinch_fingers((cx, cy), 1.1)),
                              ("rotate 90", rotate_fingers((cx, cy), 90)),
                              ("one finger resting", resting)):
            page_value(client, "window.__menus = 0; 0")
            client.call("dispatchGesture", touch_gesture(fingers))
            time.sleep(0.3)
            menus[name] = page_value(client, "window.__menus")
        print("  contextmenu per gesture: %r" % menus)
        expect(not any(menus.values()),
               "two fingers fired contextmenu: %r" % menus)
        for fingers in ([at((cx, cy))],
                        [finger((cx, cy), (cx + 5, cy))] * 3, []):
            expect_error("invalid_argument", client.call, "dispatchGesture",
                         touch_gesture(fingers))
        # A finger held across calls: down is a touch start, up a touch end.
        page_value(client, "window.__held = []; 0")
        client.call("dispatchGesture",
                    pointer_gesture("down", at((cx, cy)), touch=True))
        client.call("dispatchGesture", pointer_gesture(
            "move", finger((cx, cy), (cx + 40, cy + 40)), touch=True))
        client.call("dispatchGesture",
                    pointer_gesture("up", at((cx + 40, cy + 40)), touch=True))
        names = [e["type"] for e in held_log(client)
                 if e["type"].startswith("touch")]
        expect(names[:1] == ["touchstart"] and "touchmove" in names and
               names[-1:] == ["touchend"] and names.count("touchstart") == 1,
               "the held finger reads %r" % names)
    finally:
        stop_extra(engine, client)


# A page with no mobile viewport: a phone draws it at about 0.42.
DESKTOP_LAYOUT_PAGE = ("data:text/html,<html><body style=\"margin:0;"
                       "width:980px;height:3000px\">pinch</body></html>")
PAGE_SCALE = "visualViewport.scale"


def check_pinch_zoom(run):
    """A pinch zooms a page with no mobile viewport by the scale of
    touch_pinch, the same in 10 and in 50 steps. The engine maps each finger
    point to the screen with the page scale of the gesture start: a scale read
    per event spreads the fingers again as the page zooms, and zoomed 4.7
    times for a scale of 1.28. A zoom in also scales with the
    fit of the phone viewport in the window, which the page cannot read:
    1.017 on the hidden screen and 1.06 on Xvfb."""
    config = device_config(PHONE)
    size = "--window-size=%d,%d" % (config["screen"]["width"],
                                    config["screen"]["availHeight"] + 88)
    engine, client = start_engine(run, "pinch", config=config, extra=(size,))
    try:
        # The first window of a launch can still change size: wait it out.
        client.call("navigate", {"url": DESKTOP_LAYOUT_PAGE})
        time.sleep(2)
        zooms = {}
        for scale, steps in ((2, 10), (2, 50), (0.5, 25)):
            client.call("navigate", {"url": DESKTOP_LAYOUT_PAGE})
            time.sleep(0.5)
            if scale < 1:
                before = page_value(client, PAGE_SCALE)
                width, height = page_value(client, "[innerWidth, innerHeight]")
                client.call("dispatchGesture", touch_gesture(pinch_fingers(
                    (width / 2, height / 4), 3, before)))
                time.sleep(0.5)
            before = page_value(client, PAGE_SCALE)
            width, height = page_value(
                client, "[visualViewport.width, visualViewport.height]")
            client.call("dispatchGesture", touch_gesture(pinch_fingers(
                (width / 2, height / 2), scale, before, steps)))
            time.sleep(0.5)
            zooms[(scale, steps)] = page_value(client, PAGE_SCALE) / before
        print("  zoom per (scale, steps): %r" % zooms)
        expect(abs(zooms[(2, 10)] / zooms[(2, 50)] - 1) < 0.02,
               "the page zoom depends on the step count: %r" % zooms)
        expect(abs(zooms[(2, 50)] / 2 - 1) < 0.1 and
               abs(zooms[(0.5, 25)] / 0.5 - 1) < 0.04,
               "the page zoom is off the scale: %r" % zooms)
    finally:
        stop_extra(engine, client)


# The params of each method in check_every_method that needs some.
INPUT_PARAMS = {
    "click": {"ref": "f0n0", "humanInput": True},
    "hover": {"ref": "f0n0", "humanInput": True},
    "type": {"ref": "f0n0", "text": "", "humanInput": True},
    "press": {"ref": "f0n0", "key": "Shift", "humanInput": True},
    "scroll": {"deltaX": 0, "deltaY": 0, "humanInput": True},
    "dispatchGesture": pointer_gesture("move", [{"x": 5, "y": 5,
                                                 "offsetMs": 0}]),
    "armResponseWait": {"url": "*/never-requested"},
    "waitForLoadState": {"state": "commit", "timeoutMs": 1000},
    "setCookies": {"cookies": []},
    "clearCookies": {"name": "never-set"},
    "setDialogPolicy": {"action": "show"},
    "startInputCapture": {},
    "readInputEvents": {"since": 0, "waitMs": 0},
    "stopInputCapture": {},
    "goHistory": {"action": "reload"},
    "getWindowBounds": {},
    "setWindowBounds": {"bounds": {"x": 0, "y": 0, "width": 1200,
                                   "height": 900}},
    "setDownloadPolicy": {"policy": "memory"},
}
# Methods whose required params name a thing that does not exist.
MISSING_PARAMS = {
    "readResponseBody": ("no_such_request", {"requestId": "cap-0"}),
    "startDownload": ("invalid_params", {}),
    "readDownloadBody": ("invalid_params", {}),
    "waitForDownload": ("invalid_params", {}),
    "cancelDownload": ("invalid_params", {}),
    "setProfileBarKeys": ("invalid_params", {}),
    "setDesktopPresence": ("invalid_params", {}),
    "setOneWindow": ("invalid_params", {}),
    "responseWaitOutcome": ("no_such_wait", {"waitId": "w0", "waitMs": 0}),
    "loadExtensions": ("invalid_params", {}),
    "setExtensionPolicy": ("invalid_params", {}),
    "pinTab": ("invalid_params", {}),
    "moveTab": ("invalid_params", {}),
    "setProxyRoutes": ("invalid_params", {}),
    "setTabProxy": ("invalid_params", {}),
}


def check_every_method(run):
    methods = engine_methods()
    expect(len(methods) >= 19, "ENGINE_METHODS parsed to %r" % methods)
    opened = None
    for method in methods:
        if method in ("launch", "close"):
            continue
        # A background tab leaves the default tab of the later checks as it is.
        if method == "newTab":
            opened = run.call(method, {"window": False})["tab"]
            expect(not opened["default"], "newTab gave %r" % opened)
            continue
        if method == "closeTab":
            expect(opened and run.call(method, {"tab": opened["id"]}) ==
                   {"ok": True}, "closeTab did not answer ok")
            continue
        if method == "armFileChooser":
            expect(run.call(method, {"paths": [SYSTEM_FILE]}) ==
                   {"ok": True}, "armFileChooser did not answer ok")
            continue
        if method == "fileChooserOutcome":
            expect(run.call(method, {"waitMs": 0}) == {"state": "expired"},
                   "fileChooserOutcome did not expire")
            continue
        if method in MISSING_PARAMS:
            code, params = MISSING_PARAMS[method]
            expect_error(code, run.call, method, params)
            continue
        if method in EXTENSION_METHODS:
            try:
                run.call(method, {})
            except EngineError as error:
                expect(error.code != "unknown_method",
                       "%s is not served" % method)
            continue
        if method == "dropFiles":
            expect_error("no_such_ref", run.call, method,
                         {"ref": "f0n0", "paths": [SYSTEM_FILE],
                          "path": [{"x": 0, "y": 0, "offsetMs": 0}]})
            continue
        params = {"script": "1"} if method == "evaluate" else {}
        params = INPUT_PARAMS.get(method, params)
        if method == "navigate":
            params = {"url": run.probe_url}
        result = run.call(method, params)
        expect(isinstance(result, dict), "%s gave %r" % (method, result))


def probe_check(name, body, server_of):
    """A check of capture_probe.py or page_probe.py, on an engine of its own
    (browser-client spec 3.3). server_of gives the probe server of the run."""
    def check(run):
        server = server_of(run)
        engine, client = start_engine(run, "probe-" + name)
        try:
            body(expect, client, server)
        except AssertionError as error:
            raise CheckFailed(str(error))
        finally:
            stop_extra(engine, client)
    check.__name__ = "check_" + name
    return check


def leader_url(run):
    """The fixture of leader_probe.py, as a file of the run folder."""
    path = os.path.join(run.work, "leader.html")
    if not os.path.exists(path):
        with open(path, "w") as handle:
            handle.write(LEADER_HTML)
    return file_url(path)


def person_check(name, body):
    """A check of leader_probe.py with a person (window-synchronizer spec
    3.3): a headful engine of its own on the private Xvfb, which xte clicks
    and types into. Never the user's display: main() applies the private
    DISPLAY before any check runs."""
    def check(run):
        if MAC:
            raise CheckSkipped("xte drives an X11 display, which macOS has not")
        if not shutil.which("xte"):
            raise CheckFailed("the check needs xte (xautomation) on PATH")
        engine, path, log = spawn_engine(run, "leader-" + name, run.config,
                                         True, [])
        client = None
        x11 = X11()
        try:
            client = EngineClient(path)
            client.call("launch", {"deviceConfig": run.config, "proxy": None,
                                   "userDataDir": run.work})
            body(expect, client, leader_url(run),
                 XtePerson(x11, engine.pid, activate_window))
        except AssertionError as error:
            raise CheckFailed(str(error))
        finally:
            stop_extra(engine, client)
            x11.close()
    check.__name__ = "check_" + name
    return check


def check_scaled_frame_press(run):
    """A person's press on a frame of another site, on a page that the desktop
    emulation draws scaled: a headful engine of its own on the private Xvfb,
    whose screen is larger than the claimed one."""
    if MAC or WIN:
        raise CheckSkipped("xte drives an X11 display")
    if not shutil.which("xte"):
        raise CheckFailed("the check needs xte (xautomation) on PATH")

    def press(x, y):
        subprocess.run(["xte", "mousemove %d %d" % (round(x) - 40, round(y) - 20),
                        "usleep 50000", "mousemove %d %d" % (round(x), round(y)),
                        "usleep 300000", "mouseclick 1"], check=True)
        time.sleep(0.3)

    engine, client = start_engine(run, "scaled-press", headful=True)
    x11 = X11()
    try:
        activate_window(x11, engine.pid)
        scaled_frame_press(expect, client, run.page_server(), press)
    except AssertionError as error:
        raise CheckFailed(str(error))
    finally:
        stop_extra(engine, client)
        x11.close()


def route_check(name, body, windowed):
    """A check of proxy_route_probe.py (tab-and-domain-proxy spec 3.3), on
    engines of its own. A windowed check opens its window on the private Xvfb,
    and runs headless where the run has no private screen."""
    def check(run):
        headful = run.headful or not (MAC or WIN)
        screen = windowed and headful and not (run.wayland or MAC or WIN)
        if screen and not shutil.which("xte"):
            raise CheckFailed("the check needs xte (xautomation) on PATH")
        x11 = X11() if screen else None

        def start(profile, extra, headful):
            return start_engine(run, profile, extra=extra, headful=headful)

        def person(engine):
            if not x11:
                return None
            return RoutePerson(XtePerson(x11, engine.pid, activate_window).geometry,
                               lambda: activate_window(x11, engine.pid))

        probe = Probe(name, expect, start, stop_extra, person, run.work)
        try:
            body(probe, headful) if windowed else body(probe)
        except Exception as error:
            log = os.path.join(run.work, "routes-%s.log" % name)
            if os.path.exists(log):
                print_engine_log(log)
            if isinstance(error, AssertionError):
                raise CheckFailed(str(error))
            raise
        finally:
            probe.close()
            if x11:
                x11.close()
    check.__name__ = "check_" + name
    return check


def check_close(run):
    expect(run.call("close") == {"ok": True}, "close did not answer ok")
    try:
        run.engine.wait(timeout=20)
    except Exception:
        raise CheckFailed("the engine still runs 20 s after close")


def check_mobile_boxes(run):
    """Boxes and crops stay in viewport CSS pixels under the phone emulation,
    with and without a viewport meta tag (page scale 1 and below 1)."""
    phone = device_config(PHONE)
    path = endpoint_path(run.work, "phone.sock")
    engine = launch_engine(run.binary, os.path.join(run.work, "phone"), path,
                           phone, run.headful)
    client = None
    try:
        wait_for_socket(path, engine)
        client = EngineClient(path)
        client.call("launch", {"deviceConfig": phone, "proxy": None,
                               "userDataDir": run.work})
        meta = '<meta name="viewport" content="width=device-width">'
        for name, html in (("plain", PROBE_HTML),
                           ("meta", PROBE_HTML.replace("<title>", meta + "<title>"))):
            page = os.path.join(run.work, "phone-%s.html" % name)
            with open(page, "w") as handle:
                handle.write(html)
            client.call("navigate", {"url": file_url(page)})
            time.sleep(1)
            snapshot = client.call("snapshot")
            box = run.element(snapshot, "Name field")["box"]
            expect(abs(box["x"] - 100) < 1.5 and abs(box["y"] - 200) < 1.5 and
                   abs(box["width"] - 150) < 1.5,
                   "phone %s: Name field box %r, want 100,200 150 wide" %
                   (name, box))
            crop = client.call("screenshot",
                               {"ref": run.element(snapshot, "Red box")["ref"]})
            width, height, rows = decode_png(base64.b64decode(crop["dataBase64"]))
            red = rows[height // 2][width // 2]
            expect(abs(width / height - 2) < 0.25 and red[0] > 200 and
                   red[1] < 60, "phone %s: crop %dx%d centre %r" %
                   (name, width, height, red))
    finally:
        if client:
            client.close()
        stop_engine(engine)


CHECKS = [
    check_no_session_signal,
    check_socket_access,
    check_launch_first,
    check_reconnect,
    check_fingerprint,
    check_navigate,
    check_navigate_deadline,
    check_stable_refs,
    check_contenteditable_snapshot,
    check_snapshot_states,
    check_screenshot,
    check_console,
    check_network,
    check_isolated_evaluate,
    check_main_evaluate,
    check_cookies,
    check_session_signal,
    check_cookie_partitions,
    check_cookie_write,
    check_cookie_no_signal,
    check_cookie_round_trip,
    check_cookie_startup_import,
    check_human_click,
    check_key_timing,
    check_type_first_chars,
    check_human_scroll,
    check_emoji_text,
    check_omnibox_click,
    check_mouse_down_up,
    check_key_down_up,
    check_insert_text,
    check_held_release_on_navigation,
    check_long_hold,
    check_page_drop,
    check_drop,
    check_frame_drop,
    check_arm_paths,
    check_upload_hidden,
    check_single_two_paths,
    check_no_chooser,
    check_large_upload,
    check_file_picker,
    check_page_focus,
    check_long_gesture_hold,
    check_fullscreen_hold,
    check_covered_window,
    check_minimized_window,
    check_desktop_presence,
    check_no_frame,
    check_profile_bar,
    check_one_window_bar,
    check_form_fill,
    *([check_key_redispatch, check_pointer_lock_release] if MAC else []),
    check_two_engines,
    check_tab_lifecycle,
    check_tab_pin_move,
    check_two_agents,
    check_background_tab,
    check_one_window_lane,
    check_per_tab_state,
    check_foreground_tab,
    check_start_page_headers,
    check_start_page_restore,
    *[probe_check(name, body, Run.capture_server)
      for name, body in CAPTURE_CHECKS],
    *[probe_check(name, body, Run.page_server) for name, body in PAGE_CHECKS],
    check_scaled_frame_press,
    person_check("input_capture", input_capture),
    probe_check("capture_skips_replay", capture_skips_replay, leader_url),
    person_check("password_redacted", password_redacted),
    *[probe_check(name, body, Run.page_server) for name, body in REPLAY_CHECKS],
    *[route_check(*entry) for entry in ROUTE_CHECKS],
    check_every_method,
    check_mobile_boxes,
    check_touch_profile,
    check_two_finger_touch,
    check_pinch_zoom,
    check_close,
]


# The checks that need X11 window state, and why. A --hidden run skips them.
WAYLAND_SKIPS = {
    "page_focus": "moves the OS focus with X11 windows (_NET_ACTIVE_WINDOW)",
    "long_gesture_hold": "covers the engine with an X11 window to take focus",
    "covered_window": "reads the X11 window stack (_NET_CLIENT_LIST_STACKING)",
    "one_window_lane": "presses Ctrl+Tab through XTest (xte)",
    "one_window_bar": "reads X11 window properties (xprop) and clicks "
                      "through XTest (xte)",
    "input_capture": "clicks and types through XTest (xte)",
    "password_redacted": "types through XTest (xte)",
}


def option(name, choices):
    """The value after name in argv, None when name is absent. A missing
    value or one outside choices raises ValueError."""
    if name not in sys.argv[2:]:
        return None
    index = sys.argv.index(name)
    value = sys.argv[index + 1] if index + 1 < len(sys.argv) else ""
    if value not in choices:
        raise ValueError("%s takes one of %s" % (name, ", ".join(choices)))
    return value


def make_desktop(binary):
    """The private screen of this run: none on macOS, kwin_wayland with
    --hidden, else Xvfb."""
    if MAC or WIN:
        return None
    if "--hidden" not in sys.argv[2:]:
        return PrivateDesktop()
    # Linux only: the macOS bundle of verify_automation_mac.py omits it.
    from private_compositor import PrivateCompositor
    return PrivateCompositor(binary, option(
        "--backend", ("default", "vulkan")) or "default")


def main():
    binary = sys.argv[1]
    only = None
    hidden = "--hidden" in sys.argv[2:]
    try:
        option("--backend", ("default", "vulkan"))
    except ValueError as error:
        print("verify-automation: %s" % error, file=sys.stderr)
        return 2
    if WIN and (hidden or "--headful" in sys.argv[2:]):
        print("verify-automation: Windows runs headless engines only, so no "
              "window opens on the host desktop", file=sys.stderr)
        return 2
    if hidden and (MAC or "--headful" in sys.argv[2:]):
        print("verify-automation: --hidden runs windowed engines on Linux "
              "only; drop --headful", file=sys.stderr)
        return 2
    if "--backend" in sys.argv[2:] and not hidden:
        print("verify-automation: --backend needs --hidden; the Xvfb runs "
              "keep the GPU off", file=sys.stderr)
        return 2
    if "--only" in sys.argv[2:]:
        index = sys.argv.index("--only")
        value = sys.argv[index + 1] if index + 1 < len(sys.argv) else ""
        if not value or value.startswith("--"):
            print("verify-automation: --only needs a comma-separated list of "
                  "check names", file=sys.stderr)
            return 2
        only = set(value.split(","))
        unknown = only - {c.__name__[len("check_"):] for c in CHECKS}
        if unknown:
            print("verify-automation: no check named %s" %
                  ", ".join(sorted(unknown)), file=sys.stderr)
            return 2
    # A SIGTERM still runs the finally below, which stops every engine and
    # the private desktop.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    headful = hidden or "--headful" in sys.argv[2:]
    if MAC and headful and subprocess.run(
            ["launchctl", "managername"], capture_output=True,
            text=True).stdout.strip() != "Aqua":
        print("verify-automation: --headful on macOS runs in the console "
              "user's GUI session only (verify_automation_mac.py "
              "--windowed)", file=sys.stderr)
        return 2
    # macOS has no Xvfb; a headless engine there opens no window.
    desktop = make_desktop(binary)
    run = None
    skipped = []
    try:
        if desktop:
            desktop.start()
            desktop.apply(os.environ)
        if hidden:
            # The engine launcher of the compositor (private_compositor.py).
            binary = desktop.launcher
        run = Run(binary, headful, wayland=hidden)
        run.desktop = desktop
        for check in CHECKS:
            name = check.__name__[len("check_"):]
            if only and name not in only:
                continue
            if hidden and name in WAYLAND_SKIPS:
                print("SKIP %s: %s" % (name, WAYLAND_SKIPS[name]))
                skipped.append(name)
                continue
            try:
                check(run)
            except CheckSkipped as reason:
                print("SKIP %s: %s" % (name, reason))
                continue
            except (CheckFailed, EngineError, OSError, KeyError,
                    ValueError, RuntimeError) as error:
                print("FAIL %s: %s" % (name, error))
                return 1
            print("PASS " + name)
    finally:
        if run:
            run.close()
        if desktop:
            desktop.stop()
    if skipped:
        print("verify-automation: skipped on Wayland: " + ", ".join(skipped))
    print("verify-automation: every check passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
