"""The leader capture checks of window-synchronizer spec 3.3: input_capture,
capture_skips_replay and password_redacted.

verify_automation.py runs each body on an engine of its own. input_capture
and password_redacted need a person: XtePerson clicks and types into the
engine window on the private Xvfb through XTest (xte). Standard library only.
"""

import json
import subprocess
import time

# __adds counts every addEventListener call in the page world: the capture
# adds none (spec D1).
LEADER_HTML = """<!doctype html><html><head><title>leader probe</title><style>
html, body { margin: 0; height: 100%; overflow: hidden; }
#go { position: fixed; left: 0; top: 0; width: 100%; height: 45%; }
#name { position: fixed; left: 0; top: 50%; width: 100%; height: 15%;
  box-sizing: border-box; font-size: 24px; }
#pw { position: fixed; left: 0; top: 75%; width: 100%; height: 20%;
  box-sizing: border-box; font-size: 24px; }
</style><script>
window.__adds = 0;
const add = EventTarget.prototype.addEventListener;
EventTarget.prototype.addEventListener = function (...args) {
  window.__adds += 1;
  return add.apply(this, args);
};
</script></head><body>
<button id="go" type="button">Leader button</button>
<input id="name" type="text" aria-label="Leader name">
<input id="pw" type="password" aria-label="Leader password">
<script>
window.__clicks = 0;
document.getElementById("go").addEventListener(
    "click", () => { window.__clicks += 1; });
</script></body></html>"""

