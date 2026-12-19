"""The download subsystem of a fake tab.

It answers the tools the Downloads client sends: start_download, save_download, read_downloads,
read_download_body, wait_for_download and cancel_download. A URL under /download names its content
the way the fake engine does, so one contract test runs on the fake and on the fake-engine daemon.
A streaming file arrives one part per read_download_body, so a reader sees a growing total before
the end.
"""

from __future__ import annotations

import base64
import os
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlparse

from .errors import AntidetectError, TimeoutError
from .url_glob import glob_matches

MAX_DOWNLOAD_BYTES_DEFAULT = 64 * 1024 * 1024
CHUNK_BYTES_MAX = 4 * 1024 * 1024
DANGEROUS_EXTENSIONS = {"exe", "scr", "bat", "cmd", "com", "msi", "dll", "jar", "ps1"}
TERMINAL = {"complete", "interrupted", "canceled"}

Handler = Callable[[dict[str, Any]], Any]


@dataclass
class _Content:
    suggested_filename: str
    mime_type: str
    byte_length: int
    danger: str | None
    parts: int
    read_bytes: Callable[[], bytes]


@dataclass
class _Live:
    record: dict[str, Any]
    content: _Content
    held: bytes = b""
    saved_path: str | None = None
    delivered_parts: int = 0
    start_order: int = 0
    first_seq: int = 0


def _last_segment(path: str) -> str:
    parts = [part for part in path.split("/") if part]
    return parts[-1] if parts else "download"


def _extension_of(filename: str) -> str:
    dot = filename.rfind(".")
    return "" if dot == -1 else filename[dot + 1 :].lower()


def _text_body(filename: str, copies: int) -> bytes:
    return (f"fake download of {filename}\n" * copies).encode()


def _content_for(url: str) -> _Content:
    """The file a download URL serves, matching the fake engine's downloadContentFor."""
    filename = _last_segment(urlparse(url).path)
    lower = filename.lower()
    danger = "DANGEROUS_FILE" if _extension_of(filename) in DANGEROUS_EXTENSIONS else None
    if "huge" in lower or "large" in lower:
        byte_length = MAX_DOWNLOAD_BYTES_DEFAULT + 1
        return _Content(
            filename, "application/octet-stream", byte_length, danger, 1, lambda: b"x" * byte_length
        )
    if "stream" in lower:
        body = _text_body(filename, 160)
        return _Content(filename, "text/plain", len(body), danger, 4, lambda: body)
    body = _text_body(filename, 8)
    mime = "text/plain" if danger is None else "application/octet-stream"
    return _Content(filename, mime, len(body), danger, 1, lambda: body)


