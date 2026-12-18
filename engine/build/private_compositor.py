"""A private kwin_wayland --virtual screen for verify_automation.py --hidden
and presence_probe.py, with an optional private Xwayland.

It follows the hidden launch of docs/specs/2026-11-21-hidden-display.md
(2.2, 2.3): KWin under bwrap sees only the DRM nodes of the display GPU,
runs with a private session bus and private config and cache folders, and
the engines get the absolute socket path and no DISPLAY. Standard library
only.
"""

import os
import shlex
import shutil
import signal
import subprocess
import tempfile
import time

from private_desktop import start_bus, stop_bus, stop_process

DRM_ROOT = "/sys/class/drm"
SOCKET_TIMEOUT_S = 10
# PCI vendor id to the Vulkan loader's driver manifest patterns, as in
# app/engine-host/src/vulkanDriver.ts.
VENDOR_DRIVERS = {"0x8086": "*intel*", "0x1002": "*radeon*,*amd*",
                  "0x10de": "*nvidia*"}
# app/engine-host/src/engineCommand.ts, LINUX_VULKAN_ANGLE_FEATURES.
VULKAN_FEATURES = "VulkanFromANGLE,DefaultANGLEVulkan"
# Switches of automation_client.launch_engine that a hidden engine drops:
# the GPU stays on, and the platform is Wayland.
DROPPED_SWITCHES = ("--disable-gpu", "--ozone-platform=*")
SCRIPT_TIMEOUT_S = 10
# KWin writes the print() of a script to its log with this prefix.
SCRIPT_PRINT = "js: "
# Sets the minimized state of every normal window, then prints how many
# windows have that state and how many windows there are.
MINIMIZE_SCRIPT = """var all = workspace.windowList().filter(
    function (w) { return w.normalWindow; });
all.forEach(function (w) { w.minimized = %s; });
print("minimized " + all.filter(function (w) { return w.minimized; }).length
      + " of " + all.length);
"""


def read_optional(path):
    try:
        with open(path) as handle:
            return handle.read().strip()
    except FileNotFoundError:
        return None


def display_gpu_card(drm_root=DRM_ROOT):
    """The cardN that drives a connected display. With displays on two
    cards, the boot GPU. None when no card qualifies."""
    entries = sorted(os.listdir(drm_root))
    cards = [e for e in entries if e.startswith("card") and e[4:].isdigit()]
    lit = [card for card in cards if any(
        e.startswith(card + "-") and
        read_optional(os.path.join(drm_root, e, "status")) == "connected"
        for e in entries)]
    if len(lit) == 1:
        return lit[0]
    boot = [card for card in cards if read_optional(
        os.path.join(drm_root, card, "device", "boot_vga")) == "1"]
    return boot[0] if boot else None


def gpu_nodes(card, drm_root=DRM_ROOT):
    """The /dev/dri card and render node of card, and its PCI vendor."""
    nodes = os.listdir(os.path.join(drm_root, card, "device", "drm"))
    render = [n for n in nodes if n.startswith("renderD")]
    if not render:
        raise RuntimeError("the display GPU %s has no render node" % card)
    vendor = read_optional(os.path.join(drm_root, card, "device", "vendor"))
    return "/dev/dri/" + card, "/dev/dri/" + render[0], vendor


def compositor_command(card, render, socket, width, height, x11=None):
    """With x11, a (socket folder, ready script) pair, KWin also starts
    Xwayland with its socket in that folder and runs the script when it is
    up. The script gets DISPLAY and XAUTHORITY."""
    binds = ["--bind", x11[0], "/tmp/.X11-unix"] if x11 else []
    tail = ["--xwayland", x11[1]] if x11 else []
    return ["bwrap", "--die-with-parent", "--dev-bind", "/", "/",
            "--tmpfs", "/dev/dri", "--dev-bind", card, card,
            "--dev-bind", render, render, *binds, "--",
            "kwin_wayland", "--virtual", "--no-lockscreen",
            "--no-global-shortcuts", "--no-kactivities", "--socket", socket,
            "--width", str(width), "--height", str(height), *tail]


