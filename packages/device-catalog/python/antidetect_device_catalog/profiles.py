import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .host_signals import HostSignals, load_host_signals
from .jsonfile import read_object
from .paths import DATA_DIR
from .profile_check import (
    OVERRIDE_KEYS,
    check_gpu_profile,
    check_os_key_rules,
    check_os_profile,
    gpu_key,
)
from .refresh_rates import RefreshRates, load_refresh_rates

OS_KEY_FILE = "os-keys.json"


@dataclass(frozen=True)
class Profiles:
    """The OS key rules and the OS and GPU profiles of hardware-leaks spec 2.8, by key, and
    the host signal and refresh rate entries by device id. host_signals and refresh_rates are
    None for a data folder without their file."""

    os_keys: list[dict[str, Any]]
    os: dict[str, dict[str, Any]]
    gpu: dict[str, dict[str, Any]]
    host_signals: HostSignals | None = None
    refresh_rates: RefreshRates | None = None


@dataclass(frozen=True)
class DeviceProfiles:
    os_key: str | None
    gpu_key: str
    os: dict[str, Any] | None
    gpu: dict[str, Any] | None


def _load_folder(folder: Path, check) -> dict[str, dict[str, Any]]:
    profiles = {}
    for path in sorted(folder.glob("*.json")):
        profile = read_object(path)
        check(profile, path.name)
        profiles[path.stem] = profile
    return profiles


def load_profiles(root: Path = DATA_DIR) -> Profiles:
    """A data folder without os-keys.json, os/ or gpu/ has no profiles of that kind, so each
    of its devices renders without them and is not complete."""
    rules_path = root / OS_KEY_FILE
    rules = check_os_key_rules(read_object(rules_path), OS_KEY_FILE) if rules_path.is_file() else []
    return Profiles(
        os_keys=rules,
        os=_load_folder(root / "os", check_os_profile),
        gpu=_load_folder(root / "gpu", check_gpu_profile),
        host_signals=load_host_signals(root),
        refresh_rates=load_refresh_rates(root),
    )


def _version_major(platform_version: str) -> int | None:
    head = platform_version.split(".")[0]
    return int(head) if re.fullmatch(r"[0-9]+", head) else None


def _rule_matches(rule: dict[str, Any], entry: dict[str, Any], major: int | None) -> bool:
    if rule["platform"] != entry["platform"]:
        return False
    if "modelPrefix" in rule:
        model = entry["device"]["navigator"]["userAgentData"]["model"]
        if not model.startswith(rule["modelPrefix"]):
            return False
    if "minMajor" not in rule and "maxMajor" not in rule:
        return True
    if major is None:
        return False
    return rule.get("minMajor", major) <= major <= rule.get("maxMajor", major)


def os_key_for(entry: dict[str, Any], rules: list[dict[str, Any]]) -> str | None:
    """The OS key of a device, or None when no rule matches. The first matching rule wins."""
    major = _version_major(entry["device"]["navigator"]["userAgentData"]["platformVersion"])
    return next((rule["osKey"] for rule in rules if _rule_matches(rule, entry, major)), None)


def gpu_profile_for(gpu: dict[str, Any], os_key: str | None) -> dict[str, Any]:
    """The GPU profile as a device of os_key sees it: the fields of its osOverrides entry
    replace the top-level fields, and osOverrides itself is left out."""
    resolved = {name: value for name, value in gpu.items() if name != "osOverrides"}
    override = gpu.get("osOverrides", {}).get(os_key) if os_key is not None else None
    if override is not None:
        resolved.update({name: value for name, value in override.items() if name in OVERRIDE_KEYS})
    return resolved


def profiles_for(entry: dict[str, Any], profiles: Profiles) -> DeviceProfiles:
    os_key = os_key_for(entry, profiles.os_keys)
    key = gpu_key(entry["device"]["webgl"]["unmaskedRenderer"])
    gpu = profiles.gpu.get(key)
    return DeviceProfiles(
        os_key=os_key,
        gpu_key=key,
        os=None if os_key is None else profiles.os.get(os_key),
        gpu=None if gpu is None else gpu_profile_for(gpu, os_key),
    )


def is_complete(entry: dict[str, Any], profiles: Profiles) -> bool:
    """True when the device has an OS and a GPU profile, so it is in the random pool (D12)."""
    found = profiles_for(entry, profiles)
    return found.os is not None and found.gpu is not None
