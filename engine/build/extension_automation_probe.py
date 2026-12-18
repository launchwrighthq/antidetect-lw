"""The engine cases of extension-automation spec 3.3 on a compiled engine.

  python3 -I extension_automation_probe.py <chrome-binary> [--only a,b]

It loads two probe extensions from a temp folder with --load-extension. The
main probe has a popup, an options page, a side panel, a service worker, an
offscreen document, a command, a context menu item, an optional permission
and a button that opens a popup window. The click probe has an action with
no popup. The install_event check loads a third probe, which records its
install events in storage, into one profile at each launch. Every engine
runs headless, on Linux also on a private Xvfb display and session bus. Each
check prints PASS, FAIL or SKIP; the first FAIL exits 1.
"""

import contextlib
import http.server
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from collections import namedtuple

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from automation_client import (EngineClient, EngineError,  # noqa: E402
                               endpoint_path, launch_engine, stop_engine,
                               wait_for_socket)
from page_probe import engine_error, wait_until  # noqa: E402
from private_desktop import PrivateDesktop  # noqa: E402
from user_extensions_probe import CheckFailed, expect, load_switch  # noqa: E402
from verify_automation import DEVICE, device_config, print_engine_log  # noqa: E402

LINUX = sys.platform.startswith("linux")
MACOS = sys.platform == "darwin"
PROBE_NAME = "Extension automation probe"
CLICK_NAME = "Extension automation click probe"
COMMAND = "probe-command"
MENU_ITEM = "probe-item"
OPTIONAL_PERMISSION = "bookmarks"
# The worker of an extension stops after 30 s idle (Chromium).
WORKER_IDLE_S = 45
# A site that the main probe holds host access to. The page that a popup
# reads through activeTab sits on the other host name of the same server;
# macOS has no 127.0.0.2.
GRANTED_HOST = "127.0.0.1"
OTHER_HOST = "localhost"

PROBE_FILES = {
    "manifest.json": json.dumps({
        "manifest_version": 3,
        "name": PROBE_NAME,
        "version": "1.0",
        "action": {"default_title": "Probe action",
                   "default_popup": "popup.html"},
        "options_ui": {"page": "options.html", "open_in_tab": True},
        "side_panel": {"default_path": "panel.html"},
        "background": {"service_worker": "worker.js"},
        "permissions": ["storage", "sidePanel", "offscreen", "contextMenus",
                        "activeTab"],
        "optional_permissions": [OPTIONAL_PERMISSION],
        "host_permissions": ["http://%s/*" % GRANTED_HOST],
        "commands": {COMMAND: {"description": "Probe command"}},
    }, indent=2),
    "worker.js": """
const record = (key, value) => chrome.storage.local.set({[key]: value});
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create(
      {id: "%(item)s", title: "Probe item", contexts: ["link"]});
});
chrome.commands.onCommand.addListener((command, tab) => {
  record("command", {command, url: tab ? (tab.url ?? null) : null});
});
chrome.contextMenus.onClicked.addListener((info) => {
  record("menu", {item: info.menuItemId, linkUrl: info.linkUrl ?? null});
});
""" % {"item": MENU_ITEM},
    "popup.html": """<!doctype html><html><head><title>Probe popup</title>
</head><body><p id="active">waiting</p><script src="popup.js"></script>
</body></html>""",
    "popup.js": """
chrome.tabs.query({active: true, lastFocusedWindow: true}).then((tabs) => {
  document.getElementById("active").textContent =
      (tabs[0] && tabs[0].url) || "no-url";
});
""",
    "options.html": """<!doctype html><html><head><title>Probe options</title>
</head><body>
<p id="status">ready</p>
<button id="change">Change text</button>
<button id="window">Open window</button>
<button id="ask">Ask permission</button>
<script src="options.js"></script></body></html>""",
    "options.js": """
const status = document.getElementById("status");
document.getElementById("change").onclick = () => {
  status.textContent = "changed";
};
document.getElementById("window").onclick = () => {
  chrome.windows.create(
      {url: "window.html", type: "popup", width: 400, height: 300});
};
document.getElementById("ask").onclick = () => {
  chrome.permissions.request({permissions: ["%(permission)s"]}).then(
      (granted) => { status.textContent = "granted " + granted; },
      (error) => { status.textContent = "error " + error.message; });
};
""" % {"permission": OPTIONAL_PERMISSION},
    "window.html": """<!doctype html><html><head><title>Probe window</title>
</head><body>window</body></html>""",
    "panel.html": """<!doctype html><html><head><title>Probe panel</title>
</head><body><input id="field" aria-label="Panel field"></body></html>""",
    "offscreen.html": """<!doctype html><html><head>
<title>Probe offscreen</title></head><body>offscreen</body></html>""",
}

