"""Fake HTTP proxies and a STUN socket on 127.0.0.1 for proxy_route_probe.py.

A FakeProxy answers each plain HTTP request and each ws: tunnel itself, so a
page on a made-up .test host loads with no DNS and no network. It logs the host
of each request, which shows the exit that the engine took. Standard library
only.
"""

import base64
import hashlib
import os
import socket
import ssl
import subprocess
import threading
import time
import urllib.parse

WEBSOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
# A download at this path loses its connection at the half, with a strong
# validator. A Range request gets the rest.
CUT_PATH = "/cut.bin"
CUT_BODY = bytes(range(256)) * 1024


class FakeProxy:
    """pages maps a path to (content type, body). Any other path answers with a
    plain page. `requests` holds (kind, host, method, path): kind is "http",
    "ws" for an open WebSocket, or "connect" for a tunnel to another port."""

    def __init__(self, name, pages):
        self.name = name
        self.pages = pages
        # The ssl context that answers a tunnel to port 443, or None.
        self.tls = None
        self.requests = []
        self.open_sockets = set()
        self.lock = threading.Lock()
        self.listener = socket.create_server(("127.0.0.1", 0))
        self.port = self.listener.getsockname()[1]
        threading.Thread(target=self.accept_loop, daemon=True).start()

    def accept_loop(self):
        while True:
            try:
                connection, _ = self.listener.accept()
            except OSError:
                # close() ended the listener.
                return
            threading.Thread(target=self.serve, args=(connection,), daemon=True).start()

    def log(self, kind, host, method, path):
        with self.lock:
            self.requests.append((kind, host, method, path))

    def hosts(self, kind=None):
        """The .test and .localhost hosts of the log. The other hosts are
        requests of the browser itself."""
        with self.lock:
            return {host for seen, host, _, _ in self.requests
                    if (kind is None or seen == kind) and host.endswith((".test", ".localhost"))}

    def count(self, host, kind=None):
        with self.lock:
            return sum(1 for seen, name, _, _ in self.requests
                       if name == host and (kind is None or seen == kind))

    def methods(self, host, path):
        with self.lock:
            return [method for _, name, method, seen in self.requests if (name, seen) == (host, path)]

    def open_websockets(self):
        with self.lock:
            return sorted(host for host, _ in self.open_sockets)

    def serve(self, connection):
        with connection, connection.makefile("rb") as reader:
            try:
                while self.serve_one(connection, reader):
                    pass
            except (OSError, ValueError):
                # The engine closed the connection in the middle of a message.
                return

    def serve_one(self, connection, reader):
        """One request of a kept connection. False when it must close."""
        head = read_head(reader)
        if head is None:
            return False
        method, target, headers = head
        if method == "CONNECT":
            return self.tunnel(connection, reader, target)
        url = urllib.parse.urlsplit(target)
        length = int(headers.get("content-length", "0"))
        reader.read(length)
        # A direct request names its host in the header only.
        host = url.hostname or headers.get("host", "").partition(":")[0]
        self.log("http", host, method, url.path)
        if url.path == CUT_PATH:
            send_cut(connection, headers.get("range"))
            return False
        content_type, body = self.pages.get(url.path, ("text/html", b"<!doctype html><title>plain</title>"))
        connection.sendall(
            b"HTTP/1.1 200 OK\r\nContent-Type: %s\r\nContent-Length: %d\r\nCache-Control: no-store\r\n"
            b"Access-Control-Allow-Origin: *\r\n\r\n" % (content_type.encode(), len(body)) + body)
        return True

    def tunnel(self, connection, reader, target):
        host, _, port = target.rpartition(":")
        if port != "80":
            # A TLS origin: the log is enough, so the tunnel fails, unless the
            # check needs the certificate of the origin.
            self.log("connect", host, "CONNECT", "")
            if self.tls:
                connection.sendall(b"HTTP/1.1 200 Connection established\r\n\r\n")
                with self.tls.wrap_socket(connection, server_side=True) as origin:
                    origin.recv(1)
                return False
            connection.sendall(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
            return False
        connection.sendall(b"HTTP/1.1 200 Connection established\r\n\r\n")
        head = read_head(reader)
        if head is None:
            return False
        key = head[2].get("sec-websocket-key")
        if not key:
            return False
        self.log("ws", host, "GET", head[1])
        accept = base64.b64encode(hashlib.sha1((key + WEBSOCKET_GUID).encode()).digest())
        connection.sendall(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                           b"Sec-WebSocket-Accept: " + accept + b"\r\n\r\n")
        entry = (host, id(connection))
        with self.lock:
            self.open_sockets.add(entry)
        try:
            while reader.read(1):
                pass
        finally:
            with self.lock:
                self.open_sockets.discard(entry)
        return False

    def close(self):
        # shutdown wakes the accept call, so the port refuses from now on.
        try:
            self.listener.shutdown(socket.SHUT_RDWR)
        except OSError:
            # macOS refuses shutdown on a listening socket; close ends accept there.
            pass
        self.listener.close()


def send_cut(connection, wanted):
    """The first half of CUT_BODY under the length of the whole, or the range."""
    size, start = len(CUT_BODY), 0
    status, end = b"200 OK", size // 2
    if wanted:
        start, end = int(wanted.removeprefix("bytes=").partition("-")[0]), size
        status = b"206 Partial Content\r\nContent-Range: bytes %d-%d/%d" % (start, size - 1, size)
    connection.sendall(
        b"HTTP/1.1 %s\r\nContent-Type: application/octet-stream\r\nContent-Length: %d\r\n"
        b"Content-Disposition: attachment; filename=cut.bin\r\nAccept-Ranges: bytes\r\n"
        b"ETag: \"cut-1\"\r\nLast-Modified: Wed, 01 Jan 2025 00:00:00 GMT\r\n\r\n" % (status, size - start)
        + CUT_BODY[start:end])


def incomplete_chain(work, host, issuer_url):
    """An ssl context whose certificate for host names issuer_url as the place
    of its issuer, which the server does not send. Needs openssl on PATH."""
    def path(name):
        return os.path.join(work, name)

    def openssl(*args):
        subprocess.run(["openssl", *args], check=True, capture_output=True)

    with open(path("leaf.ext"), "w") as handle:
        handle.write("subjectAltName=DNS:%s\nauthorityInfoAccess=caIssuers;URI:%s\n" % (host, issuer_url))
    openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=Absent issuer",
            "-keyout", path("issuer.key"), "-out", path("issuer.pem"))
    openssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=" + host,
            "-keyout", path("leaf.key"), "-out", path("leaf.csr"))
    openssl("x509", "-req", "-days", "2", "-in", path("leaf.csr"), "-CA", path("issuer.pem"),
            "-CAkey", path("issuer.key"), "-CAcreateserial", "-extfile", path("leaf.ext"), "-out", path("leaf.pem"))
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(path("leaf.pem"), path("leaf.key"))
    return context


