"""The desktop_presence check of agent-display spec 3.3 on a compiled engine.

  python3 -I presence_probe.py <chrome> [--platform wayland|x11]
      [--backend default|vulkan] [--rate HZ] [--size WxH] [--desk kwin|gnome]
      [--only a,b]

It moves a running engine off a private desktop and back, and reads what the
page sees. A desk starts that desktop, launches the engine and counts the engine
windows that a person can see: KWinDesk below, else class Desk of
presence_desk_gnome.py, _win.py or _mac.py. A row that reads the screen runs only
on a desk with `screenshot`. verify_automation.py --hidden runs desktop_presence.
"""

import base64
import http.server
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(ROOT, "packages/device-catalog/python"))
from antidetect_device_catalog import get_device, render  # noqa: E402
from automation_client import (ENGINE_MAJOR, EngineClient, EngineError,  # noqa: E402
                               endpoint_path, stop_engine, wait_for_socket)
from input_probe import human_path  # noqa: E402
from png_codec import decode_png  # noqa: E402

DEVICE = "dell-xps-15-9530-win11"
# A claimed window of 1920 by 1040, larger than the 1280 by 720 desktop of L3.
LARGE_DEVICE = "custom-desktop-12400f-rtx3060-win10"
MOVES = 20
LIVE_MOVES = 12
# A frame or two goes missing at a high rate, so the slack grows with it.
RATE_SLACK = 0.05
# KWin on X11 gave 12 by 22 px more at a restore after two returns.
KWIN_X11_RESTORE_GROWTH_PX = (12, 22)
PLACEMENT_S = 2.5
# The page: about 45 values, a log of the events of spec 2.4, a frame pacer,
# a field, a counter, an event stream, two pickers and a swatch of one color.
PAGE = r"""<!doctype html><meta charset=utf-8><title>presence probe</title>
<body style="margin:0;height:4000px;font:16px sans-serif">
<h1 id=tick>0</h1><input id=field aria-label="Probe field">
<select id=pick aria-label="Probe menu"><option>a<option>b</select>
<button id=btn>Click target</button><input id=file type=file aria-label="Probe file">
<p><button id=full>Go fullscreen</button> <button id=opener_button>Open picker</button> <button id=saver_button>Save picker</button></p>
<div style="width:80px;height:80px;background:#b4009c"></div>
<script>
window.events = []; window.frames = []; window.clicks = 0; window.loads = Math.random();
const say = (kind, extra) => events.push([Math.round(performance.now()), kind, extra ?? ""]);
for (const e of ["focus", "blur", "resize", "pageshow", "pagehide", "freeze", "resume"]) addEventListener(e, () => say(e), true);
for (const e of ["visibilitychange", "freeze", "resume", "fullscreenchange"]) document.addEventListener(e, () => say("document." + e, document.visibilityState));
const QUERIES = ["prefers-reduced-motion: reduce", "prefers-color-scheme: dark", "prefers-contrast: more", "prefers-contrast: no-preference", "forced-colors: active", "prefers-reduced-transparency: reduce", "inverted-colors: inverted", "hover: hover", "any-hover: hover", "pointer: fine", "any-pointer: coarse", "color-gamut: p3", "dynamic-range: high", "update: fast", "display-mode: browser", "orientation: landscape"];
for (const q of QUERIES) matchMedia("(" + q + ")").addEventListener("change", (m) => say("media", q + "=" + m.matches));
matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener("change", () => say("resolution"));
screen.addEventListener?.("change", () => say("screen"));
visualViewport.addEventListener("resize", () => say("visualViewport.resize"));
btn.addEventListener("click", () => clicks++);
full.onclick = () => document.documentElement.requestFullscreen();
window.picked = [];
for (const [button, pick] of [[opener_button, "showOpenFilePicker"], [saver_button, "showSaveFilePicker"]])
  button.onclick = () => window[pick]().then(() => picked.push("picked"), (e) => picked.push(e.name));
window.page = () => [innerWidth, innerHeight, outerWidth, outerHeight, document.fullscreenElement !== null].join();
(function draw(t) { frames.push(t); if (frames.length > 20000) frames.splice(0, 10000); tick.textContent = frames.length; requestAnimationFrame(draw); })(performance.now());
window.stream = 0; new EventSource("/stream").onmessage = () => stream++;
const gl = () => { const c = document.createElement("canvas"); const g = c.getContext("webgl"); if (!g) return null;
  const d = g.getExtension("WEBGL_debug_renderer_info");
  return [d && g.getParameter(d.UNMASKED_RENDERER_WEBGL), g.getParameter(g.MAX_TEXTURE_SIZE), g.getSupportedExtensions().length].join("|"); };
const canvas = () => { const c = document.createElement("canvas"); c.width = 200; c.height = 40; const x = c.getContext("2d");
  x.font = "18px Arial"; x.fillText("Presence probe", 4, 24); let h = 0; for (const ch of c.toDataURL()) h = (h * 31 + ch.charCodeAt(0)) | 0; return h; };
window.values = async () => { const o = {
  inner: innerWidth + "x" + innerHeight, outer: outerWidth + "x" + outerHeight, position: screenX + "," + screenY,
  dpr: devicePixelRatio, screen: [screen.width, screen.height, screen.availWidth, screen.availHeight, screen.availLeft, screen.availTop].join(),
  depth: [screen.colorDepth, screen.pixelDepth].join(), orientation: [screen.orientation.type, screen.orientation.angle, screen.isExtended].join(),
  viewport: [visualViewport.width, visualViewport.height, visualViewport.scale].join(), focus: document.hasFocus(),
  visibility: document.visibilityState, hidden: document.hidden, active: document.activeElement.id, ua: navigator.userAgent,
  platform: navigator.platform, cores: navigator.hardwareConcurrency, memory: navigator.deviceMemory, languages: navigator.languages.join(),
  touch: navigator.maxTouchPoints, webdriver: navigator.webdriver, gl: gl(), canvas: canvas(), rect: JSON.stringify(btn.getBoundingClientRect()),
  zone: Intl.DateTimeFormat().resolvedOptions().timeZone, offset: new Date().getTimezoneOffset(),
  scrollbar: innerWidth - document.documentElement.clientWidth, audio: new OfflineAudioContext(1, 1, 44100).sampleRate,
  resolution: matchMedia(`(resolution: ${devicePixelRatio}dppx)`).matches };
  for (const q of QUERIES) o["media " + q] = matchMedia("(" + q + ")").matches;
  try { const a = await navigator.gpu?.requestAdapter(); o.gpu = a ? [a.info.vendor, a.info.architecture, a.features.size].join() : String(a); } catch (e) { o.gpu = e.name; }
  try { const b = await navigator.getBattery(); o.battery = [b.charging, b.level].join(); } catch (e) { o.battery = e.name; }
  return o; };
window.pace = (ms) => { const end = performance.now(), f = frames.filter((t) => t >= end - ms), d = f.slice(1).map((t, i) => t - f[i]).sort((a, b) => a - b);
  return { fps: +((f.length - 1) / (f.at(-1) - f[0]) * 1000).toFixed(1), tail: Math.round(end - f.at(-1)), median: +(d[d.length >> 1] ?? 0).toFixed(2), worst: +(d.at(-1) ?? 0).toFixed(1) }; };
</script>"""
HINT_PAGE = b"<!doctype html><title>hint</title><img src=/hint.png>"
# Three wheel steps of 300 px in all, as check_human_scroll sends.
WHEEL_300 = {"gesture": {"type": "scroll", "touch": False, "scroll": {"steps": [
    {"deltaX": 0, "deltaY": 120, "offsetMs": 0},
    {"deltaX": 0, "deltaY": 120, "offsetMs": 35},
    {"deltaX": 0, "deltaY": 60, "offsetMs": 70}]}}}
