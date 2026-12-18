"""Scripted page state of one tab and its page, frame and dialog tools (spec 2.5 to 2.7).

The main frame is f1. A navigation that add_navigation queues happens when a wait needs it:
wait_for_load_state with a higher minNavigationCount, or wait_for_url with a URL that does not
match yet. A wait with nothing queued raises TimeoutError at once. Each commit adds a history
entry after the current one, as a link does; go_back and go_forward move along the entries.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from typing import Any
from urllib.parse import urlsplit

from .errors import NoHistory, TimeoutError
from .fake_input import FakeHeldInput
from .url_glob import glob_matches

Handler = Callable[[dict[str, Any]], Any]
MAIN_FRAME = "f1"
# Input tools whose gesture leaves no state the fake needs to keep.
INSTANT_INPUT_TOOLS = (
    "click_at", "double_click_at", "mouse_drag", "mouse_press", "keyboard_press", "keyboard_type",
    "keyboard_insert_text", "touch_pinch", "touch_rotate",
)


class FakePageState:
    def __init__(self) -> None:
        self.url = "about:blank"
        self.title: str | None = None
        self.html: str | None = None
        self.status: int | None = None
        self.navigation_count = 0
        self.queued: list[tuple[str, int | None]] = []
        self.frames: list[dict[str, Any]] = []
        self.frame_html: dict[str, str] = {}
        self.events: list[dict[str, Any]] = []
        self.dialogs: list[dict[str, Any]] = []
        self.dialog_policy: dict[str, Any] = {"action": "dismiss"}
        self.history: list[tuple[str, int | None]] = []
        self.history_index = -1
        self.held = FakeHeldInput()

    def tools(self) -> dict[str, Handler]:
        done = {"ok": True}
        return {
            "load_state": lambda args: self._load_state(),
            "wait_for_load_state": self._wait_for_load_state,
            "wait_for_url": self._wait_for_url,
            "page_content": self._content,
            "list_frames": lambda args: {"frames": [self._main_frame(), *self.frames]},
            "frame_events": lambda args: _after(self.events, "events", args),
            "set_dialog_policy": self._set_dialog_policy,
            "read_dialogs": lambda args: _after(self.dialogs, "dialogs", args),
            "go_back": lambda args: self._go_history(-1),
            "go_forward": lambda args: self._go_history(1),
            "reload": lambda args: self._go_history(0),
            **{tool: lambda args: done for tool in INSTANT_INPUT_TOOLS},
            **self.held.tools(),
        }

    def commit(self, url: str, status: int | None) -> None:
        del self.history[self.history_index + 1:]
        self.history.append((url, status))
        self.history_index = len(self.history) - 1
        self._load(url, status)

    def _load(self, url: str, status: int | None) -> None:
        self.url, self.status = url, status
        self.navigation_count += 1
        for kind in ("navigationStarted", "committed", "domContentLoaded", "load"):
            self.event(kind, MAIN_FRAME, url)

    def event(self, kind: str, frame_id: str, url: str) -> None:
        self.events.append({
            "seq": len(self.events) + 1, "kind": kind, "frameId": frame_id,
            "isMainFrame": frame_id == MAIN_FRAME, "url": url, "timestamp": time.time() * 1000,
        })

    def add_dialog(self, record: dict[str, Any]) -> None:
        action = self.dialog_policy["action"]
        outcome = {"accept": "accepted", "dismiss": "dismissed"}.get(action, "pending")
        # dismiss accepts a beforeunload, so a leave-page warning never cancels a navigation.
        if action == "dismiss" and record["type"] == "beforeunload":
            outcome = "accepted"
        self.dialogs.append({
            **record, "seq": len(self.dialogs) + 1, "action": action, "outcome": outcome,
            "openedAt": time.time() * 1000,
        })

    def _load_state(self) -> dict[str, Any]:
        state: dict[str, Any] = {
            "navigationCount": self.navigation_count, "url": self.url, "phase": "load",
            "idle": True,
        }
        if self.status is not None:
            state["status"] = self.status
        return state

    def _next_navigation(self, waiting_for: str, timeout_ms: int) -> None:
        if not self.queued:
            raise TimeoutError(
                "timeout", f"no navigation to {waiting_for} within {timeout_ms} ms", 408
            )
        self.commit(*self.queued.pop(0))

    def _wait_for_load_state(self, args: dict[str, Any]) -> dict[str, Any]:
        while self.navigation_count < args.get("minNavigationCount", 0):
            self._next_navigation(f"count {args['minNavigationCount']}", args["timeoutMs"])
        return self._load_state()

    def _wait_for_url(self, args: dict[str, Any]) -> dict[str, Any]:
        while not glob_matches(args["url"], self.url):
            self._next_navigation(args["url"], args["timeoutMs"])
        return {"url": self.url}

    def _content(self, args: dict[str, Any]) -> dict[str, Any] | None:
        frame_id = args.get("frameId", MAIN_FRAME)
        html = self.html if frame_id == MAIN_FRAME else self.frame_html.get(frame_id)
        if html is None:
            return None
        url = self.url if frame_id == MAIN_FRAME else self._frame_url(frame_id)
        return {"url": url, "html": html}

    def _frame_url(self, frame_id: str) -> str:
        return next(frame["url"] for frame in self.frames if frame["frameId"] == frame_id)

    def _main_frame(self) -> dict[str, Any]:
        return {
            "frameId": MAIN_FRAME, "url": self.url, "name": "", "origin": origin_of(self.url),
            "isOOPIF": False, "visible": True, "loadState": "load",
        }

    def _go_history(self, step: int) -> dict[str, Any]:
        """step -1 goes back, 1 goes forward, 0 reloads the current entry."""
        index = self.history_index + step
        if step and not 0 <= index < len(self.history):
            name = "back" if step < 0 else "forward"
            raise NoHistory("no_history", f"the tab has no {name} history entry", 422)
        if index < 0:
            self._load(self.url, self.status)
        else:
            self.history_index = index
            self._load(*self.history[index])
        return {"url": self.url}

    def _set_dialog_policy(self, args: dict[str, Any]) -> dict[str, Any]:
        self.dialog_policy = dict(args)
        return {"ok": True}


def _after(entries: list[dict[str, Any]], key: str, args: dict[str, Any]) -> dict[str, Any]:
    since = args.get("since", 0)
    found = [entry for entry in entries if entry["seq"] > since][: args.get("limit", 500)]
    return {key: found, "cursor": found[-1]["seq"] if found else since, "truncated": False}


def origin_of(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}" if parts.netloc else "null"
