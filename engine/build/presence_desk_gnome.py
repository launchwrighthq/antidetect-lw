"""A private headless GNOME Shell for the desktop presence checks.

GnomeDesk starts gnome-shell with one virtual monitor of a chosen size and
rate, and with Xwayland on a private X socket folder. The shell has its own
session bus, settings, runtime folder and process namespace, so it reaches no
desktop, portal or mount of the person at the machine. Standard library only.
Run the file itself for a self test: presence_desk_gnome.py [WxH@RATE].
"""

import ast
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

from private_compositor import (SandboxedEngine, display_gpu_card, gpu_nodes,
                                launcher_script)
from private_desktop import start_bus, stop_bus, stop_process

EXTENSION = "presence-desk@antidetect.invalid"
MODE = "presence-desk"
# The user mode without the quick settings. Their volume control opens
# libpulse, which reads an X property from the main thread. While Xwayland
# starts it waits for that thread, so both wait for ever.
MODE_SETTINGS = {"parentMode": "user", "enabledExtensions": [EXTENSION],
                 "panel": {"left": ["activities"], "center": ["dateMenu"],
                           "right": ["a11y", "keyboard"]}}
START_TIMEOUT_S = 40
CALL_TIMEOUT_S = 15
TOOLS = ("gnome-shell", "bwrap", "dbus-daemon", "gdbus", "Xwayland")
# The shell refuses Shell.Eval unless the context is in unsafe mode, and only
# code inside the shell can set that.
EXTENSION_SOURCE = """import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
export default class extends Extension {
  enable() { global.context.unsafe_mode = true; }
  disable() { global.context.unsafe_mode = false; }
}
"""
# The overlay key is off because a drag with Super held would open the overview.
SETTINGS = """[org/gnome/shell]
enabled-extensions=['%s']
disable-extension-version-validation=true
welcome-dialog-last-shown-version='999'

[org/gnome/mutter]
overlay-key=''
edge-tiling=false
auto-maximize=false

[org/gnome/desktop/wm/preferences]
mouse-button-modifier='<Super>'
resize-with-right-button=true

[org/gnome/desktop/wm/keybindings]
maximize=['<Super>Up']
unmaximize=['<Super>Down']

[org/gnome/desktop/session]
idle-delay=uint32 0

[org/gnome/desktop/screensaver]
lock-enabled=false
""" % EXTENSION
WINDOWS = """JSON.stringify(global.get_window_actors().map(a => a.meta_window)
  .filter(w => %s).map(w => { const f = w.get_frame_rect(); return {
    title: w.get_title(), wmClass: w.get_wm_class(),
    normal: w.get_window_type() === imports.gi.Meta.WindowType.NORMAL,
    x11: w.get_client_type() === imports.gi.Meta.WindowClientType.X11,
    minimized: w.minimized, active: w.has_focus(), maximized: w.is_maximized(),
    taskbar: !w.is_skip_taskbar(), id: w.get_id(), x: f.x, y: f.y,
    width: f.width, height: f.height}; }))"""
DEVICES = """const C = imports.gi.Clutter, seat = C.get_default_backend().get_default_seat();
  globalThis.deskPointer ??= seat.create_virtual_device(C.InputDeviceType.POINTER_DEVICE);
  globalThis.deskKeys ??= seat.create_virtual_device(C.InputDeviceType.KEYBOARD_DEVICE);
  const now = () => imports.gi.GLib.get_monotonic_time();"""
STEP_PAUSE_S = 0.03


def desk_folder():
    runtime = os.environ.get("XDG_RUNTIME_DIR")
    if not runtime or not os.path.isdir(runtime):
        raise RuntimeError("the GNOME desk needs XDG_RUNTIME_DIR")
    return tempfile.mkdtemp(prefix="gdesk-", dir=runtime)


