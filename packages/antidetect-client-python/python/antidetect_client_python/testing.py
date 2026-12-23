"""Test doubles with the Session and Client signatures, for consumer unit tests (spec 2.7, 2.8).

A 0.1.0 method that returns a value needs answer(method, value), or page() for the selector
helpers. calls records it as (method, kwargs). Every 0.2.0 member runs the shared Session code
over the tools of fake_page, fake_locators, fake_network and fake_captchas, which read the state
that page(), add_element, add_frame, add_response, add_navigation, add_dialog and add_captcha
script. calls records each such tool as (tool, arguments). answer(tool, result) overrides a
tool. An unscripted value raises AssertionError with the name; an Exception given as an answer
is raised; several answers play in order, and the last one repeats. Each tab has its own page,
answers included: FakeSession scripts its pinned tab, the default tab at open, and a FakeTab from
tabs(), new_tab() or open_popup() scripts its own. The extension members run over the state that
extension_automation, add_extension, add_extension_prompt, add_extension_menu_item and
queue_extension_surface script (fake_extensions).
"""

from __future__ import annotations

import os
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, Literal

from . import fake_cookie_files, fake_transfers
from .backups import job_error
from .cookie_files import (
    EXPORT_FORMATS,
    IMPORT_FORMATS,
    IMPORT_MODES,
    check_choice,
    write_private_file,
)
from .errors import AntidetectError, NotLaunched, PassphraseTooShort
from .fake_backups import FakeBackups
from .fake_captchas import covered_ids, scripted_covering
from .fake_cookies import FakeCookieJar
from .fake_extensions import FakeExtensions
from .fake_locators import FakeElement
from .fake_network import FakeExchange, Headers, body_bytes, header_pairs
from .fake_page import MAIN_FRAME, Handler, origin_of
from .fake_proxy_rules import FakeProxyRules
from .fake_tabs import FakeTabPage, FakeTabSet
from .frame import Frame, World
from .page import LoadWait, PageMembers, frame_id_of
from .profile_members import PROFILE_WIDE_TOOLS, ProfileMembers
from .proxy import Proxy, ProxyInput, proxy_argument
from .proxy_rules import TabProxyResult
from .results import NavigationResult
from .tab import move_args
from .transfers import import_fields
from .uploads import FileInput

MIN_PASSPHRASE_LENGTH = 12
TAB_STRIP_TOOLS = {"close_tab", "pin_tab", "unpin_tab", "move_tab"}
TAB_PROXY_TOOLS = {"set_tab_proxy", "clear_tab_proxy"}
# Answers of the profile-wide members and of the tools above live on the session, not on a tab.
PROFILE_ANSWERS = (
    PROFILE_WIDE_TOOLS | TAB_STRIP_TOOLS | TAB_PROXY_TOOLS | {"backup", "list_backups", "export"}
)


class _Scripted:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self._answers: dict[str, list[Any]] = {}

    def answer(self, method: str, value: Any) -> None:
        if not callable(getattr(type(self), method, None)) and not self._is_tool(method):
            raise AssertionError(f"{type(self).__name__} has no method {method}")
        self._answer_book(method).setdefault(method, []).append(value)

    def _answer_book(self, method: str) -> dict[str, list[Any]]:
        return self._answers

    def _is_tool(self, name: str) -> bool:
        return False

    def _record(self, method: str, **kwargs: Any) -> None:
        self.calls.append((method, kwargs))

    def _has_answer(self, method: str) -> bool:
        return bool(self._answer_book(method).get(method))

    def _take(self, method: str) -> Any:
        queue = self._answer_book(method).get(method)
        if not queue:
            raise AssertionError(f"{type(self).__name__}.{method} has no scripted answer")
        value = queue.pop(0) if len(queue) > 1 else queue[0]
        if isinstance(value, BaseException):
            raise value
        return value

    def _void(self, method: str) -> None:
        if self._has_answer(method):
            self._take(method)