SWATCH = (0xb4, 0x00, 0x9c)
# A popup with still content in a color that nothing else has. The background
# script sets the window state that a page asks for, as a caption button does.
POPUP_COLOR = (0x00, 0x8a, 0x5c)
EXTENSION = {
    "manifest.json": json.dumps({
        "manifest_version": 3, "name": "presence probe", "version": "1",
        "action": {"default_popup": "popup.html"},
        "background": {"service_worker": "background.js"},
        "content_scripts": [{"matches": ["http://127.0.0.1/*"],
                             "js": ["content.js"]}]}),
    "popup.html": "<!doctype html><body style='width:200px;height:100px;"
                  "background:#008a5c'>popup</body>",
    "content.js": "addEventListener('message', (e) => e.data.windowState && "
                  "chrome.runtime.sendMessage(e.data.windowState));",
    "background.js": "chrome.runtime.onMessage.addListener((state, sender) => "
                     "{ chrome.windows.update(sender.tab.windowId, {state}); });",
}


class CheckFailed(Exception):
    pass


class CheckSkipped(Exception):
    pass


def expect(condition, detail):
    if not condition:
        raise CheckFailed(detail)


class PageServer:
    """Serves the page, a popup, an event stream and a client-hint page. It
    keeps the Sec-CH-Prefers-Reduced-Motion header of each request."""

    def __init__(self):
        self.streams = {"opened": 0, "closed": 0}
        self.hints = []
        server = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                hint = self.headers.get("Sec-CH-Prefers-Reduced-Motion")
                if hint is not None:
                    server.hints.append(hint)
                if self.path == "/stream":
                    server.stream(self)
                    return
                body, kind = {
                    "/page": (PAGE.encode(), "text/html"),
                    "/hint": (HINT_PAGE, "text/html"),
                }.get(self.path, (b"<h1>popup</h1>", "text/html"))
                self.send_response(200)
                self.send_header("Content-Type", kind)
                self.send_header("Accept-CH", "Sec-CH-Prefers-Reduced-Motion")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_port

    def stream(self, handler):
        self.streams["opened"] += 1
        handler.send_response(200)
        handler.send_header("Content-Type", "text/event-stream")
        handler.end_headers()
        try:
            while True:
                handler.wfile.write(b"data: 1\n\n")
                handler.wfile.flush()
                time.sleep(0.2)
        except OSError:
            self.streams["closed"] += 1

    def close(self):
        self.httpd.shutdown()


