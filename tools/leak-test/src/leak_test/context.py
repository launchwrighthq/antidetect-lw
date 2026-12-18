"""The run context that each judge reads (spec 2.3): config, proxy exit, host, extensions."""

from __future__ import annotations

import base64
import binascii
import gzip
import ipaddress
import json
import re
import subprocess
import zlib
from dataclasses import replace
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx
from antidetect_client_python import AntidetectError

from leak_test.model import Context, Exit, Host
from leak_test.plan import Core, Launch, Log, StartError, profile_path

PUBLIC_IPV4_URL = "https://api.ipify.org"
PUBLIC_IPV6_URL = "https://api6.ipify.org"
PROXY_CHECK_TIMEOUT_S = 90.0
DEFAULT_ENGINE_MAJOR = 141
PROC_ROOT = Path("/proc")
# app/engine-host/src/engineCommand.ts DEVICE_CONFIG_FLAG and COMPACT_CONFIG_PREFIX.
DEVICE_CONFIG_ARG = "--antidetect-device-config="
COMPACT_CONFIG_PREFIX = "z:"


class EngineConfigError(Exception):
    """The device config that the core passed to the engine of a launch cannot be read."""


def clone_config(core: Core, profile_id: str) -> tuple[dict[str, Any], str, int]:
    """The device config of the clone, its device id and the engine major it launches at."""
    detail = core.get(profile_path(profile_id))
    device_id = (detail.get("options") or {}).get("hardwarePresetId") or detail["deviceProfileId"]
    major = (detail.get("engine") or {}).get("major") or DEFAULT_ENGINE_MAJOR
    return device_config(core, device_id), device_id, int(major)


def device_config(core: Core, device_id: str) -> dict[str, Any]:
    try:
        return core.get(f"/api/devices/{quote(device_id, safe='')}")["config"]
    except AntidetectError as error:
        if error.status != 404:
            raise
    for preset in core.get("/api/presets"):
        if preset.get("id") == device_id:
            return preset["deviceConfig"]
    raise StartError(f"device {device_id} is neither a catalog device nor a hardware preset")


def host_shortfalls(core: Core, device_id: str) -> list[str]:
    """The claims of the device that this host cannot back (core deviceFit, hardware-leaks spec
    D9). The core lists none for a hardware preset."""
    try:
        detail = core.get(f"/api/devices/{quote(device_id, safe='')}")
    except AntidetectError as error:
        if error.status != 404:
            raise
        return []
    return list(detail.get("shortfalls") or [])


def proxy_exit(core: Core, profile_id: str) -> Exit:
    try:
        result = core.post(f"{profile_path(profile_id)}/proxy/check", None, PROXY_CHECK_TIMEOUT_S)
    except AntidetectError as error:
        raise StartError(f"the proxy check of {profile_id} failed: {error}") from error
    if not result.get("reachable") or not result.get("exitIp"):
        raise StartError(f"the proxy of {profile_id} does not answer: {result.get('error')}")
    return exit_of(result)


def exit_of(result: dict[str, Any]) -> Exit:
    intel = result.get("intel") or {}
    geo = intel.get("geo") or {}
    return Exit(
        ip=result["exitIp"],
        country=result.get("country") or intel.get("country"),
        city=intel.get("city"),
        timezone=result.get("timezone"),
        latitude=geo.get("lat"),
        longitude=geo.get("lon"),
    )


def extensions(core: Core, profile_id: str) -> tuple[dict[str, Any], ...]:
    """The extensions the clone launches with. A core with no extension library answers 501."""
    try:
        answer = core.get(f"{profile_path(profile_id)}/extensions")
    except AntidetectError as error:
        if error.status != 501:
            raise
        return ()
    return tuple(answer.get("launchSet") or ())


def parse_ip_addr(text: str) -> tuple[str, ...]:
    """Every non-loopback address of `ip -j addr`."""
    found = []
    for link in json.loads(text):
        for info in link.get("addr_info") or ():
            if info.get("scope") != "host" and info.get("local"):
                found.append(info["local"])
    return tuple(found)


def local_addresses() -> tuple[str, ...]:
    done = subprocess.run(["ip", "-j", "addr"], capture_output=True, text=True, check=True)
    return parse_ip_addr(done.stdout)


def public_ip(client: httpx.Client, url: str, version: int) -> str:
    answer = client.get(url)
    answer.raise_for_status()
    address = ipaddress.ip_address(answer.text.strip())
    if address.version != version:
        raise ValueError(f"{url} answered {address}, not an IPv{version} address")
    return str(address)


def host_addresses(log: Log, client: httpx.Client | None = None) -> Host:
    """The host with no proxy. trust_env=False keeps a proxy variable of the shell out."""
    http = client or httpx.Client(timeout=15.0, trust_env=False)
    try:
        try:
            ipv4 = public_ip(http, PUBLIC_IPV4_URL, 4)
        except (httpx.HTTPError, ValueError) as error:
            raise StartError(
                f"cannot read the host public IPv4 at {PUBLIC_IPV4_URL}: {error}"
            ) from error
        try:
            ipv6: str | None = public_ip(http, PUBLIC_IPV6_URL, 6)
        except (httpx.HTTPError, ValueError) as error:
            log(f"no host public IPv6 ({error}); the IPv6 leak rows compare local addresses only")
            ipv6 = None
    finally:
        if client is None:
            http.close()
    return Host(public_ipv4=ipv4, public_ipv6=ipv6, local_addrs=local_addresses())


