from pathlib import Path

from conftest import read_json, write_json

from antidetect_device_catalog import (
    canonical_hash,
    load_devices,
    lock_problems,
    profile_hashes,
    profile_lock_problems,
)
from antidetect_device_catalog.paths import DATA_DIR

XPS = "dell-xps-15-9530-win11"


def _edit_xps(data_copy: Path, change) -> None:
    path = data_copy / "devices" / f"{XPS}.json"
    entry = read_json(path)
    change(entry)
    write_json(path, entry)


def test_every_hash_equals_the_lock_file() -> None:
    locked = read_json(DATA_DIR / "devices.lock.json")
    hashes = {entry["id"]: canonical_hash(entry) for entry in load_devices(include_retired=True)}
    assert hashes == locked
    assert list(locked) == sorted(locked)
    assert lock_problems() == []


def test_every_locked_id_has_a_file() -> None:
    locked = read_json(DATA_DIR / "devices.lock.json")
    missing = [i for i in locked if not (DATA_DIR / "devices" / f"{i}.json").is_file()]
    assert missing == []


def test_changed_hardware_value_fails_the_lock(data_copy: Path) -> None:
    _edit_xps(data_copy, lambda e: e["device"]["navigator"].update(hardwareConcurrency=16))
    problems = lock_problems(data_copy)
    assert len(problems) == 1
    assert problems[0].startswith(f"{XPS}: hash ")


def test_retired_passes_the_lock(data_copy: Path) -> None:
    _edit_xps(data_copy, lambda e: e.update(retired=True))
    assert lock_problems(data_copy) == []


def test_removed_device_fails_the_lock(data_copy: Path) -> None:
    (data_copy / "devices" / f"{XPS}.json").unlink()
    assert lock_problems(data_copy) == [f"{XPS}: locked id has no device file"]


def test_unlocked_device_fails_the_lock(data_copy: Path) -> None:
    entry = read_json(data_copy / "devices" / f"{XPS}.json")
    new_id = "dell-xps-15-9530-win11-oled"
    write_json(data_copy / "devices" / f"{new_id}.json", {**entry, "id": new_id})
    assert lock_problems(data_copy) == [f"{new_id}: device file has no line in devices.lock.json"]


M4_PROFILE = "gpu/angle-apple-angle-metal-renderer-apple-m4-unspecified-version"


def test_every_profile_hash_equals_the_profile_lock() -> None:
    locked = read_json(DATA_DIR / "profiles.lock.json")
    assert profile_hashes() == locked
    assert list(locked) == sorted(locked)
    assert profile_lock_problems() == []


def test_changed_profile_fails_the_profile_lock(data_copy: Path) -> None:
    path = data_copy / "os" / "windows-11.json"
    write_json(path, {**read_json(path), "emojiFamily": "Noto Color Emoji"})
    problems = profile_lock_problems(data_copy)
    assert len(problems) == 1
    assert problems[0].startswith("os/windows-11: hash ")


def test_removed_profile_fails_the_profile_lock(data_copy: Path) -> None:
    (data_copy / f"{M4_PROFILE}.json").unlink()
    assert profile_lock_problems(data_copy) == [f"{M4_PROFILE}: locked profile has no file"]


def test_unlocked_profile_fails_the_profile_lock(data_copy: Path) -> None:
    profile = read_json(data_copy / "os" / "windows-11.json")
    write_json(data_copy / "os" / "windows-12.json", {**profile, "osKey": "windows-12"})
    assert profile_lock_problems(data_copy) == [
        "os/windows-12: profile file has no line in profiles.lock.json"
    ]