def read_head(reader):
    """(method, target, lower-case headers) of the next request, or None at the
    end of the connection."""
    line = reader.readline().decode("latin-1").strip()
    if not line:
        return None
    method, target, _ = line.split(" ", 2)
    headers = {}
    while True:
        line = reader.readline().decode("latin-1").strip()
        if not line:
            return method, target, headers
        name, _, value = line.partition(":")
        headers[name.lower()] = value.strip()


class StunSocket:
    """A UDP socket on 127.0.0.1 that counts the packets it gets."""

    def __init__(self):
        self.packets = 0
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.bind(("127.0.0.1", 0))
        self.port = self.sock.getsockname()[1]
        threading.Thread(target=self.read_loop, daemon=True).start()

    def read_loop(self):
        while True:
            try:
                self.sock.recv(2048)
            except OSError:
                # close() ended the socket.
                return
            self.packets += 1

    def close(self):
        self.sock.close()


def closed_port():
    """A port on 127.0.0.1 that refuses: bound once, then closed."""
    with socket.create_server(("127.0.0.1", 0)) as probe:
        return probe.getsockname()[1]


def wait_for(test, timeout=10):
    """The first true value of test(), or its last value at the timeout."""
    deadline = time.time() + timeout
    while True:
        value = test()
        if value or time.time() > deadline:
            return value
        time.sleep(0.1)
