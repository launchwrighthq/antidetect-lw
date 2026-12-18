import re
from pathlib import Path
from typing import Any

from .device_check import check_device
from .errors import CatalogError
from .host_signals import check_host_signal_ids, load_host_signals
from .jsonfile import read_object
from .launch import is_offered, load_launch_dates
from .paths import DATA_DIR
from .profiles import is_complete, load_profiles
from .refresh_rates import check_refresh_rate_ids, load_refresh_rates
from .releases import load_release

ID_PATTERN = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")


def devices_dir(root: Path) -> Path:
    folder = root / "devices"
    if not folder.is_dir():
        raise CatalogError(f"{folder}: the device catalog has no devices folder")
    return folder


def load_device_file(path: Path) -> dict[str, Any]:
    entry = read_object(path)
    check_device(entry, path.name)
    return entry


def load_devices(
    include_retired: bool = False,
    root: Path = DATA_DIR,
    complete_only: bool = False,
    chrome: int | None = None,
) -> list[dict[str, Any]]:
    """Every valid device file, sorted by id. A retired device is left out by default.
    complete_only keeps the devices of the random pool: those with an OS and a GPU profile.
    chrome keeps the devices that the release of that major offers (spec 2.12)."""
    entries = [load_device_file(path) for path in sorted(devices_dir(root).glob("*.json"))]
    ids = [entry["id"] for entry in entries]
    check_host_signal_ids(ids, load_host_signals(root))
    check_refresh_rate_ids(ids, load_refresh_rates(root))
    if not include_retired:
        entries = [entry for entry in entries if not entry.get("retired", False)]
    if complete_only:
        profiles = load_profiles(root)
        entries = [entry for entry in entries if is_complete(entry, profiles)]
    if chrome is not None:
        release = load_release(chrome, root)
        dates = load_launch_dates(root)
        entries = [entry for entry in entries if is_offered(entry, release, dates)]
    return entries


def get_device(device_id: str, root: Path = DATA_DIR) -> dict[str, Any]:
    """One device by id. A retired device stays readable, so a bound profile still launches."""
    if not ID_PATTERN.fullmatch(device_id):
        raise CatalogError(f"invalid device id {device_id!r}")
    path = devices_dir(root) / f"{device_id}.json"
    if not path.is_file():
        raise CatalogError(f"no device {device_id} in the device catalog")
    return load_device_file(path)
