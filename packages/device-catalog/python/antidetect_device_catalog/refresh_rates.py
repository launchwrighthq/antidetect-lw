from pathlib import Path
from typing import Any

from .errors import CatalogError
from .jsonfile import read_object
from .paths import DATA_DIR

REFRESH_RATE_FILE = "refresh-rates.json"
# The bounds of screen.refreshRate in contracts/device-config.schema.json.
REFRESH_RATE_MIN_HZ = 1
REFRESH_RATE_MAX_HZ = 500
BASES = ("spec", "measured", "fallback")

RefreshRates = dict[str, dict[str, Any]]


def _entry_errors(device_id: str, entry: Any) -> list[str]:
    if not isinstance(entry, dict):
        return [f"entry {device_id} must be an object"]
    errors = []
    rate = entry.get("refreshRate")
    number = isinstance(rate, int | float) and not isinstance(rate, bool)
    if not number or not REFRESH_RATE_MIN_HZ <= rate <= REFRESH_RATE_MAX_HZ:
        errors.append(
            f"invalid field {device_id}.refreshRate, expected a number from "
            f"{REFRESH_RATE_MIN_HZ} to {REFRESH_RATE_MAX_HZ}"
        )
    if entry.get("basis") not in BASES:
        errors.append(f"invalid field {device_id}.basis, expected {', '.join(BASES)}")
    if not isinstance(entry.get("source"), str) or entry["source"] == "":
        errors.append(f"invalid field {device_id}.source")
    if "note" in entry and not isinstance(entry["note"], str):
        errors.append(f"invalid field {device_id}.note")
    return errors


def check_refresh_rates(value: RefreshRates) -> RefreshRates:
    errors = [error for key, entry in value.items() for error in _entry_errors(key, entry)]
    if errors:
        raise CatalogError(f"refresh rate file {REFRESH_RATE_FILE} is invalid: {'; '.join(errors)}")
    return value


def load_refresh_rates(root: Path = DATA_DIR) -> RefreshRates | None:
    """The refresh rate of each device, by device id (agent-display spec 2.5, R14). None for a
    data folder without the file: its devices render without screen.refreshRate."""
    path = root / REFRESH_RATE_FILE
    if not path.is_file():
        return None
    return check_refresh_rates(read_object(path))


def check_refresh_rate_ids(device_ids: list[str], refresh_rates: RefreshRates | None) -> None:
    """Every device needs an entry, and every entry needs a device."""
    if refresh_rates is None:
        return
    problems = [f"device {i} has no entry" for i in device_ids if i not in refresh_rates]
    problems += [f"entry {i} names no device" for i in refresh_rates if i not in device_ids]
    if problems:
        raise CatalogError(
            f"refresh rate file {REFRESH_RATE_FILE} is invalid: {'; '.join(problems)}"
        )


def refresh_rate_of(device_id: str, refresh_rates: RefreshRates | None) -> float | None:
    if refresh_rates is None:
        return None
    entry = refresh_rates.get(device_id)
    if entry is None:
        raise CatalogError(
            f"refresh rate file {REFRESH_RATE_FILE} is invalid: device {device_id} has no entry"
        )
    return entry["refreshRate"]
