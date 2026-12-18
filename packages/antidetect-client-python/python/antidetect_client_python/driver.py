"""The tool call that Locator, Frame, Capture and the waits run on, and checks of its results.

Session runs a tool over POST /api/profiles/:id/tools/:name. FakeSession runs it on scripted
state. wait_ms is the longest wait the tool runs in the daemon, so the HTTP call allows for it.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any, Protocol

from .errors import AntidetectError, EvaluateError
from .uploads import FileInput


class ToolDriver(Protocol):
    profile_id: str

    def _tool(self, name: str, args: dict[str, Any], wait_ms: int | None = None) -> Any: ...

    def _upload_paths(self, files: Sequence[FileInput]) -> list[str]: ...


def without_none(args: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in args.items() if value is not None}


def field(result: Any, key: str, tool: str) -> Any:
    if not isinstance(result, dict) or key not in result:
        raise bad_result(tool, result)
    return result[key]


def bad_result(tool: str, result: Any) -> AntidetectError:
    return AntidetectError("bad_result", f"{tool} returned {result!r:.200}", None)


def evaluate_value(tool: str, result: Any) -> Any:
    """The JSON value of an evaluate answer. A script that threw raises EvaluateError."""
    if not isinstance(result, dict) or not isinstance(result.get("ok"), bool):
        raise bad_result(tool, result)
    if not result["ok"]:
        error = result.get("error")
        raise EvaluateError("evaluate_error", str(error or "the page script threw"), None)
    return result.get("json")


CURSOR_LIMIT = 2000


def read_after(driver: ToolDriver, tool: str, key: str, since: int | None) -> list[dict[str, Any]]:
    """Every entry of a cursor read (engine-ipc.md, Cursor reads) with seq above since."""
    entries: list[dict[str, Any]] = []
    cursor = since
    while True:
        result = driver._tool(tool, without_none({"since": cursor, "limit": CURSOR_LIMIT}))
        page = field(result, key, tool)
        entries.extend(page)
        if len(page) < CURSOR_LIMIT:
            return entries
        cursor = result["cursor"]
