"""The replay additions of window-synchronizer spec 2.6 (D5, D10, D12): key
chords, click chords, goHistory and the window bounds methods.

verify_automation.py runs each check of REPLAY_CHECKS on its own engine with
the page server of page_probe.py, as it runs PAGE_CHECKS.
"""

import os
import sys
import time
import urllib.parse

from input_probe import human_path
from page_probe import engine_error, load, page, wait_until

MAC = sys.platform == "darwin"

KEYS_HTML = """<!doctype html><html><head><title>keys probe</title></head>
<body style="margin:0"><input id="f" value="hello world" style="position:
absolute;left:50px;top:50px;width:300px;height:30px;font-size:18px">
<script>
window.__keys = [];
for (const type of ['keydown', 'keyup']) {
  document.addEventListener(type, e => window.__keys.push({type: e.type,
    key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey,
    shift: e.shiftKey, trusted: e.isTrusted}), true);
}
</script></body></html>"""

# LINK is the address of the page server's nav b page.
CLICKS_HTML = """<!doctype html><html><head><title>clicks probe</title></head>
<body style="margin:0;height:900px"><a id="l" href="LINK" style="position:
absolute;left:50px;top:50px;font-size:30px">Open B</a><button id="b"
style="position:absolute;left:50px;top:150px;width:200px;height:40px">Shift
me</button><script>
window.__log = [];
for (const type of ['keydown', 'keyup', 'mousedown', 'mouseup', 'click']) {
  document.addEventListener(type, e => window.__log.push({type: e.type,
    key: e.key || null, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey,
    shift: e.shiftKey, trusted: e.isTrusted,
    target: e.target.id || e.target.tagName}), true);
}
</script></body></html>"""
LINK_CENTRE = (100, 70)
BUTTON_CENTRE = (150, 170)
CLEAR_SPOT = (400, 600)

FIELD_CENTRE = (200, 65)
FIELD_TEXT = "hello world"
# Blink selects all on Control+A everywhere but macOS, where the Edit menu
# turns Command+A into the selectAll: command (editing_behavior.cc).
CHORD = "Meta" if MAC else "Control"
CHORD_FLAG = "meta" if MAC else "ctrl"


def data_url(html):
    return "data:text/html," + urllib.parse.quote(html)


def stroke(key, modifiers=()):
    entry = {"key": key, "dwellMs": 60, "flightMs": 40}
    if modifiers:
        entry["modifiers"] = list(modifiers)
    return entry


def press(client, *strokes):
    client.call("dispatchGesture", {"gesture": {
        "type": "keys", "keys": {"strokes": list(strokes)}}})


def field_focused(client):
    """Clicks the field and tells whether it holds focus. A fresh headful
    window drops the presses of its first seconds (page_probe.py)."""
    client.call("dispatchGesture", {"gesture": {
        "type": "pointer", "touch": False, "pointer": {
            "kind": "click", "button": "left",
            "path": human_path((20, 20), FIELD_CENTRE)}}})
    time.sleep(0.3)
    return page(client, "document.activeElement.id") == "f"


def key_log(client, count):
    log = page(client, "window.__keys")
    return log if len(log) >= count else None


def selection(client):
    # No top-level const: a second evaluate in the same page would redeclare.
    return page(client, "(f => [f.selectionStart, f.selectionEnd, f.value])"
                        "(document.getElementById('f'))")


# Checks: each takes (expect, client, server) and raises through expect.


def key_modifiers(expect, client, server):
    client.call("navigate", {"url": data_url(KEYS_HTML)})
    wait_until(lambda: field_focused(client), "the field took no focus")
    page(client, "window.__keys.length = 0")
    press(client, stroke("a", [CHORD]))
    log = wait_until(lambda: key_log(client, 4), "the chord sent no keys")
    expect(all(e["trusted"] for e in log), "an untrusted key in %r" % log)
    expect([(e["type"], e["key"]) for e in log] ==
           [("keydown", CHORD), ("keydown", "a"), ("keyup", "a"),
            ("keyup", CHORD)], "chord order %r" % log)
    expect(log[1][CHORD_FLAG] and log[2][CHORD_FLAG] and
           not log[3][CHORD_FLAG] and not log[1]["shift"],
           "the page read the modifier outside its hold: %r" % log)
    if not MAC:
        expect(selection(client) == [0, len(FIELD_TEXT), FIELD_TEXT],
               "Control+A left the selection %r" % selection(client))
    # Two modifiers go down in list order and up in reverse.
    # The press reply can come before the page reads the key up, so wait for
    # both End events before the log is cleared.
    page(client, "window.__keys.length = 0")
    press(client, stroke("End"))
    wait_until(lambda: key_log(client, 2), "End sent no keys")
    page(client, "window.__keys.length = 0")
    press(client, stroke("Home", [CHORD, "Shift"]))
    log = wait_until(lambda: key_log(client, 6), "the chord sent no keys")
    expect([(e["type"], e["key"]) for e in log] ==
           [("keydown", CHORD), ("keydown", "Shift"), ("keydown", "Home"),
            ("keyup", "Home"), ("keyup", "Shift"), ("keyup", CHORD)],
           "two-modifier order %r" % log)
    expect(log[2][CHORD_FLAG] and log[2]["shift"] and
           log[4][CHORD_FLAG] and not log[4]["shift"] and
           not log[5][CHORD_FLAG], "modifier flags %r" % log)
    if not MAC:
        expect(selection(client) == [0, len(FIELD_TEXT), FIELD_TEXT],
               "Control+Shift+Home left the selection %r" % selection(client))
    for bad in (["Hyper"], ["Shift", "Shift"], "Shift"):
        code = engine_error(client.call, "dispatchGesture", {"gesture": {
            "type": "keys", "keys": {"strokes": [
                {"key": "a", "dwellMs": 0, "flightMs": 0,
                 "modifiers": bad}]}}})
        expect(code == "invalid_params", "modifiers %r gave %s" % (bad, code))


