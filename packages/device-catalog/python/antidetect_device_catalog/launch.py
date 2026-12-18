from pathlib import Path
from typing import Any

from .errors import CatalogError
from .jsonfile import check_date, read_object
from .paths import DATA_DIR
from .releases import available_majors, load_release

LAUNCH_FILE = "launch-dates.json"
LAUNCH_FIELDS = ("launched", "announced", "source", "url")
DATE_FIELDS = ("launched", "announced")

LaunchDates = dict[str, dict[str, str]]


def load_launch_dates(root: Path = DATA_DIR) -> LaunchDates:
    """The launch date of each phone, by device id (device-catalog spec 2.12). A data folder
    without the file has no launch dates, so every release offers every device."""
    path = root / LAUNCH_FILE
    if not path.is_file():
        return {}
    dates = read_object(path)
    for device_id, entry in dates.items():
        _check_entry(device_id, entry, root)
    return dates


def _check_entry(device_id: str, entry: Any, root: Path) -> None:
    where = f"{LAUNCH_FILE}: {device_id}"
    if not (root / "devices" / f"{device_id}.json").is_file():
        raise CatalogError(f"{where} has no device file")
    if not isinstance(entry, dict):
        raise CatalogError(f"{where} must be an object")
    for field in LAUNCH_FIELDS:
        if not isinstance(entry.get(field), str) or not entry[field]:
            raise CatalogError(f"{where}: missing required field {field}")
    for field in DATE_FIELDS:
        check_date(entry[field], f"{where}: {field}")
    if entry["announced"] > entry["launched"]:
        raise CatalogError(
            f"{where}: announced {entry['announced']} is later than launched {entry['launched']}"
        )


def is_offered(entry: dict[str, Any], release: dict[str, Any], dates: LaunchDates) -> bool:
    """True when the device has no launch date, or launched on or before the stable date of
    the release. ISO dates compare as text."""
    launch = dates.get(entry["id"])
    return launch is None or launch["launched"] <= release["stableDate"]


def require_offered(entry: dict[str, Any], release: dict[str, Any], root: Path = DATA_DIR) -> None:
    dates = load_launch_dates(root)
    if is_offered(entry, release, dates):
        return
    majors = [
        str(major)
        for major in available_majors(root)
        if is_offered(entry, load_release(major, root), dates)
    ]
    raise CatalogError(
        f"{entry['id']} launched {dates[entry['id']]['launched']}, after Chrome {release['major']} "
        f"reached stable ({release['stableDate']}); offered at: {', '.join(majors) or 'no release'}"
    )