class KWinDesk:
    """The Linux desk: a private kwin_wayland --virtual screen with Xwayland
    (private_compositor.py). KWin scripting lists the engine windows."""

    # Only engines run on this desktop, and a menu has no window class, so
    # every window that is not minimized counts.
    LIST = ('print("windows " + JSON.stringify(workspace.stackingOrder.filter('
            'function (w) { return !w.minimized && !w.deleted && !w.desktopWindow; }).map('
            'function (w) { return (w.popupWindow ? "popup " : "") + '
            'w.caption.slice(0, 40) + " " + Math.round(w.frameGeometry.width) + '
            '"x" + Math.round(w.frameGeometry.height); })));')
    RESIZE = ('var w = workspace.windowList().filter(function (w) { return '
              '/chrom/i.test(w.resourceClass + " " + w.resourceName) && '
              'w.normalWindow; })[0]; var g = w.frameGeometry; w.frameGeometry = '
              '{x: g.x, y: g.y, width: %d, height: %d}; print("resized " + '
              'Math.round(w.frameGeometry.width));')

    def __init__(self, chrome, options):
        from private_compositor import PrivateCompositor
        self.platform = options["platform"]
        self.size = options["size"]
        if self.platform == "x11":
            self.restore_growth = KWIN_X11_RESTORE_GROWTH_PX
        self.compositor = PrivateCompositor(
            chrome, options["backend"], *self.size,
            xwayland=self.platform == "x11")
        self.launcher = None

    def start(self):
        self.compositor.start()
        self.launcher = self.compositor.engine_launcher(self.platform)

    def spawn(self, args, log):
        from private_compositor import SandboxedEngine
        env = self.compositor.apply(dict(os.environ))
        command = [self.launcher, *args]
        if self.platform == "x11":
            env = self.compositor.x11_environment(env)
            command = self.compositor.x11_command(command)
        with open(log, "wb") as handle:
            return SandboxedEngine(command, env=env,
                                   stdout=subprocess.DEVNULL, stderr=handle,
                                   start_new_session=True)

    def visible_windows(self):
        line = self.compositor.run_script(self.LIST)
        return json.loads(line[len("windows "):])

    def resize_window(self, width, height):
        self.compositor.run_script(self.RESIZE % (width, height))

    def screenshot(self):
        return self.compositor.screenshot()

    def stop(self):
        self.compositor.stop()


def make_desk(chrome, options):
    if sys.platform == "win32":
        from presence_desk_win import Desk
    elif sys.platform == "darwin":
        from presence_desk_mac import Desk
    elif options["desk"] == "gnome":
        from presence_desk_gnome import Desk
    else:
        Desk = KWinDesk
    return Desk(chrome, options)


