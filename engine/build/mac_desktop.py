"""The macOS form of input_probe.X11 for the windowed checks.

It drives the FocusTest app that verify_automation_mac.py builds from
mac_desktop.swift, named by ANTIDETECT_MAC_DESKTOP, and runs in the console
user's GUI session. A window id is the hex string of a window number, as X11
gives ids. Each call returns None when the variable is not set.
"""

import os
import signal
import subprocess
import tempfile
import time


class MacDesktop:
    def __init__(self):
        self.app = os.environ.get("ANTIDETECT_MAC_DESKTOP")
        self.tool = (os.path.join(self.app, "Contents/MacOS/mac_desktop")
                     if self.app else None)
        # window number -> the output file of its focus window
        self.windows = {}

    def _lines(self, *args):
        out = subprocess.run([self.tool, *args], capture_output=True,
                             text=True, timeout=15, check=True)
        return out.stdout.split()

    def _launch(self, *args):
        """Starts the app through LaunchServices, which lets it take the
        activation, and returns the file that receives its output."""
        handle, path = tempfile.mkstemp(prefix="focus-", suffix=".txt")
        os.close(handle)
        subprocess.Popen(["open", "-n", "-W", "--stdout", path, "--stderr",
                          path, self.app, "--args", *args],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return path

    @staticmethod
    def _wait_line(path, word, timeout):
        deadline = time.time() + timeout
        while time.time() < deadline:
            with open(path) as handle:
                for line in handle:
                    if line.startswith(word + " "):
                        return line.split()[1]
            time.sleep(0.1)
        return None

    def _stack(self):
        """(pid, window number) of the on-screen windows, front first."""
        out = self._lines("stack")
        return [(int(out[i]), int(out[i + 1])) for i in range(0, len(out), 2)]

    def cursor(self):
        if not self.tool:
            return None
        x, y = self._lines("cursor")
        return (float(x), float(y))

    def active_window(self):
        """The front window of the active app."""
        if not self.tool:
            return None
        front = int(self._lines("front")[0])
        return next((n for p, n in self._stack() if p == front), None)

    def client_windows(self, pid):
        if not self.tool:
            return None
        return {"0x%x" % n for p, n in self._stack() if p == pid}

    def stacking(self):
        """The window ids, bottom first."""
        if not self.tool:
            return None
        return ["0x%x" % n for _, n in reversed(self._stack())]

    def activate(self, window):
        if not self.tool:
            return
        owner = next((p for p, n in self._stack() if n == int(window, 16)),
                     None)
        if owner is not None:
            self._wait_line(self._launch("activate", str(owner)), "active", 5)

    def open_focused_window(self, tries=6, size=(320, 200)):
        """A window of size at the top left that takes the OS focus. Returns
        its number once it is key, or after `tries` seconds."""
        if not self.tool:
            return None
        path = self._launch("window", str(size[0]), str(size[1]))
        shown = self._wait_line(path, "shown", 10)
        if shown is None:
            raise RuntimeError("the focus window did not open: " + path)
        self._wait_line(path, "key", tries)
        window = int(shown)
        self.windows[window] = path
        return window

    def close_window(self, window):
        path = self.windows.pop(window, None)
        if path is None:
            return
        owner = next((p for p, n in self._stack() if n == window), None)
        if owner is not None:
            os.kill(owner, signal.SIGTERM)
        os.remove(path)

    def close(self):
        for window in list(self.windows):
            self.close_window(window)
