"""Session.keyboard, Session.mouse and Session.touch: input with no element target (spec 2.6).

The 0.5.0 members follow docs/specs/2026-11-25-agent-input-gaps.md 2.2 to 2.10 and 2.14.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any, Literal, Protocol

from .driver import ToolDriver, without_none

Modifier = Literal["Control", "Alt", "Meta", "Shift"]
Point = tuple[float, float]


class PointerHost(ToolDriver, Protocol):
    def mouse_move(self, x: float, y: float) -> None: ...


def modifier_list(modifiers: Sequence[Modifier] | None) -> list[str] | None:
    """The modifiers argument of a tool. An empty list sends nothing."""
    return list(modifiers) if modifiers else None


class Keyboard:
    """Keys to the element that holds focus now. No click comes first."""

    def __init__(self, driver: ToolDriver) -> None:
        self._driver = driver

    def press(self, key: str, modifiers: Sequence[Modifier] | None = None) -> None:
        """key is one key or a chord such as "Control+a". A chord and modifiers together fail
        with invalid_argument in the daemon."""
        args = without_none({"key": key, "modifiers": modifier_list(modifiers)})
        self._driver._tool("keyboard_press", args)

    def type(self, text: str) -> None:
        self._driver._tool("keyboard_type", {"text": text})

    def down(self, key: str) -> None:
        """Hold the key until up(key). A held modifier applies to every later gesture."""
        self._driver._tool("keyboard_down", {"key": key})

    def up(self, key: str) -> None:
        self._driver._tool("keyboard_up", {"key": key})

    def insert_text(self, text: str) -> None:
        """Commit text to the focused element as one IME text, with no key events."""
        self._driver._tool("keyboard_insert_text", {"text": text})


class Mouse:
    """Viewport CSS pixels of the top-level page, on human paths."""

    def __init__(self, host: PointerHost) -> None:
        self._host = host

    def move(self, x: float, y: float) -> None:
        self._host.mouse_move(x, y)

    def click(
        self,
        x: float,
        y: float,
        button: str = "left",
        modifiers: Sequence[Modifier] | None = None,
    ) -> None:
        self._point_tool("click_at", x, y, button, modifiers)

    def dblclick(
        self,
        x: float,
        y: float,
        button: str = "left",
        modifiers: Sequence[Modifier] | None = None,
    ) -> None:
        """A double click at (x, y), or a double tap on a touch profile."""
        self._point_tool("double_click_at", x, y, button, modifiers)

    def drag(
        self,
        x1: float,
        y1: float,
        x2: float,
        y2: float,
        button: str = "left",
        modifiers: Sequence[Modifier] | None = None,
        via: Sequence[Point] | None = None,
    ) -> None:
        """One drag from (x1, y1) through each point of via, in order, to (x2, y2). The button
        stays down for the whole path. The daemon takes up to 20 points in via."""
        args = {
            "fromX": x1, "fromY": y1, "toX": x2, "toY": y2, "button": button,
            "modifiers": modifier_list(modifiers),
            "via": [{"x": x, "y": y} for x, y in via] if via else None,
        }
        self._host._tool("mouse_drag", without_none(args))

    def press(self, x: float, y: float, duration_ms: int, button: str = "left") -> None:
        """Press the button at (x, y), hold it still for `duration_ms`, then release it: a captcha
        press-and-hold. The daemon takes any duration of 1 ms or more and does not clamp it."""
        args = {"x": x, "y": y, "durationMs": duration_ms, "button": button}
        self._host._tool("mouse_press", args, wait_ms=duration_ms)

    def down(self, x: float | None = None, y: float | None = None, button: str = "left") -> None:
        """Press the button and keep it held across calls, at (x, y) when given."""
        self._host._tool("mouse_down", _held_button_args(x, y, button))

    def up(self, x: float | None = None, y: float | None = None, button: str = "left") -> None:
        """Release a held button, after a move to (x, y) with the button held when given."""
        self._host._tool("mouse_up", _held_button_args(x, y, button))

    def _point_tool(
        self,
        tool: str,
        x: float,
        y: float,
        button: str,
        modifiers: Sequence[Modifier] | None,
    ) -> None:
        args = {"x": x, "y": y, "button": button, "modifiers": modifier_list(modifiers)}
        self._host._tool(tool, without_none(args))


class Touch:
    """Two-finger gestures of a touch profile. Other profiles raise TouchUnavailable."""

    def __init__(self, driver: ToolDriver) -> None:
        self._driver = driver

    def pinch(self, x: float, y: float, scale: float, duration_ms: int | None = None) -> None:
        """Two fingers on a line through (x, y) zoom the page by scale: 2 doubles
        visualViewport.scale. The daemon takes a scale of 0.2 to 5."""
        args = {"x": x, "y": y, "scale": scale, "durationMs": duration_ms}
        self._driver._tool("touch_pinch", without_none(args), wait_ms=duration_ms)

    def rotate(self, x: float, y: float, degrees: float, duration_ms: int | None = None) -> None:
        """Two fingers turn around (x, y), clockwise for positive degrees (-360 to 360)."""
        args = {"x": x, "y": y, "degrees": degrees, "durationMs": duration_ms}
        self._driver._tool("touch_rotate", without_none(args), wait_ms=duration_ms)


def _held_button_args(x: float | None, y: float | None, button: str) -> dict[str, Any]:
    if (x is None) != (y is None):
        raise ValueError(f"give x and y together, or neither; got x={x!r} y={y!r}")
    return without_none({"button": button, "x": x, "y": y})