class XtePerson:
    """A person at the engine window of process pid on the private display.
    activate(x11, pid) gives the window the OS focus.

    The layout viewport of the device config can be shorter than the window
    content area, and the infobars change the toolbar height, so a share of
    the window misses the fixture. calibrate() measures the CSS to screen map
    instead, from the rest events of two pointer stops."""

    def __init__(self, x11, pid, activate):
        self.x11 = x11
        self.pid = pid
        self.activate = activate
        self.css_map = None

    def geometry(self):
        """(left, top, width, height) of the largest client window of pid."""
        best = None
        for window in self.x11.client_windows(self.pid) or ():
            out = subprocess.run(["xwininfo", "-id", window],
                                 capture_output=True, text=True, check=True)
            fields = {}
            for line in out.stdout.splitlines():
                name, _, value = line.strip().partition(":")
                if value.strip().lstrip("-").isdigit():
                    fields[name] = int(value)
            box = (fields["Absolute upper-left X"],
                   fields["Absolute upper-left Y"],
                   fields["Width"], fields["Height"])
            if best is None or box[2] * box[3] > best[2] * best[3]:
                best = box
        if best is None:
            raise AssertionError("the engine has no window on the display")
        return best

    def calibrate(self, client):
        """Sets css_map to (origin x, origin y, screen px per CSS px). The
        capture must run: the map comes from its rest events."""
        self.activate(self.x11, self.pid)
        left, top, width, height = self.geometry()
        stops = []
        for x, y in ((left + width // 3, top + height // 2),
                     (left + 2 * width // 3, top + 3 * height // 4)):
            # The limit of 2,000 is the ring size, so this is the last seq.
            cursor = client.call("readInputEvents", {"limit": 2000})["cursor"]
            xte("mousemove %d %d" % (x, y))
            events = read_until(client, lambda found: any(
                e["kind"] == "rest" for e in found), since=cursor)
            rest = next(e for e in events if e["kind"] == "rest")
            stops.append(((x, y), (rest["x"], rest["y"])))
        (screen_a, css_a), (screen_b, css_b) = stops
        scale = (screen_b[0] - screen_a[0]) / (css_b[0] - css_a[0])
        self.css_map = (screen_a[0] - css_a[0] * scale,
                        screen_a[1] - css_a[1] * scale, scale)

    def click_element(self, client, name):
        """Moves to the centre of the snapshot element named name, rests
        300 ms, then clicks the left button."""
        if self.css_map is None:
            self.calibrate(client)
        box = next(e["box"] for e in client.call("snapshot")["elements"]
                   if e["name"] == name)
        origin_x, origin_y, scale = self.css_map
        x = round(origin_x + (box["x"] + box["width"] / 2) * scale)
        y = round(origin_y + (box["y"] + box["height"] / 2) * scale)
        self.activate(self.x11, self.pid)
        xte("mousemove %d %d" % (x - 40, y - 20))
        time.sleep(0.05)
        xte("mousemove %d %d" % (x, y))
        time.sleep(0.3)
        xte("mouseclick 1")

    def type(self, text):
        xte("str " + text)

    def leave(self):
        """Parks the pointer in the corner of the 1600 by 1000 Xvfb screen
        (private_desktop.py), outside the 1200 by 900 engine window."""
        xte("mousemove 1599 999")


def xte(command):
    subprocess.run(["xte", command], check=True)


def load(client, url):
    client.call("navigate", {"url": url})
    deadline = time.time() + 10
    while time.time() < deadline:
        if client.call("evaluate", {"script": "document.readyState"}).get(
                "json") == "complete":
            return
        time.sleep(0.05)
    raise AssertionError("the page did not finish loading: " + url)


def page(client, script):
    return client.call("evaluate", {"script": script, "world": "main"})["json"]


def read_until(client, test, timeout=10, since=0):
    """Reads every event after seq since until test(events) holds."""
    events = []
    cursor = since
    deadline = time.time() + timeout
    while time.time() < deadline:
        result = client.call("readInputEvents",
                             {"since": cursor, "waitMs": 1000})
        events += result["events"]
        cursor = result["cursor"]
        if test(events):
            return events
    # The targets are long and the kinds tell the failure, so they go.
    raise AssertionError("readInputEvents never met the check; got %s" %
                         json.dumps([{k: v for k, v in e.items()
                                      if k != "target"} for e in events])[:3000])


def downs(events):
    return [e for e in events
            if e["kind"] == "pointer" and e["type"] == "down"]


def keys_with_text(events):
    return "".join(e["text"] for e in events
                   if e["kind"] == "key" and e["type"] == "down")


def input_capture(expect, client, url, person):
    """A real click and real typing reach readInputEvents with a target that
    names the fixture button, while the page gains no listener (D1). A read
    with waitMs answers at its deadline while another call answers (D2)."""
    load(client, url)
    adds = page(client, "window.__adds")
    started = client.call("startInputCapture")
    expect(isinstance(started.get("startedAt"), (int, float)),
           "startInputCapture gave %r" % started)
    person.leave()
    time.sleep(0.4)
    base = client.call("readInputEvents")["cursor"]
    pending = client.send("readInputEvents", {"since": base, "waitMs": 2000})
    begin = time.time()
    tabs = client.call("listTabs")
    expect(time.time() - begin < 1.5 and tabs["tabs"],
           "listTabs waited behind readInputEvents")
    idle = client.wait(pending)
    expect(time.time() - begin >= 1.8 and idle["events"] == [] and
           idle["capturing"] is True,
           "an idle read with waitMs 2000 gave %r after %.2f s" %
           (idle, time.time() - begin))
    person.click_element(client, "Leader button")
    events = read_until(client, lambda found: any(
        e.get("target") for e in downs(found)))
    target = next(e["target"] for e in downs(events) if e.get("target"))
    expect(target["role"] == "button" and target["name"] == "Leader button"
           and target["tag"] == "button" and target["id"] == "go",
           "the press target is %r" % target)
    expect(any(e["kind"] == "rest" for e in events),
           "no rest event before the press: %s" % json.dumps(events)[:1000])
    expect(page(client, "window.__clicks") == 1, "the page saw no click")
    person.click_element(client, "Leader name")
    person.type("abc")
    events = read_until(client, lambda found: "abc" in keys_with_text(found))
    expect(page(client, "document.getElementById('name').value") == "abc",
           "the text field did not take the typing")
    expect(page(client, "window.__adds") == adds,
           "the page gained a listener during the capture")
    expect(client.call("stopInputCapture") == {"ok": True},
           "stopInputCapture did not answer ok")
    stopped = client.call("readInputEvents", {"since": 0})
    expect(stopped["capturing"] is False,
           "readInputEvents after stop gave capturing %r" %
           stopped["capturing"])


def password_redacted(expect, client, url, person):
    """Keys typed into a password field come out as redacted events with no
    key and no text (D11)."""
    load(client, url)
    client.call("startInputCapture")
    person.click_element(client, "Leader password")
    person.type("secret7")
    events = read_until(client, lambda found: sum(
        1 for e in found if e["kind"] == "redacted") >= 7)
    expect(page(client, "document.getElementById('pw').value") == "secret7",
           "the password field did not take the typing")
    for event in events:
        if event["kind"] == "redacted":
            expect(set(event) == {"kind", "seq", "at", "tab"},
                   "a redacted event carries %r" % event)
    expect(not [e for e in events if e["kind"] in ("key", "text")],
           "a key or text event left the password field: %s" %
           json.dumps(events)[:1000])
    expect("secret" not in json.dumps(events),
           "the password text is in the events")
    client.call("stopInputCapture")


def capture_skips_replay(expect, client, url):
    """A dispatchGesture click into a capturing engine adds no event."""
    load(client, url)
    snapshot = client.call("snapshot")
    button = next(e for e in snapshot["elements"]
                  if e["name"] == "Leader button")
    box = button["box"]
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    client.call("startInputCapture")
    path = [{"x": x - 60 + 6 * i, "y": y - 30 + 3 * i, "offsetMs": 16 * i}
            for i in range(11)]
    client.call("dispatchGesture", {"gesture": {
        "type": "pointer", "touch": False,
        "pointer": {"kind": "click", "button": "left", "path": path}}})
    expect(page(client, "window.__clicks") == 1,
           "the replayed click did not reach the page")
    time.sleep(0.5)
    events = client.call("readInputEvents", {"since": 0})["events"]
    expect(events == [], "the replay came back as input: %s" %
           json.dumps(events)[:1000])
    client.call("stopInputCapture")
