"""Manual proof of the KWin placement path of window-synchronizer spec 2.10 (D12).

It starts a private kwin_wayland --virtual with its own session bus
(private_compositor.py), opens two GTK test windows with the window classes
of two profiles, places them with app/core/src/sync/kwinPlacement.ts, and
reads each frameGeometry back with a probe script that prints to the KWin
log. It never reaches the user's desktop or session bus.

With a chrome binary it opens three real engine windows with --class instead
and runs arrangeWindows of app/core/src/sync/windowArrange.ts in the grid
layout over each engine socket, as the sync service does on KDE Wayland.

Usage: python3 engine/build/verify_kwin_placement.py [<chrome-binary>]
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

REPO = os.path.dirname(os.path.dirname(os.path.dirname(
    os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "packages/device-catalog/python"))
from antidetect_device_catalog import get_device, render  # noqa: E402
from automation_client import (ENGINE_MAJOR, launch_engine, stop_engine,  # noqa: E402
                               wait_for_socket)
from private_compositor import PrivateCompositor  # noqa: E402
from private_desktop import stop_process  # noqa: E402

CORE = os.path.join(REPO, "app", "core")
PLACER = os.path.join(CORE, "src", "sync", "kwinPlacement.ts")
ARRANGER = os.path.join(CORE, "src", "sync", "windowArrange.ts")
IPC_CLIENT = os.path.join(REPO, "app", "engine-host", "src", "ipcClient.ts")
# The classes have the form antidetect-lw-<id8> that linuxWindowClass (app/core) gives a profile.
ENGINE_CLASSES = ["antidetect-lw-engine01", "antidetect-lw-engine02",
                  "antidetect-lw-engine03"]
DEVICE = "dell-xps-15-9530-win11"
ENGINE_WAIT_S = 60
TARGETS = {
    "antidetect-lw-verify01": {"x": 0, "y": 0, "width": 800, "height": 500},
    "antidetect-lw-verify02": {"x": 800, "y": 500, "width": 800, "height": 500},
}
PROBE_NAME = "antidetect-lw-probe"
PROBE_MARK = "antidetect-probe"
WAIT_S = 10

GTK_CLIENT = """
import sys
import gi
gi.require_version("Gtk", "3.0")
from gi.repository import GLib, Gtk
# GTK 3 on Wayland sends the program name as the xdg_toplevel app_id.
GLib.set_prgname(sys.argv[1])
window = Gtk.Window(title=sys.argv[1])
window.set_default_size(320, 200)
window.connect("destroy", Gtk.main_quit)
window.show_all()
Gtk.main()
"""

PROBE_SCRIPT = """
for (const window of workspace.windowList()) {
  const g = window.frameGeometry;
  print("%s " + String(window.resourceClass) + " " + g.x + " " + g.y + " " +
        g.width + " " + g.height);
}
callDBus("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting",
         "unloadScript", "%s");