def chord_click(client, at, modifiers=(), start=(20, 20), touch=False,
                kind="click"):
    pointer = {"kind": kind, "button": "left", "path": human_path(start, at)}
    if modifiers:
        pointer["modifiers"] = list(modifiers)
    return client.call("dispatchGesture", {"gesture": {
        "type": "pointer", "touch": touch, "pointer": pointer}})


def click_log(client, count):
    log = page(client, "window.__log")
    return log if len(log) >= count else None


def press_seen(client):
    """Clicks a clear spot and tells whether the page saw it. A fresh headful
    window drops the presses of its first seconds (page_probe.py)."""
    page(client, "window.__log.length = 0")
    chord_click(client, CLEAR_SPOT)
    time.sleep(0.3)
    return any(e["type"] == "mousedown" for e in page(client, "window.__log"))


def kinds(log):
    return [(e["type"], e["key"]) for e in log]


def new_tab_on(client, before, suffix):
    tabs = client.call("listTabs")["tabs"]
    fresh = [t for t in tabs if t["id"] not in before]
    return fresh[0] if fresh and fresh[0]["url"].endswith(suffix) else None


def click_modifiers(expect, client, server):
    """D5: a pointer gesture with modifiers holds each key around the press,
    so a chord click on a link opens a background tab and a Shift+click
    reaches the page with shiftKey."""
    html = CLICKS_HTML.replace("LINK", server.base + "/pg/nav-b.html")
    client.call("navigate", {"url": data_url(html)})
    wait_until(lambda: press_seen(client), "the page saw no press")
    home = default_tab(client)
    before = {t["id"] for t in client.call("listTabs")["tabs"]}
    page(client, "window.__log.length = 0")
    chord_click(client, LINK_CENTRE, [CHORD], start=CLEAR_SPOT)
    log = wait_until(lambda: click_log(client, 5), "the chord click sent "
                     "too few events")
    expect(all(e["trusted"] for e in log), "an untrusted event in %r" % log)
    expect(kinds(log) == [("keydown", CHORD), ("mousedown", None),
                          ("mouseup", None), ("click", None),
                          ("keyup", CHORD)], "chord click order %r" % log)
    expect(all(e[CHORD_FLAG] for e in log[1:4]) and not log[4][CHORD_FLAG] and
           not any(e["shift"] for e in log), "chord click flags %r" % log)
    opened = wait_until(lambda: new_tab_on(client, before, "/pg/nav-b.html"),
                        "the chord click opened no tab on nav b")
    try:
        expect(not opened["active"], "the chord tab came to the front: %r" %
               opened)
        still = default_tab(client)
        expect(still["id"] == home["id"] and still["url"].startswith("data:"),
               "the chord click moved the leader tab: %r" % still)
    finally:
        client.call("closeTab", {"tab": opened["id"]})
    page(client, "window.__log.length = 0")
    chord_click(client, BUTTON_CENTRE, ["Shift"], start=LINK_CENTRE)
    log = wait_until(lambda: click_log(client, 5), "the Shift click sent too "
                     "few events")
    expect(kinds(log) == [("keydown", "Shift"), ("mousedown", None),
                          ("mouseup", None), ("click", None),
                          ("keyup", "Shift")], "Shift click order %r" % log)
    expect(all(e["shift"] and e["target"] == "b" for e in log[1:4]) and
           not log[4]["shift"] and not any(e[CHORD_FLAG] for e in log),
           "Shift click flags %r" % log)
    page(client, "window.__log.length = 0")
    chord_click(client, BUTTON_CENTRE, start=CLEAR_SPOT)
    log = wait_until(lambda: click_log(client, 3), "the plain click sent too "
                     "few events")
    expect(kinds(log) == [("mousedown", None), ("mouseup", None),
                          ("click", None)] and
           not any(e["shift"] or e[CHORD_FLAG] for e in log),
           "plain click %r" % log)
    tabs = client.call("listTabs")["tabs"]
    expect(len(tabs) == len(before), "a click left extra tabs %r" % tabs)
    for bad in ({"modifiers": ["Hyper"]}, {"modifiers": ["Alt", "Alt"]},
                {"modifiers": ["Shift"], "kind": "move"},
                {"modifiers": ["Shift"], "touch": True}):
        code = engine_error(chord_click, client, BUTTON_CENTRE,
                            bad["modifiers"], CLEAR_SPOT,
                            bad.get("touch", False), bad.get("kind", "click"))
        expect(code == "invalid_params", "%r gave %s" % (bad, code))