class _FakePage(_Scripted, PageMembers):
    """The page members and the page scripting of FakeSession and FakeTab, on one tab's page."""

    @property
    def _page(self) -> FakeTabPage:
        raise NotImplementedError

    def _fake_session(self) -> FakeSession:
        raise NotImplementedError

    def page(
        self,
        text: str | None = None,
        inputs: dict[str, str | None] | None = None,
        *,
        url: str | None = None,
        title: str | None = None,
        html: str | None = None,
    ) -> None:
        """Script inner_text("body"), input_value, count, and the url, title() and content()."""
        page = self._page
        page.text = text
        page.inputs = dict(inputs or {})
        if url is not None:
            page.state.url = url
        page.state.title = title
        page.state.html = html

    def add_element(
        self, selector: str, *, frame: Frame | str | None = None, **fields: Any
    ) -> FakeElement:
        """Script an element for locators; fields are those of FakeElement."""
        element = FakeElement(selector, frame_id_of(frame), **fields)
        self._page.locators.elements.append(element)
        return element

    def add_frame(
        self,
        url: str,
        *,
        name: str = "",
        frame_id: str | None = None,
        parent_id: str = MAIN_FRAME,
        box: dict[str, float] | None = None,
        visible: bool = True,
        is_oopif: bool = True,
        html: str | None = None,
    ) -> str:
        state = self._page.state
        frame_id = frame_id or f"f{len(state.frames) + 2}"
        info: dict[str, Any] = {
            "frameId": frame_id, "parentFrameId": parent_id, "url": url, "name": name,
            "origin": origin_of(url),
            "isOOPIF": is_oopif, "visible": visible, "loadState": "load",
        }
        if box is not None:
            info["box"] = box
        state.frames.append(info)
        if html is not None:
            state.frame_html[frame_id] = html
        state.event("attached", frame_id, url)
        state.event("committed", frame_id, url)
        return frame_id

    def add_response(
        self,
        url: str,
        *,
        status: int = 200,
        body: bytes | str | dict | list = b"",
        headers: Headers | None = None,
        method: str = "GET",
        request_headers: Headers | None = None,
        request_body: bytes | str | dict | list | None = None,
        raw_request_headers: Headers | None = None,
        raw_response_headers: Headers | None = None,
        frame: Frame | str | None = MAIN_FRAME,
        resource_type: str = "fetch",
        net_error: str | None = None,
    ) -> FakeExchange:
        """Script one finished request. A dict or list body is sent as JSON."""
        response_headers = header_pairs(headers)
        if isinstance(body, (dict, list)) and not any(
            name.lower() == "content-type" for name, _ in response_headers
        ):
            response_headers.append(("content-type", "application/json"))
        exchange = FakeExchange(
            url=url, method=method, status=status, body=body_bytes(body) or b"",
            headers=response_headers, request_headers=header_pairs(request_headers),
            request_body=body_bytes(request_body),
            raw_request_headers=_raw(raw_request_headers),
            raw_response_headers=_raw(raw_response_headers),
            frame_id=frame_id_of(frame), resource_type=resource_type, net_error=net_error,
        )
        self._page.network.exchanges.append(exchange)
        return exchange

    def add_captcha(
        self,
        kind: str,
        *,
        host: str = "example.com",
        site_key: str | None = None,
        frame: Frame | str | None = None,
        covered_by: Sequence[str] | None = None,
        covering: Sequence[Mapping[str, str]] | None = None,
    ) -> None:
        """Put a challenge on the page for captcha_state and solve_captcha (fake_captchas).
        covering lists the usable chain entries as {"id", "mode"} dicts. Without it, each
        covered_by id gets its default mode, and covered_by defaults to ("builtin",)."""
        if covered_by is None:
            covered_by = covered_ids(covering) if covering is not None else ("builtin",)
        self._page.captchas.challenges.append({
            "kind": kind, "frameId": frame_id_of(frame), "host": host, "siteKey": site_key,
            "coveredBy": list(covered_by), "covering": scripted_covering(covered_by, covering),
        })

    def add_navigation(self, url: str, status: int | None = 200) -> None:
        """Queue a navigation that the next wait for one commits."""
        self._page.state.queued.append((url, status))

    def add_dialog(
        self,
        message: str,
        type: str = "alert",
        default_prompt: str | None = None,
        frame: Frame | str | None = MAIN_FRAME,
    ) -> None:
        """Record a dialog the page opened, answered by the current dialog policy."""
        state = self._page.state
        record: dict[str, Any] = {"type": type, "message": message, "url": state.url}
        if default_prompt is not None:
            record["defaultPrompt"] = default_prompt
        if frame_id_of(frame) is not None:
            record["frameId"] = frame_id_of(frame)
        state.add_dialog(record)

    def open_popup(self, url: str) -> FakeTab:
        """Open url in a new tab, as a target=_blank link of this page does. The tab becomes the
        active tab of this page's window and the default tab."""
        session = self._fake_session()
        popup = session._tab_set.open_popup(self._page)
        popup.state.commit(url, 200)
        return session._tab_for(session._tab_set.info(popup.tab_id))

    @property
    def dialog_policy(self) -> dict[str, Any]:
        return self._page.state.dialog_policy

    def navigate(self, url: str, wait: LoadWait = "load") -> NavigationResult:
        """The answer is the committed URL, a NavigationResult, or {url, status}. With no
        answer, url commits with status 200."""
        page = self._open_check("navigate", url=url, wait=wait)
        value: Any = NavigationResult(url, 200)
        if self._has_answer("navigate"):
            value = self._take("navigate")
        if isinstance(value, dict):
            result = NavigationResult.from_json(value)
        elif isinstance(value, NavigationResult):
            result = value
        else:
            result = NavigationResult(value)
        page.state.commit(result.url, result.status)
        return result

    def snapshot(self) -> dict:
        return self._call("snapshot")

    def screenshot(
        self,
        ref: str | None = None,
        *,
        clip: dict[str, float] | None = None,
        frame: Frame | str | None = None,
    ) -> bytes:
        return self._call("screenshot", ref=ref, clip=clip, frame=frame_id_of(frame))

    def click(self, ref: str) -> None:
        self._act("click", ref=ref)

    def double_click(self, ref: str) -> None:
        self._act("double_click", ref=ref)

    def hover(self, ref: str) -> None:
        self._act("hover", ref=ref)

    def type(self, ref: str, text: str) -> None:
        self._act("type", ref=ref, text=text)

    def press_key(self, ref: str, key: str) -> None:
        self._act("press_key", ref=ref, key=key)

    def scroll(self, delta_x: float, delta_y: float, ref: str | None = None) -> None:
        self._act("scroll", delta_x=delta_x, delta_y=delta_y, ref=ref)

    def mouse_move(self, x: float, y: float) -> None:
        self._act("mouse_move", x=x, y=y)

    def click_at(self, x: float, y: float, button: str = "left") -> None:
        self._act("click_at", x=x, y=y, button=button)

    def wait_for(
        self,
        *,
        text: str | None = None,
        ref: str | None = None,
        network_idle: bool = False,
        timeout_ms: int = 5000,
    ) -> None:
        self._act("wait_for", text=text, ref=ref, network_idle=network_idle, timeout_ms=timeout_ms)

    def evaluate(
        self,
        script: str,
        arg: Any = None,
        *,
        world: World = "isolated",
        frame: Frame | str | None = None,
    ) -> Any:
        return self._call("evaluate", script=script, arg=arg, world=world, frame=frame_id_of(frame))

    def title(self) -> str:
        page = self._open_check("title")
        if self._has_answer("title") or page.state.title is None:
            return self._take("title")
        return page.state.title

    def input_value(self, selector: str) -> str | None:
        page = self._open_check("input_value", selector=selector)
        if self._has_answer("input_value") or page.inputs is None:
            return self._take("input_value")
        return page.inputs.get(selector)

    def count(self, selector: str) -> int:
        page = self._open_check("count", selector=selector)
        if self._has_answer("count") or page.inputs is None:
            return self._take("count")
        return 1 if selector in page.inputs else 0

    def inner_text(self, selector: str = "body") -> str:
        page = self._open_check("inner_text", selector=selector)
        if self._has_answer("inner_text") or page.text is None or selector != "body":
            return self._take("inner_text")
        return page.text

    def set_input_files(
        self, ref: str, paths: Sequence[FileInput], timeout_ms: int = 5000
    ) -> None:
        self._act("set_input_files", ref=ref, paths=self._upload_paths(paths),
                  timeout_ms=timeout_ms)

    def drop_files(self, ref: str, paths: list[str]) -> None:
        self._act("drop_files", ref=ref, paths=list(paths))

    def read_console(self) -> list[dict]:
        return self._call("read_console")

    def read_network(self) -> list[dict]:
        return self._call("read_network")

    def sleep(self, ms: int) -> None:
        self._record("sleep", ms=ms)

    def _answer_book(self, method: str) -> dict[str, list[Any]]:
        if method in PROFILE_ANSWERS:
            return self._fake_session()._answers
        return self._page.answers

    def _is_tool(self, name: str) -> bool:
        return name in self._fake_session()._profile_handlers or name in self._page.handlers

    def _upload_paths(self, files: Sequence[FileInput]) -> list[str]:
        """A (name, bytes) pair becomes a fake path; uploads maps it to the bytes."""
        if isinstance(files, (str, os.PathLike, tuple)):
            raise TypeError("files is a list of paths or (name, bytes) pairs, not one file")
        uploads = self._fake_session().uploads
        paths: list[str] = []
        for file in files:
            if isinstance(file, tuple):
                name, data = file
                path = f"/fake-uploads/{len(uploads) + 1}/{name}"
                uploads[path] = data
                paths.append(path)
            else:
                paths.append(os.fspath(file))
        return paths

    def _tool(self, name: str, args: dict[str, Any], wait_ms: int | None = None) -> Any:
        self.calls.append((name, dict(args)))
        self._check_open()
        handler = self._fake_session()._profile_handlers.get(name)
        if handler is None:
            # The tab chose the page, so a page tool keeps no tab in its state.
            handler = self._page.handlers.get(name)
            args = {key: value for key, value in args.items() if key != "tab"}
        if self._has_answer(name) or handler is None:
            return self._take(name)
        result = handler(args)
        return self._take(name) if result is None else result

    def _open_check(self, method: str, **kwargs: Any) -> FakeTabPage:
        self._record(method, **kwargs)
        return self._open_page()

    def _open_page(self) -> FakeTabPage:
        """The page of an open session and an open tab. A closed tab raises NoSuchTab."""
        self._check_open()
        return self._page

    def _check_open(self) -> None:
        session = self._fake_session()
        if session.closed:
            raise NotLaunched("not_launched", f"the session of {session.profile_id} is closed",
                              None)

    def _call(self, method: str, **kwargs: Any) -> Any:
        self._open_check(method, **kwargs)
        return self._take(method)

    def _act(self, method: str, **kwargs: Any) -> None:
        self._open_check(method, **kwargs)
        self._void(method)


