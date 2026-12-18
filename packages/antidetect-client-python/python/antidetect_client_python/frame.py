"""Frame: one frame of the page from list_frames, a cross-origin frame included (spec 2.5, D5).

The fields are the values at the time of the frames() call. Box is in top-level viewport CSS
pixels. Each member runs the Session member of the same name with this frame id.
"""

from __future__ import annotations

from typing import Any, Literal, Protocol

from .driver import ToolDriver
from .locator import LocatorFactory

World = Literal["isolated", "main"]


class FrameHost(ToolDriver, Protocol):
    def evaluate(
        self, script: str, arg: Any = None, *, world: World = "isolated", frame: Any = None
    ) -> Any: ...

    def content(self, frame: Any = None) -> str: ...

    def screenshot(
        self, ref: str | None = None, *, clip: dict[str, float] | None = None, frame: Any = None
    ) -> bytes: ...

    def wait_for_function(
        self,
        expression: str,
        arg: Any = None,
        polling_ms: int = 100,
        *,
        world: World = "isolated",
        frame: Any = None,
        timeout_ms: int = 30000,
    ) -> Any: ...


class Frame(LocatorFactory):
    def __init__(self, host: FrameHost, info: dict[str, Any]) -> None:
        self.frame_id: str = info["frameId"]
        self.parent_id: str | None = info.get("parentFrameId")
        self.url: str = info["url"]
        self.name: str = info.get("name", "")
        self.origin: str = info.get("origin", "")
        self.is_oopif: bool = bool(info.get("isOOPIF", False))
        self.box: dict[str, float] | None = info.get("box")
        self.visible: bool = bool(info.get("visible", False))
        self.load_state: str | None = info.get("loadState")
        self._host = host

    @property
    def is_main(self) -> bool:
        return self.parent_id is None

    def evaluate(self, script: str, arg: Any = None, world: World = "isolated") -> Any:
        return self._host.evaluate(script, arg, world=world, frame=self.frame_id)

    def content(self) -> str:
        return self._host.content(frame=self.frame_id)

    def screenshot(self, clip: dict[str, float] | None = None) -> bytes:
        return self._host.screenshot(clip=clip, frame=self.frame_id)

    def wait_for_function(
        self,
        expression: str,
        arg: Any = None,
        polling_ms: int = 100,
        world: World = "isolated",
        timeout_ms: int = 30000,
    ) -> Any:
        return self._host.wait_for_function(
            expression, arg, polling_ms, world=world, frame=self.frame_id, timeout_ms=timeout_ms
        )

    def __repr__(self) -> str:
        return f"Frame({self.frame_id} {self.url!r} name={self.name!r})"

    def _locator_scope(self) -> tuple[ToolDriver, str | None]:
        return self._host, self.frame_id
