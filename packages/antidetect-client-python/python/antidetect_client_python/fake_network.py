"""Scripted exchanges and the capture and response wait tools of FakeSession (spec 2.2, 2.3).

Each add_response call adds one finished exchange. A capture lists every exchange that its URL
filter matches. A response wait takes the first exchange it matches that no wait took before. A
wait with no outcome call expireMs after the arm expires, as in the engine.
"""

from __future__ import annotations

import base64
import json
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from .errors import AntidetectError, TimeoutError
from .url_glob import glob_matches

EXPIRE_MS_DEFAULT = 120000
EXPIRE_MS_MAX = 600000

Handler = Callable[[dict[str, Any]], Any]
Headers = dict[str, str] | list[tuple[str, str]]


@dataclass
class FakeExchange:
    url: str
    method: str = "GET"
    status: int = 200
    body: bytes = b""
    headers: list[tuple[str, str]] = field(default_factory=list)
    request_headers: list[tuple[str, str]] = field(default_factory=list)
    request_body: bytes | None = None
    raw_request_headers: list[tuple[str, str]] | None = None
    raw_response_headers: list[tuple[str, str]] | None = None
    frame_id: str | None = "f1"
    resource_type: str = "fetch"
    net_error: str | None = None

    def entry(self, request_id: str, seq: int) -> dict[str, Any]:
        entry: dict[str, Any] = {
            "requestId": request_id,
            "seq": seq,
            "state": "failed" if self.net_error else "complete",
            "method": self.method,
            "url": self.url,
            "redirects": [],
            "resourceType": self.resource_type,
            "source": "document",
            "requestHeaders": _header_list(self.request_headers),
            "bodyState": "complete" if self.body else "none",
            "bodySize": len(self.body),
            "startedAt": 0,
        }
        optional = {
            "frameId": self.frame_id,
            "netError": self.net_error,
            "status": None if self.net_error else self.status,
            "responseHeaders": None if self.net_error else _header_list(self.headers),
            "rawRequestHeaders": _maybe_list(self.raw_request_headers),
            "rawResponseHeaders": _maybe_list(self.raw_response_headers),
        }
        entry.update({key: value for key, value in optional.items() if value is not None})
        if self.request_body is not None:
            data = base64.b64encode(self.request_body).decode()
            entry["requestBody"] = [
                {"type": "bytes", "size": len(self.request_body), "truncated": False,
                 "dataBase64": data}
            ]
        return entry