# Writes the display of Xwayland to a file and waits, as KWin ends Xwayland
# when the script of --xwayland exits.
XWAYLAND_READY = """#!/bin/sh
printf '%%s\\n%%s\\n' "$DISPLAY" "$XAUTHORITY" > %(file)s.part
mv %(file)s.part %(file)s
exec sleep 2147483647
"""


def launcher_script(chrome, backend, vendor, platform="wayland"):
    """A bash script that runs chrome as a hidden engine. The checks start
    every engine through automation_client.launch_engine, which adds
    --disable-gpu and an X11 platform; the script drops them."""
    patterns = "|".join(DROPPED_SWITCHES)
    tail = ["--ozone-platform=" + platform]
    lines = ["#!/bin/bash", "args=()", 'for arg in "$@"; do',
             '  case "$arg" in %s) ;; *) args+=("$arg") ;; esac' % patterns,
             "done"]
    if backend == "vulkan":
        drivers = VENDOR_DRIVERS.get(vendor)
        if not drivers:
            raise RuntimeError("no Vulkan driver pattern for the display GPU "
                               "vendor %s" % vendor)
        lines.append("export VK_LOADER_DRIVERS_SELECT=" + shlex.quote(drivers))
        tail.append("--enable-features=" + VULKAN_FEATURES)
    lines.append('exec %s "${args[@]}" %s' % (
        shlex.quote(chrome), " ".join(shlex.quote(t) for t in tail)))
    return "\n".join(lines) + "\n"


