"""The 0.1.0 page members of Session and Tab, written over one tool call (spec 2.6, D1).

Session sends the id of its pinned tab, Tab its own id.
"""

from __future__ import annotations

import base64
import time
from collections.abc import Sequence
from typing import Any

from . import page_scripts
from .driver import bad_result, evaluate_value, field, without_none
from .errors import AntidetectError
from .frame import Frame, World
from .page import LoadWait, PageMembers, frame_id_of
from .results import NavigationResult
from .uploads import FileInput


class PageApi(PageMembers):
    def _upload_paths(self, files: Sequence[FileInput]) -> list[str]:
        raise NotImplementedError

    def navigate(self, url: str, wait: LoadWait = "load") -> NavigationResult:
        """Load url and wait for the load state. A net error raises NavigationFailed."""
        result = self._tool("navigate", {"url": url, "waitUntil": wait})
        field(result, "url", "navigate")
        return NavigationResult.from_json(result)

    def snapshot(self) -> dict:
        return self._tool("snapshot", {})

    def screenshot(
        self,
        ref: str | None = None,
        *,
        clip: dict[str, float] | None = None,
        frame: Frame | str | None = None,
    ) -> bytes:
        """The viewport PNG, clipped to the ref, to clip, to the frame box, or to clip in it."""
        args = without_none({"ref": ref, "clip": clip, "frameId": frame_id_of(frame)})
        result = self._tool("screenshot", args)
        return base64.b64decode(field(result, "pngBase64", "screenshot"), validate=True)

    def click(self, ref: str) -> None:
        self._tool("click", {"ref": ref})

    def double_click(self, ref: str) -> None:
        self._tool("double_click", {"ref": ref})

    def hover(self, ref: str) -> None:
        self._tool("hover", {"ref": ref})

    def type(self, ref: str, text: str) -> None:
        self._tool("type", {"ref": ref, "text": text})

    def press_key(self, ref: str, key: str) -> None:
        self._tool("press_key", {"ref": ref, "key": key})

    def scroll(self, delta_x: float, delta_y: float, ref: str | None = None) -> None:
        self._tool("scroll", without_none({"deltaX": delta_x, "deltaY": delta_y, "ref": ref}))

    def mouse_move(self, x: float, y: float) -> None:
        self._tool("mouse_move", {"x": x, "y": y})

    def click_at(self, x: float, y: float, button: str = "left") -> None:
        self._tool("click_at", {"x": x, "y": y, "button": button})

    def wait_for(
        self,
        *,
        text: str | None = None,
        ref: str | None = None,
        network_idle: bool = False,
        timeout_ms: int = 5000,
    ) -> None:
        args = without_none({"text": text, "ref": ref})
        args.update(networkIdle=network_idle, timeoutMs=timeout_ms)
        self._tool("wait_for", args, wait_ms=timeout_ms)

    def evaluate(
        self,
        script: str,
        arg: Any = None,
        *,
        world: World = "isolated",
        frame: Frame | str | None = None,
    ) -> Any:
        """Run script and return its JSON value. With arg, script is a function expression
        called with arg as JSON. A Promise resolves first."""
        args = without_none({
            "script": page_scripts.with_arg(script, arg),
            "world": world,
            "frameId": frame_id_of(frame),
        })
        return evaluate_value("evaluate", self._tool("evaluate", args))

    def input_value(self, selector: str) -> str | None:
        value = self.evaluate(page_scripts.input_value_script(selector))
        if value is not None and not isinstance(value, str):
            raise bad_result("input_value", value)
        return value

    def count(self, selector: str) -> int:
        value = self.evaluate(page_scripts.count_script(selector))
        if not isinstance(value, int) or isinstance(value, bool):
            raise bad_result("count", value)
        return value

    def inner_text(self, selector: str = "body") -> str:
        value = self.evaluate(page_scripts.inner_text_script(selector))
        if value is None:
            raise AntidetectError("no_such_element", f"no element matches {selector!r}", None)
        if not isinstance(value, str):
            raise bad_result("inner_text", value)
        return value

    def set_input_files(
        self, ref: str, paths: Sequence[FileInput], timeout_ms: int = 5000
    ) -> None:
        """paths holds file paths or (name, bytes) pairs (spec D12)."""
        args = {"ref": ref, "paths": self._upload_paths(paths), "timeoutMs": timeout_ms}
        self._tool("set_input_files", args, wait_ms=timeout_ms)

    def drop_files(self, ref: str, paths: list[str]) -> None:
        self._tool("drop_files", {"ref": ref, "paths": list(paths)})

    def read_console(self) -> list[dict]:
        return field(self._tool("read_console", {}), "messages", "read_console")

    def read_network(self) -> list[dict]:
        return field(self._tool("read_network", {}), "requests", "read_network")

    def sleep(self, ms: int) -> None:
        time.sleep(ms / 1000)