def default_tab(client):
    tabs = client.call("listTabs")["tabs"]
    return [t for t in tabs if t["default"]][0]


def title_is(client, title):
    return page(client, "document.readyState === 'complete' && "
                        "document.title") == title


def go(client, action, tab):
    return client.call("goHistory", {"action": action, "tab": tab})


def go_history(expect, client, server):
    tab = default_tab(client)["id"]
    load(client, server.base + "/pg/nav-a.html")
    load(client, server.base + "/pg/plain.html")
    back = go(client, "back", tab)
    expect(back["url"].endswith("/pg/nav-a.html"), "back gave %r" % back)
    wait_until(lambda: title_is(client, "nav a"), "back did not show nav a")
    forward = go(client, "forward", tab)
    expect(forward["url"].endswith("/pg/plain.html"),
           "forward gave %r" % forward)
    wait_until(lambda: title_is(client, "plain"), "forward did not show plain")
    page(client, "window.__mark = 7; 1")
    reload = go(client, "reload", tab)
    expect(reload["url"].endswith("/pg/plain.html"), "reload gave %r" % reload)
    wait_until(lambda: page(client, "document.readyState === 'complete' && "
                                    "window.__mark === undefined"),
               "reload kept the old document")
    code = engine_error(go, client, "forward", tab)
    expect(code == "no_history", "forward at the newest entry gave " + code)
    fresh = client.call("newTab", {"url": "about:blank"})["tab"]["id"]
    try:
        for action in ("back", "forward"):
            code = engine_error(go, client, action, fresh)
            expect(code == "no_history",
                   "%s on a fresh tab gave %s" % (action, code))
    finally:
        client.call("closeTab", {"tab": fresh})
    code = engine_error(client.call, "goHistory", {"action": "sideways"})
    expect(code == "invalid_params", "an unknown action gave " + code)


def wayland_run():
    """A --hidden run of verify_automation.py: a private kwin_wayland and no
    X display (private_compositor.py)."""
    return bool(os.environ.get("WAYLAND_DISPLAY")) and \
        not os.environ.get("DISPLAY")


def rect_near(rect, want, keys=("x", "y", "width", "height"), tolerance=2):
    return all(abs(rect[key] - want[key]) <= tolerance for key in keys)


def bounds_now(client, window, want, keys):
    bounds = client.call("getWindowBounds", {"window": window})["bounds"]
    return bounds if rect_near(bounds, want, keys) else None


def window_bounds(expect, client, server):
    window = default_tab(client)["windowId"]
    first = client.call("getWindowBounds")
    same = client.call("getWindowBounds", {"window": window})
    area = first["workArea"]
    expect(first == same, "the default window %r differs from %s %r" %
           (first, window, same))
    expect(area["width"] > 0 and area["height"] > 0, "work area %r" % area)
    wayland = wayland_run()
    expect(first["positioned"] == (not wayland),
           "positioned is %r on %s" % (first["positioned"],
                                       "Wayland" if wayland else "X11"))
    want = {"x": area["x"] + 40, "y": area["y"] + 30,
            "width": min(800, area["width"] - 80),
            "height": min(600, area["height"] - 60)}
    result = client.call("setWindowBounds", {"window": window,
                                             "bounds": want})
    expect(result["positioned"] == (not wayland),
           "setWindowBounds gave %r" % result)
    keys = ("width", "height") if wayland else ("x", "y", "width", "height")
    wait_until(lambda: bounds_now(client, window, want, keys),
               "the window did not take %r" % want)
    wait_until(lambda: 0 < page(client, "innerWidth") <= want["width"],
               "the page did not narrow to the window width %r" %
               want["width"])
    code = engine_error(client.call, "getWindowBounds",
                        {"window": "window-999999"})
    expect(code == "invalid_argument", "an unknown window gave " + code)
    code = engine_error(client.call, "setWindowBounds",
                        {"bounds": {"x": 0, "y": 0, "width": 0,
                                    "height": 100}})
    expect(code == "invalid_argument", "a zero width gave " + code)


REPLAY_CHECKS = [
    ("key_modifiers", key_modifiers),
    ("click_modifiers", click_modifiers),
    ("go_history", go_history),
    ("window_bounds", window_bounds),
]