class FakeSession(_FakePage, ProfileMembers):
    """Scripts and drives its pinned tab, the default tab at open, as Session does (tabs spec D4).
    calls holds the calls of every FakeTab of the session too, each with its tab."""

    def __init__(self, profile_id: str = "fake-profile", ephemeral: bool = False) -> None:
        super().__init__()
        self.profile_id = profile_id
        self.ephemeral = ephemeral
        self.closed = False
        # Where the fake window is: visible at open, then what show and hide set.
        self.display = "visible"
        self.uploads: dict[str, bytes] = {}
        self._cookie_jar = FakeCookieJar()
        self._tab_set = FakeTabSet()
        self._tab_id = self._tab_set.default().tab_id
        self._extensions = FakeExtensions(self._tab_set)
        self._proxy_rules = FakeProxyRules(self._tab_set)
        self._backups = FakeBackups()
        self._profile_handlers: dict[str, Handler] = {
            **self._cookie_jar.tools(),
            **self._extensions.tools(),
            **self._proxy_rules.tools(),
            "list_tabs": self._list_tabs,
            "new_tab": self._new_tab,
            "close_tab": self._close_tab,
            "pin_tab": lambda args: self._pin_tab(args, True),
            "unpin_tab": lambda args: self._pin_tab(args, False),
            "move_tab": self._move_tab,
        }

    @property
    def cookies(self) -> list[dict[str, Any]]:
        return self._cookie_jar.cookies

    @property
    def tab_id(self) -> str:
        """The id of the pinned tab. A call after that tab closes raises NoSuchTab."""
        return self._tab_id

    @property
    def extension_automation(self) -> bool:
        """The extension switch of the profile. It starts off, as on a new profile."""
        return self._extensions.automation

    @extension_automation.setter
    def extension_automation(self, enabled: bool) -> None:
        self._extensions.automation = enabled

    def add_extension(
        self,
        extension_id: str,
        name: str = "Fake extension",
        *,
        action: Literal["popup", "click"] | None = "popup",
        side_panel: bool = False,
        worker: bool = True,
        options_page: bool = False,
        commands: Sequence[dict[str, str]] = (),
        site_access: str | None = "on_all_sites",
        permissions: Sequence[str] = (),
        loaded: bool = True,
    ) -> dict[str, Any]:
        """Script an extension and return its extensions() entry. loaded=False puts it in the
        library only, for install_extension or set_extension_enabled."""
        entry: dict[str, Any] = {
            "id": extension_id, "name": name, "version": "1.0.0", "manifestVersion": 3,
            "action": None if action is None else {"title": name, "popup": action == "popup"},
            "sidePanel": side_panel, "worker": worker, "optionsPage": options_page,
            "commands": [dict(command) for command in commands], "siteAccess": site_access,
            "loaded": loaded, "inLaunchSet": loaded, "source": "profile" if loaded else None,
        }
        self._extensions.entries[extension_id] = entry
        self._extensions.permissions[extension_id] = list(permissions)
        return entry

    def add_extension_prompt(
        self, extension_id: str, permissions: Sequence[str] = (), origins: Sequence[str] = ()
    ) -> str:
        """Open a permission prompt of the extension and return its id."""
        prompts = self._extensions.prompts
        prompt_id = f"prompt-{len(prompts) + 1}"
        prompts.append({
            "id": prompt_id, "extensionId": extension_id, "kind": "permissions",
            "permissions": list(permissions), "origins": list(origins),
            "since": "2026-12-14T00:00:00.000Z",
        })
        return prompt_id

    def add_extension_menu_item(
        self,
        extension_id: str,
        item_id: str,
        title: str,
        *,
        type: str = "normal",
        parent_id: str | None = None,
        checked: bool = False,
        enabled: bool = True,
    ) -> None:
        """Add an extension item to the context menu at every point."""
        self._extensions.menu_items.append({
            "extensionId": extension_id, "id": item_id, "parentId": parent_id, "title": title,
            "type": type, "checked": checked, "enabled": enabled,
        })

    def queue_extension_surface(self, extension_id: str, kind: str, url: str) -> None:
        """Queue a surface that the next matching wait_for_extension_surface opens."""
        self._extensions.queued.append((extension_id, kind, url))

    def __enter__(self) -> FakeSession:
        return self

    def __exit__(self, *exc_info: object) -> None:
        self.close()

    def get_cookies(self, urls: list[str] | None = None) -> list[dict]:
        """The answer, or else the cookies that add_cookies wrote."""
        self._record("get_cookies", urls=urls)
        self._check_open()
        if self._has_answer("get_cookies"):
            return self._take("get_cookies")
        return self._cookie_jar.matching_cookies(urls)

    def backup(self, wait: bool = True, timeout: float = 600.0) -> dict:
        """The answer, or else a done job and a manual backup, live while the session is open.
        With wait, a failed job raises the error of its code, as Session.backup does."""
        self._record("backup", wait=wait, timeout=timeout)
        if self._has_answer("backup"):
            job = self._take("backup")
        else:
            job = self._backups.back_up(self.profile_id, not self.closed)
        if wait and job.get("state") == "failed":
            raise job_error(job)
        return job

    def list_backups(self) -> list[dict]:
        """The answer, or else the backups of backup(), newest first."""
        self._record("list_backups")
        if self._has_answer("list_backups"):
            return self._take("list_backups")
        return [dict(entry) for entry in self._backups.entries]

    def export(
        self,
        passphrase: str,
        include_secrets: bool = True,
        wait: bool = True,
        timeout: float = 600.0,
        download_to: str | os.PathLike[str] | None = None,
    ) -> dict:
        """The answer, or else a done export job. download_to gets a fake export file that
        FakeClient.import_profile reads. With wait, a failed job raises the error of its code."""
        self._record("export", passphrase=passphrase, include_secrets=include_secrets, wait=wait,
                     timeout=timeout, download_to=download_to)
        if download_to is not None and not wait:
            raise ValueError("download_to needs wait=True: the file exists once the job is done")
        if len(passphrase) < MIN_PASSPHRASE_LENGTH:
            raise PassphraseTooShort(
                "passphrase_too_short", f"the passphrase needs {MIN_PASSPHRASE_LENGTH} characters",
                422,
            )
        if self._has_answer("export"):
            job = self._take("export")
        else:
            job = self._backups.export(self.profile_id)
        if wait and job.get("state") == "failed":
            raise job_error(job)
        if download_to is not None:
            write_private_file(download_to, fake_transfers.export_bytes(self.profile_id))
        return job

    def show(self) -> dict:
        """The answer, or else a live move to the desktop, which sets display."""
        moved = {"id": self.profile_id, "display": "visible", "restarted": False}
        return self._move("show", moved)

    def hide(self) -> dict:
        """The answer, or else a move off the desktop, which sets display."""
        return self._move("hide", {"id": self.profile_id, "display": "hidden"})

    def close(self) -> None:
        self._record("close")
        self.closed = True

    def _move(self, action: str, moved: dict[str, Any]) -> dict[str, Any]:
        self._record(action)
        self._check_open()
        result = self._take(action) if self._has_answer(action) else moved
        self.display = result["display"]
        return result

    @property
    def _page(self) -> FakeTabPage:
        return self._tab_set.page(self.tab_id)

    def _fake_session(self) -> FakeSession:
        return self

    def _tab_for(self, info: dict[str, Any]) -> FakeTab:
        return FakeTab(self, info)

    def _list_tabs(self, args: dict[str, Any]) -> dict[str, Any]:
        infos = self._tab_set.infos()
        if not self._extensions.automation:
            infos = [info for info in infos if info["kind"] == "tab"]
        return {"tabs": infos}

    def _new_tab(self, args: dict[str, Any]) -> dict[str, Any]:
        rule = self._proxy_rules.new_tab_rule(args["proxy"]) if "proxy" in args else None
        page = self._tab_set.open(args.get("window", True))
        page.proxy_rule = rule
        return {"tab": self._tab_set.info(page.tab_id)}

    def _close_tab(self, args: dict[str, Any]) -> dict[str, Any]:
        self._tab_set.close(args["tab"])
        return {"ok": True}

    def _pin_tab(self, args: dict[str, Any], pinned: bool) -> dict[str, Any]:
        self._tab_set.set_pinned(args["tab"], pinned)
        return {"tab": self._tab_set.info(args["tab"])}

    def _move_tab(self, args: dict[str, Any]) -> dict[str, Any]:
        self._tab_set.move(args["tab"], args.get("index"), args.get("window"))
        return {"tab": self._tab_set.info(args["tab"])}


