"""The frame, load state, cookie, dialog and drag checks of browser-client
spec 3.3 (D5 to D8, navigate status, the drag gesture).

verify_automation.py runs each check of PAGE_CHECKS on its own engine. One
http server listens on 127.0.0.1 and a second on 127.0.0.2, a second site,
so a frame from it runs out of process.
"""

import base64
import http.server
import socket
import threading
import time

from automation_client import EngineError
from input_probe import centre, human_path
from png_codec import decode_png

FRAMES_HTML = """<!doctype html><html><head><title>frames probe</title><style>
body { margin: 0; }
iframe { position: absolute; }
#cross { left: 100px; top: 150px; width: 300px; height: 200px;
  border: 7px solid #000; padding: 5px; }
#same { left: 500px; top: 150px; width: 200px; height: 100px;
  border: 3px solid #000; }
#hidden { left: 0; top: 420px; width: 100px; height: 50px;
  visibility: hidden; }
</style></head><body>
<iframe id="cross" name="cross" src="CROSS/pg/child.html"></iframe>
<iframe id="same" name="same" src="/pg/child.html"></iframe>
<iframe id="hidden" name="hidden" src="/pg/child.html"></iframe>
</body></html>"""

CHILD_HTML = b"""<!doctype html><html><head><title>child frame</title><style>
html, body { margin: 0; height: 100%; background: #00ff00; }
#b { position: absolute; left: 20px; top: 30px; width: 100px; height: 40px;
  background: #ff0000; border: 0; }
</style></head><body><button id="b" aria-label="Child button"
  onclick="window.clicked = (window.clicked || 0) + 1"></button></body></html>"""

NAV_A_HTML = b"""<!doctype html><html><head><title>nav a</title></head><body>
<a href="/pg/nav-b.html" style="position:absolute;left:50px;top:50px;
  font-size:30px">Go to B</a></body></html>"""

NAV_B_HTML = b"""<!doctype html><html><head><title>nav b</title></head>
<body><p>Page B</p></body></html>"""

DRAG_HTML = b"""<!doctype html><html><head><title>drag probe</title></head>
<body style="margin:0;height:900px"><script>
window.__log = [];
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'mousemove']) {
  document.addEventListener(type, e => window.__log.push({type: e.type,
    x: e.clientX, y: e.clientY, buttons: e.buttons, trusted: e.isTrusted}));
}
</script></body></html>"""

# The frame sits under a rounded clip, so the browser asks the page renderer
# which frame a press hits.
ROUNDED_HTML = """<!doctype html><html><head><title>rounded frame</title><style>
html, body { margin: 0; height: 100%; }
iframe { position: fixed; left: 700px; top: 60px; width: 300px; height: 200px;
  border: 0; border-radius: 12px; }
</style></head><body>
<iframe name="cross" src="CROSS/pg/child.html"></iframe><script>
window.__presses = [];
addEventListener('mousedown', e => window.__presses.push([e.clientX, e.clientY]));
</script></body></html>"""

PLAIN_HTML = b"""<!doctype html><html><head><title>plain</title></head>
<body>plain</body></html>"""

MISSING_HTML = b"""<!doctype html><html><head><title>missing</title></head>
<body>no such page</body></html>"""



def dead_url():
    """A URL on a port that refuses: bound once, then closed."""
    probe = socket.socket()
    probe.bind(("127.0.0.1", 0))
    port = probe.getsockname()[1]
    probe.close()
    return "http://127.0.0.1:%d/" % port


class PageServer:
    """The probe pages, on two sites, and the Cookie header of each echo."""

    def __init__(self):
        self.cookies = []
        server = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                path = self.path.partition("?")[0]
                pages = {
                    "/pg/frames.html": FRAMES_HTML.replace(
                        "CROSS", server.cross).encode(),
                    "/pg/child.html": CHILD_HTML,
                    "/pg/rounded.html": ROUNDED_HTML.replace(
                        "CROSS", server.cross).encode(),
                    "/pg/nav-a.html": NAV_A_HTML,
                    "/pg/nav-b.html": NAV_B_HTML,
                    "/pg/drag.html": DRAG_HTML,
                    "/pg/plain.html": PLAIN_HTML,
                }
                status, body = 200, pages.get(path)
                if path == "/pg/cookie-echo":
                    server.cookies.append(self.headers.get("Cookie", ""))
                    body = PLAIN_HTML
                if body is None:
                    status, body = 404, MISSING_HTML
                self.send_response(status)
                self.send_header("Content-Type", "text/html")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)

        self.servers = []
        for host in ("127.0.0.1", "127.0.0.2"):
            httpd = http.server.ThreadingHTTPServer((host, 0), Handler)
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            self.servers.append(httpd)
        self.base, self.cross = ("http://%s:%d" % httpd.server_address
                                 for httpd in self.servers)

    def close(self):
        for httpd in self.servers:
            httpd.shutdown()
            httpd.server_close()


