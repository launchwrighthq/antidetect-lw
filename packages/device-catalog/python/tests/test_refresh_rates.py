"""data/refresh-rates.json (agent-display spec 2.5, R14)."""

from pathlib import Path

import pytest
from conftest import read_json, write_json

from antidetect_device_catalog import (
    CatalogError,
    load_devices,
    load_profiles,
    load_refresh_rates,
    profile_lock_problems,
    render,
)

XPS = "dell-xps-15-9530-win11"
FILE = "refresh-rates.json"


def _rewrite(data_copy: Path, change) -> None:
    entries = read_json(data_copy / FILE)
    change(entries)
    write_json(data_copy / FILE, entries)


def test_every_device_has_an_entry_and_render_sets_the_rate() -> None:
    devices = load_devices(include_retired=True)
    rates = load_refresh_rates()
    profiles = load_profiles()
    assert rates is not None
    assert sorted(rates) == sorted(entry["id"] for entry in devices)
    for entry in devices:
        config = render(entry, 141, profiles=profiles)
        assert config["screen"]["refreshRate"] == rates[entry["id"]]["refreshRate"], entry["id"]
        assert "media" not in config, entry["id"]


def test_fallback_entries_and_desktops_without_a_monitor_give_60() -> None:
    rates = load_refresh_rates()
    assert rates is not None
    assert all(e["refreshRate"] == 60 for e in rates.values() if e["basis"] == "fallback")
    no_monitor = [i for i in rates if i.startswith(("custom-desktop-", "mac-mini-"))]
    assert len(no_monitor) == 6
    assert {rates[i]["basis"] for i in no_monitor} == {"fallback"}


def test_device_without_an_entry_is_refused(data_copy: Path) -> None:
    _rewrite(data_copy, lambda entries: entries.pop(XPS))
    with pytest.raises(CatalogError, match=f"device {XPS} has no entry"):
        load_devices(root=data_copy)


def test_entry_for_an_unknown_id_is_refused(data_copy: Path) -> None:
    _rewrite(data_copy, lambda entries: entries.update({"dell-xps-99": entries[XPS]}))
    with pytest.raises(CatalogError, match="entry dell-xps-99 names no device"):
        load_devices(root=data_copy)


def test_entry_of_the_wrong_shape_is_refused(data_copy: Path) -> None:
    broken = {"refreshRate": 1000, "basis": "guess"}
    _rewrite(data_copy, lambda entries: entries.update({XPS: broken}))
    with pytest.raises(CatalogError) as refused:
        load_devices(root=data_copy)
    assert str(refused.value) == (
        "refresh rate file refresh-rates.json is invalid: "
        f"invalid field {XPS}.refreshRate, expected a number from 1 to 500; "
        f"invalid field {XPS}.basis, expected spec, measured, fallback; "
        f"invalid field {XPS}.source"
    )


def test_changed_entry_fails_the_profile_lock(data_copy: Path) -> None:
    _rewrite(data_copy, lambda entries: entries[XPS].update(refreshRate=144))
    problems = profile_lock_problems(data_copy)
    assert len(problems) == 1
    assert problems[0].startswith(f"refresh-rates/{XPS}: hash ")


def test_data_folder_without_the_file_renders_without_the_rate(data_copy: Path) -> None:
    (data_copy / FILE).unlink()
    entry = next(e for e in load_devices(root=data_copy) if e["id"] == XPS)
    assert "refreshRate" not in render(entry, 141, root=data_copy)["screen"]
