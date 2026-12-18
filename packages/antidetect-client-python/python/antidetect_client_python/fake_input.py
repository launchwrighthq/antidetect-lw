"""The buttons and keys that mouse_down and keyboard_down hold on a fake tab (input gaps 2.8, 2.9).

The fake keeps the held set and raises the engine's errors. It does not release held input on a
navigation or after 300 s.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from .errors import ButtonHeld, ButtonNotHeld, KeyHeld, KeyNotHeld

Handler = Callable[[dict[str, Any]], Any]


class FakeHeldInput:
    def __init__(self) -> None:
        self.buttons: set[str] = set()
        self.keys: set[str] = set()

    def tools(self) -> dict[str, Handler]:
        return {
            "mouse_down": self._mouse_down,
            "mouse_up": self._mouse_up,
            "keyboard_down": self._keyboard_down,
            "keyboard_up": self._keyboard_up,
        }

    def _mouse_down(self, args: dict[str, Any]) -> dict[str, Any]:
        button = args.get("button", "left")
        if button in self.buttons:
            raise ButtonHeld("button_held", f"the {button} button is held already", 422)
        self.buttons.add(button)
        return {"ok": True}

    def _mouse_up(self, args: dict[str, Any]) -> dict[str, Any]:
        button = args.get("button", "left")
        if button not in self.buttons:
            raise ButtonNotHeld("button_not_held", f"the {button} button is not held", 422)
        self.buttons.remove(button)
        return {"ok": True}

    def _keyboard_down(self, args: dict[str, Any]) -> dict[str, Any]:
        key = args["key"]
        if key in self.keys:
            raise KeyHeld("key_held", f"the key {key!r} is held already", 422)
        self.keys.add(key)
        return {"ok": True}

    def _keyboard_up(self, args: dict[str, Any]) -> dict[str, Any]:
        key = args["key"]
        if key not in self.keys:
            raise KeyNotHeld("key_not_held", f"the key {key!r} is not held", 422)
        self.keys.remove(key)
        return {"ok": True}
