"""A stub daemon: an HTTP server that answers from a route table and records each request."""

from __future__ import annotations

import json
import threading
from collections.abc import Iterator
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest

from antidetect_client_python.profile_members import PROFILE_WIDE_TOOLS

# The tab that list_tabs marks default, so a Session pins it at open.
PINNED_TAB = {"id": "tab-1", "url": "about:blank", "title": "", "windowId": "window-1",
              "active": True, "default": True}


@dataclass
class StubDaemon:
    url: str
    routes: dict[tuple[str, str], tuple[int, Any]] = field(default_factory=dict)
    requests: list[tuple[str, str, Any]] = field(default_factory=list)

    def route(self, method: str, path: str, status: int = 200, body: Any = None) -> None:
        self.routes[(method, path)] = (status, body)

    def tool(self, profile_id: str, name: str, status: int = 200, body: Any = None) -> None:
        self.route("POST", f"/api/profiles/{profile_id}/tools/{name}", status, body)

    def bodies(self, method: str, path: str) -> list[Any]:
        return [body for m, p, body in self.requests if (m, p) == (method, path)]

    def pinned_tab(self, profile_id: str) -> None:
        self.tool(profile_id, "list_tabs", body={"tabs": [PINNED_TAB]})

    def tool_bodies(self, profile_id: str, name: str) -> list[Any]:
        """The bodies of a tool without tab. A profile-wide tool carries no tab, any other tool
        carries the pinned tab."""
        bodies = self.bodies("POST", f"/api/profiles/{profile_id}/tools/{name}")
        expected = None if name in PROFILE_WIDE_TOOLS else PINNED_TAB["id"]
        assert [body.get("tab") for body in bodies] == [expected] * len(bodies)
        return [{key: value for key, value in body.items() if key != "tab"} for body in bodies]


def _handler(stub: StubDaemon) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            pass

        def _answer(self) -> None:
            length = int(self.headers.get("content-length") or 0)
            raw = self.rfile.read(length) if length else b""
            stub.requests.append((self.command, self.path, json.loads(raw) if raw else None))
            status, body = stub.routes.get(
                (self.command, self.path),
                (404, {"code": "stub_no_route", "message": f"{self.command} {self.path}"}),
            )
            data = body if isinstance(body, bytes) else b"" if body is None else json.dumps(body)
            payload = data.encode() if isinstance(data, str) else data
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        do_GET = do_POST = do_DELETE = _answer

    return Handler


@pytest.fixture
def stub() -> Iterator[StubDaemon]:
    stub = StubDaemon(url="")
    server = ThreadingHTTPServer(("127.0.0.1", 0), _handler(stub))
    stub.url = f"http://127.0.0.1:{server.server_address[1]}"
    thread = threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True)
    thread.start()
    yield stub
    server.shutdown()
    server.server_close()