class FakeNetwork:
    def __init__(self) -> None:
        self.exchanges: list[FakeExchange] = []
        self._capture_urls: list[str] | None = None
        self._capture_started = False
        self._capturing = False
        self._taken: set[int] = set()
        self._waits: dict[str, dict[str, Any]] = {}
        self._armed = 0

    def tools(self) -> dict[str, Handler]:
        return {
            "start_network_capture": self._start,
            "stop_network_capture": self._stop,
            "read_captured_requests": self._read,
            "read_response_body": self._body,
            "arm_response_wait": self._arm,
            "response_wait_outcome": self._outcome,
        }

    def _start(self, args: dict[str, Any]) -> dict[str, Any]:
        self._capture_urls = args.get("urls")
        self._capture_started = self._capturing = True
        return {"startedAt": time.time() * 1000}

    def _require_capture(self) -> None:
        if not self._capture_started:
            raise AntidetectError("capture_not_started", "no capture ran in this session", 422)

    def _stop(self, args: dict[str, Any]) -> dict[str, Any]:
        self._require_capture()
        self._capturing = False
        return {"ok": True}

    def _captured(self) -> list[tuple[int, FakeExchange]]:
        return [
            (index, exchange)
            for index, exchange in enumerate(self.exchanges)
            if self._capture_urls is None
            or any(glob_matches(glob, exchange.url) for glob in self._capture_urls)
        ]

    def _read(self, args: dict[str, Any]) -> dict[str, Any]:
        self._require_capture()
        since = args.get("since", 0)
        urls = args.get("urls")
        entries = [
            exchange.entry(f"r{index + 1}", index + 1)
            for index, exchange in self._captured()
            if index + 1 > since
            and (urls is None or any(glob_matches(glob, exchange.url) for glob in urls))
        ][: args.get("limit", 500)]
        cursor = entries[-1]["seq"] if entries else since
        return {"requests": entries, "cursor": cursor, "truncated": False,
                "capturing": self._capturing}

    def _body(self, args: dict[str, Any]) -> dict[str, Any]:
        self._require_capture()
        found = {f"r{index + 1}": exchange for index, exchange in self._captured()}
        exchange = found.get(args["requestId"])
        if exchange is None:
            raise AntidetectError("no_such_request", f"no request {args['requestId']}", 422)
        offset = args.get("offset", 0)
        chunk = exchange.body[offset : offset + args.get("length", len(exchange.body))]
        return {
            "requestId": args["requestId"],
            "bodyState": "complete",
            "offset": offset,
            "size": len(chunk),
            "totalSize": len(exchange.body),
            "dataBase64": base64.b64encode(chunk).decode(),
            "eof": offset + len(chunk) >= len(exchange.body),
        }

    def _arm(self, args: dict[str, Any]) -> dict[str, Any]:
        expire_ms = args.get("expireMs", EXPIRE_MS_DEFAULT)
        if not isinstance(expire_ms, int) or not 1 <= expire_ms <= EXPIRE_MS_MAX:
            raise AntidetectError(
                "invalid_argument", f"expireMs must be 1 to {EXPIRE_MS_MAX}, got {expire_ms!r}", 400
            )
        self._armed += 1
        wait_id = f"w{self._armed}"
        self._waits[wait_id] = {**args, "expiresAt": time.monotonic() + expire_ms / 1000}
        return {"waitId": wait_id}

    def _outcome(self, args: dict[str, Any]) -> dict[str, Any]:
        wait = self._waits.pop(args["waitId"], None)
        if wait is not None and time.monotonic() >= wait["expiresAt"]:
            raise AntidetectError("no_such_wait", f"the wait {args['waitId']} expired", 422)
        if wait is None:
            raise AntidetectError("no_such_wait", f"no armed wait {args['waitId']}", 422)
        for index, exchange in enumerate(self.exchanges):
            if index in self._taken or not _wait_matches(wait, exchange):
                continue
            self._taken.add(index)
            body = exchange.body[: wait.get("maxBodyBytes", 1024 * 1024)]
            return {
                "request": exchange.entry(f"r{index + 1}", index + 1),
                "body": {
                    "dataBase64": base64.b64encode(body).decode(),
                    "size": len(body),
                    "truncated": len(body) < len(exchange.body),
                },
            }
        raise TimeoutError(
            "timeout", f"no response to {wait['url']} within {args['timeoutMs']} ms", 408
        )


def body_bytes(body: bytes | str | dict | list | None) -> bytes | None:
    if body is None or isinstance(body, bytes):
        return body
    if isinstance(body, str):
        return body.encode()
    return json.dumps(body).encode()


def header_pairs(headers: Headers | None) -> list[tuple[str, str]]:
    if headers is None:
        return []
    return list(headers.items()) if isinstance(headers, dict) else list(headers)


def _wait_matches(wait: dict[str, Any], exchange: FakeExchange) -> bool:
    if not glob_matches(wait["url"], exchange.url):
        return False
    if wait.get("method") is not None and wait["method"].upper() != exchange.method.upper():
        return False
    # A failed request has no status, so only a wait with no status filter takes it.
    if wait.get("status") is None:
        return True
    return exchange.net_error is None and wait["status"] == exchange.status


def _header_list(pairs: list[tuple[str, str]]) -> list[dict[str, str]]:
    return [{"name": name, "value": value} for name, value in pairs]


def _maybe_list(pairs: list[tuple[str, str]] | None) -> list[dict[str, str]] | None:
    return None if pairs is None else _header_list(pairs)
