from pathlib import Path
from typing import Any

from .errors import CatalogError
from .jsonfile import read_object
from .paths import DATA_DIR

HOST_SIGNAL_FILE = "host-signals.json"

HostSignals = dict[str, dict[str, Any]]


def _entry_errors(device_id: str, entry: Any) -> list[str]:
    if not isinstance(entry, dict):
        return [f"entry {device_id} must be an object"]
    errors = []
    sizes = entry.get("capacityGB")
    valid = (
        isinstance(sizes, list)
        and len(sizes) > 0
        and all(isinstance(size, int) and not isinstance(size, bool) and size > 0 for size in sizes)
    )
    if not valid:
        errors.append(
            f"invalid field {device_id}.capacityGB, expected a list of positive whole numbers"
        )
    if not isinstance(entry.get("bluetooth"), bool):
        errors.append(f"invalid field {device_id}.bluetooth")
    if not isinstance(entry.get("source"), str) or entry["source"] == "":
        errors.append(f"invalid field {device_id}.source")
    return errors


def check_host_signals(value: HostSignals) -> HostSignals:
    errors = [error for key, entry in value.items() for error in _entry_errors(key, entry)]
    if errors:
        raise CatalogError(f"host signal file {HOST_SIGNAL_FILE} is invalid: {'; '.join(errors)}")
    return value


def load_host_signals(root: Path = DATA_DIR) -> HostSignals | None:
    """The disk sizes and the Bluetooth state of each device, by device id
    (host-signal-consistency spec 2.4). None for a data folder without the file: its devices
    render without the blocks."""
    path = root / HOST_SIGNAL_FILE
    if not path.is_file():
        return None
    return check_host_signals(read_object(path))


def check_host_signal_ids(device_ids: list[str], host_signals: HostSignals | None) -> None:
    """Every device needs an entry, and every entry needs a device."""
    if host_signals is None:
        return
    problems = [f"device {i} has no entry" for i in device_ids if i not in host_signals]
    problems += [f"entry {i} names no device" for i in host_signals if i not in device_ids]
    if problems:
        raise CatalogError(f"host signal file {HOST_SIGNAL_FILE} is invalid: {'; '.join(problems)}")


def host_signal_fields(device_id: str, host_signals: HostSignals | None) -> dict[str, Any]:
    if host_signals is None:
        return {}
    entry = host_signals.get(device_id)
    if entry is None:
        raise CatalogError(
            f"host signal file {HOST_SIGNAL_FILE} is invalid: device {device_id} has no entry"
        )
    return {
        "storage": {"capacityGB": list(entry["capacityGB"])},
        "bluetooth": {"adapterPresent": entry["bluetooth"]},
    }