class Engine:
    """One engine on the desk with an agent session and the page loaded."""

    def __init__(self, probe, name, config=None, extra=(), url=None):
        self.work = os.path.join(probe.work, name)
        os.makedirs(self.work, mode=0o700)
        self.config = config or probe.config
        self.socket = endpoint_path(self.work, "engine.sock")
        self.log = os.path.join(self.work, "engine.log")
        screen = self.config["screen"]
        args = ["--user-data-dir=" + os.path.join(self.work, "data"),
                "--antidetect-ipc-socket=" + self.socket,
                "--antidetect-device-config=" + json.dumps(
                    self.config, separators=(",", ":")),
                "--no-first-run", "--no-default-browser-check",
                "--disable-field-trial-config", "--no-sandbox",
                "--password-store=basic",
                "--window-size=%d,%d" % (screen["availWidth"],
                                         screen["availHeight"]),
                "--antidetect-frame-rate=%g" % probe.rate,
                # The host setting that the device config must hide (R13).
                "--force-prefers-reduced-motion",
                *(["--use-mock-keychain"] if sys.platform == "darwin" else []),
                *extra, url or probe.server.base + "/page"]
        self.process = probe.desk.spawn(args, self.log)
        wait_for_socket(self.socket, self.process)
        self.client = EngineClient(self.socket)
        self.client.call("launch", {"deviceConfig": self.config, "proxy": None,
                                    "userDataDir": self.work})
        if url is None:
            wait(lambda: self.js("typeof window.values") == "function",
                 "the probe page did not load")
            time.sleep(1.5)
            self.wait_webgl()

    def js(self, script):
        return self.client.call("evaluate", {"script": script,
                                             "world": "main"})["json"]

    def wait_webgl(self):
        """On some Wayland hosts the first WebGL context of a browser is null
        and a later one works, with no move. A host with no WebGL goes on
        after 15 s."""
        deadline = time.time() + 15
        while not self.values()["gl"] and time.time() < deadline:
            time.sleep(0.5)

    def values(self):
        return self.js("window.values()")

    def presence(self, on_desktop):
        answer = self.client.call("setDesktopPresence",
                                  {"onDesktop": on_desktop})
        expect(answer == {"onDesktop": on_desktop},
               "setDesktopPresence gave %r" % answer)

    def element(self, name, tab=None):
        target = {"tab": tab} if tab else {}
        for element in self.client.call("snapshot", target)["elements"]:
            # A file input adds its file to the name: "Probe file: No file chosen".
            if element["name"] == name or element["name"].startswith(name + ":"):
                return element
        raise CheckFailed("the snapshot has no element named " + name)

    def click(self, name, tab=None):
        box = self.element(name, tab)["box"]
        end = (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        self.client.call("dispatchGesture", {"gesture": {
            "type": "pointer", "touch": False, "pointer": {
                "kind": "click", "button": "left",
                "path": human_path((30, 30), end)}},
            **({"tab": tab} if tab else {})})

    def stop(self):
        self.client.close()
        stop_engine(self.process)


def wait(condition, detail, timeout=20):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if condition():
            return
        time.sleep(0.2)
    raise CheckFailed(detail)


def differences(before, after):
    return {key: (before[key], after.get(key)) for key in before
            if before[key] != after.get(key)}


class Probe:
    def __init__(self, chrome, options):
        self.options = options
        self.rate = options["rate"]
        self.config = render(get_device(DEVICE), ENGINE_MAJOR)
        self.work = tempfile.mkdtemp(prefix="antidetect-presence-")
        self.server = PageServer()
        self.desk = make_desk(chrome, options)
        self.loop = None

    def move_loop(self):
        """The loop of spec 3.3, run once for the rows that read it."""
        if self.loop is None:
            self.loop = run_move_loop(self)
        return self.loop

    def close(self):
        self.server.close()
        shutil.rmtree(self.work, ignore_errors=True)


def run_move_loop(probe):
    engine = Engine(probe, "loop")
    try:
        engine.click("Probe field")
        engine.js("field.value = 'half filled'; 0")
        time.sleep(1)
        result = {"before": engine.values(), "pid": engine.process.pid,
                  "load": engine.js("loads"), "off": [], "on": [],
                  "left": [], "back": []}
        engine.js("events.length = 0; 0")
        for _ in range(MOVES):
            engine.presence(False)
            time.sleep(0.5)
            result["left"].append(probe.desk.visible_windows())
            result["off"].append(engine.values())
            engine.presence(True)
            time.sleep(0.8)
            result["back"].append(probe.desk.visible_windows())
            result["on"].append(engine.values())
        time.sleep(PLACEMENT_S)
        result["events"] = engine.js("events")
        result["field"] = engine.js("field.value")
        result["same_load"] = engine.js("loads") == result["load"]
        result["stream"] = engine.js("stream")
        result["alive"] = engine.process.poll() is None
        result["streams"] = dict(probe.server.streams)
        return result
    finally:
        engine.stop()


def check_move_loop(probe):
    loop = probe.move_loop()
    left = [len(w) for w in loop["left"]]
    back = [len(w) for w in loop["back"]]
    expect(set(left) == {0}, "windows on the desktop while off: %s" % left)
    expect(set(back) == {1}, "windows after each return: %s" % back)


def check_page_state(probe):
    loop = probe.move_loop()
    expect(loop["alive"] and loop["same_load"], "the engine or the page "
           "restarted: alive %(alive)s, same page %(same_load)s" % loop)
    expect(loop["field"] == "half filled", "the field reads %r" % loop["field"])
    expect(loop["streams"]["closed"] == 0 and loop["stream"] > 50,
           "the event stream broke: %r, %d messages" % (
               loop["streams"], loop["stream"]))


def check_values(probe):
    loop = probe.move_loop()
    changed = {}
    for where in ("off", "on"):
        for values in loop[where]:
            for key, pair in differences(loop["before"], values).items():
                changed.setdefault(where + " " + key, set()).add(str(pair))
    expect(not changed, "values changed: %s" % json.dumps(
        {key: sorted(pairs) for key, pairs in changed.items()}))
    expect(len(loop["before"]) >= 40, "the page read only %d values" %
           len(loop["before"]))


def check_events(probe):
    events = probe.move_loop()["events"]
    expect(not events, "the page saw events: %s" % json.dumps(events[:20]))


def check_rate(probe):
    engine = Engine(probe, "rate")
    try:
        # The first frames after a load have gaps of their own.
        time.sleep(3)
        shown = engine.js("pace(2500)")
        engine.presence(False)
        time.sleep(3)
        off = engine.js("pace(2500)")
        engine.presence(True)
        time.sleep(3)
        back = engine.js("pace(2500)")
        # The engine caps the claimed rate at the monitor (spec 2.5).
        want = min(probe.rate, getattr(probe.desk, "monitor_rate", probe.rate))
        interval = 1000 / want
        for name, pace in (("on", shown), ("off", off), ("back", back)):
            expect(abs(pace["fps"] - want) <= RATE_SLACK * want,
                   "the page drew %s frames/s %s the desktop, want %g: %r" % (
                       pace["fps"], name, want, pace))
            expect(pace["tail"] <= 500, "the page stopped drawing %s the "
                   "desktop: %r" % (name, pace))
            # An even pace: the middle frame gap is one claimed interval.
            expect(abs(pace["median"] - interval) <= 0.1 * interval,
                   "the frame gap %s the desktop is %s ms, want %.2f: %r" % (
                       name, pace["median"], interval, pace))
    finally:
        engine.stop()


def check_live_after_return(probe):
    """The page draws after each of several returns. Which buffer of the window
    the first frame has differs from return to return."""
    engine = Engine(probe, "live")
    try:
        stopped = []
        for move in range(LIVE_MOVES):
            engine.presence(False)
            time.sleep(1)
            engine.presence(True)
            time.sleep(1.5)
            if engine.js("pace(800).fps") in (None, 0):
                stopped.append(move + 1)
        expect(not stopped, "the page drew no frame after the returns %s of %d"
               % (stopped, LIVE_MOVES))
    finally:
        engine.stop()


def check_agent_input(probe):
    engine = Engine(probe, "input")
    try:
        engine.presence(False)
        time.sleep(0.5)
        clicks = engine.js("clicks")
        engine.click("Click target")
        wait(lambda: engine.js("clicks") == clicks + 1, "a click off the "
             "desktop did not reach the page")
        field = engine.element("Probe field")
        engine.client.call("type", {"ref": field["ref"], "text": "agent",
                                    "humanInput": False})
        wait(lambda: engine.js("field.value") == "agent",
             "text off the desktop did not reach the field")
        engine.js("scrollTo(0, 0); 0")
        engine.client.call("dispatchGesture", WHEEL_300)
        wait(lambda: abs(engine.js("scrollY") - 300) <= 2,
             "a scroll off the desktop did not move the page")
        # The counter that moves is at the top of the page.
        engine.js("scrollTo(0, 0); 0")
        time.sleep(0.5)
        first = engine.client.call("screenshot", timeout=20)["dataBase64"]
        time.sleep(0.5)
        second = engine.client.call("screenshot", timeout=20)["dataBase64"]
        expect(first != second and base64.b64decode(first),
               "the screenshots off the desktop are not live")
        expect(not probe.desk.visible_windows(), "the input opened a window")
    finally:
        engine.stop()


def check_new_windows(probe):
    engine = Engine(probe, "windows")
    try:
        engine.client.call("setExtensionAutomation", {"enabled": True})
        extension = make_extension(engine.work)
        loaded = engine.client.call("loadExtensions",
                                    {"folders": [extension]})["loaded"]
        engine.presence(False)
        time.sleep(0.5)
        opened = {}
        engine.click("Probe menu")
        time.sleep(0.8)
        opened["select menu"] = probe.desk.visible_windows()
        engine.client.call("press", {"ref": engine.element("Probe menu")["ref"],
                                     "key": "Escape", "humanInput": False})
        # The click lets the page open a popup. A page with an open file
        # dialog opens none, so the dialog comes later.
        main = engine.client.call("listTabs")["tabs"][0]["id"]
        engine.click("Click target")
        engine.js("window.popup = open('/popup', 'p', 'width=400,height=300'); 0")
        time.sleep(2)
        tabs = engine.client.call("listTabs")["tabs"]
        popups = [tab["title"] for tab in tabs if "/popup" in tab["url"]]
        expect(popups, "the page opened no popup: %r" % tabs)
        opened["popup window"] = probe.desk.visible_windows()
        if loaded:
            engine.client.call("runExtensionAction",
                               {"extension": loaded[0]["id"]})
            time.sleep(1.5)
            opened["extension popup"] = probe.desk.visible_windows()
        # The popup is the default tab now.
        engine.click("Probe file", main)
        time.sleep(1.5)
        opened["file dialog"] = probe.desk.visible_windows()
        shown = {name: windows for name, windows in opened.items() if windows}
        expect(not shown, "windows reached the desktop: %r" % shown)
        expect(loaded, "the extension did not load, no extension popup ran")
        engine.presence(True)
        # The held file dialog opens now, and a first dialog can take seconds.
        wait(lambda: any(popups[0][:20] in title and not title.endswith(" 0x0")
                         for title in probe.desk.visible_windows()),
             "the popup window %r did not come to the desktop" % popups[0])
    finally:
        engine.stop()


def make_extension(work):
    folder = os.path.join(work, "extension")
    os.mkdir(folder)
    for name, text in EXTENSION.items():
        with open(os.path.join(folder, name), "w") as handle:
            handle.write(text)
    return folder


def color_area(probe, color):
    """The number of screen pixels that have `color`."""
    if not hasattr(probe.desk, "screenshot"):
        raise CheckSkipped("this desk takes no screenshot")
    _, _, rows = decode_png(probe.desk.screenshot())
    return sum(row.count(color) for row in rows)


def expect_area(when, got, want):
    expect(abs(got - want) <= want * 0.03,
           "%s: %d px of the color on the screen, want %d" % (when, got, want))


def check_still_popup(probe):
    """A bubble with still content comes back with its content."""
    color_area(probe, POPUP_COLOR)
    engine = Engine(probe, "still-popup")
    try:
        engine.client.call("setExtensionAutomation", {"enabled": True})
        loaded = engine.client.call("loadExtensions", {
            "folders": [make_extension(engine.work)]})["loaded"]
        engine.client.call("runExtensionAction", {"extension": loaded[0]["id"]})
        time.sleep(2)
        shown = color_area(probe, POPUP_COLOR)
        expect(shown > 10000, "the popup opened with %d px of its color" % shown)
        for move in ("first", "second", "third"):
            engine.presence(False)
            time.sleep(1)
            expect_area("the popup off the desktop",
                        color_area(probe, POPUP_COLOR), 0)
            engine.presence(True)
            time.sleep(PLACEMENT_S)
            expect_area("the popup after the %s return" % move,
                        color_area(probe, POPUP_COLOR), shown)
    finally:
        engine.stop()


def check_pickers(probe):
    """The dialogs of the File System Access API wait for the return."""
    failed = []
    for name in ("Open picker", "Save picker"):
        engine = Engine(probe, name.split()[0].lower() + "-picker")
        try:
            engine.presence(False)
            time.sleep(0.5)
            engine.click(name)
            time.sleep(3)
            windows = probe.desk.visible_windows()
            if windows:
                failed.append("%s off the desktop showed %r" % (name, windows))
                continue
            expect(engine.js("picked") == [], "%s off the desktop ended: %r" % (
                name, engine.js("picked")))
            engine.presence(True)
            # The file panel of macOS belongs to another process.
            if sys.platform != "darwin":
                wait(lambda: len(probe.desk.visible_windows()) > 1 or
                     getattr(probe.desk, "dialog_waits", bool)(),
                     "the dialog of %s did not open after the return" % name)
                expect(engine.js("picked") == [], "%s ended at the return: %r" % (
                    name, engine.js("picked")))
        finally:
            engine.stop()
    expect(not failed, "; ".join(failed))


def check_picker_of_closed_window(probe):
    """A dialog whose window closed off the desktop never opens."""
    engine = Engine(probe, "closed-picker")
    try:
        engine.click("Click target")
        engine.js("window.popup = open('/page', 'p', 'width=900,height=500'); 0")
        time.sleep(3)
        popup = engine.client.call("listTabs")["tabs"][-1]["id"]
        engine.presence(False)
        time.sleep(0.5)
        engine.click("Open picker", popup)
        time.sleep(1)
        windows = probe.desk.visible_windows()
        expect(not windows, "the picker off the desktop showed %r" % windows)
        engine.client.call("closeTab", {"tab": popup})
        engine.presence(True)
        time.sleep(5)
        windows = probe.desk.visible_windows()
        expect(len(windows) == 1, "the windows after the return: %r" % windows)
    finally:
        engine.stop()


def small_window_engine(probe, name):
    """A window far below the claimed screen, so it has room to grow."""
    return Engine(probe, name, extra=["--window-size=900,600"],
                  config=render(get_device(LARGE_DEVICE), ENGINE_MAJOR))


def grown(reading, growth):
    """The page() reading of a window that is larger by `growth`."""
    parts = reading.split(",")
    sizes = [int(part) + growth[i % 2] for i, part in enumerate(parts[:4])]
    return ",".join([str(size) for size in sizes] + parts[4:])


def state_change(probe, name, start, end):
    """A window state gives the page the same size on the desktop, off it and
    after a return. `start` and `end` change the state of the engine."""
    color_area(probe, SWATCH)
    engine = small_window_engine(probe, name)

    def read(change=None, seconds=1.5):
        if change:
            change(engine)
        time.sleep(seconds)
        return engine.js("page()")

    def same(when, got, want):
        expect(got == want, "%s the page reads %s (inner, outer, fullscreen), "
               "want %s" % (when, got, want))
    try:
        engine.client.call("loadExtensions",
                           {"folders": [make_extension(engine.work)]})
        engine.client.call("navigate", {"url": probe.server.base + "/page"})
        normal, small = read(seconds=2), color_area(probe, SWATCH)
        large, area = read(start), color_area(probe, SWATCH)
        expect(large != normal, "the state changed no size: " + large)
        same("restored on the desktop", read(end), normal)
        engine.presence(False)
        time.sleep(PLACEMENT_S)
        same("off the desktop", read(start), large)
        same("restored off the desktop", read(end), normal)
        same("off the desktop again", read(start), large)
        engine.presence(True)
        for when in ("after the return", "after the placement"):
            same(when, read(seconds=PLACEMENT_S), large)
            expect_area(when, color_area(probe, SWATCH), area)
        engine.presence(False)
        same("hidden in the state", read(seconds=PLACEMENT_S), large)
        engine.presence(True)
        same("after a second return", read(seconds=PLACEMENT_S), large)
        restored = read(end)
        growth = getattr(probe.desk, "restore_growth", (0, 0))
        expect(restored in (normal, grown(normal, growth)),
               "restored after the return the page reads %s, want %s" % (
                   restored, normal))
        expect_area("restored", color_area(probe, SWATCH), small)
    finally:
        engine.stop()


def check_page_fullscreen(probe):
    state_change(probe, "page-fullscreen",
                 lambda engine: engine.click("Go fullscreen"),
                 lambda engine: engine.js("document.exitFullscreen(); 0"))


def check_window_maximize(probe):
    def ask(state):
        return lambda engine: engine.js(
            "postMessage({windowState: '%s'}); 0" % state)
    state_change(probe, "window-maximize", ask("maximized"), ask("normal"))


def check_larger_placement(probe):
    """A desktop that gives the window more room at a return changes no value
    of the page, also after a navigation, and never draws it larger."""
    color_area(probe, SWATCH)
    failed = []
    for growth in ((0, 200), (430, 340)):
        engine = small_window_engine(probe, "larger-%d" % growth[0])
        try:
            before, area = engine.js("page()"), color_area(probe, SWATCH)
            width, height = engine_frame(probe)
            engine.presence(False)
            time.sleep(1)
            engine.presence(True)
            time.sleep(0.5)
            probe.desk.resize_window(width + growth[0], height + growth[1])
            time.sleep(PLACEMENT_S)
            for when in ("after the placement", "after a navigation"):
                reading = (engine.js("page()"), color_area(probe, SWATCH))
                if reading != (before, area):
                    failed.append("%s by %r the page and its swatch read %r, "
                                  "want %r" % (when, growth, reading,
                                               (before, area)))
                engine.client.call("navigate", {
                    "url": probe.server.base + "/page"})
                time.sleep(1.5)
        finally:
            engine.stop()
    expect(not failed, "; ".join(failed))


def engine_frame(probe):
    """The width and the height of the one window on the desk."""
    size = probe.desk.visible_windows()[0].rsplit(" ", 1)[1]
    return tuple(int(part) for part in size.split("x"))


def check_bounds_after_hide(probe):
    """A resize right after a hide is a resize, not the placement."""
    engine = Engine(probe, "bounds-after-hide")

    def inner():
        return engine.js("[innerWidth, innerHeight]")
    try:
        width, height = inner()
        engine.js("events.length = 0; 0")
        engine.presence(False)
        bounds = engine.client.call("getWindowBounds")["bounds"]
        bounds["width"] -= 200
        bounds["height"] -= 100
        engine.client.call("setWindowBounds", {"bounds": bounds})
        time.sleep(1)
        want = [width - 200, height - 100]
        expect(inner() == want, "the page reads %r after a resize, want %r" % (
            inner(), want))
        expect(any(e[1] == "resize" for e in engine.js("events")),
               "the page got no resize event")
        engine.presence(True)
        time.sleep(PLACEMENT_S)
        expect(inner() == want, "the return changed the page from %r to %r" % (
            want, inner()))
    finally:
        engine.stop()


def check_start_off(probe):
    engine = Engine(probe, "start-off", extra=["--antidetect-off-desktop"])
    try:
        windows = probe.desk.visible_windows()
        expect(not windows, "a start off the desktop showed %r" % windows)
        off = engine.values()
        expect(off["focus"] is True, "the page has no focus off the desktop")
        engine.js("events.length = 0; 0")
        engine.presence(True)
        time.sleep(PLACEMENT_S)
        windows = probe.desk.visible_windows()
        expect(len(windows) == 1, "the first show gave %r" % windows)
        changed = differences(off, engine.values())
        expect(not changed, "the first show changed %s" % json.dumps(changed))
        events = engine.js("events")
        expect(not events, "the first show gave events %s" % json.dumps(events))
    finally:
        engine.stop()


def check_reduced_motion(probe):
    for claimed in (False, True):
        config = json.loads(json.dumps(probe.config))
        config.setdefault("media", {})["prefersReducedMotion"] = claimed
        engine = Engine(probe, "motion-%s" % claimed, config=config)
        try:
            media = engine.js("matchMedia('(prefers-reduced-motion: reduce)')"
                              ".matches")
            expect(media is claimed, "the media query reads %r with the "
                   "config %r and the host set to reduce" % (media, claimed))
            probe.server.hints.clear()
            for _ in range(2):
                engine.client.call("navigate", {"url": probe.server.base +
                                                "/hint"})
            want = "reduce" if claimed else "no-preference"
            expect(want in probe.server.hints, "Sec-CH-Prefers-Reduced-Motion "
                   "read %r, want %s" % (probe.server.hints, want))
        finally:
            engine.stop()


def check_smaller_desktop(probe):
    width, height = probe.desk.size
    device = getattr(probe.desk, "large_device", LARGE_DEVICE)
    config = render(get_device(device), ENGINE_MAJOR)
    screen = config["screen"]
    if width >= screen["availWidth"] and height >= screen["availHeight"]:
        raise CheckSkipped("the desktop %dx%d holds the claimed window %dx%d; "
                           "run with --size 1280x720" % (
                               width, height, screen["availWidth"],
                               screen["availHeight"]))
    engine = Engine(probe, "smaller", config=config,
                    extra=["--antidetect-off-desktop"])
    try:
        off = engine.values()
        engine.js("events.length = 0; 0")
        engine.presence(True)
        time.sleep(PLACEMENT_S)
        changed = differences(off, engine.values())
        expect(not changed, "the smaller desktop changed %s" % json.dumps(
            changed))
        time.sleep(PLACEMENT_S)
        probe.desk.resize_window(width - 200, height - 100)
        wait(lambda: any(e[1] == "resize" for e in engine.js("events")),
             "a resize by the person gave the page no resize event")
        expect(engine.values()["inner"] != off["inner"],
               "the page kept its size after the person resized the window")
    finally:
        engine.stop()


CHECKS = [check_move_loop, check_page_state, check_values, check_events,
          check_rate, check_live_after_return, check_agent_input,
          check_new_windows, check_start_off, check_reduced_motion,
          check_smaller_desktop, check_still_popup, check_pickers,
          check_picker_of_closed_window, check_page_fullscreen,
          check_window_maximize, check_larger_placement,
          check_bounds_after_hide]


def parse_options(argv):
    options = {"platform": "wayland", "backend": "default", "rate": 50.0,
               "size": (1920, 1080), "desk": "kwin", "refresh": 60,
               "only": None}
    names = {c.__name__[len("check_"):] for c in CHECKS}
    index = 0
    while index < len(argv):
        name, value = argv[index], argv[index + 1] if index + 1 < len(argv) else ""
        index += 2
        if name == "--platform" and value in ("wayland", "x11"):
            options["platform"] = value
        elif name == "--backend" and value in ("default", "vulkan"):
            options["backend"] = value
        elif name == "--rate" and value.replace(".", "", 1).isdigit():
            options["rate"] = float(value)
        elif name == "--size" and "x" in value:
            options["size"] = tuple(int(part) for part in value.split("x"))
        elif name == "--desk" and value in ("kwin", "gnome"):
            options["desk"] = value
        elif name == "--refresh" and value.isdigit():
            options["refresh"] = int(value)
        elif name == "--only" and set(value.split(",")) <= names:
            options["only"] = set(value.split(","))
        else:
            raise ValueError("bad option %s %r; checks: %s" % (
                name, value, ", ".join(sorted(names))))
    return options


def main(argv):
    if len(argv) < 1:
        print(__doc__, file=sys.stderr)
        return 2
    try:
        options = parse_options(argv[1:])
    except ValueError as error:
        print("presence-probe: %s" % error, file=sys.stderr)
        return 2
    probe = Probe(argv[0], options)
    failed = 0
    try:
        probe.desk.start()
        for check in CHECKS:
            name = check.__name__[len("check_"):]
            if options["only"] and name not in options["only"]:
                continue
            try:
                check(probe)
            except CheckSkipped as reason:
                print("SKIP %s: %s" % (name, reason))
                continue
            except (CheckFailed, EngineError, OSError, KeyError,
                    RuntimeError) as error:
                print("FAIL %s: %s" % (name, error))
                failed += 1
                continue
            print("PASS " + name)
    finally:
        probe.desk.stop()
        probe.close()
    print("presence-probe %s: %s" % (options["platform"],
                                     "%d failed" % failed if failed else
                                     "every check passed"))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
