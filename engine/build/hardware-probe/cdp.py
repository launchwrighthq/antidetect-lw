"""CDP clients of the hardware probe: the --remote-debugging-pipe file descriptors
(run.py, POSIX) and a WebSocket on --remote-debugging-port (run_windows.py,
where a pipe cannot cross ssh). Both use the Python standard library only.
"""

import base64
import hashlib
import json
import os
import select
import socket
import struct
import time

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


class PipeClosed(RuntimeError):
    """The browser closed the CDP pipe."""


class Cdp:
    """Request and event handling on top of one message transport."""

    def __init__(self):
        self.counter = 0
        self.queue = []

    def send(self, method, params=None, session=None):
        self.counter += 1
        msg = {"id": self.counter, "method": method, "params": params or {}}
        if session:
            msg["sessionId"] = session
        self.write(json.dumps(msg).encode())
        return self.counter

    def wait_for(self, pred, timeout=60):
        end = time.time() + timeout
        while True:
            while self.queue:
                msg = self.queue.pop(0)
                if pred(msg):
                    return msg
            left = end - time.time()
            if left <= 0:
                raise RuntimeError(f"no CDP answer within {timeout} s")
            self.queue.extend(self.read(left))

    def call(self, method, params=None, session=None, timeout=60):
        cid = self.send(method, params, session)
        msg = self.wait_for(lambda m: m.get("id") == cid, timeout)
        if "error" in msg:
            raise RuntimeError(f"{method} failed: {msg['error']}")
        return msg["result"]

    def evaluate(self, session, expression, timeout=90, user_gesture=True):
        res = self.call("Runtime.evaluate", {"expression": expression, "awaitPromise": True,
                                             "returnByValue": True, "userGesture": user_gesture}, session, timeout)
        if "exceptionDetails" in res:
            raise RuntimeError("the probe threw: " + json.dumps(res["exceptionDetails"])[:2000])
        return res["result"]["value"]


class PipeCdp(Cdp):
    """Messages end with a NUL byte; the browser reads fd 3 and writes fd 4."""

    def __init__(self, proc, write_fd, read_fd):
        super().__init__()
        self.proc, self.write_fd, self.read_fd = proc, write_fd, read_fd
        self.buf = bytearray()

    def write(self, data):
        os.write(self.write_fd, data + b"\0")

    def read(self, timeout):
        ready, _, _ = select.select([self.read_fd], [], [], timeout)
        if self.read_fd not in ready:
            return []
        chunk = os.read(self.read_fd, 1 << 20)
        if not chunk:
            raise PipeClosed(f"the browser closed the CDP pipe, exit code {self.proc.poll()}")
        self.buf.extend(chunk)
        messages = []
        while (nul := self.buf.find(b"\0")) >= 0:
            messages.append(json.loads(bytes(self.buf[:nul])))
            del self.buf[:nul + 1]
        return messages


class WsCdp(Cdp):
    """An RFC 6455 client for ws://host:port/path, text frames only."""

    def __init__(self, host, port, path, timeout=30):
        super().__init__()
        self.sock = socket.create_connection((host, port), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f"GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\n"
                           f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\n"
                           "Sec-WebSocket-Version: 13\r\n\r\n").encode())
        head = b""
        while b"\r\n\r\n" not in head:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError(f"ws://{host}:{port}{path} closed during the handshake")
            head += chunk
        head, self.buf = head.split(b"\r\n\r\n", 1)
        accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
        if not head.startswith(b"HTTP/1.1 101") or accept.encode() not in head:
            raise RuntimeError(f"ws://{host}:{port}{path} refused the upgrade: {head[:200]!r}")
        self.parts = []

    def frame(self, opcode, payload):
        mask = os.urandom(4)
        n = len(payload)
        size = bytes([0x80 | n]) if n < 126 else (bytes([0xFE]) + struct.pack(">H", n) if n < 65536
                                                   else bytes([0xFF]) + struct.pack(">Q", n))
        body = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(bytes([0x80 | opcode]) + size + mask + body)

    def write(self, data):
        self.frame(0x1, data)

    def next_frame(self):
        """One whole frame from the buffer, or None when more bytes are needed."""
        if len(self.buf) < 2:
            return None
        b0, b1 = self.buf[0], self.buf[1]
        n, at = b1 & 0x7F, 2
        if n == 126:
            if len(self.buf) < 4:
                return None
            n, at = struct.unpack(">H", self.buf[2:4])[0], 4
        elif n == 127:
            if len(self.buf) < 10:
                return None
            n, at = struct.unpack(">Q", self.buf[2:10])[0], 10
        if len(self.buf) < at + n:
            return None
        payload, self.buf = self.buf[at:at + n], self.buf[at + n:]
        return b0 & 0x80, b0 & 0x0F, payload

    def read(self, timeout):
        self.sock.settimeout(timeout)
        try:
            chunk = self.sock.recv(1 << 20)
        except socket.timeout:
            return []
        if not chunk:
            raise RuntimeError("the browser closed the CDP WebSocket")
        self.buf += chunk
        messages = []
        while (frame := self.next_frame()) is not None:
            fin, opcode, payload = frame
            if opcode == 0x8:
                raise RuntimeError(f"the browser closed the CDP WebSocket: {payload[2:]!r}")
            if opcode == 0x9:
                self.frame(0xA, payload)
            elif opcode in (0x0, 0x1):
                self.parts.append(payload)
                if fin:
                    messages.append(json.loads(b"".join(self.parts)))
                    self.parts = []
        return messages

    def close(self):
        self.sock.close()
