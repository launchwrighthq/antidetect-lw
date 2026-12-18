"""Scripted elements and the locator_* tools of FakeSession (spec 2.4, 2.8).

An element answers a locator whose selector and frame equal its own, exactly as the selector
string reads, after the hasText and has filters. count copies of it match. An action on no match,
or on a hidden match, raises TimeoutError at once: the fake has no clock. set_input_files takes a
hidden match with a label_box, as the engine clicks the label of a hidden file input.
"""

from __future__ import annotations

import base64
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from .errors import AntidetectError, TimeoutError

Handler = Callable[[dict[str, Any]], Any]
# A 1x1 PNG, the default answer of locator_screenshot.
PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)
ATTACHED_ONLY = ("locator_focus", "locator_blur", "locator_scroll_into_view", "locator_evaluate")


@dataclass
class FakeElement:
    selector: str
    frame_id: str | None = None
    count: int = 1
    text: str = ""
    inner_text: str | None = None
    value: str | None = None
    attributes: dict[str, str] = field(default_factory=dict)
    visible: bool = True
    checked: bool | None = None
    box: dict[str, float] | None = field(
        default_factory=lambda: {"x": 0.0, "y": 0.0, "width": 100.0, "height": 20.0}
    )
    # (value, label) pairs of a select element.
    options: list[tuple[str, str]] | None = None
    # The JSON value locator_evaluate returns.
    evaluate: Any = None
    # Selectors of descendants, for the has filter.
    has: tuple[str, ...] = ()
    screenshot: bytes = PNG_1X1
    files: list[str] = field(default_factory=list)
    # The box of a visible label of the element, or None.
    label_box: dict[str, float] | None = None


class FakeLocators:
    def __init__(self) -> None:
        self.elements: list[FakeElement] = []

    def tools(self) -> dict[str, Handler]:
        actions = {
            name: self._action(name)
            for name in (
                "locator_click", "locator_dblclick", "locator_hover", "locator_press",
                "locator_focus", "locator_blur", "locator_drag_to", "locator_scroll_into_view",
                "locator_hold",
            )
        }
        return {
            **actions,
            "locator_query": self._query,
            "locator_wait_for": self._wait_for,
            "locator_fill": lambda args: self._act(args, value=args["text"]),
            "locator_type": self._type,
            "locator_check": lambda args: self._set_checked(args, True),
            "locator_uncheck": lambda args: self._set_checked(args, False),
            "locator_select_option": self._select_option,
            "locator_set_input_files": self._set_input_files,
            "locator_screenshot": self._screenshot,
            "locator_evaluate": self._evaluate,
        }

    def matches(self, args: dict[str, Any]) -> list[FakeElement]:
        found: list[FakeElement] = []
        for element in self.elements:
            if (element.selector, element.frame_id) != (args["selector"], args.get("frameId")):
                continue
            has_text = args.get("hasText")
            if has_text is not None and has_text.lower() not in element.text.lower():
                continue
            if args.get("has") is not None and args["has"] not in element.has:
                continue
            found.extend([element] * element.count)
        return found

    def _nth(self, args: dict[str, Any]) -> tuple[FakeElement | None, int]:
        found = self.matches(args)
        index = args.get("nth", 0)
        if -len(found) <= index < len(found):
            return found[index], len(found)
        return None, len(found)

    def _query(self, args: dict[str, Any]) -> dict[str, Any]:
        element, count = self._nth(args)
        if element is None:
            return {"count": count}
        result: dict[str, Any] = {
            "count": count,
            "visible": element.visible,
            "text": element.text,
            "innerText": element.inner_text if element.inner_text is not None else element.text,
        }
        if element.checked is not None:
            result["checked"] = element.checked
        if element.box is not None and element.visible:
            result["box"] = element.box
        if element.value is not None:
            result["value"] = element.value
        if args.get("attribute") is not None:
            result["attribute"] = element.attributes.get(args["attribute"])
        return result

    def _wait_for(self, args: dict[str, Any]) -> dict[str, Any]:
        element, count = self._nth(args)
        visible = element is not None and element.visible
        state = args.get("state", "visible")
        reached = {
            "attached": element is not None,
            "detached": element is None,
            "visible": visible,
            "hidden": not visible,
        }[state]
        if not reached:
            raise _timeout(args, f"reach state {state}")
        return {"ok": True, "count": count}

    def _target(self, args: dict[str, Any], tool: str) -> tuple[FakeElement, int]:
        element, count = self._nth(args)
        if element is None:
            raise _timeout(args, "match")
        if tool not in ATTACHED_ONLY and not element.visible:
            raise _timeout(args, "become visible")
        return element, count

    def _action(self, tool: str) -> Handler:
        return lambda args: self._act(args, tool=tool)

    def _act(
        self, args: dict[str, Any], tool: str = "locator_action", **changes: Any
    ) -> dict[str, Any]:
        element, count = self._target(args, tool)
        for name, value in changes.items():
            setattr(element, name, value)
        return {"ok": True, "count": count}

    def _type(self, args: dict[str, Any]) -> dict[str, Any]:
        element, _ = self._target(args, "locator_type")
        return self._act(args, value=(element.value or "") + args["text"])

    def _set_checked(self, args: dict[str, Any], wanted: bool) -> dict[str, Any]:
        element, _ = self._nth(args)
        if element is not None and element.checked is None:
            raise AntidetectError(
                "invalid_argument",
                f"{args['selector']!r} is not a checkbox, a radio or an aria-checked element",
                400,
            )
        return self._act(args, checked=wanted)

    def _select_option(self, args: dict[str, Any]) -> dict[str, Any]:
        element, _ = self._target(args, "locator_select_option")
        wanted_value, wanted_label = args.get("value"), args.get("label")
        for value, label in element.options or []:
            if value == wanted_value or label == wanted_label:
                return self._act(args, value=value)
        raise _timeout(args, f"offer option value={wanted_value!r} label={wanted_label!r}")

    def _set_input_files(self, args: dict[str, Any]) -> dict[str, Any]:
        element, count = self._nth(args)
        if element is None:
            raise _timeout(args, "match")
        if not (element.visible and element.box) and element.label_box is None:
            raise AntidetectError(
                "invalid_argument",
                f"{args['selector']!r} has no visible box and no visible label to click; pass the "
                "locator of the visible control that opens the file chooser",
                400,
            )
        element.files = list(args["paths"])
        return {"ok": True, "count": count}

    def _screenshot(self, args: dict[str, Any]) -> dict[str, Any]:
        element, _ = self._target(args, "locator_screenshot")
        return {"pngBase64": base64.b64encode(element.screenshot).decode()}

    def _evaluate(self, args: dict[str, Any]) -> dict[str, Any]:
        element, _ = self._target(args, "locator_evaluate")
        return {"ok": True, "json": element.evaluate}


def _timeout(args: dict[str, Any], what: str) -> AntidetectError:
    where = f" in frame {args['frameId']}" if args.get("frameId") else ""
    return TimeoutError(
        "timeout", f"no element {args['selector']!r}{where} did {what} in time", 408
    )
