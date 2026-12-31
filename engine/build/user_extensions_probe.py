"""The user-extension checks of profile-extensions spec 3.3 on a compiled engine,
and the live_load check of extensions-marketplace spec 2.7.

  python3 -I user_extensions_probe.py <chrome-binary> [--shot-dir <dir>]

Every engine loads the fixture of fixtures/user-extension/ with
--load-extension, the way the core does, into a temp user-data-dir. The
live_load check loads it with the loadExtensions method first. Every
engine runs on a private Xvfb display with a private session bus: headless,
except the r19 screenshot, which needs a real window. Each check prints PASS
or FAIL with its name. The run stops at the first failure and exits 1.
"""

import base64
import contextlib
import hashlib
import http.server
import json
import os
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
from collections import namedtuple

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from automation_client import (EngineClient, EngineError,  # noqa: E402
                               launch_engine, stop_engine, wait_for_socket)
from page_probe import PageServer, engine_error, load, page  # noqa: E402
from page_probe import wait_until  # noqa: E402
from private_desktop import PrivateDesktop  # noqa: E402
from verify_automation import (DEVICE, device_config,  # noqa: E402
                               print_engine_log)

HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURE = os.path.join(HERE, "fixtures", "user-extension")
V1 = os.path.join(FIXTURE, "1.0")
V2 = os.path.join(FIXTURE, "2.0")
PROXIED_URL = "http://user-extension.test/ping"
PROXIED_BODY = b"proxied"

Session = namedtuple("Session", "client process reply")


class CheckFailed(Exception):
    pass


def expect(condition, detail):
    if not condition:
        raise CheckFailed(detail)


def extension_id(folder):
    """The Chrome id of the manifest key, as verify-hide-extensions.sh does."""
    with open(os.path.join(folder, "manifest.json")) as handle:
        key = base64.b64decode(json.load(handle)["key"])
    digest = hashlib.sha256(key).hexdigest()[:32]
    return digest.translate(str.maketrans("0123456789abcdef",
                                          "abcdefghijklmnop"))


def load_switch(*folders):
    return ("--load-extension=" + ",".join(folders),) if folders else ()


class RecordingProxy:
    """An HTTP proxy on 127.0.0.1 that answers every request itself and
    records the absolute URL of each."""

    def __init__(self):
        self.seen = []
        proxy = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                proxy.seen.append(self.path)
                self.send_response(200)
                self.send_header("Content-Type", "text/plain")
                self.send_header("Content-Length", str(len(PROXIED_BODY)))
                self.send_header("Access-Control-Allow-Origin", "*")
                self.end_headers()
                self.wfile.write(PROXIED_BODY)

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.address = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


def process_tree(root):
    children = {}
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        try:
            with open("/proc/%s/stat" % entry) as handle:
                stat = handle.read()
        except OSError:
            # The process exited between the listing and the read.
            continue
        parent = int(stat.rsplit(")", 1)[1].split()[1])
        children.setdefault(parent, []).append(int(entry))
    tree, todo = [], [root]
    while todo:
        pid = todo.pop()
        tree.append(pid)
        todo += children.get(pid, [])
    return tree


def listening_ports(root):
    """The TCP ports that any process of the engine listens on."""
    inodes = set()
    for pid in process_tree(root):
        folder = "/proc/%d/fd" % pid
        try:
            names = os.listdir(folder)
        except OSError:
            # The process exited after process_tree saw it.
            continue
        for name in names:
            try:
                target = os.readlink(os.path.join(folder, name))
            except OSError:
                # The descriptor closed between the listing and the read.
                continue
            if target.startswith("socket:["):
                inodes.add(target[len("socket:["):-1])
    ports = []
    for table in ("/proc/net/tcp", "/proc/net/tcp6"):
        with open(table) as handle:
            next(handle)
            for line in handle:
                fields = line.split()
                if fields[3] == "0A" and fields[9] in inodes:
                    ports.append(int(fields[1].rsplit(":", 1)[1], 16))
    return ports


