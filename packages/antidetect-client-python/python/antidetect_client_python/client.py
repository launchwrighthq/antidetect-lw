"""The entry point: manages profiles and opens one as a Session (python-client 2.6, 2.7)."""

from __future__ import annotations

import os
import secrets
from typing import Any
from urllib.parse import quote

from . import backups, cookie_files, transfers
from .errors import AntidetectError
from .proxy import Proxy
from .session import Session
from .transport import Transport

RUNNING_STATES = ("running", "paused")


class Client:
    def __init__(self, base_url: str = "http://127.0.0.1:4765", timeout_s: float = 60.0) -> None:
        self._transport = Transport(base_url, timeout_s)

    def __enter__(self) -> Client:
        return self

    def __exit__(self, *exc_info: object) -> None:
        self.close()

    def health(self) -> dict:
        return self._transport.request("GET", "/api/health")

    def open(self, profile_id: str) -> Session:
        """Return a Session on the profile, and launch it first when it is idle."""
        summary = self._summary(profile_id)
        if summary.get("tileStatus") not in RUNNING_STATES:
            self._transport.request("POST", f"{_profile_path(profile_id)}/launch")
        session = Session(self._transport, profile_id, bool(summary.get("ephemeral", False)))
        return _with_client_defaults(session)

    def open_ephemeral(
        self, *, device_id: str, proxy: Proxy | None = None, name: str | None = None
    ) -> Session:
        """Create an ephemeral profile and launch it. A failed launch deletes the profile."""
        profile_id = self._create(device_id, proxy, name, ephemeral=True)
        try:
            self._transport.request("POST", f"{_profile_path(profile_id)}/launch")
        except AntidetectError as launch_error:
            try:
                self._transport.request("DELETE", _profile_path(profile_id))
            except AntidetectError as delete_error:
                launch_error.add_note(f"the delete of profile {profile_id} failed: {delete_error}")
            raise
        return _with_client_defaults(Session(self._transport, profile_id, True))

    def create_profile(
        self, device_id: str, proxy: Proxy | None = None, name: str | None = None
    ) -> str:
        """Create a saved profile on a catalog device and return its id. It persists until
        delete_profile. The name defaults to client-<8 hex digits>."""
        return self._create(device_id, proxy, name or f"client-{secrets.token_hex(4)}", False)

    def delete_profile(self, profile_id: str) -> None:
        """Delete the profile and its data at once, past the trash (profile-organisation D8).
        The daemon stops it first when it runs."""
        self._transport.request("DELETE", f"{_profile_path(profile_id)}?permanent=true")

    def profiles(self) -> list[dict]:
        """The profile summaries of GET /api/profiles."""
        profiles = self._transport.request("GET", "/api/profiles")
        if not isinstance(profiles, list):
            raise AntidetectError("bad_response", f"the profile list is {profiles!r:.200}")
        return profiles

    def devices(self) -> list[dict]:
        """The device summaries of GET /api/devices. formFactor is desktop or mobile. The id of
        a row is the device_id of open_ephemeral and create_profile."""
        devices = self._transport.request("GET", "/api/devices")
        if not isinstance(devices, list):
            raise AntidetectError("bad_response", f"the device list is {devices!r:.200}")
        return devices

    def import_cookies(
        self,
        profile_id: str,
        path: str | os.PathLike[str],
        format: str = "auto",
        mode: str = "merge",
        dry_run: bool = False,
    ) -> dict:
        """Send a JSON or Netscape cookie file to the profile and return the report. A running
        profile gets the cookies at once (state written); a stopped one at its next start
        (state pending). dry_run checks the file and writes nothing (state preview)."""
        return cookie_files.import_cookies(
            self._transport, _profile_path(profile_id), path, format, mode, dry_run
        )

    def export_cookies(
        self,
        profile_id: str,
        path: str | os.PathLike[str],
        format: str = "json",
        domains: list[str] | None = None,
    ) -> dict:
        """Write the running profile's cookies to path, mode 0600 on Linux and macOS, and return
        {"path", "count", "leftOut"}. A stopped profile raises NotLaunched. The file signs in as
        the profile."""
        return cookie_files.export_cookies(
            self._transport, _profile_path(profile_id), path, format, domains
        )

    def backup_job(self, job_id: str) -> dict:
        """The job of a backup or an export, from Session.backup(wait=False) or
        Session.export(wait=False): state running, done or failed."""
        return backups.read_job(self._transport, job_id)

    def import_profile(
        self,
        path: str | os.PathLike[str],
        passphrase: str | None = None,
        recovery_key: str | None = None,
        on_clash: str | None = None,
        preview: bool = False,
    ) -> dict:
        """Send a local .adprofile or .adbackup file to the core and import the profile. Pass the
        export passphrase, or the recovery key for a backup of another install. preview returns
        the preview and writes nothing. on_clash is "replace" or "copy", needed when a profile
        with the archived id exists. Returns the report with restoredId."""
        return transfers.import_profile(
            self._transport, path, passphrase, recovery_key, on_clash, preview
        )

    def close(self) -> None:
        self._transport.close()

    def _create(
        self, device_id: str, proxy: Proxy | None, name: str | None, ephemeral: bool
    ) -> str:
        body: dict[str, Any] = {"deviceProfileId": device_id}
        if ephemeral:
            body["ephemeral"] = True
        if name is not None:
            body["name"] = name
        if proxy is not None:
            body["proxy"] = proxy.to_json()
        created = self._transport.request("POST", "/api/profiles", body)
        if not isinstance(created, dict) or not isinstance(created.get("id"), str):
            raise AntidetectError("bad_response", f"profile create returned {created!r:.200}")
        return created["id"]

    def _summary(self, profile_id: str) -> dict:
        for summary in self.profiles():
            if isinstance(summary, dict) and summary.get("id") == profile_id:
                return summary
        raise AntidetectError("not_found", f"no profile {profile_id}", 404)


def _with_client_defaults(session: Session) -> Session:
    """Pin the default tab (tabs spec D4) and dismiss dialogs (spec 2.7). A failure closes an
    ephemeral session, which deletes it; a saved profile stays as it is."""
    try:
        session._pin_tab()
        session.set_dialog_policy("dismiss")
    except AntidetectError as policy_error:
        if not session.ephemeral:
            raise
        try:
            session.close()
        except AntidetectError as close_error:
            policy_error.add_note(f"the close of {session.profile_id} failed: {close_error}")
        raise
    return session


def _profile_path(profile_id: str) -> str:
    return f"/api/profiles/{quote(profile_id, safe='')}"
