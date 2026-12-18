"""Capture: a running network capture of the profile (spec 2.2, 2.3, D1)."""

from __future__ import annotations

import base64
from collections.abc import Sequence
from typing import Any

from .driver import ToolDriver, bad_result, field, without_none
from .network import Request

READ_LIMIT = 2000
CHUNK_BYTES = 4 * 1024 * 1024


class Capture:
    """requests() merges the entries of each request by requestId; cursor is the highest seq
    read, to pass as since on the next call."""

    def __init__(self, driver: ToolDriver, started_at: float) -> None:
        self.started_at = started_at
        self.cursor = 0
        self.truncated = False
        self._driver = driver
        self._stopped = False

    def __enter__(self) -> Capture:
        return self

    def __exit__(self, *exc_info: object) -> None:
        if not self._stopped:
            self.stop()

    def requests(
        self, since: int | None = None, urls: Sequence[str] | None = None
    ) -> list[Request]:
        merged: dict[str, dict[str, Any]] = {}
        cursor = since
        while True:
            args = without_none({
                "since": cursor,
                "limit": READ_LIMIT,
                "urls": None if urls is None else list(urls),
            })
            result = self._driver._tool("read_captured_requests", args)
            entries = field(result, "requests", "read_captured_requests")
            self.truncated = self.truncated or bool(result.get("truncated"))
            for entry in entries:
                merged.pop(entry["requestId"], None)
                merged[entry["requestId"]] = entry
            if not entries:
                break
            cursor = result["cursor"]
            self.cursor = max(self.cursor, cursor)
            if len(entries) < READ_LIMIT:
                break
        return [Request(entry, self._body_source(entry["requestId"])) for entry in merged.values()]

    def body(self, request_id: str) -> bytes:
        """The decoded response body. A body still in capturing state returns the bytes held."""
        chunks: list[bytes] = []
        offset = 0
        while True:
            args = {"requestId": request_id, "offset": offset, "length": CHUNK_BYTES}
            chunk = self._driver._tool("read_response_body", args)
            if not isinstance(chunk, dict) or not isinstance(chunk.get("size"), int):
                raise bad_result("read_response_body", chunk)
            chunks.append(base64.b64decode(chunk["dataBase64"], validate=True))
            offset += chunk["size"]
            if chunk["eof"] or chunk["size"] == 0:
                return b"".join(chunks)

    def stop(self) -> None:
        self._driver._tool("stop_network_capture", {})
        self._stopped = True

    def _body_source(self, request_id: str) -> Any:
        return lambda: self.body(request_id)