class Probe:
    def __init__(self, binary, shot_dir):
        self.binary = binary
        self.shot_dir = shot_dir
        self.work = tempfile.mkdtemp(prefix="antidetect-user-extensions-")
        self.config = device_config(DEVICE)
        self.pages = PageServer()
        self.ext_id = extension_id(V1)
        expect(extension_id(V2) == self.ext_id,
               "the two fixture versions carry different keys")
        self.launches = 0
        self.token = "kept-" + secrets.token_hex(4)

    def profile(self, name):
        return os.path.join(self.work, name)

    @contextlib.contextmanager
    def engine(self, name, extra=(), headful=False):
        """One engine on profile `name` with an agent session. It closes the
        browser on exit, so the profile is written to disk."""
        self.launches += 1
        path = os.path.join(self.work, "e%d.sock" % self.launches)
        log = os.path.join(self.work, "e%d.log" % self.launches)
        process = launch_engine(self.binary, self.profile(name), path,
                                self.config, headful, extra, log=log)
        client = None
        try:
            wait_for_socket(path, process)
            client = EngineClient(path)
            reply = client.call("launch", {"deviceConfig": self.config,
                                           "proxy": None,
                                           "userDataDir": self.profile(name)})
            yield Session(client, process, reply)
            client.call("close")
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

    def page_url(self, **query):
        return self.pages.base + "/pg/plain.html?" + urllib.parse.urlencode(
            query)

    def command(self, client, tab=None, **query):
        """Runs one fixture command through its content script, in `tab` or
        in the default tab."""
        target = {"tab": tab} if tab else {}
        client.call("navigate", dict(target, url=self.page_url(**query)))
        client.call("waitForLoadState",
                    dict(target, state="load", timeoutMs=10000))
        script = "document.documentElement.dataset.extResult ?? null"
        raw = wait_until(
            lambda: client.call("evaluate", dict(target, script=script,
                                                 world="main"))["json"],
            "the content script gave no answer to %r" % query, timeout=20)
        answer = json.loads(raw)
        expect("error" not in answer, "the fixture failed %r: %s" %
               (query, answer.get("error")))
        return answer

    def version_mark(self, client, wait=10):
        """The extension version that the content script put on the page,
        or None when no content script ran within `wait` seconds."""
        load(client, self.page_url())
        deadline = time.time() + wait
        while time.time() < deadline:
            mark = page(client,
                        "document.documentElement.dataset.userExtension ?? null")
            if mark:
                return mark
            time.sleep(0.2)
        return None

    def expect_data(self, client, want):
        answer = self.command(client, cmd="read")
        expect(answer == {"local": want, "idb": want},
               "chrome.storage.local and IndexedDB hold %r, want %r" %  # publish-audit: allow API name
               (answer, want))

    def settings_folder(self, profile):
        return os.path.join(self.profile(profile), "Default",
                            "Local Extension Settings", self.ext_id)

    def close(self):
        self.pages.close()
        shutil.rmtree(self.work, ignore_errors=True)


# Checks: each takes the probe and raises CheckFailed. They run in this order,
# and the keep-profile checks build on each other.


def check_r2_enhanced_safe_browsing(probe):
    preferences = os.path.join(probe.profile("esb"), "Default", "Preferences")
    os.makedirs(os.path.dirname(preferences))
    with open(preferences, "w") as handle:
        json.dump({"safebrowsing": {"enabled": True, "enhanced": True}},
                  handle)
    with probe.engine("esb", load_switch(V1)) as session:
        mark = probe.version_mark(session.client)
        expect(mark == "1.0", "with Enhanced Safe Browsing on, the page "
               "mark is %r, want 1.0" % mark)
    with open(preferences) as handle:
        kept = json.load(handle).get("safebrowsing", {})
    expect(kept.get("enhanced") is True,
           "the profile left Enhanced Safe Browsing: %r" % kept)


def check_r20_no_automation_signal(probe):
    with probe.engine("keep", load_switch(V1)) as session:
        answer = probe.command(session.client, cmd="write", token=probe.token)
        expect(answer == {"written": probe.token}, "write gave %r" % answer)
        probe.expect_data(session.client, probe.token)
        webdriver = page(session.client, "navigator.webdriver")
        expect(webdriver is False, "navigator.webdriver is %r" % webdriver)
        ports = listening_ports(session.process.pid)
        expect(not ports, "the engine listens on TCP ports %r" % ports)
        active_port = os.path.join(probe.profile("keep"), "DevToolsActivePort")
        expect(not os.path.exists(active_port),
               "the profile holds a DevToolsActivePort file")


def check_r18_omitted_keeps_data(probe):
    with probe.engine("keep") as session:
        mark = probe.version_mark(session.client, wait=3)
        expect(mark is None, "a launch without the extension ran its "
               "content script (mark %r)" % mark)
    folder = probe.settings_folder("keep")
    expect(os.path.isdir(folder) and os.listdir(folder),
           "the omitting launch left no data in " + folder)