def decode_device_config(value: str) -> dict[str, Any]:
    """The switch value: ASCII JSON, or "z:" and the base64 of its gzip (engineCommand.ts)."""
    try:
        if value.startswith(COMPACT_CONFIG_PREFIX):
            raw = base64.b64decode(value[len(COMPACT_CONFIG_PREFIX) :], validate=True)
            value = gzip.decompress(raw).decode("ascii")
        config = json.loads(value)
    except (binascii.Error, OSError, EOFError, zlib.error, ValueError) as error:
        why = f"the {DEVICE_CONFIG_ARG} value does not decode: {error}"
        raise EngineConfigError(why) from error
    if not isinstance(config, dict):
        raise EngineConfigError(f"the {DEVICE_CONFIG_ARG} value is not a JSON object")
    return config


def process_args(proc: Path) -> list[list[str]]:
    """The argument list of every process under the proc root."""
    found = []
    for entry in proc.iterdir():
        if not entry.name.isdigit():
            continue
        try:
            raw = (entry / "cmdline").read_bytes()
        except OSError:  # the process ended after the listing, or belongs to another user
            continue
        args = [arg for arg in raw.decode("utf-8", "replace").split("\0") if arg]
        found.append(title_args(args[0]) if len(args) == 1 else args)
    return found


def title_args(title: str) -> list[str]:
    """The two args the reader needs from a rewritten process title. The Chrome browser process
    sets its title to the command line joined with spaces, so cmdline holds one string
    (measured on a hidden launch). A plain JSON config may hold spaces, so it is
    read with a JSON decode, and the "z:" form ends at the next space."""
    found = [m.group(0) for m in re.finditer(r"--user-data-dir=\S+", title)]
    start = title.find(DEVICE_CONFIG_ARG)
    if start < 0:
        return found
    value = title[start + len(DEVICE_CONFIG_ARG) :]
    if value.startswith(COMPACT_CONFIG_PREFIX):
        found.append(DEVICE_CONFIG_ARG + value.split(" ", 1)[0])
        return found
    try:
        _, end = json.JSONDecoder().raw_decode(value)
    except ValueError:
        found.append(DEVICE_CONFIG_ARG + value.split(" ", 1)[0])
        return found
    found.append(DEVICE_CONFIG_ARG + value[:end])
    return found


def config_values(args: list[str]) -> list[str]:
    return [arg[len(DEVICE_CONFIG_ARG) :] for arg in args if arg.startswith(DEVICE_CONFIG_ARG)]


def engine_config(profile_id: str, proc: Path = PROC_ROOT) -> dict[str, Any]:
    """The device config of the running engine of a profile. Its browser process holds an arg
    that ends in /user-data/<profile id> (profileStore userDataDirFor) and the config switch."""
    suffix = f"/user-data/{profile_id}"
    values = set()
    for args in process_args(proc):
        if any(arg.endswith(suffix) for arg in args):
            values.update(config_values(args))
    if not values:
        raise EngineConfigError(
            f"no process under {proc} has an arg ending in {suffix} and {DEVICE_CONFIG_ARG}"
        )
    return one_config(profile_id, values)


def one_config(profile_id: str, values: set[str]) -> dict[str, Any]:
    """The one config the values decode to. A value that does not decode, such as a process
    title cut short, counts only when no value decodes."""
    decoded: list[dict[str, Any]] = []
    errors: list[str] = []
    for value in values:
        try:
            config = decode_device_config(value)
        except EngineConfigError as error:
            errors.append(str(error))
            continue
        if config not in decoded:
            decoded.append(config)
    if not decoded:
        raise EngineConfigError(errors[0])
    if len(decoded) > 1:
        raise EngineConfigError(f"the engine processes of {profile_id} hold {len(decoded)} configs")
    return decoded[0]


def with_engine_config(ctx: Context, config: dict[str, Any]) -> Context:
    """The engine config becomes the truth of every judge. The catalog config stays in extra."""
    return replace(ctx, config=config, extra={**ctx.extra, "catalog_config": ctx.config})


class ContextSource:
    """Builds the Context of a launch. A1 and A2 share one clone, so they share one read."""

    def __init__(self, core: Core, host: Host, local_base_url: str | None) -> None:
        self.core = core
        self.host = host
        self.local_base_url = local_base_url
        self._by_profile: dict[str, Context] = {}

    def for_launch(self, launch: Launch) -> Context:
        known = self._by_profile.get(launch.profile_id)
        if known is None:
            known = self._read(launch)
            self._by_profile[launch.profile_id] = known
        return replace(known, launch=launch.id, kind=launch.kind)

    def _read(self, launch: Launch) -> Context:
        config, device_id, major = clone_config(self.core, launch.profile_id)
        return Context(
            launch=launch.id,
            kind=launch.kind,
            profile_id=launch.profile_id,
            config=config,
            exit=proxy_exit(self.core, launch.profile_id),
            host=self.host,
            extensions=extensions(self.core, launch.profile_id),
            engine_major=major,
            local_base_url=self.local_base_url,
            extra={"device_id": device_id, "shortfalls": host_shortfalls(self.core, device_id)},
        )
