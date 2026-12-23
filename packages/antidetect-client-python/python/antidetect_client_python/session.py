"""One launched profile, driven through POST /api/profiles/:id/tools/:name (spec 2.3, 2.6).

The session pins the tab that is the default at open, and each tab-scoped call carries its id
(tabs spec D4). The engine default moves to a new window or a popup; the pinned tab does not.
"""

from __future__ import annotations

import os
from collections.abc import Sequence
from typing import Any
from urllib.parse import quote

from . import backups, transfers
from .driver import field
from .errors import AntidetectError, NotLaunched
from .page_api import PageApi
from .profile_members import PROFILE_WIDE_TOOLS, ProfileMembers
from .tab import Tab
from .transport import Transport
from .uploads import FileInput, UploadFolder

# A tool that waits in the daemon gets this much more HTTP time than its own wait.
WAIT_MARGIN_S = 10.0


class Session(PageApi, ProfileMembers):
    def __init__(self, transport: Transport, profile_id: str, ephemeral: bool) -> None:
        self.profile_id = profile_id
        self.ephemeral = ephemeral
        self._transport = transport
        self._uploads = UploadFolder()
        self._closed = False
        self._tab_id: str | None = None

    @property
    def tab_id(self) -> str:
        """The id of the pinned tab. A call after that tab closes raises NoSuchTab."""
        if self._tab_id is None:
            raise NotLaunched("not_launched", f"the session of {self.profile_id} has no tab", None)
        return self._tab_id

    def _pin_tab(self) -> None:
        """Pin the tab that list_tabs marks default."""
        infos = field(self._tool("list_tabs", {}), "tabs", "list_tabs")
        found = [info["id"] for info in infos if isinstance(info, dict) and info.get("default")]
        if not found:
            raise AntidetectError(
                "no_default_tab", f"list_tabs of {self.profile_id} marks no tab default", None
            )
        self._tab_id = found[0]

    def __enter__(self) -> Session:
        return self

    def __exit__(self, *exc_info: object) -> None:
        self.close()

    def get_cookies(self, urls: list[str] | None = None) -> list[dict]:
        args = {} if urls is None else {"urls": list(urls)}
        return field(self._tool("get_cookies", args), "cookies", "get_cookies")

    def backup(self, wait: bool = True, timeout: float = 600.0) -> dict:
        """Back up the profile into the backup folder of the core and return the job. A running
        profile backs up live and keeps running. wait polls the job once a second until it ends,
        up to timeout seconds. A failed job raises the error of its code, such as LiveCopyTorn."""
        return backups.back_up(self._transport, self.profile_id, wait, timeout)

    def list_backups(self) -> list[dict]:
        """The backups of the profile, newest first: id, kind, live, size and createdAt each."""
        return backups.list_backups(self._transport, self.profile_id)

    def export(
        self,
        passphrase: str,
        include_secrets: bool = True,
        wait: bool = True,
        timeout: float = 600.0,
        download_to: str | os.PathLike[str] | None = None,
    ) -> dict:
        """Export the profile to one encrypted .adprofile file and return the job. The file goes
        to the export folder of the core machine. passphrase has 12 characters or more, and the
        import needs it. include_secrets adds the proxy password and the secrets the proxy reads.
        wait polls the job once a second until it ends, up to timeout seconds. A failed job
        raises the error of its code. download_to then fetches the file to that local path."""
        return transfers.export(
            self._transport, self.profile_id, passphrase, include_secrets, wait, timeout,
            download_to,
        )

    def show(self) -> dict:
        """Move the running profile to the desktop and return {"id", "display", "restarted"}.
        restarted is True when the engine has no live move, so the daemon restarted the browser.
        The session then pins the new default tab and dismisses dialogs again, as at open."""
        result = self._move("show")
        restarted = field(result, "restarted", "show")
        if restarted:
            self._pin_tab()
            self.set_dialog_policy("dismiss")
        display = field(result, "display", "show")
        return {"id": self.profile_id, "display": display, "restarted": restarted}

    def hide(self) -> dict:
        """Move the running profile off the desktop and return {"id", "display"}. The page keeps
        running, and each member works on it. A hidden profile stays hidden."""
        return {"id": self.profile_id, "display": field(self._move("hide"), "display", "hide")}

    def close(self) -> None:
        """Stop the profile. The daemon deletes an ephemeral one. A second close does nothing.

        A profile the daemon no longer holds, such as an ephemeral one whose engine exited, counts
        as stopped. Any other failure goes up, and the session stays open for a retry.
        """
        if self._closed:
            return
        try:
            self._transport.request("POST", self._route("stop"))
        except AntidetectError as error:
            if error.status != 404:
                raise
        self._closed = True
        self._uploads.close()

    def _upload_paths(self, files: Sequence[FileInput]) -> list[str]:
        return self._uploads.paths(files)

    def _tab_for(self, info: dict[str, Any]) -> Tab:
        return Tab(self, info)

    def _tool(self, name: str, args: dict[str, Any], wait_ms: int | None = None) -> Any:
        if name not in PROFILE_WIDE_TOOLS:
            args = {**args, "tab": self.tab_id}
        return self._send(name, args, wait_ms)

    def _route(self, action: str) -> str:
        return f"/api/profiles/{quote(self.profile_id, safe='')}/{action}"

    def _check_open(self) -> None:
        if self._closed:
            raise NotLaunched("not_launched", f"the session of {self.profile_id} is closed", None)

    def _move(self, action: str) -> Any:
        """POST show or hide. The show route launches an idle profile, so a closed session sends
        no request."""
        self._check_open()
        return self._transport.request("POST", self._route(action))

    def _send(self, name: str, args: dict[str, Any], wait_ms: int | None = None) -> Any:
        """Run the tool with args as they are, so a profile-wide tool or a Tab sets the tab."""
        self._check_open()
        timeout_s = None
        if wait_ms is not None:
            timeout_s = max(self._transport.timeout_s, wait_ms / 1000 + WAIT_MARGIN_S)
        path = self._route(f"tools/{name}")
        return self._transport.request("POST", path, args, timeout_s=timeout_s)

