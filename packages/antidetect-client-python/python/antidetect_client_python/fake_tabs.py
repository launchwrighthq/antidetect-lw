"""The tabs and windows of FakeSession, kept as the fake engine keeps them (tabs spec 2.4).

Each tab has its own scripted page: state, elements, network and answers. Cookies stay on the
session. The default tab is the active tab of the last active window: new_tab(window=True) and a
popup move it, a background tab does not. FakeSession pins its first tab, so the default does not
move its calls. Input does not activate a background tab here.

An extension surface is a page too (extension-automation spec 2.3). An extension page or window is
a tab of a window, a popup or a side panel shows beside the tabs of its window. No surface is the
default, and no surface counts as the last tab.

The order of the pages is the order of each tab strip, and every pinned tab of a window comes
before its unpinned tabs (tab pin spec 2.3, 2.4). An extension window is not a normal window.
"""

from __future__ import annotations

from typing import Any

from .errors import AntidetectError, ButtonHeld, KeyHeld, NoSuchTab, NoToolbarWindow
from .fake_captchas import FakeCaptchas
from .fake_downloads import FakeDownloads
from .fake_locators import FakeLocators
from .fake_network import FakeNetwork
from .fake_page import FakePageState, Handler

# The kinds that sit in the tab strip of a window. A popup and a side panel do not.
STRIP_KINDS = ("tab", "extension_page", "extension_window")
# The kinds that pin, unpin, move and a tab proxy take: the tabs of a normal window.
NORMAL_KINDS = ("tab", "extension_page")
ID_PREFIXES = {"extension_popup": "popup", "side_panel": "panel"}
NEW_WINDOW = "new"


class FakeTabPage:
    def __init__(
        self, tab_id: str, window_id: str, kind: str = "tab", extension_id: str | None = None
    ) -> None:
        self.tab_id = tab_id
        self.window_id = window_id
        self.kind = kind
        self.extension_id = extension_id
        self.pinned = False
        # The rule of fake_proxy_rules, shared with the popups that the page opens.
        self.proxy_rule: dict[str, Any] | None = None
        self.state = FakePageState()
        self.locators = FakeLocators()
        self.network = FakeNetwork()
        self.downloads = FakeDownloads()
        self.captchas = FakeCaptchas()
        self.handlers: dict[str, Handler] = {
            **self.state.tools(), **self.locators.tools(), **self.network.tools(),
            **self.downloads.tools(), **self.captchas.tools(),
        }
        self.text: str | None = None
        self.inputs: dict[str, str | None] | None = None
        self.answers: dict[str, list[Any]] = {}


