"""Tab: one open tab of a profile, with the page API of Session bound to its id (tabs spec 2.2, D1).

Every tool call of a Tab, and of its locators, frames, captures, waits, keyboard and mouse,
carries tab. id, window_id, active, default, kind, extension_id, pinned, index and proxy are the
values at the time of the tabs(), new_tab() or tab() call; url and title() read the page now.
pin(), unpin(), move(), set_proxy() and clear_proxy() give a new Tab with the values after the
change (tab pin spec D13). With the extension switch on, a Tab can be an extension surface: kind is
extension_page, extension_window, extension_popup or side_panel, and extension_id names the
extension (extension-automation spec 2.3).
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, Any

from .driver import field
from .page_api import PageApi
from .proxy import ProxyInput, proxy_argument
from .proxy_rules import PROXY_SET_WAIT_MS, TabProxyResult
from .uploads import FileInput

if TYPE_CHECKING:
    from .session import Session


class Tab(PageApi):
    def __init__(self, session: Session, info: dict[str, Any]) -> None:
        self.id: str = info["id"]
        self.window_id: str = info["windowId"]
        self.active: bool = bool(info["active"])
        self.default: bool = bool(info["default"])
        self.kind: str = info.get("kind", "tab")
        self.extension_id: str | None = info.get("extensionId")
        self.pinned: bool = bool(info.get("pinned", False))
        # The zero-based place in the tab strip. None on a toolbar popup and a side panel.
        self.index: int | None = info.get("index")
        # The label of the tab proxy, such as "HTTP host:port". None with no tab proxy.
        self.proxy: str | None = info.get("proxy")
        self.profile_id = session.profile_id
        self._session = session

    def close(self) -> None:
        """Close the tab, or the popup, panel or window of an extension surface. The only open web
        tab raises AntidetectError with code last_tab."""
        self._session._send("close_tab", {"tab": self.id})

    def pin(self) -> Tab:
        """Pin the tab at the end of the pinned tabs of its window. A pinned tab stays where it
        is. A tab outside a normal window raises AntidetectError with code not_normal_window."""
        return self._changed("pin_tab", self._session._send("pin_tab", {"tab": self.id}))

    def unpin(self) -> Tab:
        """Unpin the tab to the first place after the pinned tabs of its window. An unpinned tab
        stays where it is."""
        return self._changed("unpin_tab", self._session._send("unpin_tab", {"tab": self.id}))

    def move(self, index: int | None = None, window: str | None = None) -> Tab:
        """Move the tab to index in its window, or into window: a window_id of tabs(), or "new"
        for a new window, which ignores index. The index clamps to the end and to the zone of the
        pinned state. A tab moved into another window lands there in the background."""
        args = move_args(self.id, index, window)
        return self._changed("move_tab", self._session._send("move_tab", args))

    def set_proxy(self, proxy: ProxyInput) -> TabProxyResult:
        """Give the tab its own proxy for everything its page loads, and reload the tab. A domain
        rule still wins over it. The proxy stays through navigation and a browser restart. One
        that does not answer raises ProxyUnreachable and changes nothing."""
        args = {"tab": self.id, "proxy": proxy_argument(proxy)}
        result = self._session._send("set_tab_proxy", args, PROXY_SET_WAIT_MS)
        return {**result, "tab": self._changed("set_tab_proxy", result)}

    def clear_proxy(self) -> Tab:
        """Take the proxy off the tab and reload it. A tab with no proxy stays as it is."""
        result = self._session._send("clear_tab_proxy", {"tab": self.id})
        return self._changed("clear_tab_proxy", result)

    def __repr__(self) -> str:
        return f"Tab({self.id} window={self.window_id} active={self.active})"

    def _changed(self, tool: str, result: Any) -> Tab:
        return Tab(self._session, field(result, "tab", tool))

    def _tool(self, name: str, args: dict[str, Any], wait_ms: int | None = None) -> Any:
        return self._session._send(name, {**args, "tab": self.id}, wait_ms)

    def _upload_paths(self, files: Sequence[FileInput]) -> list[str]:
        return self._session._upload_paths(files)

    def _tab_host(self) -> Session:
        return self._session


def move_args(tab: str, index: int | None, window: str | None) -> dict[str, Any]:
    """The move_tab arguments. Neither index nor window raises ValueError before any call."""
    if index is None and window is None:
        raise ValueError("move needs index, window or both")
    args: dict[str, Any] = {"tab": tab}
    if index is not None:
        args["index"] = index
    if window is not None:
        args["window"] = window
    return args