CLICK_FILES = {
    "manifest.json": json.dumps({
        "manifest_version": 3,
        "name": CLICK_NAME,
        "version": "1.0",
        "action": {"default_title": "Click probe"},
        "background": {"service_worker": "worker.js"},
        "permissions": ["storage", "activeTab"],
    }, indent=2),
    "worker.js": """
chrome.action.onClicked.addListener((tab) => {
  chrome.storage.local.set({clicked: tab.url ?? null});
});
""",
}

INSTALL_NAME = "Extension automation install probe"
INSTALL_WORKER = """
let chain = Promise.resolve();
const log = (key, entry) => {
  chain = chain.then(() => chrome.storage.local.get(key)).then((items) =>
      chrome.storage.local.set({[key]: [...(items[key] ?? []), entry]}));
};
const entry = (details) =>
    [details.reason, details.previousVersion].filter(Boolean).join(" ");
chrome.runtime.onInstalled.addListener((details) => {
  log("installed", entry(details));
});
chrome.runtime.onExtensionLoaded?.addListener((details) => {
  log("loaded", entry(details));
});
"""
# The time that an install event, fired by mistake, gets to reach storage
# after the worker answers.
INSTALL_EVENT_WAIT_S = 5


def install_manifest(version):
    return json.dumps({
        "manifest_version": 3,
        "name": INSTALL_NAME,
        "version": version,
        "background": {"service_worker": "worker.js"},
        "permissions": ["storage"],
    }, indent=2)


LINK_HTML = b"""<!doctype html><html><head><title>link page</title></head>
<body style="margin:0"><a href="/target" style="position:absolute;left:20px;
top:20px;width:200px;height:60px;display:block">Probe link</a></body></html>"""
PLAIN_HTML = b"""<!doctype html><html><head><title>plain page</title></head>
<body>plain</body></html>"""
# The centre of the probe link, in viewport CSS pixels.
LINK_POINT = (120, 50)

Session = namedtuple("Session", "client process")