class FakeDownloads:
    def __init__(self) -> None:
        self._seq = 0
        self._count = 0
        self._start_order = 0
        self._ring: list[dict[str, Any]] = []
        self._live: dict[str, _Live] = {}

    def tools(self) -> dict[str, Handler]:
        return {
            "start_download": self._start,
            "save_download": self._save,
            "read_downloads": self._read,
            "read_download_body": self._body,
            "wait_for_download": self._wait_for,
            "cancel_download": self._cancel,
        }

    def _start(self, args: dict[str, Any]) -> dict[str, Any]:
        url = args["url"]
        content = _content_for(url)
        given = args.get("maxDownloadBytes")
        cap = given if isinstance(given, int) else MAX_DOWNLOAD_BYTES_DEFAULT
        entry = self._begin(url, content)
        if content.byte_length > cap:
            self._advance(entry, "interrupted", 0)
            raise AntidetectError(
                "download_too_large",
                f"the download is {content.byte_length} bytes, over the {cap} byte cap; "
                "use the save policy for a large file",
                422,
            )
        self._deliver(entry)
        return {"download": dict(entry.record)}

    def _save(self, args: dict[str, Any]) -> dict[str, Any]:
        url = args["url"]
        folder = args["folder"]
        content = _content_for(url)
        entry = self._begin(url, content)
        if not folder.startswith("/") or ".." in folder.split("/"):
            self._advance(entry, "interrupted", 0)
            raise AntidetectError("path_refused", f"the folder {folder} failed the path guard", 422)
        name = _last_segment(args.get("filename") or content.suggested_filename)
        overwrite = args.get("overwrite") is True
        path = os.path.join(folder, name) if overwrite else self._free_path(folder, name)
        entry.saved_path = path
        body = content.read_bytes()
        with open(entry.saved_path, "wb") as handle:
            handle.write(body)
        self._advance(entry, "complete", len(body))
        return {"path": entry.saved_path, "bytes": len(body)}

    def _read(self, args: dict[str, Any]) -> dict[str, Any]:
        since = args.get("since", 0)
        limit = args.get("limit", 500)
        entries = [record for record in self._ring if record["seq"] > since][:limit]
        cursor = entries[-1]["seq"] if entries else since
        downloads = [dict(record) for record in entries]
        return {"downloads": downloads, "cursor": cursor, "truncated": False}

    def _body(self, args: dict[str, Any]) -> dict[str, Any]:
        entry = self._live.get(args["downloadId"])
        if entry is None:
            raise AntidetectError("no_such_download", f"no download {args['downloadId']}", 422)
        self._tick(entry)
        held = entry.held
        offset = max(args.get("offset", 0), 0)
        length = min(args.get("length", CHUNK_BYTES_MAX), CHUNK_BYTES_MAX)
        chunk = held[offset : offset + length]
        return {
            "downloadId": entry.record["downloadId"],
            "offset": offset,
            "size": len(chunk),
            "totalSize": len(held),
            "dataBase64": base64.b64encode(chunk).decode(),
            "eof": entry.record["state"] in TERMINAL and offset + len(chunk) >= len(held),
        }

    def _wait_for(self, args: dict[str, Any]) -> dict[str, Any]:
        since = args.get("since")
        glob = args.get("url")
        ready = sorted(
            (entry for entry in self._live.values() if self._matches(entry, since, glob)),
            key=lambda entry: entry.start_order,
        )
        if not ready:
            message = f"no download matched within {args.get('wait_ms')} ms"
            raise TimeoutError("timeout", message, 408)
        return {"download": dict(ready[0].record)}

    def _cancel(self, args: dict[str, Any]) -> dict[str, Any]:
        entry = self._live.get(args["downloadId"])
        if entry is None:
            raise AntidetectError("no_such_download", f"no download {args['downloadId']}", 422)
        if entry.record["state"] not in TERMINAL:
            entry.held = b""
            self._advance(entry, "canceled", entry.record["receivedBytes"])
        return {"ok": True}

    def _begin(self, url: str, content: _Content) -> _Live:
        self._count += 1
        self._start_order += 1
        self._seq += 1
        record = {
            "downloadId": f"download-{self._count}",
            "seq": self._seq,
            "url": url,
            "suggestedFilename": content.suggested_filename,
            "mimeType": content.mime_type,
            "totalBytes": content.byte_length,
            "receivedBytes": 0,
            "state": "started",
            "proxyRule": None,
            "savedPath": None,
            "danger": content.danger,
            "startedAt": time.time() * 1000,
            "endedAt": None,
        }
        entry = _Live(
            record=record, content=content, start_order=self._start_order, first_seq=self._seq
        )
        self._live[record["downloadId"]] = entry
        self._ring.append(dict(record))
        return entry

    def _deliver(self, entry: _Live) -> None:
        if entry.content.parts <= 1:
            entry.held = entry.content.read_bytes()
            entry.delivered_parts = 1
            self._advance(entry, "complete", len(entry.held))
            return
        self._advance(entry, "receiving", 0)

    def _tick(self, entry: _Live) -> None:
        if entry.record["state"] in TERMINAL or entry.delivered_parts >= entry.content.parts:
            return
        entry.delivered_parts += 1
        body = entry.content.read_bytes()
        end = round(len(body) * entry.delivered_parts / entry.content.parts)
        entry.held = body[:end]
        terminal = entry.delivered_parts >= entry.content.parts
        self._advance(entry, "complete" if terminal else "receiving", len(entry.held))

    def _advance(self, entry: _Live, state: str, received_bytes: int) -> None:
        self._seq += 1
        nxt = {
            **entry.record,
            "seq": self._seq,
            "state": state,
            "receivedBytes": received_bytes,
            "savedPath": entry.saved_path,
            "endedAt": time.time() * 1000 if state in TERMINAL else entry.record["endedAt"],
        }
        entry.record = nxt
        self._ring.append(dict(nxt))

    def _matches(self, entry: _Live, since: int | None, glob: str | None) -> bool:
        started = entry.first_seq > since if since is not None else entry.start_order > 0
        return started and (glob is None or glob_matches(glob, entry.record["url"]))

    def _free_path(self, folder: str, name: str) -> str:
        base = os.path.join(folder, name)
        if not os.path.exists(base):
            return base
        dot = name.rfind(".")
        stem = name if dot == -1 else name[:dot]
        ext = "" if dot == -1 else name[dot:]
        number = 1
        while True:
            candidate = os.path.join(folder, f"{stem} ({number}){ext}")
            if not os.path.exists(candidate):
                return candidate
            number += 1
