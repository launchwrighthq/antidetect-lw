from pathlib import Path
from typing import Any

import pytest
from conftest import read_json, write_json

from antidetect_device_catalog import (
    CatalogError,
    get_device,
    is_offered,
    load_devices,
    load_launch_dates,
    load_release,
    render,
)

PIXEL_9 = "google-pixel-9-android15"


def test_every_phone_has_a_launch_date_with_a_source() -> None:
    dates = load_launch_dates()
    devices = load_devices(include_retired=True)
    phones = [entry["id"] for entry in devices if entry["class"] == "mobile"]
    assert sorted(dates) == sorted(phones)
    assert len(phones) == 26
    assert all(entry["source"] and entry["url"].startswith("https://") for entry in dates.values())


def test_a_phone_is_offered_from_its_launch_day_on() -> None:
    entry = get_device(PIXEL_9)
    dates = load_launch_dates()
    assert dates[PIXEL_9]["launched"] == "2024-08-22"
    release = load_release(131)
    assert is_offered(entry, {**release, "stableDate": "2024-08-22"}, dates)
    assert not is_offered(entry, {**release, "stableDate": "2024-08-21"}, dates)


def test_a_device_without_a_launch_date_is_offered_at_every_release() -> None:
    entry = get_device("dell-xps-15-9530-win11")
    assert is_offered(entry, load_release(131), load_launch_dates())


def test_a_data_folder_without_the_file_has_no_launch_dates(data_copy: Path) -> None:
    (data_copy / "launch-dates.json").unlink()
    assert load_launch_dates(data_copy) == {}
    assert render(get_device("google-pixel-10-android16", data_copy), 131, data_copy)


def change(data_copy: Path, device_id: str, entry: Any) -> None:
    path = data_copy / "launch-dates.json"
    dates = read_json(path)
    dates[device_id] = entry
    write_json(path, dates)


GOOD = {"launched": "2024-08-22", "announced": "2024-08-13", "source": "s", "url": "https://x"}


@pytest.mark.parametrize(
    ("device_id", "entry", "message"),
    [
        ("nokia-3310", GOOD, "nokia-3310 has no device file"),
        (PIXEL_9, "2024-08-22", "must be an object"),
        (PIXEL_9, {**GOOD, "source": ""}, "missing required field source"),
        (PIXEL_9, {**GOOD, "launched": "22.08.2024"}, "launched must be a date YYYY-MM-DD"),
        (PIXEL_9, {**GOOD, "announced": "2024-02-30"}, "announced must be a date YYYY-MM-DD"),
        (PIXEL_9, {**GOOD, "announced": "2024-08-23"}, "is later than launched 2024-08-22"),
    ],
)
def test_a_bad_launch_entry_is_refused(
    data_copy: Path, device_id: str, entry: Any, message: str
) -> None:
    change(data_copy, device_id, entry)
    with pytest.raises(CatalogError, match=message):
        load_launch_dates(data_copy)