class SiteServer:
    """The pages of the checks, on 127.0.0.1."""

    def __init__(self):
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                body = LINK_HTML if self.path == "/link.html" else PLAIN_HTML
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)

        self.httpd = http.server.ThreadingHTTPServer((GRANTED_HOST, 0),
                                                     Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def url(self, host, path):
        return "http://%s:%d%s" % (host, self.httpd.server_address[1], path)

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


def write_extension(folder, files):
    os.makedirs(folder)
    for name, text in files.items():
        with open(os.path.join(folder, name), "w", encoding="utf-8") as handle:
            handle.write(text)


def tabs(client):
    return client.call("listTabs")["tabs"]


def surfaces(client, extension_id=None):
    return [tab for tab in tabs(client) if tab.get("kind", "tab") != "tab"
            and extension_id in (None, tab.get("extensionId"))]


def wait_new_surface(client, before, kind, timeout=10):
    """The first surface of `kind` whose id `before` lacks, polled as
    wait_for_extension_surface polls."""
    def found():
        for tab in tabs(client):
            if tab.get("kind") == kind and tab["id"] not in before:
                return tab
        return None
    return wait_until(found, "no new %s surface" % kind, timeout=timeout)


def evaluate(client, script, tab=None):
    params = {"script": script, "world": "main"}
    if tab:
        params["tab"] = tab
    answer = client.call("evaluate", params)
    expect(answer.get("ok"), "evaluate %r failed: %s" %
           (script, answer.get("error")))
    return answer.get("json")


def background(client, extension, script, context="worker"):
    answer = client.call("evaluateExtensionBackground", {
        "extension": extension, "script": script, "context": context})
    expect(answer.get("ok"), "the %s script %r failed: %s" %
           (context, script, answer.get("error")))
    return answer.get("json")


def stored(client, extension, key):
    return background(
        client, extension,
        "chrome.storage.local.get(%s).then((items) => items[%s] ?? null)" %
        (json.dumps(key), json.dumps(key)))


def ref_of(client, tab, name):
    for element in client.call("snapshot", {"tab": tab})["elements"]:
        if element["name"] == name:
            return element["ref"]
    raise CheckFailed("the snapshot of %s has no element named %s" %
                      (tab, name))


def click(client, tab, name):
    client.call("click", {"tab": tab, "ref": ref_of(client, tab, name)})


def text_of(client, tab, element_id):
    # None until the page holds the element, so a wait_until can poll it.
    return evaluate(client, "document.getElementById(%s)?.textContent ?? null" %
                    json.dumps(element_id), tab)


def new_text(client, tab, element_id, old):
    """The text of the element once it is no longer `old`."""
    def changed():
        text = text_of(client, tab, element_id)
        return text if text != old else None
    return wait_until(changed, "#%s of %s stayed %r" % (element_id, tab, old))


def snapshot_shows(client, tab, text):
    pending = [client.call("snapshot", {"tab": tab})["tree"]]
    while pending:
        node = pending.pop()
        if text in (node.get("name") or ""):
            return True
        pending.extend(node.get("children") or [])
    return False


class Probe:
    def __init__(self, binary):
        self.binary = binary
        self.work = tempfile.mkdtemp(prefix="antidetect-ext-auto-")
        self.config = device_config(DEVICE)
        self.sites = SiteServer()
        self.folder = os.path.join(self.work, "probe")
        self.click_folder = os.path.join(self.work, "click-probe")
        write_extension(self.folder, PROBE_FILES)
        write_extension(self.click_folder, CLICK_FILES)
        self.launches = 0
        self.main = None
        self.main_stack = contextlib.ExitStack()
        self.ids = {}

    def profile(self, name):
        return os.path.join(self.work, name)

    @contextlib.contextmanager
    def engine(self, name, folders=None, extra=()):
        """One engine on profile `name` with the extensions of `folders`,
        both probes by default, and an agent session. It closes the browser
        on exit, so the profile is written to disk. On Linux it runs headful
        on the private Xvfb, as a profile does: a headless browser never lays
        out a side panel."""
        self.launches += 1
        socket_path = endpoint_path(self.work, "e%d.sock" % self.launches)
        log = os.path.join(self.work, "e%d.log" % self.launches)
        folders = folders or (self.folder, self.click_folder)
        process = launch_engine(
            self.binary, self.profile(name), socket_path, self.config,
            headful=LINUX, extra=load_switch(*folders) + tuple(extra),
            log=log)
        client = None
        try:
            wait_for_socket(socket_path, process)
            client = EngineClient(socket_path)
            client.call("launch", {"deviceConfig": self.config,
                                   "proxy": None,
                                   "userDataDir": self.profile(name)})
            yield Session(client, process)
            client.call("close")
            if MACOS:
                # macOS keeps the app running with no window, so the signal
                # stops it, as closeWindows of engineHost.ts does.
                process.terminate()
            process.wait(timeout=30)
        except CheckFailed:
            raise
        except BaseException:
            print_engine_log(log)
            raise
        finally:
            if client:
                client.close()
            stop_engine(process)

    def client(self):
        """The shared engine of the checks, with the switch on and a web
        page in the default tab."""
        started = self.main is None
        if started:
            self.main = self.main_stack.enter_context(self.engine("main"))
        client = self.main.client
        client.call("setExtensionAutomation", {"enabled": True})
        self.ids = {entry["name"]: entry["id"] for entry in
                    client.call("listExtensions")["extensions"]}
        expect(PROBE_NAME in self.ids and CLICK_NAME in self.ids,
               "listExtensions has no probe: %r" % self.ids)
        if started:
            # A worker registers about 1 s after launch. The engine waits for
            # it inside the start deadline, so a script at once still runs.
            for name in (PROBE_NAME, CLICK_NAME):
                expect(background(client, self.ids[name], "true") is True,
                       "the first worker script of %s gave no true" % name)
        return client

    def web_tab(self, client, host=GRANTED_HOST, path="/plain.html"):
        """The default tab, at a page of `host`."""
        url = self.sites.url(host, path)
        client.call("navigate", {"url": url})
        client.call("waitForLoadState", {"state": "load", "timeoutMs": 10000})
        default = [tab for tab in tabs(client) if tab["default"]]
        expect(len(default) == 1, "listTabs has %d default tabs" %
               len(default))
        return default[0]

    def options_tab(self, client):
        tab = client.call("openExtensionPage",
                          {"extension": self.ids[PROBE_NAME]})["tab"]
        wait_until(lambda: text_of(client, tab, "status") == "ready",
                   "the options page did not load")
        return tab

    def close(self):
        self.main_stack.close()
        self.sites.close()
        shutil.rmtree(self.work, ignore_errors=True)


class CheckSkipped(Exception):
    pass


def close_surface(client, tab):
    client.call("closeTab", {"tab": tab})
    wait_until(lambda: tab not in [t["id"] for t in tabs(client)],
               "%s is still listed after closeTab" % tab)


# Checks: each takes the probe and raises CheckFailed. Each opens what it
# needs, so --only runs any one of them.

NEW_METHODS = [
    ("listExtensions", {}),
    ("runExtensionAction", {"extension": "a" * 32}),
    ("openExtensionPage", {"extension": "a" * 32}),
    ("openExtensionSidePanel", {"extension": "a" * 32}),
    ("evaluateExtensionBackground",
     {"extension": "a" * 32, "script": "1", "context": "worker"}),
    ("readExtensionPrompts", {}),
    ("answerExtensionPrompt", {"id": "prompt-1", "accept": False}),
    ("setExtensionSiteAccess", {"extension": "a" * 32, "access": "on_click"}),
    ("runExtensionCommand", {"extension": "a" * 32, "command": COMMAND}),
    ("listExtensionMenuItems", {"x": 1, "y": 1}),
    ("runExtensionMenuItem",
     {"x": 1, "y": 1, "extension": "a" * 32, "item": MENU_ITEM}),
]


def check_switch_off(probe):
    with probe.engine("off") as session:
        client = session.client
        answer = client.call("setExtensionAutomation", {"enabled": False})
        expect(answer == {"enabled": False},
               "setExtensionAutomation gave %r" % answer)
        listed = surfaces(client)
        expect(not listed, "listTabs lists extension surfaces: %r" % listed)
        for method, params in NEW_METHODS:
            code = engine_error(client.call, method, params)
            expect(code == "extension_automation_off",
                   "%s with the switch off gave %s" % (method, code))
        # The core unloads an extension that leaves the launch set (D15).
        unload = client.call("unloadExtensions", {"ids": ["a" * 32]})
        expect(unload.get("unloaded") == [] and
               [f["id"] for f in unload.get("failed", [])] == ["a" * 32],
               "unloadExtensions with the switch off gave %r" % unload)
        url = probe.web_tab(client)["url"]
        href = evaluate(client, "location.href")
        expect(href == url, "the default tab shows %r, want %r" %
               (href, url))


def check_extension_tab(probe):
    client = probe.client()
    tab = probe.options_tab(client)
    expect(tab.startswith("tab-"), "openExtensionPage gave %r" % tab)
    entry = [t for t in tabs(client) if t["id"] == tab]
    expect(entry and entry[0].get("kind") == "extension_page" and
           entry[0].get("extensionId") == probe.ids[PROBE_NAME],
           "listTabs gives %r for the options page" % entry)
    expect(snapshot_shows(client, tab, "ready"),
           "the snapshot of the options page has no status text")
    click(client, tab, "Change text")
    wait_until(lambda: snapshot_shows(client, tab, "changed"),
               "the snapshot shows no change after the click")
    named = client.call("openExtensionPage", {
        "extension": probe.ids[PROBE_NAME], "path": "window.html",
        "window": False})["tab"]
    wait_until(lambda: evaluate(client, "document.title", named) ==
               "Probe window", "the named page did not load")
    code = engine_error(client.call, "openExtensionPage", {
        "extension": probe.ids[PROBE_NAME], "path": "../escape.html"})
    expect(code == "invalid_extension_path", "a path with .. gave %s" % code)
    close_surface(client, named)
    close_surface(client, tab)


def check_extension_window(probe):
    client = probe.client()
    tab = probe.options_tab(client)
    before = {t["id"] for t in tabs(client)}
    click(client, tab, "Open window")
    window = wait_new_surface(client, before, "extension_window")
    expect(window.get("extensionId") == probe.ids[PROBE_NAME],
           "the extension window carries %r" % window)
    expect(window["default"] is False, "the extension window is default")
    close_surface(client, window["id"])
    close_surface(client, tab)


def open_popup(probe, client):
    answer = client.call("runExtensionAction",
                         {"extension": probe.ids[PROBE_NAME]})
    expect(answer.get("outcome") == "popup" and
           answer.get("tab", "").startswith("popup-"),
           "runExtensionAction gave %r" % answer)
    return answer["tab"]


def check_toolbar_popup(probe):
    client = probe.client()
    page = probe.web_tab(client, host=OTHER_HOST)
    popup = open_popup(probe, client)
    entry = [t for t in tabs(client) if t["id"] == popup]
    expect(entry and entry[0].get("kind") == "extension_popup" and
           entry[0]["active"] and not entry[0]["default"],
           "listTabs gives %r for the popup" % entry)
    seen = new_text(client, popup, "active", "waiting")
    expect(seen == page["url"], "the popup reads %r through activeTab, "
           "want %r" % (seen, page["url"]))
    other = client.call("newTab", {"url": "about:blank", "window": True,
                                   "foreground": True})["tab"]["id"]
    time.sleep(1)
    expect(popup in [t["id"] for t in tabs(client)],
           "the popup closed when another window took focus")
    close_surface(client, popup)
    client.call("closeTab", {"tab": other})


def check_main_world_evaluate(probe):
    client = probe.client()
    probe.web_tab(client)
    popup = open_popup(probe, client)
    runtime_id = evaluate(client, "chrome.runtime.id", popup)
    expect(runtime_id == probe.ids[PROBE_NAME],
           "chrome.runtime.id in the popup is %r" % runtime_id)
    close_surface(client, popup)


def check_action_without_popup(probe):
    client = probe.client()
    page = probe.web_tab(client, host=OTHER_HOST)
    clicker = probe.ids[CLICK_NAME]
    answer = client.call("runExtensionAction", {"extension": clicker})
    expect(answer == {"outcome": "clicked"},
           "runExtensionAction gave %r" % answer)
    seen = wait_until(lambda: stored(client, clicker, "clicked"),
                      "the worker recorded no action.onClicked")
    expect(seen == page["url"], "action.onClicked got the tab %r, want %r" %
           (seen, page["url"]))


def check_side_panel(probe):
    client = probe.client()
    probe.web_tab(client)
    panel = client.call("openExtensionSidePanel",
                        {"extension": probe.ids[PROBE_NAME]})["tab"]
    expect(panel.startswith("panel-"), "openExtensionSidePanel gave %r" %
           panel)
    entry = [t for t in tabs(client) if t["id"] == panel]
    expect(entry and entry[0].get("kind") == "side_panel",
           "listTabs gives %r for the panel" % entry)
    client.call("type", {"tab": panel, "ref": ref_of(client, panel,
                                                      "Panel field"),
                         "text": "typed in panel"})
    value = evaluate(client, "document.getElementById('field').value", panel)
    expect(value == "typed in panel", "the panel field holds %r" % value)
    close_surface(client, panel)


def check_worker_script(probe):
    client = probe.client()
    probe_id = probe.ids[PROBE_NAME]
    token = "kept-%d" % int(time.time())
    background(client, probe_id,
               "(self.probeMark = %s, chrome.storage.local.set({probe: %s}))"
               % (json.dumps(token), json.dumps(token)))
    # The worker stops after 30 s with no event; a script is no event.
    time.sleep(WORKER_IDLE_S)
    answer = background(
        client, probe_id,
        "chrome.storage.local.get('probe').then((items) => "
        "[self.probeMark ?? null, items.probe ?? null])")
    expect(answer[0] is None, "the worker kept its global %r after %d s "
           "idle, so it never stopped" % (answer[0], WORKER_IDLE_S))
    expect(answer[1] == token, "chrome.storage.local holds %r, want %r" %
           (answer[1], token))


def check_offscreen_script(probe):
    client = probe.client()
    probe_id = probe.ids[PROBE_NAME]
    code = engine_error(client.call, "evaluateExtensionBackground", {
        "extension": probe_id, "script": "1", "context": "offscreen"})
    expect(code == "no_offscreen_document",
           "offscreen with no document gave %s" % code)
    background(client, probe_id,
               "chrome.offscreen.createDocument({url: 'offscreen.html', "
               "reasons: ['DOM_PARSER'], justification: 'probe'})"
               ".then(() => true)")
    title = wait_until(lambda: background(client, probe_id, "document.title",
                                          context="offscreen"),
                       "the offscreen document has no title")
    expect(title == "Probe offscreen", "the offscreen title is %r" % title)
    background(client, probe_id,
               "chrome.offscreen.closeDocument().then(() => true)")


def check_permission_prompt(probe):
    client = probe.client()
    tab = probe.options_tab(client)
    click(client, tab, "Ask permission")
    prompts = wait_until(
        lambda: client.call("readExtensionPrompts")["prompts"],
        "readExtensionPrompts lists no prompt")
    prompt = prompts[0]
    expect(prompt["extensionId"] == probe.ids[PROBE_NAME] and
           prompt["kind"] == "permissions" and
           OPTIONAL_PERMISSION in prompt["permissions"],
           "the prompt is %r" % prompt)
    answer = client.call("answerExtensionPrompt",
                         {"id": prompt["id"], "accept": True})
    expect(answer == {"accepted": True},
           "answerExtensionPrompt gave %r" % answer)
    status = new_text(client, tab, "status", "ready")
    expect(status == "granted true", "the request answered %r" % status)
    held = evaluate(client, "chrome.permissions.contains({permissions: "
                    "[%s]})" % json.dumps(OPTIONAL_PERMISSION), tab)
    expect(held is True, "chrome.permissions.contains gave %r" % held)
    code = engine_error(client.call, "answerExtensionPrompt",
                        {"id": prompt["id"], "accept": True})
    expect(code == "no_prompt", "a second answer gave %s" % code)
    close_surface(client, tab)


def check_site_access(probe):
    client = probe.client()
    tab = probe.options_tab(client)
    origins = "chrome.permissions.getAll().then((all) => all.origins)"
    granted = "http://%s/*" % GRANTED_HOST
    before = evaluate(client, origins, tab)
    expect(granted in before, "the probe starts with origins %r" % before)
    answer = client.call("setExtensionSiteAccess", {
        "extension": probe.ids[PROBE_NAME], "access": "on_click"})
    expect(answer == {"access": "on_click"},
           "setExtensionSiteAccess gave %r" % answer)
    after = evaluate(client, origins, tab)
    expect(granted not in after, "on_click left origins %r" % after)
    listed = {e["id"]: e for e in
              client.call("listExtensions")["extensions"]}
    expect(listed[probe.ids[PROBE_NAME]]["siteAccess"] == "on_click",
           "listExtensions gives siteAccess %r" %
           listed[probe.ids[PROBE_NAME]]["siteAccess"])
    code = engine_error(client.call, "setExtensionSiteAccess", {
        "extension": probe.ids[PROBE_NAME], "access": "on_site"})
    expect(code == "invalid_url", "on_site with no url gave %s" % code)
    client.call("setExtensionSiteAccess", {
        "extension": probe.ids[PROBE_NAME], "access": "on_all_sites"})
    restored = evaluate(client, origins, tab)
    expect(granted in restored, "on_all_sites left origins %r" % restored)
    close_surface(client, tab)


def check_command(probe):
    client = probe.client()
    page = probe.web_tab(client)
    probe_id = probe.ids[PROBE_NAME]
    code = engine_error(client.call, "runExtensionCommand",
                        {"extension": probe_id, "command": "no-such"})
    expect(code == "unknown_command", "an unknown command gave %s" % code)
    answer = client.call("runExtensionCommand",
                         {"extension": probe_id, "command": COMMAND})
    expect(answer == {"ran": True}, "runExtensionCommand gave %r" % answer)
    seen = wait_until(lambda: stored(client, probe_id, "command"),
                      "the worker recorded no commands.onCommand")
    expect(seen == {"command": COMMAND, "url": page["url"]},
           "commands.onCommand got %r" % seen)


def check_context_menu(probe):
    client = probe.client()
    page = probe.web_tab(client, path="/link.html")
    probe_id = probe.ids[PROBE_NAME]
    x, y = LINK_POINT
    items = client.call("listExtensionMenuItems", {"x": x, "y": y})["items"]
    mine = [item for item in items if item["extensionId"] == probe_id]
    expect(len(mine) == 1 and mine[0]["id"] == MENU_ITEM and
           mine[0]["enabled"] and mine[0]["type"] == "normal",
           "the menu at the link lists %r" % items)
    code = engine_error(client.call, "runExtensionMenuItem", {
        "x": x, "y": y, "extension": probe_id, "item": "no-such"})
    expect(code == "unknown_menu_item", "an unknown item gave %s" % code)
    answer = client.call("runExtensionMenuItem", {
        "x": x, "y": y, "extension": probe_id, "item": MENU_ITEM})
    expect(answer == {"ran": True}, "runExtensionMenuItem gave %r" % answer)
    seen = wait_until(lambda: stored(client, probe_id, "menu"),
                      "the worker recorded no contextMenus.onClicked")
    link = page["url"].replace("/link.html", "/target")
    expect(seen == {"item": MENU_ITEM, "linkUrl": link},
           "contextMenus.onClicked got %r, want linkUrl %s" % (seen, link))


def disable_reasons(probe, profile, extension_id):
    path = os.path.join(probe.profile(profile), "Default", "Preferences")
    with open(path, encoding="utf-8") as handle:
        settings = json.load(handle).get("extensions", {}).get("settings", {})
    return settings.get(extension_id, {}).get("disable_reasons")


def check_unload(probe):
    with probe.engine("unload") as session:
        client = session.client
        client.call("setExtensionAutomation", {"enabled": True})
        ids = {e["name"]: e["id"] for e in
               client.call("listExtensions")["extensions"]}
        probe.ids = ids
        probe_id = ids[PROBE_NAME]
        probe.web_tab(client)
        popup = open_popup(probe, client)
        answer = client.call("unloadExtensions",
                             {"ids": [probe_id, "a" * 32]})
        expect(answer["unloaded"] == [probe_id] and
               [f["id"] for f in answer["failed"]] == ["a" * 32],
               "unloadExtensions gave %r" % answer)
        wait_until(lambda: not surfaces(client, probe_id),
                   "the popup %s stayed after the unload" % popup)
        listed = [e["id"] for e in
                  client.call("listExtensions")["extensions"]]
        expect(probe_id not in listed,
               "listExtensions still lists the probe: %r" % listed)
    reasons = disable_reasons(probe, "unload", probe_id)
    expect(not reasons, "the unload left disable reasons %r" % reasons)
    with probe.engine("unload") as session:
        client = session.client
        client.call("setExtensionAutomation", {"enabled": True})
        listed = [e["id"] for e in
                  client.call("listExtensions")["extensions"]]
        expect(probe_id in listed,
               "the relaunch did not load the probe: %r" % listed)


def install_events(probe, folder, extra=()):
    """The id of the install probe in profile "install" and the events it
    recorded there: runtime.onInstalled, and the install and update events of
    runtime.onExtensionLoaded, or None when the build has no such event."""
    with probe.engine("install", folders=(folder,), extra=extra) as session:
        client = session.client
        client.call("setExtensionAutomation", {"enabled": True})
        ids = {e["name"]: e["id"] for e in
               client.call("listExtensions")["extensions"]}
        expect(INSTALL_NAME in ids, "listExtensions has no install probe: "
               "%r" % ids)
        extension = ids[INSTALL_NAME]
        expect(background(client, extension, "true") is True,
               "the install probe worker gave no true")
        time.sleep(INSTALL_EVENT_WAIT_S)
        installed = stored(client, extension, "installed") or []
        loaded = None
        if background(client, extension,
                      "typeof chrome.runtime.onExtensionLoaded") == "object":
            loaded = [entry for entry in stored(client, extension, "loaded")
                      or [] if entry.split()[0] in ("install", "update")]
    return extension, installed, loaded


def check_install_event(probe):
    """Each launch adds a --load-extension extension again. The profile
    record turns a launch at the same version into no event, a new version
    into an update, and the data purge resets it. The purge clears storage,
    so the last launch counts from zero."""
    folder = os.path.join(probe.work, "install-probe")
    write_extension(folder, {"manifest.json": install_manifest("1.0"),
                             "worker.js": INSTALL_WORKER})
    extension = None
    launches = [("1.0", False, ["install"]),
                ("1.0", False, ["install"]),
                ("2.0", False, ["install", "update 1.0"]),
                ("2.0", True, ["install"])]
    for number, (version, purge, want) in enumerate(launches, 1):
        with open(os.path.join(folder, "manifest.json"), "w",
                  encoding="utf-8") as handle:
            handle.write(install_manifest(version))
        extra = (("--antidetect-remove-extension-data=" + extension,)
                 if purge else ())
        extension, installed, loaded = install_events(probe, folder, extra)
        expect(installed == want, "launch %d (%s%s): runtime.onInstalled "
               "gave %r, want %r" % (number, version,
                                     ", purge" if purge else "", installed,
                                     want))
        if loaded is None:
            print("INFO install_event: this build has no "
                  "runtime.onExtensionLoaded")
        else:
            expect(loaded == want, "launch %d (%s): runtime.onExtensionLoaded "
                   "gave %r, want %r" % (number, version, loaded, want))


def check_live_switch(probe):
    client = probe.client()
    probe.web_tab(client)
    tab = probe.options_tab(client)
    popup = open_popup(probe, client)
    answer = client.call("setExtensionAutomation", {"enabled": False})
    expect(answer == {"enabled": False},
           "setExtensionAutomation gave %r" % answer)
    listed = surfaces(client)
    expect(not listed, "listTabs lists surfaces with the switch off: %r" %
           listed)
    for surface in (tab, popup):
        code = engine_error(client.call, "evaluate",
                            {"tab": surface, "script": "1"})
        expect(code == "extension_automation_off",
               "evaluate on %s with the switch off gave %s" % (surface, code))
    client.call("setExtensionAutomation", {"enabled": True})
    close_surface(client, popup)
    close_surface(client, tab)


def check_default_tab(probe):
    client = probe.client()
    url = probe.web_tab(client)["url"]
    tab = probe.options_tab(client)
    before = {t["id"] for t in tabs(client)}
    click(client, tab, "Open window")
    window = wait_new_surface(client, before, "extension_window")
    href = evaluate(client, "location.href")
    expect(href == url, "a call with no tab ran in %r, want the web tab %r" %
           (href, url))
    close_surface(client, window["id"])
    close_surface(client, tab)


def check_cdp_human_input(probe):
    raise CheckSkipped("the Playwright click through the core router runs in "
                       "verify-cdp-port.sh, which drives the core")


CHECKS = [
    check_switch_off,
    check_extension_tab,
    check_extension_window,
    check_toolbar_popup,
    check_main_world_evaluate,
    check_action_without_popup,
    check_side_panel,
    check_worker_script,
    check_offscreen_script,
    check_permission_prompt,
    check_site_access,
    check_command,
    check_context_menu,
    check_unload,
    check_install_event,
    check_live_switch,
    check_default_tab,
    check_cdp_human_input,
]
CHECK_NAMES = [check.__name__[len("check_"):] for check in CHECKS]


def read_only(argv):
    """The --only set, None for every check. Raises ValueError."""
    if "--only" not in argv:
        return None
    index = argv.index("--only")
    value = argv[index + 1] if index + 1 < len(argv) else ""
    only = set(value.split(",")) if value else set()
    unknown = only - set(CHECK_NAMES)
    if not only or unknown:
        raise ValueError("--only needs check names of %s; unknown: %s" %
                         (", ".join(CHECK_NAMES), ", ".join(sorted(unknown))))
    return only


def main():
    if len(sys.argv) < 2 or sys.argv[1].startswith("--"):
        print(__doc__.strip(), file=sys.stderr)
        return 2
    try:
        only = read_only(sys.argv[2:])
    except ValueError as error:
        print("extension-automation: %s" % error, file=sys.stderr)
        return 2
    # A SIGTERM still runs the finally below, which stops every engine and
    # the private desktop.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    desktop = PrivateDesktop() if LINUX else None
    probe = None
    try:
        if desktop:
            desktop.start()
            desktop.apply(os.environ)
        probe = Probe(sys.argv[1])
        for check in CHECKS:
            name = check.__name__[len("check_"):]
            if only and name not in only:
                continue
            try:
                check(probe)
            except CheckSkipped as reason:
                print("SKIP %s: %s" % (name, reason))
                continue
            except (CheckFailed, AssertionError, EngineError, OSError,
                    KeyError, ValueError, RuntimeError,
                    subprocess.SubprocessError) as error:
                print("FAIL %s: %s" % (name, error))
                return 1
            print("PASS " + name)
    finally:
        if probe:
            probe.close()
        if desktop:
            desktop.stop()
    print("extension-automation: every check passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
