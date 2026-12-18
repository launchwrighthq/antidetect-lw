"""The profile plan of a run (spec 2.3, D2, D3): clones of the source, hidden launches, cleanup."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal, Protocol
from urllib.parse import quote

from antidetect_client_python import AntidetectError, DaemonUnreachable, Session

from leak_test.model import LaunchId

PREFIX = "leak-test-"
LAUNCH_TIMEOUT_S = 180.0
# Hidden launch with no start pages: a start page would load a site the run did not choose.
LAUNCH_BODY = {"display": "hidden", "startPages": False}

Log = Callable[[str], None]


class StartError(Exception):
    """The run cannot start or go on: core down, no proxy, no hidden display (exit code 3)."""


class TransportLike(Protocol):
    def request(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        timeout_s: float | None = None,
    ) -> Any: ...


@dataclass(frozen=True)
class Launch:
    id: LaunchId
    kind: Literal["desktop", "phone"]
    profile_id: str


@dataclass(frozen=True)
class PlanOptions:
    source_id: str
    desktop_device: str | None = None
    phone_device: str | None = None
    phone: bool = True
    keep_profiles: bool = False


class Core:
    """The core HTTP routes of a run, over the antidetect_client_python transport."""

    def __init__(self, transport: TransportLike) -> None:
        self.transport = transport

    def get(self, path: str) -> Any:
        return self.transport.request("GET", path)

    def post(
        self, path: str, body: dict[str, Any] | None = None, timeout_s: float | None = None
    ) -> Any:
        return self.transport.request("POST", path, body, timeout_s=timeout_s)

    def patch(self, path: str, body: dict[str, Any]) -> Any:
        return self.transport.request("PATCH", path, body)

    def delete(self, path: str) -> Any:
        return self.transport.request("DELETE", path)


def profile_path(profile_id: str) -> str:
    return f"/api/profiles/{quote(profile_id, safe='')}"


def check_core(core: Core, base_url: str) -> None:
    try:
        core.get("/api/health")
    except DaemonUnreachable as error:
        raise StartError(f"no core answers at {base_url}: {error.message}") from error


def load_source(core: Core, source_id: str) -> dict[str, Any]:
    try:
        source = core.get(profile_path(source_id))
    except AntidetectError as error:
        if error.status != 404:
            raise
        raise StartError(f"the core has no profile {source_id}") from error
    if not source.get("proxy"):
        raise StartError(f"profile {source_id} has no proxy; the leak test needs one (spec 2.2)")
    return source


def pick_phone_device(devices: list[dict[str, Any]]) -> str:
    """The first Android device of GET /api/devices that the engine can present."""
    for device in devices:
        presentable = device.get("complete") and not device.get("stale")
        if device.get("os") == "Android" and presentable and not device.get("needsVersionBump"):
            return device["id"]
    raise StartError(
        "GET /api/devices lists no complete, current Android device; pass --phone-device"
    )


def require_device(core: Core, device_id: str) -> str:
    try:
        core.get(f"/api/devices/{quote(device_id, safe='')}")
    except AntidetectError as error:
        if error.status != 404:
            raise
        raise StartError(f"the core has no device {device_id}") from error
    return device_id


def delete_leftovers(core: Core, source_id: str) -> list[str]:
    """Delete the clones that an earlier run left (spec 3.5). Returns their names."""
    names = []
    for summary in core.get("/api/profiles"):
        name = summary.get("name") or ""
        if name.startswith(PREFIX) and summary.get("id") != source_id:
            delete_profile(core, summary["id"])
            names.append(name)
    return names


def make_clone(
    core: Core, source_id: str, name: str, device_id: str | None, created: list[str]
) -> str:
    """Clone the source, record the clone in created at once, then rename it and set its device."""
    clone_id = core.post(f"{profile_path(source_id)}/clone")["id"]
    created.append(clone_id)
    patch: dict[str, Any] = {"name": name}
    if device_id is not None:
        # A hardware preset id resolves to a catalog device (core launchDevice.presetConfig). The
        # source overrides belong to the source device, so the new device starts with none.
        patch["options"] = {"hardwarePresetId": device_id, "advancedOverrides": None}
    core.patch(profile_path(clone_id), patch)
    return clone_id


def build_launches(
    core: Core, source: dict[str, Any], options: PlanOptions, created: list[str]
) -> list[Launch]:
    """Clone A (launched twice), clone B and the phone clone P, in the order of spec 2.3."""
    desktop = require_device(core, options.desktop_device) if options.desktop_device else None
    phone = None
    if options.phone and options.phone_device:
        phone = require_device(core, options.phone_device)
    elif options.phone:
        phone = pick_phone_device(core.get("/api/devices"))
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    a = make_clone(core, source["id"], f"{PREFIX}A-{stamp}", desktop, created)
    b = make_clone(core, source["id"], f"{PREFIX}B-{stamp}", desktop, created)
    launches = [Launch("A1", "desktop", a), Launch("A2", "desktop", a), Launch("B", "desktop", b)]
    if phone:
        p = make_clone(core, source["id"], f"{PREFIX}P-{stamp}", phone, created)
        launches.append(Launch("P", "phone", p))
    return launches


def launch_hidden(core: Core, profile_id: str) -> dict[str, Any]:
    try:
        ack = core.post(f"{profile_path(profile_id)}/launch", LAUNCH_BODY, LAUNCH_TIMEOUT_S)
    except AntidetectError as error:
        if error.code == "display_unavailable":
            raise StartError(f"the host has no hidden display: {error.message}") from error
        raise
    display = ack.get("display") if isinstance(ack, dict) else None
    if display != "hidden":
        stop(core, profile_id)
        raise StartError(f"the core launched {profile_id} with display {display!r}, not hidden")
    return ack


def attach_session(core: Core, profile_id: str) -> Session:
    """A Session on a profile that launch_hidden started. Client.open is not used: it launches an
    idle profile visible."""
    session = Session(core.transport, profile_id, False)  # type: ignore[arg-type]
    session._pin_tab()
    session.set_dialog_policy("dismiss")
    return session


def stop(core: Core, profile_id: str) -> None:
    core.post(f"{profile_path(profile_id)}/stop")


def delete_profile(core: Core, profile_id: str) -> None:
    core.delete(f"{profile_path(profile_id)}?permanent=true")


def cleanup(core: Core, created: list[str], keep: bool, log: Log) -> None:
    """Delete every clone. A failed delete is logged with the clone id, and the next run deletes
    that clone by its prefix."""
    if keep:
        log(f"kept the clones {', '.join(created)} (--keep-profiles)")
        return
    for clone_id in dict.fromkeys(created):
        try:
            delete_profile(core, clone_id)
        except AntidetectError as error:
            log(f"the delete of clone {clone_id} failed: {error}; the next run deletes it")


@contextmanager
def clone_set(core: Core, options: PlanOptions, log: Log) -> Iterator[list[Launch]]:
    """Yield the launches of the plan, and delete every clone on exit, also after a failure."""
    source = load_source(core, options.source_id)
    for name in delete_leftovers(core, source["id"]):
        log(f"deleted the leftover clone {name}")
    created: list[str] = []
    try:
        yield build_launches(core, source, options, created)
    finally:
        cleanup(core, created, options.keep_profiles, log)
