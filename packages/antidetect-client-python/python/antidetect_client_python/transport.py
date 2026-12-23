"""JSON over HTTP to the core daemon, with every failure turned into an AntidetectError."""

from __future__ import annotations

import json
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from typing import IO, Any

import httpx

from .errors import AntidetectError, DaemonUnreachable, error_for

# The profile routes answer { message } only. The tool route adds a code.
CODE_BY_STATUS = {
    400: "invalid_argument",
    404: "not_found",
    408: "timeout",
    409: "conflict",
    422: "unprocessable",
    500: "internal",
}


@dataclass(frozen=True)
class RawResponse:
    """A successful answer as bytes, with its case-insensitive headers."""

    method: str
    path: str
    status: int
    headers: Mapping[str, str]
    content: bytes

    def json(self) -> Any:
        try:
            return json.loads(self.content)
        except ValueError as exc:
            raise AntidetectError(
                "bad_response",
                f"{self.method} {self.path} answered {self.status} with a body that is not JSON",
                self.status,
            ) from exc


class Transport:
    def __init__(self, base_url: str, timeout_s: float) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout_s = timeout_s
        self._http = httpx.Client(base_url=self.base_url, timeout=timeout_s)

    def request(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        timeout_s: float | None = None,
    ) -> Any:
        raw = self.request_raw(method, path, body=body, timeout_s=timeout_s)
        return raw.json() if raw.content else None

    def request_raw(
        self,
        method: str,
        path: str,
        *,
        body: dict[str, Any] | None = None,
        content: bytes | None = None,
        headers: Mapping[str, str] | None = None,
        timeout_s: float | None = None,
        fields: Mapping[str, str] | None = None,
        files: Mapping[str, tuple[str, IO[bytes], str]] | None = None,
    ) -> RawResponse:
        """Send a JSON body, raw bytes or a multipart body, and return the answer bytes and
        headers. A multipart body puts fields, in order, before files, and streams each file."""
        with self._translated(method, path):
            response = self._http.request(
                method,
                path,
                json=body,
                content=content,
                data=fields,
                files=files,
                headers=headers,
                timeout=timeout_s or self.timeout_s,
            )
        if response.is_error:
            raise _error_from(response)
        return RawResponse(method, path, response.status_code, response.headers, response.content)

    def download(self, path: str, sink: IO[bytes], timeout_s: float | None = None) -> int:
        """Stream the answer body of GET path into sink and return the byte count."""
        written = 0
        with self._translated("GET", path), self._http.stream(
            "GET", path, timeout=timeout_s or self.timeout_s
        ) as response:
            if response.is_error:
                response.read()
                raise _error_from(response)
            for chunk in response.iter_bytes():
                sink.write(chunk)
                written += len(chunk)
        return written

    @contextmanager
    def _translated(self, method: str, path: str) -> Iterator[None]:
        try:
            yield
        except httpx.TimeoutException as exc:
            if isinstance(exc, httpx.ConnectTimeout):
                raise self._unreachable(exc) from exc
            raise error_for("timeout", f"{method} {path}: no answer in time: {exc}", None) from exc
        except httpx.TransportError as exc:
            raise self._unreachable(exc) from exc

    def close(self) -> None:
        self._http.close()

    def _unreachable(self, exc: Exception) -> DaemonUnreachable:
        return DaemonUnreachable(
            "daemon_unreachable", f"no daemon answers at {self.base_url}: {exc}", None
        )


def _error_from(response: httpx.Response) -> AntidetectError:
    status = response.status_code
    try:
        body = response.json()
    except ValueError:
        body = None
    if not isinstance(body, dict):
        return error_for(CODE_BY_STATUS.get(status, f"http_{status}"), response.text[:500], status)
    code = body.get("code")
    if not isinstance(code, str) or not code:
        code = CODE_BY_STATUS.get(status, f"http_{status}")
    message = body.get("message")
    return error_for(code, message if isinstance(message, str) else response.text[:500], status)
