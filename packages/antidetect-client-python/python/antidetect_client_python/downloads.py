"""Downloads: the download subsystem of the profile.

The handle holds the armed policy and sends each call over a tool, the way Capture drives a network
capture. start issues a download and returns its record, body reads the bytes in 4 MiB chunks,
wait_for blocks for the next download, and cancel stops one.
"""

from __future__ import annotations

import base64
from typing import Any, Literal

from .driver import ToolDriver, bad_result, field, without_none

CHUNK_BYTES = 4 * 1024 * 1024
READ_LIMIT = 500
WAIT_MS_DEFAULT = 30000

PolicyKind = Literal["memory", "save", "default"]


class Downloads:
    """set_policy arms the memory, save or default policy on the handle, and start applies it. list
    merges the records by downloadId; cursor is the highest seq read, to pass as since on the next
    call. body reads the full bytes of a download, and cancel stops one."""

    def __init__(
        self,
        driver: ToolDriver,
        policy: PolicyKind = "memory",
        *,
        folder: str | None = None,
        filename: str | None = None,
        overwrite: bool | None = None,
        max_download_bytes: int | None = None,
        accept_danger: bool | None = None,
    ) -> None:
        self._driver = driver
        self.cursor = 0
        self.truncated = False
        self._policy = self._armed(
            policy, folder, filename, overwrite, max_download_bytes, accept_danger
        )

    def set_policy(
        self,
        policy: PolicyKind,
        *,
        folder: str | None = None,
        filename: str | None = None,
        overwrite: bool = False,
        max_download_bytes: int | None = None,
        accept_danger: bool = True,
    ) -> None:
        """Arm the policy for the next downloads of the handle. A later call replaces it."""
        self._policy = self._armed(
            policy, folder, filename, overwrite, max_download_bytes, accept_danger
        )

    def start(
        self,
        url: str,
        *,
        folder: str | None = None,
        filename: str | None = None,
        overwrite: bool | None = None,
        max_download_bytes: int | None = None,
    ) -> dict[str, Any]:
        """Start a download of url with the armed policy, or the policy of the keywords, and return
        its record."""
        save_folder = self._policy["folder"] if self._policy["policy"] == "save" else folder
        if save_folder is not None:
            name = filename if filename is not None else self._policy["filename"]
            replace = overwrite if overwrite is not None else self._policy["overwrite"]
            return self._start_saved(url, save_folder, name, replace)
        default_cap = self._policy["maxDownloadBytes"]
        cap = max_download_bytes if max_download_bytes is not None else default_cap
        result = self._driver._tool(
            "start_download", without_none({"url": url, "maxDownloadBytes": cap})
        )
        return self._record_of(result)

    def list(self, since: int | None = None, limit: int | None = None) -> list[dict[str, Any]]:
        """The download records in seq order, each as a DownloadRecord."""
        merged: dict[str, dict[str, Any]] = {}
        cursor = since
        page_limit = READ_LIMIT if limit is None else limit
        while True:
            result = self._driver._tool(
                "read_downloads", without_none({"since": cursor, "limit": page_limit})
            )
            entries = field(result, "downloads", "read_downloads")
            self.truncated = self.truncated or bool(result.get("truncated"))
            for entry in entries:
                merged.pop(entry["downloadId"], None)
                merged[entry["downloadId"]] = entry
            if not entries:
                break
            cursor = result["cursor"]
            self.cursor = max(self.cursor, cursor)
            if len(entries) < page_limit:
                break
        return list(merged.values())

    def body(self, download_id: str) -> bytes:
        """The full bytes of the download, read in 4 MiB chunks to eof. A download still arriving
        returns the bytes held."""
        chunks: list[bytes] = []
        offset = 0
        while True:
            chunk = self._driver._tool(
                "read_download_body",
                {"downloadId": download_id, "offset": offset, "length": CHUNK_BYTES},
            )
            if not isinstance(chunk, dict) or not isinstance(chunk.get("size"), int):
                raise bad_result("read_download_body", chunk)
            chunks.append(base64.b64decode(chunk["dataBase64"], validate=True))
            offset += chunk["size"]
            if chunk["eof"] or chunk["size"] == 0:
                return b"".join(chunks)

    def wait_for(
        self, url: str | None = None, since: int | None = None, wait_ms: int = WAIT_MS_DEFAULT
    ) -> dict[str, Any]:
        """Wait for the first download that starts after this call and return its record. Arm it
        before the action that starts the download."""
        args = without_none({"url": url, "since": since, "wait_ms": wait_ms})
        result = self._driver._tool("wait_for_download", args, wait_ms)
        return field(result, "download", "wait_for_download")

    def cancel(self, download_id: str) -> None:
        """Stop the download and drop its held body or its partial file. An unknown id raises
        NoSuchDownload."""
        self._driver._tool("cancel_download", {"downloadId": download_id})

    def _armed(
        self,
        policy: PolicyKind,
        folder: str | None,
        filename: str | None,
        overwrite: bool | None,
        max_download_bytes: int | None,
        accept_danger: bool | None,
    ) -> dict[str, Any]:
        return {
            "policy": policy,
            "folder": folder,
            "filename": filename,
            "overwrite": bool(overwrite) if overwrite is not None else False,
            "maxDownloadBytes": max_download_bytes,
            "acceptDanger": accept_danger,
        }

    def _start_saved(
        self, url: str, folder: str, filename: str | None, overwrite: bool | None
    ) -> dict[str, Any]:
        args = without_none(
            {"url": url, "folder": folder, "filename": filename, "overwrite": overwrite}
        )
        saved = self._driver._tool("save_download", args)
        path = field(saved, "path", "save_download")
        records = [entry for entry in self.list() if entry["savedPath"] == path]
        if not records:
            raise bad_result("save_download", saved)
        return max(records, key=lambda entry: entry["seq"])

    def _record_of(self, result: Any) -> dict[str, Any]:
        if isinstance(result, dict) and isinstance(result.get("download"), dict):
            return result["download"]
        if isinstance(result, dict) and isinstance(result.get("downloadId"), str):
            download_id = result["downloadId"]
            for entry in self.list():
                if entry["downloadId"] == download_id:
                    return entry
        raise bad_result("start_download", result)