def check_d9_on_again_reads_data(probe):
    with probe.engine("keep", load_switch(V1)) as session:
        probe.expect_data(session.client, probe.token)


def check_d10_update_and_rollback(probe):
    for folder, version in ((V2, "2.0"), (V1, "1.0")):
        with probe.engine("keep", load_switch(folder)) as session:
            mark = probe.version_mark(session.client)
            expect(mark == version, "the page mark is %r, want %s" %
                   (mark, version))
            probe.expect_data(session.client, probe.token)


def check_r12_purge(probe):
    purge = "--antidetect-remove-extension-data=" + probe.ext_id
    with probe.engine("keep", load_switch(V1) + (purge,)) as session:
        removed = session.reply.get("removedExtensionData")
        expect(removed == [probe.ext_id],
               "launch gave removedExtensionData %r" % removed)
        probe.expect_data(session.client, None)
    with probe.engine("keep", load_switch(V1)) as session:
        expect("removedExtensionData" not in session.reply,
               "a launch without the switch gave %r" % session.reply)


def check_d13_extension_tabs_hidden(probe):
    """D13 holds with the extension switch off (extension-automation spec
    2.2). The switch starts off, and the check turns it off once more."""
    with probe.engine("tabs", load_switch(V1)) as session:
        client = session.client
        answer = client.call("setExtensionAutomation", {"enabled": False})
        expect(answer == {"enabled": False},
               "setExtensionAutomation gave %r" % answer)
        # The extension page opens as the active tab, and so becomes the
        # default tab, which automation refuses to drive.
        web_tab = client.call("listTabs")["tabs"][0]["id"]
        answer = probe.command(client, tab=web_tab, cmd="open")
        tabs = client.call("listTabs")["tabs"]
        urls = [tab["url"] for tab in tabs]
        expect(not any(url.startswith("chrome-extension:") for url in urls),
               "listTabs lists an extension page: %r" % urls)
        expect(len(tabs) == answer["tabCount"] - 1,
               "listTabs gives %d tabs, the browser holds %d with one "
               "extension page" % (len(tabs), answer["tabCount"]))
        hidden = "tab-%d" % answer["tabId"]
        for method, params in (("evaluate", {"script": "1", "tab": hidden}),
                               ("closeTab", {"tab": hidden})):
            code = engine_error(client.call, method, params)
            expect(code == "extension_automation_off",
                   "%s on the extension tab gave %s" % (method, code))
        code = engine_error(client.call, "evaluate", {"script": "1"})
        expect(code == "no_tab",
               "evaluate with the extension page as default tab gave %s" %
               code)
        # A call that drives no page works behind the extension page, such as
        # the welcome page that an extension opens in a new profile.
        window = tabs[0]["windowId"]
        behind = client.call("newTab", {"window": False})["tab"]
        expect(behind["windowId"] == window and not behind["active"],
               "newTab behind the extension page gave %r" % behind)
        cookies = client.call("getCookies")["cookies"]
        expect(isinstance(cookies, list), "getCookies gave %r" % cookies)
        client.call("getWindowBounds")
        opened = client.call("newTab", {"url": "about:blank"})["tab"]
        expect(opened["windowId"] != window and opened["default"],
               "newTab in a window gave %r" % opened)
        code = engine_error(client.call, "newTab", {
            "url": "chrome-extension://%s/page.html" % probe.ext_id})
        expect(code == "invalid_params",
               "newTab on an extension page gave %s" % code)


def check_r21_extension_traffic_uses_proxy(probe):
    proxy = RecordingProxy()
    try:
        extra = load_switch(V1) + ("--proxy-server=" + proxy.address,)
        with probe.engine("proxy", extra) as session:
            answer = probe.command(session.client, cmd="fetch",
                                   url=PROXIED_URL)
        expect(answer == {"status": 200, "body": PROXIED_BODY.decode()},
               "the extension fetch gave %r" % answer)
        expect(PROXIED_URL in proxy.seen,
               "the proxy saw %r, not %s" % (proxy.seen, PROXIED_URL))
    finally:
        proxy.close()


