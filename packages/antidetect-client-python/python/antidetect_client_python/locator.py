"""Locator: a lazy selector in the page or in one frame, resolved on each call (spec 2.4, D4).

Each member runs one locator_* tool of contracts/src/mcpLocatorTools.ts. The core resolves the
selector in an isolated world and acts with a human gesture at the element box.
"""

from __future__ import annotations

import base64
from collections.abc import Sequence
from typing import Any, Literal

from . import selector_syntax
from .driver import ToolDriver, bad_result, field, without_none
from .errors import EvaluateError, TimeoutError
from .input_devices import Modifier, modifier_list
from .uploads import FileInput

LOCATOR_TIMEOUT_MS = 30000
CHOOSER_TIMEOUT_MS = 5000
WaitState = Literal["attached", "detached", "visible", "hidden"]
Position = tuple[float, float]


class Locator:
    def __init__(
        self,
        driver: ToolDriver,
        selector: str,
        frame_id: str | None = None,
        *,
        index: int | None = None,
        has_text: str | None = None,
        has: str | None = None,
    ) -> None:
        if not selector:
            raise ValueError("the selector is empty")
        self.selector = selector
        self.frame_id = frame_id
        self.index = index
        self.has_text = has_text
        self.has = has
        self._driver = driver

    def nth(self, index: int) -> Locator:
        if self.index is not None:
            raise ValueError(f"{self!r} already picks match {self.index}")
        return self._copy(index=index)

    @property
    def first(self) -> Locator:
        return self.nth(0)

    @property
    def last(self) -> Locator:
        return self.nth(-1)

    def filter(self, has_text: str | None = None, has: Locator | str | None = None) -> Locator:
        if self.index is not None:
            raise ValueError(f"filter {self!r} before nth, first or last")
        if (has_text is not None and self.has_text is not None) or (
            has is not None and self.has is not None
        ):
            raise ValueError(f"{self!r} already has this filter; the contract takes one of each")
        has_selector = self._has_selector(has) if has is not None else self.has
        return self._copy(has_text=has_text if has_text is not None else self.has_text,
                          has=has_selector)

    def count(self) -> int:
        return field(self._query(), "count", "locator_query")

    def is_visible(self) -> bool:
        result = self._query()
        return self._matched(result) and bool(result.get("visible"))

    def is_checked(self, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> bool:
        return bool(self._query_match(timeout_ms).get("checked"))

    def bounding_box(self) -> dict[str, float] | None:
        result = self._query()
        return result.get("box") if self._matched(result) else None

    def text(self, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> str:
        return field(self._query_match(timeout_ms), "text", "locator_query")

    def inner_text(self, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> str:
        return field(self._query_match(timeout_ms), "innerText", "locator_query")

    def input_value(self, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> str | None:
        return self._query_match(timeout_ms).get("value")

    def get_attribute(self, name: str, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> str | None:
        return field(self._query_match(timeout_ms, attribute=name), "attribute", "locator_query")

    def evaluate(self, fn: str, arg: Any = None, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> Any:
        """Call fn, a function expression (el, arg) => ..., with the element in the isolated
        world, and return its JSON value."""
        args = without_none({"script": fn, "arg": arg})
        result = self._act("locator_evaluate", args, timeout_ms)
        if not isinstance(result, dict) or not isinstance(result.get("ok"), bool):
            raise bad_result("locator_evaluate", result)
        if not result["ok"]:
            raise EvaluateError("evaluate_error", str(result.get("error") or "fn threw"), None)
        return result.get("json")

    def wait_for(self, state: WaitState = "visible", timeout_ms: int = LOCATOR_TIMEOUT_MS) -> None:
        self._act("locator_wait_for", {"state": state}, timeout_ms)

    def click(
        self,
        position: Position | None = None,
        button: str = "left",
        timeout_ms: int = LOCATOR_TIMEOUT_MS,
        modifiers: Sequence[Modifier] | None = None,
    ) -> None:
        args = {
            "position": _position(position), "button": button,
            "modifiers": modifier_list(modifiers),
        }
        self._act("locator_click", without_none(args), timeout_ms)

    def double_click(
        self,
        position: Position | None = None,
        timeout_ms: int = LOCATOR_TIMEOUT_MS,
        modifiers: Sequence[Modifier] | None = None,
    ) -> None:
        args = {"position": _position(position), "modifiers": modifier_list(modifiers)}
        self._act("locator_dblclick", without_none(args), timeout_ms)

    def hold(
        self,
        duration_ms: int,
        position: Position | None = None,
        timeout_ms: int = LOCATOR_TIMEOUT_MS,
    ) -> None:
        """Wait as click does, then press inside the box and hold still for duration_ms. The
        daemon takes any duration of 1 ms or more and does not clamp it."""
        args = {"durationMs": duration_ms, "position": _position(position)}
        self._act("locator_hold", without_none(args), timeout_ms, extra_wait_ms=duration_ms)

    def hover(self, position: Position | None = None, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> None:
        self._act("locator_hover", without_none({"position": _position(position)}), timeout_ms)

    def fill(self, text: str, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> None:
        self._act("locator_fill", {"text": text}, timeout_ms)

    def type(self, text: str, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> None:
        self._act("locator_type", {"text": text}, timeout_ms)

    def press(
        self,
        key: str,
        timeout_ms: int = LOCATOR_TIMEOUT_MS,
        modifiers: Sequence[Modifier] | None = None,
    ) -> None:
        """key is one key or a chord such as "Control+a", as in Keyboard.press."""
        args = without_none({"key": key, "modifiers": modifier_list(modifiers)})
        self._act("locator_press", args, timeout_ms)

    def focus(self, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> None:
        self._act("locator_focus", {}, timeout_ms)

    def blur(self, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> None:
        self._act("locator_blur", {}, timeout_ms)

    def check(self, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> None:
        self._act("locator_check", {}, timeout_ms)

    def uncheck(self, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> None:
        self._act("locator_uncheck", {}, timeout_ms)

    def select_option(
        self,
        value: str | None = None,
        label: str | None = None,
        timeout_ms: int = LOCATOR_TIMEOUT_MS,
    ) -> None:
        if (value is None) == (label is None):
            raise ValueError("select_option takes value or label, exactly one")
        self._act("locator_select_option", without_none({"value": value, "label": label}),
                  timeout_ms)

    def set_input_files(
        self,
        files: Sequence[FileInput],
        timeout_ms: int = LOCATOR_TIMEOUT_MS,
        chooser_timeout_ms: int = CHOOSER_TIMEOUT_MS,
    ) -> None:
        """Answer the chooser this element opens with paths or (name, bytes) pairs (spec D12)."""
        args = {"paths": self._driver._upload_paths(files), "chooserTimeoutMs": chooser_timeout_ms}
        self._act("locator_set_input_files", args, timeout_ms, extra_wait_ms=chooser_timeout_ms)

    def drag_to(
        self,
        target: Locator,
        timeout_ms: int = LOCATOR_TIMEOUT_MS,
        modifiers: Sequence[Modifier] | None = None,
    ) -> None:
        if target.has is not None:
            raise ValueError("a drag target takes no has filter in the contract")
        if target.frame_id is None and self.frame_id is not None:
            raise ValueError("a drag target in the main frame needs a source in the main frame")
        args = {
            "targetSelector": target.selector,
            "targetFrameId": target.frame_id,
            "targetNth": target.index,
            "targetHasText": target.has_text,
            "modifiers": modifier_list(modifiers),
        }
        self._act("locator_drag_to", without_none(args), timeout_ms)

    def drag_by(self, dx: float, dy: float, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> None:
        self._act("locator_drag_to", {"deltaX": dx, "deltaY": dy}, timeout_ms)

    def screenshot(self, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> bytes:
        result = self._act("locator_screenshot", {}, timeout_ms)
        return base64.b64decode(field(result, "pngBase64", "locator_screenshot"), validate=True)

    def scroll_into_view(self, timeout_ms: int = LOCATOR_TIMEOUT_MS) -> None:
        self._act("locator_scroll_into_view", {}, timeout_ms)

    def __repr__(self) -> str:
        parts = [repr(self.selector)]
        for name in ("frame_id", "index", "has_text", "has"):
            value = getattr(self, name)
            if value is not None:
                parts.append(f"{name}={value!r}")
        return f"Locator({', '.join(parts)})"

    def _copy(self, **changes: Any) -> Locator:
        values = {"index": self.index, "has_text": self.has_text, "has": self.has, **changes}
        return Locator(self._driver, self.selector, self.frame_id, **values)

    def _has_selector(self, has: Locator | str) -> str:
        if isinstance(has, str):
            return has
        if has.frame_id != self.frame_id or has.index is not None or has.has_text or has.has:
            raise ValueError(f"the has filter takes a bare selector of this frame, not {has!r}")
        return has.selector

    def _match_args(self) -> dict[str, Any]:
        return without_none({
            "selector": self.selector,
            "frameId": self.frame_id,
            "nth": self.index,
            "hasText": self.has_text,
            "has": self.has,
        })

    def _act(
        self, tool: str, args: dict[str, Any], timeout_ms: int, extra_wait_ms: int = 0
    ) -> Any:
        call = {**self._match_args(), **args, "timeoutMs": timeout_ms}
        return self._driver._tool(tool, call, wait_ms=timeout_ms + extra_wait_ms)

    def _query(self, attribute: str | None = None) -> dict[str, Any]:
        args = {**self._match_args(), **without_none({"attribute": attribute})}
        result = self._driver._tool("locator_query", args)
        if not isinstance(result, dict) or not isinstance(result.get("count"), int):
            raise bad_result("locator_query", result)
        return result

    def _matched(self, result: dict[str, Any]) -> bool:
        index = self.index or 0
        return result["count"] > (index if index >= 0 else -index - 1)

    def _query_match(self, timeout_ms: int, attribute: str | None = None) -> dict[str, Any]:
        """Read the match at once, or wait for it to attach first, as an action does."""
        result = self._query(attribute)
        if self._matched(result):
            return result
        self.wait_for("attached", timeout_ms)
        result = self._query(attribute)
        if not self._matched(result):
            raise TimeoutError("timeout", f"{self!r} detached again after it attached", None)
        return result


class LocatorFactory:
    """locator and the get_by_* members, shared by Session and Frame."""

    def _locator_scope(self) -> tuple[ToolDriver, str | None]:
        raise NotImplementedError

    def locator(self, selector: str) -> Locator:
        driver, frame_id = self._locator_scope()
        return Locator(driver, selector, frame_id)

    def get_by_role(self, role: str, name: str | None = None, exact: bool = False) -> Locator:
        return self.locator(selector_syntax.role_selector(role, name, exact))

    def get_by_text(self, text: str, exact: bool = False) -> Locator:
        return self.locator(selector_syntax.text_selector(text, exact))

    def get_by_label(self, text: str, exact: bool = False) -> Locator:
        return self.locator(selector_syntax.label_selector(text, exact))

    def get_by_placeholder(self, text: str, exact: bool = False) -> Locator:
        return self.locator(selector_syntax.placeholder_selector(text, exact))


def _position(position: Position | None) -> dict[str, float] | None:
    if position is None:
        return None
    x, y = position
    return {"x": x, "y": y}
