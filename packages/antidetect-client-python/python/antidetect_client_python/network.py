"""Request and Response over a CapturedRequest entry of the engine (spec 2.2, 2.3)."""

from __future__ import annotations

import base64
import codecs
import json
from collections.abc import Callable
from email.message import Message
from typing import Any
from urllib.parse import parse_qsl

BodySource = Callable[[], bytes]


def header_dict(entries: list[dict[str, str]] | None) -> dict[str, str]:
    """Lower-case names. Repeated names join with ", ", Set-Cookie lines with a newline."""
    headers: dict[str, str] = {}
    for entry in entries or []:
        name = entry["name"].lower()
        if name in headers:
            joiner = "\n" if name == "set-cookie" else ", "
            headers[name] = f"{headers[name]}{joiner}{entry['value']}"
        else:
            headers[name] = entry["value"]
    return headers


def header_pairs(entries: list[dict[str, str]] | None) -> list[tuple[str, str]] | None:
    if entries is None:
        return None
    return [(entry["name"], entry["value"]) for entry in entries]


class Request:
    def __init__(self, entry: dict[str, Any], body_source: BodySource | None = None) -> None:
        self.entry = entry
        self.request_id: str = entry["requestId"]
        self.seq: int = entry["seq"]
        self.state: str = entry["state"]
        self.method: str = entry["method"]
        self.url: str = entry["url"]
        self.resource_type: str = entry["resourceType"]
        self.source: str = entry["source"]
        self.frame_id: str | None = entry.get("frameId")
        self.net_error: str | None = entry.get("netError")
        self.redirects: list[dict[str, Any]] = entry.get("redirects", [])
        self.headers = header_dict(entry["requestHeaders"])
        self.raw_headers = header_pairs(entry.get("rawRequestHeaders"))
        parts = entry.get("requestBody")
        self.body_parts: list[dict[str, Any]] | None = parts
        self.body = _inline_body(parts)
        self.body_truncated = any(part.get("truncated") for part in parts or [])
        self._body_source = body_source

    @property
    def response(self) -> Response | None:
        """The response side, or None while no response head came."""
        if self.entry.get("status") is None:
            return None
        if self._body_source is None:
            raise ValueError("this request carries no response body source")
        truncated = self.entry.get("bodyState") == "truncated"
        return Response(self, self._body_source, truncated)

    def post_data(self) -> str | None:
        return None if self.body is None else self.body.decode("utf-8", errors="replace")

    def post_data_json(self) -> Any:
        text = self.post_data()
        return None if text is None else json.loads(text)

    def post_data_form(self) -> dict[str, str]:
        """The form fields of an application/x-www-form-urlencoded body. A repeated key keeps
        its last value."""
        text = self.post_data()
        return {} if text is None else dict(parse_qsl(text, keep_blank_values=True))

    def __repr__(self) -> str:
        return f"Request({self.method} {self.url} state={self.state})"


class Response:
    def __init__(self, request: Request, body: bytes | BodySource, truncated: bool) -> None:
        entry = request.entry
        self.request = request
        self.url: str = entry["url"]
        self.status: int | None = entry.get("status")
        self.status_text: str | None = entry.get("statusText")
        self.mime_type: str | None = entry.get("mimeType")
        self.from_cache: bool = bool(entry.get("fromCache", False))
        self.body_state: str = entry["bodyState"]
        self.net_error: str | None = entry.get("netError")
        self.headers = header_dict(entry.get("responseHeaders"))
        self.raw_headers = header_pairs(entry.get("rawResponseHeaders"))
        self.truncated = truncated
        self._body: bytes | None = body if isinstance(body, bytes) else None
        self._body_source = None if isinstance(body, bytes) else body

    @property
    def ok(self) -> bool:
        return self.status is not None and 200 <= self.status < 300

    @property
    def body(self) -> bytes:
        """The decoded body, cut at the capture cap when truncated is True."""
        if self._body is None:
            assert self._body_source is not None
            self._body = self._body_source()
        return self._body

    def text(self) -> str:
        return self.body.decode(self._charset(), errors="replace")

    def json(self) -> Any:
        return json.loads(self.text())

    def _charset(self) -> str:
        content_type = self.headers.get("content-type")
        if not content_type:
            return "utf-8"
        message = Message()
        message["content-type"] = content_type
        charset = message.get_content_charset() or "utf-8"
        try:
            codecs.lookup(charset)
        except LookupError:
            # A server can name a charset Python lacks; the bytes stay in body.
            return "utf-8"
        return charset

    def __repr__(self) -> str:
        return f"Response({self.status} {self.url})"


def _inline_body(parts: list[dict[str, Any]] | None) -> bytes | None:
    if parts is None:
        return None
    data = [
        base64.b64decode(part["dataBase64"], validate=True)
        for part in parts
        if part.get("type") in ("bytes", "blob")
    ]
    return b"".join(data)