def load(client, url):
    result = client.call("navigate", {"url": url})
    client.call("waitForLoadState", {"state": "load", "timeoutMs": 10000})
    return result


def page(client, script, frame_id=None):
    params = {"script": script, "world": "main"}
    if frame_id:
        params["frameId"] = frame_id
    return client.call("evaluate", params)["json"]


def wait_until(test, detail, timeout=10):
    deadline = time.time() + timeout
    value = None
    while time.time() < deadline:
        value = test()
        if value:
            return value
        time.sleep(0.1)
    raise AssertionError("%s; last seen %r" % (detail, value))


def box_near(box, want, tolerance=1.0):
    return box is not None and all(
        abs(box[key] - value) <= tolerance
        for key, value in zip(("x", "y", "width", "height"), want))


def engine_error(call, *args):
    """The error code of a call that must fail."""
    try:
        call(*args)
    except EngineError as error:
        return error.code
    raise AssertionError("the call gave a result")


def shot(client, params):
    data = client.call("screenshot", params)["dataBase64"]
    return decode_png(base64.b64decode(data))


def frame_shot(client, frame_id, rgb):
    """Width, height and centre pixel of a frame shot whose centre is rgb."""
    width, height, rows = shot(client, {"frameId": frame_id})
    centre = rows[height // 2][width // 2]
    return (width, height, centre) if is_colour(centre, rgb) else None


def is_colour(pixel, rgb):
    return all(abs(a - b) < 40 for a, b in zip(pixel, rgb))


def loaded_frames(client, count):
    frames = client.call("listFrames")["frames"]
    done = len(frames) == count and all(f["loadState"] == "load"
                                        for f in frames)
    return frames if done else None


def frame_changes(client, since):
    events = client.call("readFrameEvents", {"since": since})["events"]
    changes = [e for e in events if e["kind"] in ("attached", "detached")]
    return changes if len(changes) >= 2 else None


# Checks: each takes (expect, client, server) and raises through expect.


def frames_box(expect, client, server):
    load(client, server.base + "/pg/frames.html")
    frames = wait_until(lambda: loaded_frames(client, 4),
                        "the probe page did not list 4 loaded frames")
    expect([f["name"] for f in frames] == ["", "cross", "same", "hidden"],
           "frame order %r" % frames)
    main, cross, same, hidden = frames
    expect("parentFrameId" not in main and main["visible"],
           "main frame %r" % main)
    expect(cross["isOOPIF"] and cross["origin"] == server.cross and
           cross["parentFrameId"] == main["frameId"] and cross["visible"] and
           box_near(cross["box"], (112, 162, 300, 200)),
           "cross frame %r" % cross)
    expect(not same["isOOPIF"] and same["visible"] and
           box_near(same["box"], (503, 153, 200, 100)),
           "same-site frame %r" % same)
    expect(not hidden["visible"], "a visibility:hidden frame %r" % hidden)
    snapshot = client.call("snapshot")
    for frame, want in ((cross, (132, 192, 100, 40)),
                        (same, (523, 183, 100, 40))):
        buttons = [e for e in snapshot["elements"]
                   if e["ref"].startswith(frame["frameId"] + "n") and
                   e["name"] == "Child button"]
        expect(buttons and box_near(buttons[0]["box"], want),
               "snapshot box in %s: %r" % (frame["name"], buttons))
    host = page(client, "location.host", cross["frameId"])
    expect(host == server.cross.split("//")[1], "evaluate in frame: " + host)
    isolated = client.call("evaluate", {"script": "document.title",
                                        "frameId": cross["frameId"]})
    expect(isolated["json"] == "child frame", "isolated %r" % isolated)
    # The load event comes before the first paint of an out-of-process frame:
    # a shot taken at once can show the white of the empty surface.
    width, height, centre = wait_until(
        lambda: frame_shot(client, cross["frameId"], (0, 255, 0)),
        "the cross-origin frame shot never showed its green page", timeout=5)
    expect(abs(width / height - 1.5) < 0.05,
           "frame shot %dx%d centre %r" % (width, height, centre))
    width, height, rows = shot(client, {"frameId": cross["frameId"],
                                        "clip": {"x": 132, "y": 192,
                                                 "width": 100, "height": 40}})
    expect(abs(width / height - 2.5) < 0.1 and
           is_colour(rows[height // 2][width // 2], (255, 0, 0)),
           "button shot %dx%d centre %r" % (width, height,
                                            rows[height // 2][width // 2]))
    client.call("dispatchGesture", {"gesture": {
        "type": "pointer", "touch": False, "pointer": {
            "kind": "click", "button": "left",
            "path": human_path((40, 40), (182, 212))}}})
    wait_until(lambda: page(client, "window.clicked", cross["frameId"]) == 1,
               "the click in the cross-origin frame did not land")
    code = engine_error(client.call, "evaluate",
                        {"script": "1", "frameId": "f999999"})
    expect(code == "no_such_frame", "unknown frame gave " + code)
    code = engine_error(client.call, "screenshot",
                        {"clip": {"x": 5000, "y": 5000, "width": 10,
                                  "height": 10}})
    expect(code == "out_of_viewport", "off-viewport clip gave " + code)


def main_events(client, since):
    events = client.call("readFrameEvents", {"since": since})["events"]
    return [e for e in events if e["isMainFrame"]]


def load_state(expect, client, server):
    load(client, server.base + "/pg/nav-a.html")
    before = client.call("readLoadState")
    expect(before["phase"] == "load" and before["status"] == 200 and
           before["url"].endswith("/pg/nav-a.html"), "before %r" % before)
    cursor = client.call("readFrameEvents", {})["cursor"]
    link = [e for e in client.call("snapshot")["elements"]
            if e["name"] == "Go to B"]
    expect(link, "no link in the snapshot")
    client.call("dispatchGesture", {"gesture": {
        "type": "pointer", "touch": False, "pointer": {
            "kind": "click", "button": "left",
            "path": human_path((10, 10), centre(link[0]))}}})
    after = client.call("waitForLoadState", {
        "state": "load", "timeoutMs": 10000,
        "minNavigationCount": before["navigationCount"] + 1})
    expect(after["url"].endswith("/pg/nav-b.html") and
           after["navigationCount"] == before["navigationCount"] + 1 and
           after["phase"] == "load", "after the click %r" % after)
    kinds = [e["kind"] for e in main_events(client, cursor)
             if e.get("url", "").endswith("/pg/nav-b.html")]
    expect(kinds == ["navigationStarted", "committed", "domContentLoaded",
                     "load"], "main frame events %r" % kinds)
    idle = client.call("waitForLoadState", {"state": "networkidle",
                                            "timeoutMs": 5000})
    expect(idle["idle"], "networkidle gave %r" % idle)
    code = engine_error(client.call, "waitForLoadState", {
        "state": "load", "timeoutMs": 300,
        "minNavigationCount": after["navigationCount"] + 5})
    expect(code == "timeout", "a short wait gave " + code)
    cursor = client.call("readFrameEvents", {})["cursor"]
    page(client, "const f = document.createElement('iframe'); f.name = 'dyn';"
                 "document.body.append(f); setTimeout(() => f.remove(), 300)")
    dyn = wait_until(lambda: frame_changes(client, cursor),
                     "no attached and detached events")
    expect(dyn[0]["kind"] == "attached" and dyn[0]["name"] == "dyn" and
           dyn[1]["kind"] == "detached" and
           dyn[1]["frameId"] == dyn[0]["frameId"], "frame events %r" % dyn)
    waiting = client.send("waitForLoadState", {
        "state": "load", "timeoutMs": 10000,
        "minNavigationCount": after["navigationCount"] + 1})
    code = engine_error(client.call, "navigate", {"url": dead_url()})
    expect(code == "navigation_failed", "a dead URL gave " + code)
    code = engine_error(client.wait, waiting)
    expect(code == "navigation_failed", "the wait gave " + code)
    state = client.call("readLoadState")
    expect(state["lastNetError"] == "ERR_CONNECTION_REFUSED" and
           state["navigationCount"] == after["navigationCount"],
           "after the failure %r" % state)


def navigate_status(expect, client, server):
    result = load(client, server.base + "/pg/missing")
    expect(result.get("status") == 404, "a 404 page gave %r" % result)
    expect(client.call("readLoadState").get("status") == 404,
           "the load state has no 404")
    result = load(client, server.base + "/pg/plain.html")
    expect(result.get("status") == 200, "a page gave %r" % result)
    result = client.call("navigate", {"url": "data:text/html,<p>x</p>"})
    expect("status" not in result, "a data: URL gave %r" % result)
    try:
        client.call("navigate", {"url": dead_url()})
    except EngineError as error:
        expect(error.code == "navigation_failed" and
               "ERR_CONNECTION_REFUSED" in str(error),
               "a dead URL gave %r" % error)
    else:
        raise AssertionError("a dead URL navigated")


def cookie_write(expect, client, server):
    load(client, server.base + "/pg/plain.html")
    results = client.call("setCookies", {"cookies": [
        {"name": "adxhttp", "value": "v1", "domain": "127.0.0.1",
         "path": "/", "httpOnly": True, "sameSite": "Lax",
         "expires": time.time() + 3600},
        {"name": "adxsite", "value": "v2", "url": server.base + "/"},
        {"name": "adxbad", "value": "x", "url": server.base + "/",
         "domain": ".example.com"},
    ]})["results"]
    expect([r["name"] for r in results] == ["adxhttp", "adxsite", "adxbad"] and
           results[0]["ok"] and results[1]["ok"] and not results[2]["ok"] and
           results[2]["reason"].startswith("EXCLUDE_"),
           "setCookies gave %r" % results)
    load(client, server.base + "/pg/cookie-echo")
    sent = server.cookies[-1]
    expect("adxhttp=v1" in sent and "adxsite=v2" in sent,
           "the next request sent Cookie: %r" % sent)
    script_view = page(client, "document.cookie")
    expect("adxhttp" not in script_view and "adxsite=v2" in script_view,
           "document.cookie is %r" % script_view)
    jar = client.call("getCookies", {"urls": [server.base + "/"]})["cookies"]
    stored = [c for c in jar if c["name"] == "adxhttp"]
    expect(stored and stored[0]["httpOnly"] and stored[0]["expires"] > 0 and
           stored[0]["domain"] == "127.0.0.1", "stored %r" % stored)
    again = client.call("setCookies", {"cookies": jar})["results"]
    expect(all(r["ok"] for r in again), "a getCookies jar went back as %r" %
           again)
    removed = client.call("clearCookies", {"name": "adxhttp"})["removed"]
    expect(removed == 1, "clearCookies by name removed %d" % removed)
    removed = client.call("clearCookies", {"domain": "127.0.0.1"})["removed"]
    left = client.call("getCookies", {"urls": [server.base + "/"]})["cookies"]
    expect(removed >= 1 and not left, "clearCookies by domain left %r" % left)


def dialog_runs(client, since):
    return client.call("readDialogs", {"since": since})["dialogs"]


def dialog_policy(expect, client, server):
    load(client, server.base + "/pg/plain.html")
    expect(client.call("setDialogPolicy", {"action": "dismiss"}) ==
           {"ok": True}, "setDialogPolicy did not answer ok")
    cursor = client.call("readDialogs", {})["cursor"]
    page(client, "setTimeout(() => { const t = performance.now();"
                 "alert('hello adx'); window.alertMs = performance.now() - t;"
                 "window.confirmed = confirm('sure?'); }, 0); 1")
    took = wait_until(lambda: page(client, "window.alertMs"),
                      "the alert did not close", timeout=8)
    expect(700 <= took <= 2900, "the alert closed after %.0f ms" % took)
    expect(wait_until(lambda: page(client, "window.confirmed === false"),
                      "the confirm did not close", timeout=8),
           "confirm was not dismissed")
    dialogs = dialog_runs(client, cursor)
    expect([(d["type"], d["message"], d["outcome"], d["action"])
            for d in dialogs] ==
           [("alert", "hello adx", "dismissed", "dismiss"),
            ("confirm", "sure?", "dismissed", "dismiss")],
           "history %r" % dialogs)
    delay = dialogs[0]["closedAt"] - dialogs[0]["openedAt"]
    expect(800 <= delay <= 2600 and dialogs[0]["url"].endswith("/plain.html"),
           "history delay %.0f ms, %r" % (delay, dialogs[0]))
    client.call("setDialogPolicy", {"action": "accept", "promptText": "typed",
                                    "minDelayMs": 200, "maxDelayMs": 300})
    cursor = client.call("readDialogs", {})["cursor"]
    page(client, "setTimeout(() => { window.answer = prompt('name?', 'def');"
                 "}, 0); 1")
    answer = wait_until(lambda: page(client, "window.answer"),
                        "the prompt did not close")
    accepted = dialog_runs(client, cursor)
    expect(answer == "typed" and accepted[0]["outcome"] == "accepted" and
           accepted[0]["promptText"] == "typed" and
           accepted[0]["defaultPrompt"] == "def",
           "prompt gave %r, history %r" % (answer, accepted))
    client.call("setDialogPolicy", {"action": "show"})


def beforeunload_dismiss(expect, client, server):
    """Under dismiss, a leave-page warning is accepted and navigate leaves."""
    load(client, server.base + "/pg/drag.html")
    # Chrome shows a beforeunload dialog only after a user activation.
    wait_until(lambda: press_lands(client), "no press reached the page")
    expect(page(client, "navigator.userActivation.hasBeenActive"),
           "the press gave no user activation")
    page(client, "addEventListener('beforeunload', e => {"
                 " e.preventDefault(); e.returnValue = ''; }); 1")
    client.call("setDialogPolicy", {"action": "dismiss", "minDelayMs": 200,
                                    "maxDelayMs": 300})
    cursor = client.call("readDialogs", {})["cursor"]
    result = client.call("navigate", {"url": server.base + "/pg/plain.html"})
    expect(result["url"].endswith("/pg/plain.html"),
           "navigate under a leave-page warning gave %r" % result)
    dialogs = dialog_runs(client, cursor)
    expect([(d["type"], d["outcome"], d["action"]) for d in dialogs] ==
           [("beforeunload", "accepted", "dismiss")], "history %r" % dialogs)
    expect(page(client, "document.title") == "plain",
           "the tab did not leave the page")
    client.call("setDialogPolicy", {"action": "show"})


def pointer_log(client):
    log = page(client, "window.__log")
    return log if any(e["type"] == "pointerup" for e in log) else None


def press_lands(client):
    """Clicks a corner and tells whether the page saw the press."""
    page(client, "window.__log.length = 0")
    client.call("dispatchGesture", {"gesture": {
        "type": "pointer", "touch": False, "pointer": {
            "kind": "click", "button": "left",
            "path": [{"x": 10, "y": 850, "offsetMs": 0}]}}})
    time.sleep(0.3)
    return any(e["type"] == "pointerdown" for e in page(client, "window.__log"))


def drag_gesture(expect, client, server):
    load(client, server.base + "/pg/drag.html")
    # A fresh headful window on the private display drops the presses of its
    # first seconds (seen for clicks too), so the drag waits for a
    # press that lands.
    wait_until(lambda: press_lands(client), "no press reached the page")
    page(client, "window.__log.length = 0")
    start, end = (100, 100), (400, 300)
    client.call("dispatchGesture", {"gesture": {
        "type": "pointer", "touch": False, "pointer": {
            "kind": "drag", "button": "left", "path": human_path(start, end)}}})
    log = wait_until(lambda: pointer_log(client),
                     "no pointerup after the drag")
    names = [e["type"] for e in log]
    down = names.index("pointerdown")
    up = names.index("pointerup")
    held = [e for e in log[down + 1:up] if e["type"] == "pointermove"]
    expect(all(e["trusted"] for e in log), "an untrusted event in %r" % log)
    expect(abs(log[down]["x"] - start[0]) <= 1.5 and
           abs(log[down]["y"] - start[1]) <= 1.5 and log[down]["buttons"] == 1,
           "pointerdown %r" % log[down])
    expect(len(held) >= 5 and all(e["buttons"] == 1 for e in held),
           "moves with the button held: %r" % held)
    expect(abs(log[up]["x"] - end[0]) <= 1.5 and
           abs(log[up]["y"] - end[1]) <= 1.5 and log[up]["buttons"] == 0,
           "pointerup %r" % log[up])


def scaled_frame_press(expect, client, server, press):
    """A real press reaches a cross-process frame under a rounded clip on a
    page that the emulation draws scaled. press(x, y) presses and releases the
    left button at a screen point."""
    bounds = client.call("getWindowBounds")["bounds"]
    bounds = client.call("setWindowBounds", {"bounds": bounds,
                                             "state": "maximized"})["bounds"]
    time.sleep(1)
    load(client, server.base + "/pg/rounded.html")
    frame = wait_until(lambda: loaded_frames(client, 2),
                       "the probe page did not list 2 loaded frames")[1]
    expect(frame["isOOPIF"], "the frame runs in the page process: %r" % frame)
    # The page drops a press that comes before its first paint.
    time.sleep(1)
    # Two presses on the page give the screen point of a page point.
    first = (bounds["x"] + 150, bounds["y"] + bounds["height"] * 0.55)
    second = (bounds["x"] + 450, bounds["y"] + bounds["height"] * 0.75)
    press(*first)
    press(*second)
    seen = wait_until(
        lambda: len(page(client, "window.__presses")) == 2 and
        page(client, "window.__presses"), "the page did not get 2 presses")
    scale = (second[0] - first[0]) / (seen[1][0] - seen[0][0])
    expect(scale > 1.05, "the page is not drawn scaled (scale %.3f), so the "
           "check proves nothing: make the window larger than the claimed "
           "screen" % scale)
    # The centre of the button of CHILD_HTML, in page CSS pixels.
    target = (frame["box"]["x"] + 70, frame["box"]["y"] + 50)
    press(first[0] + (target[0] - seen[0][0]) * scale,
          first[1] + (target[1] - seen[0][1]) * scale)
    wait_until(lambda: page(client, "window.clicked", frame["frameId"]) == 1,
               "a press on the frame button at scale %.3f did not reach the "
               "frame" % scale, timeout=5)
    scaled_page_gesture(expect, client)


def scaled_page_gesture(expect, client):
    """On the scaled page of scaled_frame_press, a replayed click lands at its
    page point, and the frame boxes stay in page CSS pixels."""
    main, frame = client.call("listFrames")["frames"]
    # The scale fits the page width here, so the box is as wide as the page.
    width = page(client, "innerWidth")
    expect(abs(main["box"]["width"] - width) <= 1.5,
           "the top frame box %r, the page is %r wide" % (main["box"], width))
    expect(box_near(frame["box"], (700, 60, 300, 200)),
           "the frame box %r" % frame["box"])
    point = (200, 500)
    client.call("dispatchGesture", {"gesture": {
        "type": "pointer", "touch": False, "pointer": {
            "kind": "click", "button": "left",
            "path": human_path((40, 40), point)}}})
    seen = wait_until(lambda: len(page(client, "window.__presses")) == 3 and
                      page(client, "window.__presses")[-1],
                      "the page did not get the replayed click")
    expect(abs(seen[0] - point[0]) <= 1.5 and abs(seen[1] - point[1]) <= 1.5,
           "a replayed click at %r reached the page at %r" % (point, seen))
    button = next(e for e in client.call("snapshot")["elements"]
                  if e["ref"].startswith(frame["frameId"] + "n") and
                  e["name"] == "Child button")
    client.call("click", {"ref": button["ref"], "humanInput": False})
    wait_until(lambda: page(client, "window.clicked", frame["frameId"]) == 2,
               "a replayed click on the frame button did not reach it",
               timeout=5)


PAGE_CHECKS = [
    ("frames_box", frames_box),
    ("load_state", load_state),
    ("navigate_status", navigate_status),
    ("cookie_write", cookie_write),
    ("dialog_policy", dialog_policy),
    ("beforeunload_dismiss", beforeunload_dismiss),
    ("drag_gesture", drag_gesture),
]
