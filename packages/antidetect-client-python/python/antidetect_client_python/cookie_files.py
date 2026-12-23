"""Cookie file import and export over the core cookie routes (cookie-import-export spec 2.11).

The client sends the file bytes as they are, so the core parser and its report stay the only
ones. The export file holds sign-in sessions, so it is written with mode 0600 from the start.
"""

from __future__ import annotations

import json
import os
from collections.abc import Mapping
from pathlib import Path
from typing import Any, BinaryIO
from urllib.parse import urlencode

from .errors import AntidetectError
from .transport import Transport

IMPORT_FORMATS = ("auto", "json", "netscape")
EXPORT_FORMATS = ("json", "netscape")
IMPORT_MODES = ("merge", "replace")
LEFT_OUT_HEADER = "X-Cookie-Export-Left-Out"
COUNT_HEADER = "X-Cookie-Export-Count"
PRIVATE_FILE_MODE = 0o600


def import_cookies(
    transport: Transport,
    profile_path: str,
    path: str | os.PathLike[str],
    format: str,
    mode: str,
    dry_run: bool,
) -> dict:
    check_choice("format", format, IMPORT_FORMATS)
    check_choice("mode", mode, IMPORT_MODES)
    data = Path(path).read_bytes()
    query = urlencode({"format": format, "mode": mode, "dryRun": "true" if dry_run else "false"})
    raw = transport.request_raw(
        "POST",
        f"{profile_path}/cookies/import?{query}",
        content=data,
        headers={"Content-Type": "application/octet-stream"},
    )
    report = raw.json()
    if not isinstance(report, dict):
        raise AntidetectError("bad_response", f"the import report is {report!r:.200}", raw.status)
    return report


def export_cookies(
    transport: Transport,
    profile_path: str,
    path: str | os.PathLike[str],
    format: str,
    domains: list[str] | None,
) -> dict:
    check_choice("format", format, EXPORT_FORMATS)
    body: dict[str, Any] = {"format": format}
    if domains is not None:
        body["domains"] = list(domains)
    raw = transport.request_raw("POST", f"{profile_path}/cookies/export", body=body)
    summary = export_summary(raw.headers)
    write_private_file(path, raw.content)
    return {"path": str(path), **summary}


def export_summary(headers: Mapping[str, str]) -> dict:
    """count and leftOut from the export headers. A missing or bad header raises bad_response."""
    count_text = headers.get(COUNT_HEADER)
    left_out_text = headers.get(LEFT_OUT_HEADER)
    if count_text is None or left_out_text is None:
        raise AntidetectError(
            "bad_response", f"the export answer lacks {COUNT_HEADER} or {LEFT_OUT_HEADER}"
        )
    try:
        count = int(count_text)
        left_out = json.loads(left_out_text)
    except ValueError as exc:
        raise AntidetectError(
            "bad_response", f"the export headers are not a count and JSON: {exc}"
        ) from exc
    if not isinstance(left_out, dict):
        raise AntidetectError("bad_response", f"{LEFT_OUT_HEADER} is {left_out!r:.200}")
    return {"count": count, "leftOut": left_out}


def write_private_file(path: str | os.PathLike[str], data: bytes) -> None:
    """Write data to path with mode 0600 on Linux and macOS."""
    with open_private_file(path) as handle:
        handle.write(data)


def open_private_file(path: str | os.PathLike[str]) -> BinaryIO:
    """Open path for a binary write with mode 0600 on Linux and macOS. An existing file loses its
    wider mode before the first byte goes in. Windows has no such mode, and the user folder
    applies."""
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_BINARY", 0)
    handle = os.fdopen(os.open(path, flags, PRIVATE_FILE_MODE), "wb")
    if os.name == "posix":
        try:
            os.fchmod(handle.fileno(), PRIVATE_FILE_MODE)
        except OSError:
            handle.close()
            raise
    return handle


def check_choice(name: str, value: str, allowed: tuple[str, ...]) -> None:
    if value not in allowed:
        raise ValueError(f"{name} must be one of {', '.join(allowed)}, not {value!r}")