class FakeTabSet:
    """Starts with one tab in one window. Ids count up and are never reused."""

    def __init__(self) -> None:
        self._pages: list[FakeTabPage] = []
        self._active: dict[str, str] = {}
        # The last entry is the last active window.
        self._windows: list[str] = []
        self._counts = {"tab": 0, "popup": 0, "panel": 0}
        self._window_count = 0
        self.open(in_window=True)

    def open(
        self, in_window: bool, kind: str = "tab", extension_id: str | None = None
    ) -> FakeTabPage:
        """A tab in a new window that becomes the last active one, or a background tab."""
        if in_window or not self._windows:
            self._window_count += 1
            self._windows.append(f"window-{self._window_count}")
        page = self._add(self._windows[-1], kind, extension_id)
        self._active.setdefault(page.window_id, page.tab_id)
        return page

    def open_beside(self, kind: str, extension_id: str, window_id: str | None) -> FakeTabPage:
        """A popup or a side panel in window_id, else in the last active window. A window shows
        one of each, so a second one replaces the first."""
        window_id = window_id or self._windows[-1]
        if window_id not in self._windows:
            raise NoToolbarWindow("no_toolbar_window", f"no window {window_id}", 422)
        self._pages = [
            p for p in self._pages if (p.window_id, p.kind) != (window_id, kind)
        ]
        return self._add(window_id, kind, extension_id)

    def close_extension(self, extension_id: str) -> None:
        """Close every surface of the extension, as an unload does."""
        for page in [p for p in self._pages if p.extension_id == extension_id]:
            if page in self._pages:
                self.close(page.tab_id)

    def open_popup(self, opener: FakeTabPage) -> FakeTabPage:
        """A new active tab in the opener's window, which becomes the last active window."""
        page = self._add(opener.window_id, "tab", None)
        page.proxy_rule = opener.proxy_rule
        self._active[opener.window_id] = page.tab_id
        self._windows = [w for w in self._windows if w != opener.window_id] + [opener.window_id]
        return page

    def close(self, tab_id: str) -> None:
        page = self.page(tab_id)
        if page.kind == "tab" and [p.kind for p in self._pages].count("tab") == 1:
            raise AntidetectError("last_tab", f"{tab_id} is the only open tab", 422)
        self._leave(page)

    def set_pinned(self, tab_id: str, pinned: bool) -> None:
        """Pin to the end of the pinned tabs, unpin to the first place after them. A tab already
        in that state stays where it is."""
        page = self.normal_page(tab_id)
        if page.pinned == pinned:
            return
        page.pinned = pinned
        self._place(page, sum(p.pinned for p in self._strip(page.window_id) if p is not page))

    def move(self, tab_id: str, index: Any, window: Any) -> None:
        """Move the tab in its window, into another normal window in the background, or alone
        into a new window. The index clamps to the end and to the zone of the pinned state."""
        if index is None and window is None:
            raise AntidetectError("invalid_argument", "move_tab needs index or window", 400)
        if index is not None and (type(index) is not int or index < 0):
            raise AntidetectError("invalid_argument", f"index {index!r} is not 0 or more", 400)
        page = self.normal_page(tab_id)
        if window == NEW_WINDOW:
            self._move_to_new_window(page)
            return
        target = page.window_id if window is None else str(window)
        if target != page.window_id:
            self._check_target(target)
            self._check_not_held(page)
        place = self._clamp(page, target, index)
        if target != page.window_id:
            self._leave(page)
            page.window_id = target
        self._place(page, place)

    def set_proxy_rule(self, tab_id: str, rule: dict[str, Any] | None) -> None:
        """Set or clear the rule of a tab and reload it. A tab that stays with no rule does not
        reload."""
        page = self.normal_page(tab_id)
        if page.proxy_rule is None and rule is None:
            return
        page.proxy_rule = rule
        page.handlers["reload"]({})

    def proxy_rules(self) -> list[tuple[str, dict[str, Any]]]:
        """The id and the rule of each tab that has one."""
        return [(p.tab_id, p.proxy_rule) for p in self._pages if p.proxy_rule is not None]

    def page(self, tab_id: str) -> FakeTabPage:
        for page in self._pages:
            if page.tab_id == tab_id:
                return page
        raise NoSuchTab("no_such_tab", f"no open tab {tab_id}", 422)

    def default(self) -> FakeTabPage | None:
        """The active tab of the last active window whose active tab shows no extension page."""
        for window_id in reversed(self._windows):
            page = self.page(self._active[window_id])
            if page.kind == "tab":
                return page
        return None

    def info(self, tab_id: str) -> dict[str, Any]:
        page = self.page(tab_id)
        info = {
            "id": page.tab_id, "url": page.state.url, "title": page.state.title or "",
            "windowId": page.window_id,
            "active": page.kind in ID_PREFIXES or self._active.get(page.window_id) == page.tab_id,
            "default": page is self.default(),
            "kind": page.kind,
            "pinned": page.pinned,
        }
        if page.kind in STRIP_KINDS:
            info["index"] = self._strip(page.window_id).index(page)
        if page.extension_id is not None:
            info["extensionId"] = page.extension_id
        if page.proxy_rule is not None:
            info["proxyRule"] = page.proxy_rule["id"]
            info["proxy"] = page.proxy_rule["proxy"]["label"]
        return info

    def infos(self) -> list[dict[str, Any]]:
        return [self.info(page.tab_id) for page in self._pages]

    def _add(self, window_id: str, kind: str, extension_id: str | None) -> FakeTabPage:
        prefix = ID_PREFIXES.get(kind, "tab")
        self._counts[prefix] += 1
        page = FakeTabPage(f"{prefix}-{self._counts[prefix]}", window_id, kind, extension_id)
        self._pages.append(page)
        return page

    def _strip(self, window_id: str) -> list[FakeTabPage]:
        return [p for p in self._pages if p.window_id == window_id and p.kind in STRIP_KINDS]

    def normal_page(self, tab_id: str) -> FakeTabPage:
        page = self.page(tab_id)
        if page.kind not in NORMAL_KINDS:
            raise AntidetectError(
                "not_normal_window", f"{tab_id} is a {page.kind}, not a tab of a normal window", 422
            )
        return page

    def _check_target(self, window_id: str) -> None:
        if window_id not in self._windows:
            raise AntidetectError("no_such_window", f"no open window {window_id}", 422)
        if any(p.kind not in NORMAL_KINDS for p in self._strip(window_id)):
            raise AntidetectError("not_normal_window", f"{window_id} is an extension window", 422)

    def _check_not_held(self, page: FakeTabPage) -> None:
        held = page.state.held
        if held.buttons:
            button = min(held.buttons)
            raise ButtonHeld("button_held", f"{page.tab_id} holds the {button} button", 422)
        if held.keys:
            raise KeyHeld("key_held", f"{page.tab_id} holds the key {min(held.keys)!r}", 422)

    def _clamp(self, page: FakeTabPage, window_id: str, index: int | None) -> int:
        """index, kept in the zone of the pinned state in the strip of window_id without page.
        None is the end of the zone."""
        others = [p for p in self._strip(window_id) if p is not page]
        pinned = sum(p.pinned for p in others)
        low, high = (0, pinned) if page.pinned else (pinned, len(others))
        return high if index is None else min(max(index, low), high)

    def _place(self, page: FakeTabPage, index: int) -> None:
        """Put page at index of the strip of its window."""
        if page in self._pages:
            self._pages.remove(page)
        strip = self._strip(page.window_id)
        if index < len(strip):
            self._pages.insert(self._pages.index(strip[index]), page)
        elif strip:
            self._pages.insert(self._pages.index(strip[-1]) + 1, page)
        else:
            self._pages.append(page)

    def _move_to_new_window(self, page: FakeTabPage) -> None:
        """The only tab of its window stays. Else the tab becomes the only, active tab of a new
        window, which becomes the last active one, as a new_tab window does."""
        if len(self._strip(page.window_id)) == 1:
            return
        self._check_not_held(page)
        self._leave(page)
        self._window_count += 1
        page.window_id = f"window-{self._window_count}"
        self._windows.append(page.window_id)
        self._active[page.window_id] = page.tab_id
        self._pages.append(page)

    def _leave(self, page: FakeTabPage) -> None:
        """Take page out of its window. When it was the active tab, a neighbour takes over."""
        index = self._pages.index(page)
        del self._pages[index]
        if self._active.get(page.window_id) == page.tab_id:
            self._activate_neighbour(page.window_id, index)

    def _activate_neighbour(self, window_id: str, closed_index: int) -> None:
        """The tab that took the closed tab's place becomes active, or the one before it. A
        window with no tab left closes."""
        strip = [(i, p) for i, p in enumerate(self._pages)
                 if p.window_id == window_id and p.kind in STRIP_KINDS]
        after = [p for i, p in strip if i >= closed_index]
        before = [p for i, p in strip if i < closed_index]
        following = after[0] if after else before[-1] if before else None
        if following is not None:
            self._active[window_id] = following.tab_id
            return
        del self._active[window_id]
        self._windows.remove(window_id)
        self._pages = [p for p in self._pages if p.window_id != window_id]