class FakeTab(_FakePage):
    """A tab of a FakeSession, scripted on its own page. Each call records its tab."""

    def __init__(self, session: FakeSession, info: dict[str, Any]) -> None:
        self.id: str = info["id"]
        self.window_id: str = info["windowId"]
        self.active: bool = bool(info["active"])
        self.default: bool = bool(info["default"])
        self.kind: str = info.get("kind", "tab")
        self.extension_id: str | None = info.get("extensionId")
        self.pinned: bool = bool(info.get("pinned", False))
        self.index: int | None = info.get("index")
        self.proxy: str | None = info.get("proxy")
        self.profile_id = session.profile_id
        self.calls = session.calls
        self._answers = session._answers
        self._session = session

    def close(self) -> None:
        """Close the tab. The only open tab raises AntidetectError with code last_tab."""
        self._session._tool("close_tab", {"tab": self.id})

    def pin(self) -> FakeTab:
        """Pin the tab in the fake tab strip, as the engine does, and return its new state."""
        return self._changed(self._session._tool("pin_tab", {"tab": self.id}))

    def unpin(self) -> FakeTab:
        return self._changed(self._session._tool("unpin_tab", {"tab": self.id}))

    def move(self, index: int | None = None, window: str | None = None) -> FakeTab:
        """Move the tab in the fake windows, as the engine does. Neither index nor window raises
        ValueError before any call."""
        return self._changed(self._session._tool("move_tab", move_args(self.id, index, window)))

    def set_proxy(self, proxy: ProxyInput) -> TabProxyResult:
        """Give the tab a rule of the fake and reload it. Every proxy that parses answers. Script
        a refusal with answer("set_tab_proxy", ProxyUnreachable(...)) on the session."""
        args = {"tab": self.id, "proxy": proxy_argument(proxy)}
        result = self._session._tool("set_tab_proxy", args)
        return {**result, "tab": self._changed(result)}

    def clear_proxy(self) -> FakeTab:
        return self._changed(self._session._tool("clear_tab_proxy", {"tab": self.id}))

    def __repr__(self) -> str:
        return f"FakeTab({self.id} window={self.window_id} active={self.active})"

    def _changed(self, result: Any) -> FakeTab:
        return FakeTab(self._session, result["tab"])

    @property
    def _page(self) -> FakeTabPage:
        return self._session._tab_set.page(self.id)

    def _fake_session(self) -> FakeSession:
        return self._session

    def _tab_host(self) -> FakeSession:
        return self._session

    def _record(self, method: str, **kwargs: Any) -> None:
        super()._record(method, **kwargs, tab=self.id)

    def _tool(self, name: str, args: dict[str, Any], wait_ms: int | None = None) -> Any:
        return super()._tool(name, {**args, "tab": self.id}, wait_ms)