def write_file(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(text)


def shell_major():
    text = subprocess.run(["gnome-shell", "--version"], check=True,
                          capture_output=True, text=True).stdout
    return text.split()[-1].split(".")[0]


class GnomeDesk:
    """One headless GNOME desktop: a size in pixels and a rate in Hz."""

    def __init__(self, width=1920, height=1080, rate=60):
        self.size = (width, height)
        self.rate = rate
        self.folder = self.bus = self.process = None
        self.display = self.xauthority = None

    def path(self, *names):
        return os.path.join(self.folder, *names)

    def start(self):
        for tool in TOOLS:
            if not shutil.which(tool):
                raise RuntimeError("the GNOME desk needs %s on PATH" % tool)
        self.folder = desk_folder()
        try:
            self.prepare()
            self.launch()
            self.wait_ready()
            self.find_display()
            # The first absolute motion of a new virtual pointer loses one
            # of its coordinates.
            for _ in range(2):
                self.move_pointer(self.size[0] - 1, self.size[1] - 1)
        except BaseException:
            self.stop()
            raise

    def prepare(self):
        for name in ("run", "x11", "cache", "home"):
            os.mkdir(self.path(name), 0o700)
        # Mutter refuses an X socket folder without the sticky bit.
        os.chmod(self.path("x11"), 0o1777)
        write_file(self.path("config", "glib-2.0", "settings", "keyfile"),
                   SETTINGS)
        home = ("data", "gnome-shell", "extensions", EXTENSION)
        write_file(self.path(*home, "extension.js"), EXTENSION_SOURCE)
        write_file(self.path(*home, "metadata.json"), json.dumps({
            "uuid": EXTENSION, "name": "Presence desk",
            "description": "Opens Shell.Eval on a private test desktop.",
            "shell-version": [shell_major()]}))
        write_file(self.path("data", "gnome-shell", "modes", MODE + ".json"),
                   json.dumps(MODE_SETTINGS))

    def launch(self):
        self.bus = start_bus({})
        command = self.sandbox("--unshare-pid", "--proc", "/proc") + [
            "gnome-shell", "--headless", "--wayland-display", "desk",
            "--mode", MODE,
            "--virtual-monitor", "%dx%d@%s" % (*self.size, self.rate)]
        with open(self.path("shell.log"), "wb") as log:
            self.process = subprocess.Popen(
                command, env=self.shell_environment(), stdout=log,
                stderr=subprocess.STDOUT)

    def sandbox(self, *extra):
        return ["bwrap", "--die-with-parent", "--dev-bind", "/", "/", *extra,
                "--bind", self.path("x11"), "/tmp/.X11-unix", "--"]

    def private_environment(self):
        env = {name: value for name, value in os.environ.items()
               if name not in ("DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY")}
        env.update(DBUS_SESSION_BUS_ADDRESS=self.bus[0],
                   XDG_RUNTIME_DIR=self.path("run"),
                   XDG_CONFIG_HOME=self.path("config"),
                   XDG_CACHE_HOME=self.path("cache"),
                   XDG_SESSION_TYPE="wayland", XDG_CURRENT_DESKTOP="GNOME")
        return env

    def shell_environment(self):
        env = self.private_environment()
        # The private bus stands in for the system bus too. The shell then
        # registers no agent and holds no inhibitor on the real machine.
        # The shell reads session modes from the system data folders only.
        env.update(DBUS_SYSTEM_BUS_ADDRESS=self.bus[0],
                   GSETTINGS_BACKEND="keyfile", HOME=self.path("home"),
                   XDG_DATA_HOME=self.path("data"),
                   XDG_DATA_DIRS=self.path("data") + ":" + os.environ.get(
                       "XDG_DATA_DIRS", "/usr/local/share:/usr/share"))
        return env

    def wait_ready(self):
        deadline = time.time() + START_TIMEOUT_S
        error = "no answer"
        while time.time() < deadline and self.process.poll() is None:
            try:
                if self.evaluate("Main.layoutManager._startingUp") is False:
                    return
            except (RuntimeError, subprocess.TimeoutExpired) as failure:
                error = failure
            time.sleep(0.3)
        raise RuntimeError("gnome-shell is not ready (%s); log tail:\n%s" % (
            error, self.log_tail()))

    def find_display(self):
        """Reads the private X display. Mutter opens the sockets at its
        start and runs Xwayland at the first connection."""
        names = [n for n in os.listdir(self.path("x11")) if n[1:].isdigit()]
        if not names:
            raise RuntimeError("no X socket; log tail:\n" + self.log_tail())
        # Mutter opens two sockets. The lower one is for X clients.
        self.display = ":%d" % min(int(name[1:]) for name in names)
        if self.display == os.environ.get("DISPLAY"):
            raise RuntimeError("the private X display %s is the display of "
                               "this session; refuse" % self.display)
        keys = [n for n in os.listdir(self.path("run")) if "Xwaylandauth" in n]
        self.xauthority = self.path("run", keys[0]) if keys else None

    def log_tail(self, lines=25):
        with open(self.path("shell.log"), errors="replace") as handle:
            return "".join(handle.readlines()[-lines:])

    def evaluate(self, script):
        """The JSON value of one expression inside the shell."""
        done = subprocess.run(
            ["gdbus", "call", "--session", "--dest", "org.gnome.Shell",
             "--object-path", "/org/gnome/Shell",
             "--method", "org.gnome.Shell.Eval", script],
            env=self.private_environment(), capture_output=True, text=True,
            timeout=CALL_TIMEOUT_S)
        if done.returncode:
            raise RuntimeError("Shell.Eval: " + done.stderr.strip())
        good, _, text = done.stdout.strip()[1:-1].partition(", ")
        value = ast.literal_eval(text)
        if good != "true":
            raise RuntimeError("Shell.Eval refused: %r" % value)
        return json.loads(value) if value else None

    def windows(self, normal_only=False):
        """Every window of the desktop, popups and menus included."""
        kept = "w.get_window_type() === 0" if normal_only else "true"
        return json.loads(self.evaluate(WINDOWS % kept))

    def environment(self, platform):
        """The environment of an engine on this desktop."""
        env = self.private_environment()
        if platform == "x11":
            env["DISPLAY"] = self.display
            if self.xauthority:
                env["XAUTHORITY"] = self.xauthority
        else:
            env["WAYLAND_DISPLAY"] = self.path("run", "desk")
        return env

    def inside(self, args):
        """args with the private X socket folder in place of the real one."""
        return self.sandbox() + list(args)

    def send_input(self, script):
        self.evaluate("(() => { %s %s; return true; })()" % (DEVICES, script))
        time.sleep(STEP_PAUSE_S)

    def key(self, name, down):
        self.send_input("deskKeys.notify_keyval(now(), C.KEY_%s, "
                        "C.KeyState.%s)" % (
                            name, "PRESSED" if down else "RELEASED"))

    def button(self, name, down):
        self.send_input("deskPointer.notify_button(now(), C.BUTTON_%s, "
                        "C.ButtonState.%s)" % (
                            name, "PRESSED" if down else "RELEASED"))

    def move_pointer(self, x, y):
        self.send_input("deskPointer.notify_absolute_motion(now(), %f, %f)"
                        % (x, y))

    def window(self, window_id=None):
        """The window with this id, or the only normal one."""
        found = [w for w in self.windows(normal_only=window_id is None)
                 if window_id in (None, w["id"])]
        if len(found) != 1:
            raise RuntimeError("expected one window, the desk has %r" % found)
        return found[0]

    def focus(self, window_id):
        self.evaluate("(() => { const w = global.get_window_actors()"
                      ".map(a => a.meta_window).find(w => w.get_id() === %d);"
                      " w.activate(global.get_current_time()); return true; "
                      "})()" % window_id)
        time.sleep(0.3)

    def resize(self, dx, dy, window_id=None, steps=12):
        """Drags the bottom right part of a window with Super and the right
        button, as a person does. Returns the window after the drag."""
        target = self.window(window_id)
        right = min(target["x"] + target["width"], self.size[0])
        bottom = min(target["y"] + target["height"], self.size[1])
        x = target["x"] + (right - target["x"]) * 0.85
        y = target["y"] + (bottom - target["y"]) * 0.85
        self.focus(target["id"])
        self.move_pointer(x, y)
        self.key("Super_L", True)
        self.button("SECONDARY", True)
        for step in range(1, steps + 1):
            self.move_pointer(x + dx * step / steps, y + dy * step / steps)
        self.button("SECONDARY", False)
        self.key("Super_L", False)
        time.sleep(0.5)
        return self.window(target["id"])

    def maximize(self, window_id=None):
        return self.window_key("Up", window_id)

    def restore(self, window_id=None):
        return self.window_key("Down", window_id)

    def window_key(self, key, window_id):
        """Presses Super and key on a window. Returns the window after it."""
        target = self.window(window_id)
        self.focus(target["id"])
        for name, down in (("Super_L", True), (key, True), (key, False),
                           ("Super_L", False)):
            self.key(name, down)
        time.sleep(0.8)
        return self.window(target["id"])

    def stop(self):
        """Ends the shell and every process of its namespace."""
        if self.process:
            self.ask_to_end()
            stop_process(self.process)
            self.process = None
        if self.bus:
            stop_bus(*self.bus)
            self.bus = None
        if self.folder:
            shutil.rmtree(self.folder)
            self.folder = None

    def ask_to_end(self):
        """The shell removes its X lock files only when it ends by itself."""
        if self.process.poll() is not None:
            return
        try:
            self.evaluate("global.context.terminate()")
            self.process.wait(timeout=8)
        except (RuntimeError, subprocess.TimeoutExpired) as failure:
            print("NOTE gnome desk: forced stop, %s" % failure)


class Desk(GnomeDesk):
    """The desk of presence_probe.py, with the methods of its KWinDesk.
    options["refresh"] is the monitor rate in Hz, 60 when it is missing."""

    def __init__(self, chrome, options):
        super().__init__(*options["size"], options.get("refresh", 60))
        self.chrome = os.path.abspath(chrome)
        self.platform = options["platform"]
        self.backend = options["backend"]
        self.launcher = None

    def start(self):
        super().start()
        _, _, vendor = gpu_nodes(display_gpu_card())
        self.launcher = self.path("engine-" + self.platform)
        write_file(self.launcher, launcher_script(
            self.chrome, self.backend, vendor, self.platform))
        os.chmod(self.launcher, 0o700)

    def spawn(self, args, log):
        with open(log, "wb") as handle:
            return SandboxedEngine(
                self.inside([self.launcher, *args]),
                env=self.environment(self.platform),
                stdout=subprocess.DEVNULL, stderr=handle,
                start_new_session=True)

    def visible_windows(self):
        """Each window that a person can see, as "title WxH"."""
        return ["%s %dx%d" % (w["title"][:40], w["width"], w["height"])
                for w in self.windows() if not w["minimized"]]

    def resize_window(self, width, height):
        target = self.window()
        self.resize(width - target["width"], height - target["height"],
                    target["id"])


def self_test(spec):
    size, _, rate = spec.partition("@")
    width, height = (int(part) for part in size.split("x"))
    desk = GnomeDesk(width, height, rate or 60)
    desk.start()
    try:
        monitor = desk.evaluate(
            "[global.stage.width, global.stage.height, "
            "global.stage.peek_stage_views().map(v => v.refresh_rate)]")
        print("monitor", monitor, "x11", desk.display, "windows",
              desk.windows())
    finally:
        desk.stop()


if __name__ == "__main__":
    self_test(sys.argv[1] if len(sys.argv) > 1 else "1920x1080@60")
