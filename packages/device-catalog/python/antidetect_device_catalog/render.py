import copy
from pathlib import Path
from typing import Any

from .errors import CatalogError
from .host_signals import host_signal_fields
from .launch import require_offered
from .paths import DATA_DIR
from .profiles import Profiles, load_profiles, profiles_for
from .refresh_rates import refresh_rate_of
from .releases import load_release

TLS_OS = {"Windows": "win", "macOS": "mac", "Linux": "linux", "Android": "android"}
TLS_ARCH = {"arm": "arm64", "x86": "x64"}
OS_FIELDS = ("voices", "voiceTiming", "emojiFamily", "genericFonts")


def render(
    entry: dict[str, Any], major: int, root: Path = DATA_DIR, profiles: Profiles | None = None
) -> dict[str, Any]:
    """Join one device file, one Chrome release and the device's OS and GPU profiles into a
    full DeviceConfig (device-catalog spec 2.5, hardware-leaks spec D12), with the disk sizes
    and the Bluetooth state of host-signals.json (host-signal-consistency spec D3) and the
    refresh rate of refresh-rates.json (agent-display spec R14). A phone that launched after the
    release reached stable is refused (spec 2.12)."""
    release = load_release(major, root)
    require_offered(entry, release, root)
    profiles = profiles or load_profiles(root)
    found = profiles_for(entry, profiles)
    platform = entry["platform"]
    config = copy.deepcopy(entry["device"])
    refresh_rate = refresh_rate_of(entry["id"], profiles.refresh_rates)
    if refresh_rate is not None:
        config["screen"]["refreshRate"] = refresh_rate
    user_agent = release["userAgent"][platform]
    navigator = config["navigator"]
    navigator["userAgent"] = user_agent
    navigator["appVersion"] = user_agent.removeprefix("Mozilla/")
    navigator["userAgentData"]["brands"] = copy.deepcopy(release["brands"])
    navigator["userAgentData"]["fullVersionList"] = copy.deepcopy(release["fullVersionList"])
    config["chromeVersion"] = release["fullVersion"]
    config["plugins"] = copy.deepcopy(release["plugins"][entry["class"]])
    config["mimeTypes"] = copy.deepcopy(release["mimeTypes"][entry["class"]])
    config["tls"] = {"templateId": f"chrome-{major}-{TLS_OS[platform]}-{_tls_arch(entry)}"}
    if found.gpu is not None:
        config["webgl"] = _join_webgl(config["webgl"], found.gpu["webgl"])
        for field in ("webgl2", "webgpu"):
            if field in found.gpu:
                config[field] = copy.deepcopy(found.gpu[field])
    if found.os is not None:
        for field in OS_FIELDS:
            config[field] = copy.deepcopy(found.os[field])
        config["fonts"] = _join_fonts(config["fonts"], found.os)
    config.update(host_signal_fields(entry["id"], profiles.host_signals))
    return config


def _join_fonts(own: list[str], os_profile: dict[str, Any]) -> list[str]:
    """The device families first, then each OS profile extra family the device lacks."""
    extra = [entry["family"] for entry in os_profile.get("extraFonts", [])]
    return own + [family for family in extra if family not in own]


def _join_webgl(own: dict[str, Any], profile: dict[str, Any]) -> dict[str, Any]:
    """The device file WebGL1 values win over the GPU profile values (hardware-leaks 2.8)."""
    joined = {**own, "parameters": {**copy.deepcopy(profile["parameters"]), **own["parameters"]}}
    joined["extensions"] = own["extensions"] or copy.deepcopy(profile["extensions"])
    precision = own.get("shaderPrecision")
    if precision is None:
        precision = copy.deepcopy(profile.get("shaderPrecision"))
    if precision is not None:
        joined["shaderPrecision"] = precision
    return joined


def _tls_arch(entry: dict[str, Any]) -> str:
    if entry["platform"] == "Android":
        return "arm64"
    architecture = entry["device"]["navigator"]["userAgentData"].get("architecture")
    if architecture not in TLS_ARCH:
        raise CatalogError(
            f"{entry['id']}.json: architecture {architecture!r} has no TLS template, "
            "expected arm or x86"
        )
    return TLS_ARCH[architecture]