class FakeClient(_Scripted):
    """Hands out the given FakeSessions in order, then fresh ones. A profile runs while a session
    handed out for it is open. pending_cookies holds the import of a stopped profile, which the
    next open() of that profile writes into its session jar."""

    def __init__(self, *sessions: FakeSession) -> None:
        super().__init__()
        self.sessions: list[FakeSession] = []
        self.created: list[dict[str, Any]] = []
        self.pending_cookies: dict[str, dict[str, Any]] = {}
        self._queued = list(sessions)
        self._profile_proxies: dict[str, Proxy] = {}
        self._ephemeral_count = 0

    def __enter__(self) -> FakeClient:
        return self

    def __exit__(self, *exc_info: object) -> None:
        self.close()

    def health(self) -> dict:
        self._record("health")
        return self._take("health")

    def open(self, profile_id: str) -> FakeSession:
        self._record("open", profile_id=profile_id)
        self._void("open")
        return self._hand_out(profile_id, ephemeral=False)

    def open_ephemeral(
        self, *, device_id: str, proxy: Proxy | None = None, name: str | None = None
    ) -> FakeSession:
        self._record("open_ephemeral", device_id=device_id, proxy=proxy, name=name)
        self._void("open_ephemeral")
        self._ephemeral_count += 1
        profile_id = f"ephemeral-{self._ephemeral_count}"
        self._keep_proxy(profile_id, proxy)
        return self._hand_out(profile_id, ephemeral=True)

    def create_profile(
        self, device_id: str, proxy: Proxy | None = None, name: str | None = None
    ) -> str:
        """The answer, or else profile-<n>. profiles() then lists it."""
        self._record("create_profile", device_id=device_id, proxy=proxy, name=name)
        if self._has_answer("create_profile"):
            profile_id = self._take("create_profile")
        else:
            profile_id = f"profile-{len(self.created) + 1}"
        self._keep_proxy(profile_id, proxy)
        self.created.append({"id": profile_id, "name": name, "deviceProfileId": device_id,
                             "ephemeral": False, "tileStatus": "idle"})
        return profile_id

    def delete_profile(self, profile_id: str) -> None:
        """Gone at once, as the daemon deletes with permanent=true: the fake has no trash."""
        self._record("delete_profile", profile_id=profile_id)
        self._void("delete_profile")
        self.created = [summary for summary in self.created if summary["id"] != profile_id]

    def profiles(self) -> list[dict]:
        self._record("profiles")
        if self._has_answer("profiles"):
            return self._take("profiles")
        return [dict(summary) for summary in self.created]

    def devices(self) -> list[dict]:
        """The answer, or else no device: the fake has no catalog."""
        self._record("devices")
        if self._has_answer("devices"):
            return self._take("devices")
        return []

    def import_cookies(
        self,
        profile_id: str,
        path: str | os.PathLike[str],
        format: str = "auto",
        mode: str = "merge",
        dry_run: bool = False,
    ) -> dict:
        """The answer, or else the report of the file: state preview for dry_run, written into
        the open session's jar, or pending for a stopped profile."""
        self._record("import_cookies", profile_id=profile_id, path=path, format=format,
                     mode=mode, dry_run=dry_run)
        check_choice("format", format, IMPORT_FORMATS)
        check_choice("mode", mode, IMPORT_MODES)
        if self._has_answer("import_cookies"):
            return self._take("import_cookies")
        file_format, entries = fake_cookie_files.parse_cookie_file(Path(path).read_bytes(), format)
        cookies = [entry["cookie"] for entry in entries if "cookie" in entry]
        session = self._running(profile_id)
        if dry_run or session is None:
            state = "preview" if dry_run else "pending"
            if not dry_run:
                self.pending_cookies[profile_id] = {"mode": mode, "cookies": cookies}
            return fake_cookie_files.report(state, file_format, mode, _statuses(entries, "ready"))
        _write_cookies(session, mode, cookies)
        return fake_cookie_files.report("written", file_format, mode, _statuses(entries, "written"))

    def export_cookies(
        self,
        profile_id: str,
        path: str | os.PathLike[str],
        format: str = "json",
        domains: list[str] | None = None,
    ) -> dict:
        """The answer, or else the open session's jar written to path with mode 0600. A stopped
        profile raises NotLaunched."""
        self._record("export_cookies", profile_id=profile_id, path=path, format=format,
                     domains=domains)
        check_choice("format", format, EXPORT_FORMATS)
        if self._has_answer("export_cookies"):
            return self._take("export_cookies")
        session = self._running(profile_id)
        if session is None:
            raise NotLaunched("not_launched", "start the profile to export its cookies", 409)
        return fake_cookie_files.export_file(session.cookies, str(path), format, domains)

    def backup_job(self, job_id: str) -> dict:
        """The answer, or else the job of a backup() or an export() of a handed-out session."""
        self._record("backup_job", job_id=job_id)
        if self._has_answer("backup_job"):
            return self._take("backup_job")
        for session in self.sessions:
            if job_id in session._backups.jobs:
                return dict(session._backups.jobs[job_id])
        raise AntidetectError("not_found", f"no transfer job {job_id}", 404)

    def import_profile(
        self,
        path: str | os.PathLike[str],
        passphrase: str | None = None,
        recovery_key: str | None = None,
        on_clash: str | None = None,
        preview: bool = False,
    ) -> dict:
        """The answer, or else the import of a file of FakeSession.export: profiles() then lists
        the profile, under a new id for on_clash="copy". Another file raises NotAProfileFile, and
        a taken id without on_clash raises ProfileExists."""
        self._record("import_profile", path=path, passphrase=passphrase,
                     recovery_key=recovery_key, on_clash=on_clash, preview=preview)
        import_fields(passphrase, recovery_key, on_clash, preview)
        if self._has_answer("import_profile"):
            return self._take("import_profile")
        profile_id = fake_transfers.archived_profile_id(Path(path).read_bytes())
        known = {summary["id"] for summary in self.created}
        taken = profile_id in known or any(s.profile_id == profile_id for s in self.sessions)
        report = fake_transfers.import_answer(
            profile_id, "passphrase" if passphrase is not None else "backup", taken, on_clash,
            preview, f"{profile_id}-copy-{len(self.created) + 1}",
        )
        restored = report.get("restoredId")
        if restored is not None and restored not in known:
            self.created.append({"id": restored, "name": restored, "deviceProfileId": None,
                                 "ephemeral": False, "tileStatus": "idle"})
        return report

    def close(self) -> None:
        self._record("close")

    def _running(self, profile_id: str) -> FakeSession | None:
        open_sessions = [s for s in self.sessions if s.profile_id == profile_id and not s.closed]
        return open_sessions[-1] if open_sessions else None

    def _keep_proxy(self, profile_id: str, proxy: Proxy | None) -> None:
        if proxy is not None:
            self._profile_proxies[profile_id] = proxy

    def _hand_out(self, profile_id: str, ephemeral: bool) -> FakeSession:
        session = self._queued.pop(0) if self._queued else FakeSession()
        session.profile_id = profile_id
        session.ephemeral = ephemeral
        self.sessions.append(session)
        proxy = self._profile_proxies.get(profile_id)
        if proxy is not None:
            label = f"{proxy.type} {proxy.host}:{proxy.port}"
            session._proxy_rules.profile = {"label": label, "exitIp": None, "exitCountry": None}
        pending = self.pending_cookies.pop(profile_id, None)
        if pending is not None:
            _write_cookies(session, pending["mode"], pending["cookies"])
        return session


def _statuses(entries: list[dict[str, Any]], status: str) -> list[dict[str, Any]]:
    return [{**entry, "status": status} if "cookie" in entry else {**entry, "status": "skipped"}
            for entry in entries]


def _write_cookies(session: FakeSession, mode: str, cookies: list[dict[str, Any]]) -> None:
    if mode == "replace":
        session._cookie_jar.cookies.clear()
    for cookie in cookies:
        session._cookie_jar._set(cookie)


def _raw(headers: Headers | None) -> list[tuple[str, str]] | None:
    return None if headers is None else header_pairs(headers)
