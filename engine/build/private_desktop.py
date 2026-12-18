"""A private X display and session bus for verify_automation.py.

Every engine, test window and file dialog of a check goes to an Xvfb display
with its own window manager, and to a session bus of its own. No window
reaches the desktop of the person at the machine, and no portal dialog opens
there. Standard library only.
"""

import os
import shutil
import subprocess
import time

BUS_CONFIG = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                          "private-bus.conf")


class PrivateDesktop:
    def __init__(self):
        self.processes = []
        self.env = {}

    def start(self):
        for tool in ("Xvfb", "openbox", "dbus-daemon"):
            if not shutil.which(tool):
                raise RuntimeError("the checks need %s on PATH" % tool)
        read_end, write_end = os.pipe()
        server = subprocess.Popen(
            ["Xvfb", "-displayfd", str(write_end), "-screen", "0",
             "1600x1000x24", "-nolisten", "tcp"],
            pass_fds=(write_end,), stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL)
        self.processes.append(server)
        os.close(write_end)
        with os.fdopen(read_end) as handle:
            number = handle.readline().strip()
        if not number:
            raise RuntimeError("Xvfb gave no display number")
        address, self.bus_pid = start_bus({"DISPLAY": ":" + number})
        self.env = {"DISPLAY": ":" + number,
                    "DBUS_SESSION_BUS_ADDRESS": address}
        # The window manager makes _NET_ACTIVE_WINDOW work for the focus check.
        self.processes.append(subprocess.Popen(
            ["openbox"], env=self.apply(dict(os.environ)),
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        time.sleep(0.5)

    def apply(self, environ):
        """Points environ at this desktop and removes the Wayland socket."""
        environ.pop("WAYLAND_DISPLAY", None)
        environ.update(self.env)
        return environ

    def stop(self):
        for process in reversed(self.processes):
            stop_process(process)
        self.processes = []
        if getattr(self, "bus_pid", None):
            stop_bus(self.env["DBUS_SESSION_BUS_ADDRESS"], self.bus_pid)
            self.bus_pid = None


def stop_process(process, timeout=5):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def start_bus(display_env):
    """Starts a private session bus and returns its address and pid.

    The stock session config activates kwalletd6 and the desktop portals with
    the bus's own environment. With the caller's DISPLAY and WAYLAND_DISPLAY,
    their windows opened on the real desktop. This bus activates no service
    and holds only the desktop variables of display_env.
    """
    bus_env = dict(os.environ)
    for name in ("DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS"):
        bus_env.pop(name, None)
    bus_env.update(display_env)
    bus = subprocess.run(
        ["dbus-daemon", "--config-file=" + BUS_CONFIG, "--fork",
         "--print-address=1", "--print-pid=1"],
        capture_output=True, text=True, check=True, env=bus_env)
    address, pid = bus.stdout.split()[:2]
    return address, int(pid)


def stop_bus(address, pid):
    """Stops the bus and each service it started. The bus double-forks
    them, so they outlive it and no Popen holds them."""
    if os.path.exists("/proc/%d" % pid):
        os.kill(pid, 15)
    marker = ("DBUS_SESSION_BUS_ADDRESS=" + address).encode()
    for entry in os.listdir("/proc"):
        if not entry.isdigit() or int(entry) == os.getpid():
            continue
        try:
            with open("/proc/%s/environ" % entry, "rb") as handle:
                environ = handle.read().split(b"\0")
        except OSError:
            # Another user's process, or one that already exited.
            continue
        if marker in environ:
            try:
                os.kill(int(entry), 15)
            except ProcessLookupError:
                # It exited between the read and the kill.
                continue