def check_live_load(probe):
    """Extensions-marketplace spec 2.7 (D6, R10): loadExtensions on a running
    engine gives the id and the data that --load-extension gives."""
    token = "live-" + secrets.token_hex(4)
    missing = os.path.join(probe.work, "no-such-extension")
    with probe.engine("live") as session:
        client = session.client
        mark = probe.version_mark(client, wait=3)
        expect(mark is None, "a launch without the extension ran its "
               "content script (mark %r)" % mark)
        answer = client.call("loadExtensions", {"folders": [V1]})
        want = {"loaded": [{"id": probe.ext_id, "folder": V1}], "failed": []}
        expect(answer == want, "loadExtensions gave %r, want %r" %
               (answer, want))
        tab = client.call("newTab", {"url": "about:blank"})["tab"]["id"]
        answer = probe.command(client, tab=tab, cmd="write", token=token)
        expect(answer == {"written": token}, "write gave %r" % answer)
        mark = client.call("evaluate", {
            "tab": tab, "world": "main",
            "script": "document.documentElement.dataset.userExtension"})
        expect(mark["json"] == "1.0", "the new tab's page mark is %r, "
               "want 1.0" % mark["json"])
        again = client.call("loadExtensions", {"folders": [V1, missing]})
        expect(again["loaded"] == want["loaded"],
               "a folder that is loaded already gave %r" % again)
        failed = again["failed"]
        expect(len(failed) == 1 and failed[0]["folder"] == missing and
               failed[0]["message"],
               "a missing folder gave failed %r" % failed)
        code = engine_error(client.call, "loadExtensions",
                            {"folders": ["relative/folder"]})
        expect(code == "invalid_params",
               "a relative folder gave %s" % code)
        probe.expect_data(client, token)
    folder = probe.settings_folder("live")
    expect(os.path.isdir(folder),
           "the data is not under the id of the key: no " + folder)
    with probe.engine("live", load_switch(V1)) as session:
        probe.expect_data(session.client, token)


def check_r19_screenshot(probe):
    """Saves a picture of the whole private screen. A person checks it at L2:
    no bubble or infobar names developer mode or command-line extensions."""
    grab = shutil.which("import")
    expect(grab, "the r19 screenshot needs ImageMagick import on PATH")
    os.makedirs(probe.shot_dir, exist_ok=True)
    path = os.path.join(probe.shot_dir, "user-extensions-r19-%d.png" %
                        int(time.time()))
    with probe.engine("shot", load_switch(V1), headful=True) as session:
        mark = probe.version_mark(session.client)
        expect(mark == "1.0", "the windowed engine page mark is %r" % mark)
        # Startup bubbles show within a few seconds of the first window.
        time.sleep(5)
        subprocess.run([grab, "-window", "root", path], check=True)
    print("SAVED r19: %s. A person confirms at L2 that no bubble or infobar "
          "names developer mode or command-line extensions." % path)


CHECKS = [
    check_r2_enhanced_safe_browsing,
    check_r20_no_automation_signal,
    check_r18_omitted_keeps_data,
    check_d9_on_again_reads_data,
    check_d10_update_and_rollback,
    check_r12_purge,
    check_d13_extension_tabs_hidden,
    check_r21_extension_traffic_uses_proxy,
    check_live_load,
    check_r19_screenshot,
]


def main():
    if len(sys.argv) < 2 or sys.argv[1].startswith("--"):
        print(__doc__.strip(), file=sys.stderr)
        return 2
    if not sys.platform.startswith("linux"):
        print("user-extensions: the checks run on Linux with Xvfb",
              file=sys.stderr)
        return 2
    shot_dir = tempfile.gettempdir()
    if "--shot-dir" in sys.argv[2:]:
        index = sys.argv.index("--shot-dir")
        if index + 1 >= len(sys.argv):
            print("user-extensions: --shot-dir needs a folder", file=sys.stderr)
            return 2
        shot_dir = os.path.abspath(sys.argv[index + 1])
    # A SIGTERM still runs the finally below, which stops every engine and
    # the private desktop.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    desktop = PrivateDesktop()
    probe = None
    try:
        desktop.start()
        desktop.apply(os.environ)
        probe = Probe(sys.argv[1], shot_dir)
        for check in CHECKS:
            name = check.__name__[len("check_"):]
            try:
                check(probe)
            except (CheckFailed, EngineError, OSError, KeyError, ValueError,
                    RuntimeError, subprocess.SubprocessError) as error:
                print("FAIL %s: %s" % (name, error))
                return 1
            print("PASS " + name)
    finally:
        if probe:
            probe.close()
        desktop.stop()
    print("user-extensions: every check passed; r19 waits for a person")
    return 0


if __name__ == "__main__":
    sys.exit(main())
