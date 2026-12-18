"""data/host-signals.json (host-signal-consistency spec 2.4, D3, D5, check C3)."""

from pathlib import Path

import pytest
from conftest import read_json, write_json

from antidetect_device_catalog import (
    CatalogError,
    load_devices,
    load_host_signals,
    load_profiles,
    profile_lock_problems,
    render,
)

XPS = "dell-xps-15-9530-win11"
FILE = "host-signals.json"


def _rewrite(data_copy: Path, change) -> None:
    entries = read_json(data_copy / FILE)
    change(entries)
    write_json(data_copy / FILE, entries)


def test_every_device_has_an_entry_and_render_adds_both_blocks() -> None:
    devices = load_devices(include_retired=True)
    signals = load_host_signals()
    profiles = load_profiles()
    assert signals is not None
    assert sorted(signals) == sorted(entry["id"] for entry in devices)
    assert len(signals) == 55
    for entry in devices:
        signal = signals[entry["id"]]
        config = render(entry, 141, profiles=profiles)
        assert config["storage"] == {"capacityGB": signal["capacityGB"]}, entry["id"]
        assert config["bluetooth"] == {"adapterPresent": signal["bluetooth"]}, entry["id"]


def test_only_a_custom_desktop_claims_no_adapter() -> None:
    signals = load_host_signals()
    assert signals is not None
    without = sorted(device_id for device_id, signal in signals.items() if not signal["bluetooth"])
    assert without == sorted(i for i in signals if i.startswith("custom-desktop-"))
    assert len(without) == 5


def test_device_without_an_entry_is_refused(data_copy: Path) -> None:
    _rewrite(data_copy, lambda entries: entries.pop(XPS))
    with pytest.raises(CatalogError, match=f"device {XPS} has no entry"):
        load_devices(root=data_copy)


def test_entry_for_an_unknown_id_is_refused(data_copy: Path) -> None:
    _rewrite(data_copy, lambda entries: entries.update({"dell-xps-99": entries[XPS]}))
    with pytest.raises(CatalogError, match="entry dell-xps-99 names no device"):
        load_devices(root=data_copy)


def test_entry_of_the_wrong_shape_is_refused(data_copy: Path) -> None:
    broken = {"capacityGB": [], "bluetooth": "yes"}
    _rewrite(data_copy, lambda entries: entries.update({XPS: broken}))
    with pytest.raises(CatalogError) as refused:
        load_devices(root=data_copy)
    assert str(refused.value) == (
        "host signal file host-signals.json is invalid: "
        f"invalid field {XPS}.capacityGB, expected a list of positive whole numbers; "
        f"invalid field {XPS}.bluetooth; invalid field {XPS}.source"
    )


def test_changed_entry_fails_the_profile_lock(data_copy: Path) -> None:
    _rewrite(data_copy, lambda entries: entries[XPS].update(capacityGB=[512, 1000, 2000]))
    problems = profile_lock_problems(data_copy)
    assert len(problems) == 1
    assert problems[0].startswith(f"host-signals/{XPS}: hash ")


def test_removed_file_fails_the_profile_lock_for_every_entry(data_copy: Path) -> None:
    (data_copy / FILE).unlink()
    problems = profile_lock_problems(data_copy)
    assert len(problems) == 55
    assert f"host-signals/{XPS}: locked profile has no file" in problems


def test_data_folder_without_the_file_renders_without_the_blocks(data_copy: Path) -> None:
    (data_copy / FILE).unlink()
    entry = next(e for e in load_devices(root=data_copy) if e["id"] == XPS)
    config = render(entry, 141, root=data_copy)
    assert "storage" not in config and "bluetooth" not in config