""" % (PROBE_MARK, PROBE_NAME)

PLACE_SCRIPT = """
import { createKwinPlacer } from %s;
const entries = JSON.parse(process.argv[2]);
const placed = await createKwinPlacer().place(entries);
console.log("placed " + placed);
"""

# One connection per engine, as the engine host keeps (one client at a time).
# It launches every session, waits for "go" on stdin, arranges, prints the
# report, and keeps the sessions until the next line.
ARRANGE_SCRIPT = """
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { connectIpcClient } from %s;
import { arrangeWindows, computeCells } from %s;
import { createKwinPlacer } from %s;
const { engines, deviceConfig } = JSON.parse(readFileSync(process.argv[2], "utf8"));
const input = createInterface({ input: process.stdin });
const lines = input[Symbol.asyncIterator]();
const clients = [];
for (const engine of engines) {
  const client = await connectIpcClient(engine.socket);
  clients.push(client);
  await client.call("launch", { deviceConfig, proxy: null, userDataDir: engine.userDataDir });
}
console.log("launched");
await lines.next();
const windows = engines.map((engine, index) => ({
  profileId: engine.windowClass,
  windowClass: engine.windowClass,
  controller: { call: (method, params) => clients[index].call(method, params) },
}));
const { workArea } = await clients[0].call("getWindowBounds", {});
const cells = computeCells("grid", workArea, windows.length);
const env = { ...process.env, XDG_CURRENT_DESKTOP: "KDE" };
const result = await arrangeWindows({ layout: "grid", windows, env, kwin: createKwinPlacer() });
console.log(JSON.stringify({ workArea, cells, result }));
await lines.next();
for (const client of clients) await client.close();
input.close();
"""


def gdbus(env, path, method, *args):
    command = ["gdbus", "call", "--session", "--dest", "org.kde.KWin",
               "--object-path", path, "--method", method, *args]
    return subprocess.run(command, env=env, capture_output=True, text=True,
                          check=True, timeout=10).stdout.strip()


def probe(compositor, env, folder):
    """Each window class with its frameGeometry, from one probe run."""
    path = os.path.join(folder, "probe.js")
    with open(path, "w") as handle:
        handle.write(PROBE_SCRIPT)
    start = os.path.getsize(compositor.log)
    gdbus(env, "/Scripting", "org.kde.kwin.Scripting.unloadScript", PROBE_NAME)
    reply = gdbus(env, "/Scripting", "org.kde.kwin.Scripting.loadScript",
                  path, PROBE_NAME)
    script_id = reply.strip("(),").split()[-1]
    gdbus(env, "/Scripting/Script" + script_id, "org.kde.kwin.Script.run")
    deadline = time.time() + WAIT_S
    while time.time() < deadline:
        loaded = gdbus(env, "/Scripting",
                       "org.kde.kwin.Scripting.isScriptLoaded", PROBE_NAME)
        if loaded == "(false,)":
            break
        time.sleep(0.1)
    with open(compositor.log, errors="replace") as handle:
        handle.seek(start)
        lines = [line for line in handle if PROBE_MARK in line]
    geometry = {}
    for line in lines:
        parts = line.split(PROBE_MARK, 1)[1].split()
        geometry[parts[0]] = [round(float(v)) for v in parts[1:5]]
    return geometry


def wait_windows(compositor, env, folder, classes, timeout):
    deadline = time.time() + timeout
    seen = {}
    while time.time() < deadline and not set(classes) <= set(seen):
        time.sleep(0.5)
        seen = probe(compositor, env, folder)
    print("NOTE before: %s" % {c: seen.get(c) for c in classes})


def place_gtk_windows(compositor, env, folder, clients):
    """Two GTK windows placed by the KWin placer alone. Returns the failures."""
    for window_class in TARGETS:
        clients.append(subprocess.Popen(
            [sys.executable, "-c", GTK_CLIENT, window_class], env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
    wait_windows(compositor, env, folder, TARGETS, WAIT_S)
    entries = [{"windowClass": c, "bounds": b} for c, b in TARGETS.items()]
    place_path = os.path.join(folder, "place.mts")
    with open(place_path, "w") as handle:
        handle.write(PLACE_SCRIPT % json.dumps(PLACER))
    placed = subprocess.run(
        ["pnpm", "exec", "tsx", place_path, json.dumps(entries)],
        cwd=CORE, env=env, capture_output=True, text=True, timeout=60)
    print("NOTE placer: exit %d, %s" % (
        placed.returncode, (placed.stdout + placed.stderr).strip()))
    after = probe(compositor, env, folder)
    failures = 0
    for window_class, bounds in TARGETS.items():
        want = [bounds["x"], bounds["y"], bounds["width"], bounds["height"]]
        got = after.get(window_class)
        ok = placed.returncode == 0 and got == want
        failures += 0 if ok else 1
        print("%s kwin_placement %s want %s got %s" % (
            "PASS" if ok else "FAIL", window_class, want, got))
    return failures


def start_engines(launcher, folder, config, engines):
    """One windowed engine per class on the compositor. Fills engines with
    (process, spec) pairs."""
    for window_class in ENGINE_CLASSES:
        spec = {"windowClass": window_class,
                "socket": os.path.join(folder, window_class + ".sock"),
                "userDataDir": os.path.join(folder, window_class)}
        process = launch_engine(
            launcher, spec["userDataDir"], spec["socket"], config, True,
            extra=["--class=" + window_class],
            log=os.path.join(folder, window_class + ".log"))
        engines.append((process, spec))
        wait_for_socket(spec["socket"], process)


def read_line(arrange, folder):
    line = arrange.stdout.readline()
    if not line:
        with open(os.path.join(folder, "arrange.log"), errors="replace") as log:
            raise RuntimeError("the arrange script ended (exit %s):\n%s" % (
                arrange.poll(), log.read()[-4000:]))
    return line.strip()


def settled(compositor, env, folder, cells):
    """The engine geometry once every window reached its cell, or at the
    deadline. KWin reports a new frameGeometry after the client commits."""
    want = {c: [b["x"], b["y"], b["width"], b["height"]]
            for c, b in zip(ENGINE_CLASSES, cells)}
    deadline = time.time() + WAIT_S
    while True:
        after = probe(compositor, env, folder)
        if all(after.get(c) == w for c, w in want.items()) or (
                time.time() >= deadline):
            return after
        time.sleep(0.5)


def check_engine_cells(report, after):
    """Each engine window against its grid cell. Returns the failures."""
    result = report["result"]
    ok = result["notice"] is None and result["positioned"] == len(
        ENGINE_CLASSES)
    print("%s arrange_result %s" % ("PASS" if ok else "FAIL", result))
    failures = 0 if ok else 1
    for window_class, cell in zip(ENGINE_CLASSES, report["cells"]):
        want = [cell["x"], cell["y"], cell["width"], cell["height"]]
        got = after.get(window_class)
        failures += 0 if got == want else 1
        print("%s kwin_placement %s want %s got %s" % (
            "PASS" if got == want else "FAIL", window_class, want, got))
    return failures


def arrange_engine_windows(compositor, env, folder, engines):
    """Three engine windows arranged in the grid layout. Returns the
    failures."""
    config = render(get_device(DEVICE), ENGINE_MAJOR)
    start_engines(compositor.launcher, folder, config, engines)
    spec_path = os.path.join(folder, "engines.json")
    with open(spec_path, "w") as handle:
        json.dump({"engines": [spec for _, spec in engines],
                   "deviceConfig": config}, handle)
    script_path = os.path.join(folder, "arrange.mts")
    with open(script_path, "w") as handle:
        handle.write(ARRANGE_SCRIPT % tuple(
            json.dumps(p) for p in (IPC_CLIENT, ARRANGER, PLACER)))
    with open(os.path.join(folder, "arrange.log"), "wb") as log:
        arrange = subprocess.Popen(
            ["pnpm", "exec", "tsx", script_path, spec_path], cwd=CORE,
            env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=log, text=True)
    try:
        first = read_line(arrange, folder)
        if first != "launched":
            raise RuntimeError("the arrange script said %r" % first)
        wait_windows(compositor, env, folder, ENGINE_CLASSES, ENGINE_WAIT_S)
        arrange.stdin.write("go\n")
        arrange.stdin.flush()
        report = json.loads(read_line(arrange, folder))
        print("NOTE work area %s" % report["workArea"])
        failures = check_engine_cells(report, settled(
            compositor, env, folder, report["cells"]))
        arrange.stdin.write("done\n")
        arrange.stdin.flush()
        arrange.wait(timeout=30)
        return failures
    finally:
        stop_process(arrange)


def main():
    chrome = sys.argv[1] if len(sys.argv) > 1 else None
    if chrome and not os.access(chrome, os.X_OK):
        print("usage: verify_kwin_placement.py [<chrome-binary>]",
              file=sys.stderr)
        return 2
    # KWin writes a script's print() under the kwin_scripting debug category.
    os.environ["QT_LOGGING_RULES"] = "kwin_scripting.debug=true"
    compositor = PrivateCompositor(chrome or sys.executable, "gl")
    clients = []
    engines = []
    folder = tempfile.mkdtemp(prefix="verify-kwin-")
    failures = 0
    try:
        compositor.start()
        env = compositor.apply(dict(os.environ))
        if env["DBUS_SESSION_BUS_ADDRESS"] == os.environ.get(
                "DBUS_SESSION_BUS_ADDRESS"):
            raise RuntimeError("the private bus equals the user's session bus")
        env["GDK_BACKEND"] = "wayland"
        if chrome:
            # launch_engine starts each engine with this process's env.
            compositor.apply(os.environ)
            failures = arrange_engine_windows(compositor, env, folder, engines)
        else:
            failures = place_gtk_windows(compositor, env, folder, clients)
        if failures:
            print("NOTE kwin log tail:\n" + compositor.log_tail(40))
    finally:
        for client in clients:
            stop_process(client)
        for process, _spec in engines:
            stop_engine(process)
        compositor.stop()
        shutil.rmtree(folder)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
