"""The 0.2.0 page members of Session and Tab (spec 2.3 to 2.7), written over one tool call.

Session and Tab run them over HTTP, FakeSession and FakeTab on scripted state, so all four share
this code.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any, Literal

from . import page_scripts
from .capture import Capture
from .downloads import Downloads, PolicyKind
from .driver import field, read_after, without_none
from .errors import NoSuchFrame
from .frame import Frame, World
from .input_devices import Keyboard, Mouse, Touch
from .locator import LocatorFactory
from .results import Dialog, NavigationResult
from .url_glob import glob_matches
from .waits import NavigationWait, PopupWait, ResponseWait

LoadWait = Literal["commit", "domcontentloaded", "load", "networkidle"]
DialogAction = Literal["accept", "dismiss", "show"]
WAIT_TIMEOUT_MS = 30000
# SOLVE_CAPTCHA_TIMEOUT_MS of contracts/src/mcpCaptchaTools.ts.
SOLVE_CAPTCHA_TIMEOUT_MS = 300000
DIALOG_DELAY_MS = (800, 2500)


def frame_id_of(frame: Frame | str | None) -> str | None:
    return frame.frame_id if isinstance(frame, Frame) else frame


class PageMembers(LocatorFactory):
    profile_id: str

    def _tool(self, name: str, args: dict[str, Any], wait_ms: int | None = None) -> Any:
        raise NotImplementedError

    def evaluate(
        self,
        script: str,
        arg: Any = None,
        *,
        world: World = "isolated",
        frame: Frame | str | None = None,
    ) -> Any:
        raise NotImplementedError

    @property
    def url(self) -> str:
        """The committed URL of the main frame."""
        return field(self.load_state(), "url", "load_state")

    def title(self) -> str:
        return self.evaluate(page_scripts.TITLE_SCRIPT)

    @property
    def keyboard(self) -> Keyboard:
        return Keyboard(self)

    @property
    def mouse(self) -> Mouse:
        return Mouse(self)  # type: ignore[arg-type]

    @property
    def touch(self) -> Touch:
        return Touch(self)

    def go_back(self, wait: LoadWait = "load") -> NavigationResult:
        """Go one history entry back. No back entry raises NoHistory."""
        return self._history("go_back", wait)

    def go_forward(self, wait: LoadWait = "load") -> NavigationResult:
        """Go one history entry forward. No forward entry raises NoHistory."""
        return self._history("go_forward", wait)

    def reload(self, wait: LoadWait = "load") -> NavigationResult:
        return self._history("reload", wait)

    def load_state(self) -> dict[str, Any]:
        return self._tool("load_state", {})

    def wait_for_load_state(
        self, state: LoadWait = "load", timeout_ms: int = WAIT_TIMEOUT_MS
    ) -> dict[str, Any]:
        args = {"state": state, "timeoutMs": timeout_ms}
        return self._tool("wait_for_load_state", args, wait_ms=timeout_ms)

    def expect_navigation(
        self, wait: LoadWait = "load", timeout_ms: int = WAIT_TIMEOUT_MS
    ) -> NavigationWait:
        return NavigationWait(self, wait, timeout_ms)

    def wait_for_url(
        self, glob: str, wait: LoadWait = "commit", timeout_ms: int = WAIT_TIMEOUT_MS
    ) -> str:
        args = {"url": glob, "state": wait, "timeoutMs": timeout_ms}
        return field(self._tool("wait_for_url", args, wait_ms=timeout_ms), "url", "wait_for_url")

    def wait_for_function(
        self,
        expression: str,
        arg: Any = None,
        polling_ms: int = 100,
        *,
        world: World = "isolated",
        frame: Frame | str | None = None,
        timeout_ms: int = WAIT_TIMEOUT_MS,
    ) -> Any:
        args = without_none({
            "expression": page_scripts.with_arg(expression, arg),
            "world": world,
            "frameId": frame_id_of(frame),
            "pollingMs": polling_ms,
            "timeoutMs": timeout_ms,
        })
        result = self._tool("wait_for_function", args, wait_ms=timeout_ms)
        return field(result, "json", "wait_for_function")

    def frame_events(self, since: int | None = None) -> list[dict[str, Any]]:
        return read_after(self, "frame_events", "events", since)

    def content(self, frame: Frame | str | None = None) -> str:
        args = without_none({"frameId": frame_id_of(frame)})
        return field(self._tool("page_content", args), "html", "page_content")

    def frames(self) -> list[Frame]:
        infos = field(self._tool("list_frames", {}), "frames", "list_frames")
        return [Frame(self, info) for info in infos]  # type: ignore[arg-type]

    def frame(self, url: str | None = None, name: str | None = None) -> Frame:
        """The first frame whose URL matches the glob and whose name is name."""
        if url is None and name is None:
            raise ValueError("frame needs url or name")
        for found in self.frames():
            if url is not None and not glob_matches(url, found.url):
                continue
            if name is not None and found.name != name:
                continue
            return found
        raise NoSuchFrame("no_such_frame", f"no frame with url {url!r} and name {name!r}", None)

    def expect_response(
        self,
        url: str,
        method: str | None = None,
        status: int | None = None,
        timeout_ms: int = WAIT_TIMEOUT_MS,
        max_body_bytes: int | None = None,
    ) -> ResponseWait:
        return ResponseWait(self, url, method, status, timeout_ms, max_body_bytes)

    def capture(
        self,
        urls: Sequence[str] | None = None,
        *,
        resource_types: Sequence[str] | None = None,
        sources: Sequence[str] | None = None,
        request_bodies: bool = True,
        response_bodies: bool = True,
        max_request_body_bytes: int | None = None,
        max_response_body_bytes: int | None = None,
        max_total_body_bytes: int | None = None,
        raw_headers: bool = True,
    ) -> Capture:
        """Start a capture, or restart it: the log and the bodies clear."""
        args = without_none({
            "urls": _list_or_none(urls),
            "resourceTypes": _list_or_none(resource_types),
            "sources": _list_or_none(sources),
            "captureRequestBodies": request_bodies,
            "captureResponseBodies": response_bodies,
            "maxRequestBodyBytes": max_request_body_bytes,
            "maxResponseBodyBytes": max_response_body_bytes,
            "maxTotalBodyBytes": max_total_body_bytes,
            "rawHeaders": raw_headers,
        })
        started = field(self._tool("start_network_capture", args), "startedAt", "capture")
        return Capture(self, started)

    def downloads(
        self,
        policy: PolicyKind = "memory",
        *,
        folder: str | None = None,
        filename: str | None = None,
        overwrite: bool | None = None,
        max_download_bytes: int | None = None,
        accept_danger: bool | None = None,
    ) -> Downloads:
        """A Downloads handle with the policy armed. start, list, body, wait_for and cancel drive
        the download subsystem."""
        return Downloads(
            self,
            policy,
            folder=folder,
            filename=filename,
            overwrite=overwrite,
            max_download_bytes=max_download_bytes,
            accept_danger=accept_danger,
        )

    def set_dialog_policy(
        self,
        action: DialogAction = "dismiss",
        prompt_text: str | None = None,
        delay_ms: tuple[int, int] = DIALOG_DELAY_MS,
    ) -> None:
        low, high = delay_ms
        if not 0 <= low <= high:
            raise ValueError(f"delay_ms {delay_ms!r} is not a range (low, high) with 0 <= low")
        args = {"action": action, "promptText": prompt_text, "minDelayMs": low, "maxDelayMs": high}
        self._tool("set_dialog_policy", without_none(args))

    def dialogs(self, since: int | None = None) -> list[Dialog]:
        records = read_after(self, "read_dialogs", "dialogs", since)
        return [Dialog.from_json(record) for record in records]

    def expect_popup(self, timeout_ms: int = WAIT_TIMEOUT_MS) -> PopupWait:
        """value is the tab that the action in the with block opened (tabs spec 2.3)."""
        return PopupWait(self._tab_host(), timeout_ms)

    def captcha_state(self) -> list[dict[str, Any]]:
        """The captchas on the tab now: kind, frameId, host, siteKey, coveredBy (the usable
        solver ids in chain order) and covering (the usable chain entries, each {id, mode})
        (captcha-solvers spec 2.11, puzzle mode spec 2.7). It never clicks."""
        return field(self._tool("captcha_state", {}), "challenges", "captcha_state")

    def solve_captcha(self, timeout_ms: int = SOLVE_CAPTCHA_TIMEOUT_MS) -> dict[str, Any]:
        """Run the solver chain once on the tab, also with automatic solving off. Returns
        outcome, kind, solverId, mode (token or puzzle, None when no solver ran), attempts and
        errorCode. A provider receives the page URL, the site key and captcha images."""
        args = {"timeoutMs": timeout_ms}
        result = self._tool("solve_captcha", args, wait_ms=timeout_ms)
        field(result, "outcome", "solve_captcha")
        return result

    def run_extension_command(self, extension: str, command: str) -> None:
        """Fire a chrome.commands command with this tab, as its shortcut does. The page does not
        get the key chord (extension-automation spec 2.7)."""
        self._tool("run_extension_command", {"extension": extension, "command": command})

    def extension_menu_items(
        self, x: float, y: float, frame: Frame | str | None = None
    ) -> list[dict[str, Any]]:
        """Right-click the viewport point and read the extension items of the context menu:
        extensionId, id, parentId, title, type, checked and enabled. The page gets contextmenu."""
        args = without_none({"x": x, "y": y, "frameId": frame_id_of(frame)})
        result = self._tool("list_extension_menu_items", args)
        return field(result, "items", "list_extension_menu_items")

    def run_extension_menu_item(
        self, x: float, y: float, extension: str, item: str, frame: Frame | str | None = None
    ) -> None:
        """Right-click the viewport point and run one extension item with the context there."""
        args = without_none({
            "x": x, "y": y, "extension": extension, "item": item, "frameId": frame_id_of(frame),
        })
        self._tool("run_extension_menu_item", args)

    def _history(self, tool: str, wait: LoadWait) -> NavigationResult:
        result = self._tool(tool, {"waitUntil": wait})
        return NavigationResult(field(result, "url", tool))

    def _tab_host(self) -> Any:
        """The session that lists the tabs of the profile."""
        return self

    def _locator_scope(self) -> tuple[Any, str | None]:
        return self, None


def _list_or_none(values: Sequence[str] | None) -> list[str] | None:
    return None if values is None else list(values)
