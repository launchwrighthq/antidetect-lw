"""A client of the engine automation socket (contracts/src/engine-ipc.md).

It speaks the wire format of the core: one JSON request per line, one JSON
response per line, matched by id. verify_automation.py drives a compiled
engine with it. Run it with python3 -I; it imports only the standard library.
"""

import hashlib
import json
import os
import socket
import subprocess
import sys
import time

# On Windows the endpoint is a named pipe (automation_transport_win.cc).
WINDOWS = sys.platform == "win32"

# The major of the engine under test. A check renders its catalog devices at it.
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "CHROMIUM_TAG"),
          encoding="utf-8") as _tag:
    ENGINE_MAJOR = int(_tag.read().split(".")[0])


class EngineError(Exception):
    """An error response. code is the stable error code of spec 2.8."""

    def __init__(self, code, message):
        super().__init__(code + ": " + message)
        self.code = code
        self.message = message


class PipeSocket:
    """The socket calls of EngineClient on a Windows named pipe. A read
    waits with no timeout, since a pipe file handle takes none."""

    def __init__(self, path):
        self.pipe = open(path, "r+b", buffering=0)
        self.timeout = None

    def settimeout(self, timeout):
        self.timeout = timeout

    def gettimeout(self):
        return self.timeout

    def sendall(self, data):
        view = memoryview(data)
        while view:
            view = view[self.pipe.write(view):]

    def recv(self, size):
        return self.pipe.read(size)

    def close(self):
        self.pipe.close()


def connect_endpoint(path):
    """A connected client of the endpoint at path."""
    if WINDOWS:
        return PipeSocket(path)
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        sock.connect(path)
    except OSError:
        sock.close()
        raise
    return sock


def endpoint_path(folder, name):
    """The --antidetect-ipc-socket value: the socket file name in folder, or
    on Windows a pipe name unique to that file path."""
    path = os.path.join(folder, name)
    if not WINDOWS:
        return path
    return r"\\.\pipe\antidetect-verify-" + hashlib.sha256(
        path.encode()).hexdigest()[:16]


class EngineClient:
    def __init__(self, path, timeout=30.0):
        self.sock = connect_endpoint(path)
        self.sock.settimeout(timeout)
        self.buffer = b""
        self.next_id = 1
        self.early = {}

    def close(self):
        self.sock.close()

    def read_frame(self):
        while b"\n" not in self.buffer:
            chunk = self.sock.recv(1 << 20)
            if not chunk:
                raise ConnectionError("the engine closed the socket")
            self.buffer += chunk
        line, self.buffer = self.buffer.split(b"\n", 1)
        return json.loads(line)

    def send(self, method, params=None):
        """Sends a request without waiting, so a test can pipeline calls."""
        request_id = self.next_id
        self.next_id += 1
        frame = {"id": request_id, "method": method, "params": params or {}}
        self.sock.sendall(json.dumps(frame).encode() + b"\n")
        return request_id

    def wait(self, request_id, timeout=None):
        """The result of a sent request. It raises EngineError on an error.
        timeout replaces the socket timeout for this wait, as for a gesture
        that plays longer than the default."""
        response = self.early.pop(request_id, None)
        default = self.sock.gettimeout()
        if timeout is not None:
            self.sock.settimeout(timeout)
        try:
            while response is None:
                frame = self.read_frame()
                if frame.get("id") == request_id:
                    response = frame
                else:
                    self.early[frame.get("id")] = frame
        finally:
            self.sock.settimeout(default)
        if response.get("ok"):
            return response["result"]
        error = response.get("error") or {}
        raise EngineError(error.get("code", ""), error.get("message", ""))

    def call(self, method, params=None, timeout=None):
        return self.wait(self.send(method, params), timeout)


def launch_engine(binary, user_data_dir, socket_path, config, headful,
                  extra=(), log=None):
    """Starts the engine the way the engine host does (engineCommand.ts).
    With log, the engine's stderr goes to that file."""
    args = [
        binary,
        "--user-data-dir=" + user_data_dir,
        "--antidetect-ipc-socket=" + socket_path,
        "--antidetect-device-config=" + json.dumps(config,
                                                   separators=(",", ":")),
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-field-trial-config",
        "--no-sandbox",
        "--disable-gpu",
        "--window-size=1200,900",
        # Without a basic store, Chromium asks the desktop keyring (KWallet,
        # libsecret) for its cookie key, and the desktop shows a password prompt.
        "--password-store=basic",
    ]
    if not headful:
        args.append("--headless=new")
    elif sys.platform != "darwin":
        args.append("--ozone-platform=x11")
    if sys.platform == "darwin":
        # No keychain prompt on the Mac desktop for the cookie key.
        args.append("--use-mock-keychain")
    args += list(extra)
    if log is None:
        return subprocess.Popen(args, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL)
    with open(log, "wb") as handle:
        return subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=handle)


def wait_for_socket(path, process, timeout=60.0):
    """Waits for the socket, then probes it as waitForSocket.ts does."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        if process.poll() is not None:
            raise RuntimeError("the engine exited with %d" % process.returncode)
        if WINDOWS or os.path.exists(path):
            try:
                connect_endpoint(path).close()
                return
            except OSError:
                pass
        time.sleep(0.1)
    raise TimeoutError("the engine socket did not answer: " + path)


def stop_engine(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