class SandboxedEngine(subprocess.Popen):
    """An engine under bwrap, started with start_new_session=True. An engine can
    outlive a killed bwrap, so a stop signals the whole session and waits for
    it. An engine with an open file dialog can ignore SIGTERM."""

    EXIT_S = 5

    def send_signal(self, number):
        if self.poll() is None:
            os.killpg(self.pid, number)

    def terminate(self):
        self.send_signal(signal.SIGTERM)

    def kill(self):
        self.send_signal(signal.SIGKILL)

    def wait(self, timeout=None):
        code = super().wait(timeout)
        deadline = time.time() + self.EXIT_S
        try:
            while time.time() < deadline:
                os.killpg(self.pid, 0)
                time.sleep(0.1)
            os.killpg(self.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass  # The whole session is gone.
        return code


class PrivateCompositor:
    """The screen, bus and engine launcher of one hidden run."""

    def __init__(self, chrome, backend, width=1600, height=1000,
                 xwayland=False):
        self.chrome = os.path.abspath(chrome)
        self.backend = backend
        self.size = (width, height)
        self.xwayland = xwayland
        self.x11_folder = None
        self.x11_display = None
        self.process = None
        self.bus = None
        self.env = {}
        self.folder = None
        self.socket_path = None
        self.log = None
        self.launcher = None
        self.vendor = None
        self.scripts = 0

    def start(self):
        if not os.path.isdir("/sys/class/drm"):
            raise RuntimeError("--hidden needs Linux with DRM devices")
        for tool in ("kwin_wayland", "bwrap", "dbus-daemon"):
            if not shutil.which(tool):
                raise RuntimeError("--hidden needs %s on PATH" % tool)
        runtime = os.environ.get("XDG_RUNTIME_DIR")
        if not runtime or not os.path.isdir(runtime):
            raise RuntimeError("--hidden needs XDG_RUNTIME_DIR")
        card = display_gpu_card()
        if card is None:
            raise RuntimeError("--hidden found no display GPU in " + DRM_ROOT)
        card_node, render_node, vendor = gpu_nodes(card)
        self.folder = tempfile.mkdtemp(prefix="antidetect-hidden-",
                                       dir=runtime)
        socket = os.path.basename(self.folder) + "-wayland"
        self.socket_path = os.path.join(runtime, socket)
        address, pid = start_bus({})
        self.bus = (address, pid)
        env = self.apply(dict(os.environ))
        env.pop("WAYLAND_DISPLAY")
        for name in ("config", "cache"):
            os.mkdir(os.path.join(self.folder, name))
        env["XDG_CONFIG_HOME"] = os.path.join(self.folder, "config")
        env["XDG_CACHE_HOME"] = os.path.join(self.folder, "cache")
        # KWin gives a screenshot to spectacle only with this setting.
        env["KWIN_SCREENSHOT_NO_PERMISSION_CHECKS"] = "1"
        self.log = os.path.join(self.folder, "kwin.log")
        x11 = self.prepare_xwayland() if self.xwayland else None
        with open(self.log, "wb") as log:
            self.process = subprocess.Popen(
                compositor_command(card_node, render_node, socket,
                                   *self.size, x11=x11),
                env=env, stdout=log, stderr=subprocess.STDOUT)
        self.wait_socket()
        if x11:
            self.wait_xwayland()
        self.vendor = vendor
        self.launcher = self.engine_launcher("wayland")
        print("NOTE hidden: kwin_wayland --virtual %dx%d on %s and %s, "
              "%s backend" % (*self.size, card_node, render_node,
                              self.backend))

    def engine_launcher(self, platform):
        """The path of a script that starts the engine on this screen with
        the given ozone platform."""
        path = os.path.join(self.folder, "engine-" + platform)
        with open(path, "w") as handle:
            handle.write(launcher_script(self.chrome, self.backend,
                                         self.vendor, platform))
        os.chmod(path, 0o700)
        return path

    def prepare_xwayland(self):
        """The private X socket folder and the ready script of Xwayland."""
        self.x11_folder = os.path.join(self.folder, "x11")
        os.mkdir(self.x11_folder)
        os.chmod(self.x11_folder, 0o1777)
        script = os.path.join(self.folder, "xwayland-ready")
        with open(script, "w") as handle:
            handle.write(XWAYLAND_READY % {
                "file": shlex.quote(os.path.join(self.folder, "x11-display"))})
        os.chmod(script, 0o700)
        return self.x11_folder, script

    def wait_xwayland(self):
        path = os.path.join(self.folder, "x11-display")
        deadline = time.time() + SOCKET_TIMEOUT_S
        while not os.path.exists(path):
            if time.time() > deadline or self.process.poll() is not None:
                raise RuntimeError("Xwayland did not start; kwin log tail:\n" +
                                   self.log_tail())
            time.sleep(0.1)
        with open(path) as handle:
            display, xauthority = handle.read().split("\n")[:2]
        name = "X" + display.lstrip(":").split(".")[0]
        if not display or not os.path.exists(
                os.path.join(self.x11_folder, name)) or os.path.exists(
                    os.path.join("/tmp/.X11-unix", name)):
            raise RuntimeError("Xwayland gave the display %r outside the "
                               "private socket folder" % display)
        self.x11_display = (display, xauthority)

    def x11_command(self, args):
        """args run with the private X socket folder in /tmp/.X11-unix, so no
        X client reaches the display of the person."""
        if not self.x11_folder:
            raise RuntimeError("this compositor runs no Xwayland")
        return ["bwrap", "--die-with-parent", "--dev-bind", "/", "/",
                "--bind", self.x11_folder, "/tmp/.X11-unix", "--", *args]

    def x11_environment(self, environ):
        """environ for an X client of the private Xwayland."""
        self.apply(environ)
        environ.pop("WAYLAND_DISPLAY")
        environ["DISPLAY"] = self.x11_display[0]
        if self.x11_display[1]:
            environ["XAUTHORITY"] = self.x11_display[1]
        return environ

    def wait_socket(self):
        deadline = time.time() + SOCKET_TIMEOUT_S
        while time.time() < deadline:
            if os.path.exists(self.socket_path):
                return
            if self.process.poll() is not None:
                break
            time.sleep(0.1)
        raise RuntimeError("the compositor socket %s did not appear in %d s; "
                           "kwin log tail:\n%s" % (
                               self.socket_path, SOCKET_TIMEOUT_S,
                               self.log_tail()))

    def log_tail(self, lines=20):
        with open(self.log, errors="replace") as handle:
            return "".join(handle.readlines()[-lines:])

    def kwin_call(self, path, method, *args):
        """One D-Bus call to KWin on the private bus. Returns the reply."""
        out = subprocess.run(
            ["dbus-send", "--session", "--dest=org.kde.KWin",
             "--print-reply", path, method, *args],
            capture_output=True, text=True, timeout=SCRIPT_TIMEOUT_S,
            env=self.apply(dict(os.environ)))
        if out.returncode != 0:
            raise RuntimeError("KWin refused %s: %s" % (
                method, out.stderr.strip()))
        return out.stdout

    def run_script(self, body):
        """Runs a KWin script and returns the first line it prints."""
        self.scripts += 1
        name = "antidetect-check-%d" % self.scripts
        path = os.path.join(self.folder, name + ".js")
        with open(path, "w") as handle:
            handle.write(body)
        start = os.path.getsize(self.log)
        number = self.kwin_call(
            "/Scripting", "org.kde.kwin.Scripting.loadScript",
            "string:" + path, "string:" + name).split()[-1]
        self.kwin_call("/Scripting/Script" + number,
                       "org.kde.kwin.Script.run")
        deadline = time.time() + SCRIPT_TIMEOUT_S
        while time.time() < deadline:
            with open(self.log, errors="replace") as handle:
                handle.seek(start)
                for line in handle.read().splitlines():
                    if line.startswith(SCRIPT_PRINT):
                        return line[len(SCRIPT_PRINT):]
            time.sleep(0.1)
        raise RuntimeError("the KWin script %s printed nothing in %d s; "
                           "kwin log tail:\n%s" % (
                               name, SCRIPT_TIMEOUT_S, self.log_tail()))

    def set_minimized(self, minimized):
        """Minimizes or restores every normal window of the screen. Returns
        the count of minimized windows and the count of windows."""
        words = self.run_script(
            MINIMIZE_SCRIPT % ("true" if minimized else "false")).split()
        return int(words[1]), int(words[3])

    def screenshot(self):
        """The PNG bytes of the whole screen, as a person sees it."""
        path = os.path.join(self.folder, "screen.png")
        out = subprocess.run(
            ["spectacle", "--background", "--nonotify", "--fullscreen",
             "--output", path],
            capture_output=True, text=True, timeout=SCRIPT_TIMEOUT_S,
            env=self.apply(dict(os.environ)))
        if not os.path.exists(path):
            raise RuntimeError("spectacle took no screenshot: " +
                               out.stderr.strip()[-400:])
        with open(path, "rb") as handle:
            data = handle.read()
        os.unlink(path)
        return data

    def apply(self, environ):
        """Points environ at this screen: the absolute socket path, the
        private bus and no X display."""
        for name in ("DISPLAY", "XAUTHORITY"):
            environ.pop(name, None)
        environ["WAYLAND_DISPLAY"] = self.socket_path
        environ["DBUS_SESSION_BUS_ADDRESS"] = self.bus[0]
        return environ

    def stop(self):
        if self.process:
            # SIGTERM to bwrap alone kills KWin with SIGKILL through
            # --die-with-parent. KWin itself gets SIGTERM first and removes
            # its socket.
            children = read_optional("/proc/%d/task/%d/children" % (
                self.process.pid, self.process.pid)) or ""
            for child in children.split():
                try:
                    os.kill(int(child), signal.SIGTERM)
                except ProcessLookupError:
                    continue
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                stop_process(self.process)
            self.process = None
        if self.bus:
            stop_bus(*self.bus)
            self.bus = None
        if self.socket_path:
            for path in (self.socket_path, self.socket_path + ".lock"):
                if os.path.exists(path):
                    os.unlink(path)
        if self.folder:
            shutil.rmtree(self.folder)
            self.folder = None
