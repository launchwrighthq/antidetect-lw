import hashlib
import json
from pathlib import Path
from typing import Any

from .devices import devices_dir, load_device_file
from .host_signals import HOST_SIGNAL_FILE
from .jsonfile import read_object
from .paths import DATA_DIR
from .refresh_rates import REFRESH_RATE_FILE

LOCK_FILE = "devices.lock.json"
PROFILE_LOCK_FILE = "profiles.lock.json"
PROFILE_FOLDERS = ("gpu", "os")
# The files of per-device entries that the profile lock holds, by lock key prefix.
ENTRY_FILES = (("host-signals", HOST_SIGNAL_FILE), ("refresh-rates", REFRESH_RATE_FILE))


def canonical_hash(entry: dict[str, Any]) -> str:
    """sha256 of the device file with sorted keys, no spaces, UTF-8, and without retired."""
    kept = {key: value for key, value in entry.items() if key != "retired"}
    text = json.dumps(kept, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def lock_problems(root: Path = DATA_DIR) -> list[str]:
    """Each way the device files differ from the lock file (spec 2.7). Empty means they agree."""
    locked = read_object(root / LOCK_FILE)
    # The files themselves, without the host signal check of load_devices: a device file
    # that was added or removed is a lock problem first.
    entries = [load_device_file(path) for path in sorted(devices_dir(root).glob("*.json"))]
    hashes = {entry["id"]: canonical_hash(entry) for entry in entries}
    problems = [
        f"{device_id}: locked id has no device file"
        for device_id in locked
        if device_id not in hashes
    ]
    problems += [
        f"{device_id}: device file has no line in {LOCK_FILE}"
        for device_id in hashes
        if device_id not in locked
    ]
    problems += [
        f"{device_id}: hash {hashes[device_id]} differs from the locked {digest}"
        for device_id, digest in locked.items()
        if device_id in hashes and hashes[device_id] != digest
    ]
    return problems


def profile_hashes(root: Path = DATA_DIR) -> dict[str, str]:
    """The canonical hash of each OS and GPU profile file, keyed "<folder>/<file stem>", of each
    host signal entry, keyed "host-signals/<device id>" (host-signal-consistency D3), and of each
    refresh rate entry, keyed "refresh-rates/<device id>" (agent-display R14)."""
    hashes = {
        f"{folder}/{path.stem}": canonical_hash(read_object(path))
        for folder in PROFILE_FOLDERS
        for path in sorted((root / folder).glob("*.json"))
    }
    for prefix, name in ENTRY_FILES:
        if (root / name).is_file():
            entries = read_object(root / name)
            for key in sorted(entries):
                hashes[f"{prefix}/{key}"] = canonical_hash(entries[key])
    return dict(sorted(hashes.items()))


def profile_lock_problems(root: Path = DATA_DIR) -> list[str]:
    """Each way the OS and GPU profile files differ from profiles.lock.json. Empty means they
    agree. A correction is a new file, so a changed or removed file is a problem."""
    locked = read_object(root / PROFILE_LOCK_FILE)
    hashes = profile_hashes(root)
    problems = [f"{key}: locked profile has no file" for key in locked if key not in hashes]
    problems += [
        f"{key}: profile file has no line in {PROFILE_LOCK_FILE}"
        for key in hashes
        if key not in locked
    ]
    problems += [
        f"{key}: hash {hashes[key]} differs from the locked {digest}"
        for key, digest in locked.items()
        if key in hashes and hashes[key] != digest
    ]
    return problems
