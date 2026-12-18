from pathlib import Path

import pytest
from conftest import read_json, write_json

from antidetect_device_catalog import CatalogError, available_majors, load_release


def test_package_ships_chrome_131_141_152_and_159() -> None:
    assert available_majors() == [131, 141, 152, 159]


def test_each_release_holds_its_android_stable_date() -> None:
    dates = {major: load_release(major)["stableDate"] for major in available_majors()}
    assert dates == {131: "2024-11-06", 141: "2025-09-24", 152: "2026-08-12", 159: "2026-11-18"}


def test_chrome_131_holds_the_android_target() -> None:
    release = load_release(131)
    assert release["fullVersion"] == "131.0.6778.39"
    assert release["brands"] == [
        {"brand": "Google Chrome", "version": "131"},
        {"brand": "Chromium", "version": "131"},
        {"brand": "Not_A Brand", "version": "24"},
    ]
    assert release["impersonate"] == {
        "Windows": None,
        "macOS": "chrome131",
        "Linux": None,
        "Android": "chrome131_android",
    }


@pytest.mark.parametrize("value", [None, "2024-13-01", "6 Nov 2024", 20241106])
def test_release_without_a_valid_stable_date_is_refused(data_copy: Path, value: object) -> None:
    path = data_copy / "releases" / "chrome-131.json"
    release = read_json(path)
    if value is None:
        del release["stableDate"]
    else:
        release["stableDate"] = value
    write_json(path, release)
    with pytest.raises(CatalogError, match=r"chrome-131\.json: .*stableDate"):
        load_release(131, data_copy)


def test_chrome_152_holds_the_measured_values() -> None:
    release = load_release(152)
    assert release["fullVersion"] == "152.0.7977.54"
    assert release["brands"] == [
        {"brand": "Chromium", "version": "152"},
        {"brand": "Not?A_Brand", "version": "24"},
        {"brand": "Google Chrome", "version": "152"},
    ]
    assert release["fullVersionList"][1] == {"brand": "Not?A_Brand", "version": "24.0.0.0"}
    assert release["impersonate"] == {
        "Windows": "chrome152",
        "macOS": "chrome152_macos",
        "Linux": "chrome152",
        "Android": None,
    }


def test_chrome_159_holds_the_measured_values() -> None:
    release = load_release(159)
    assert release["fullVersion"] == "159.0.8154.58"
    assert release["brands"] == [
        {"brand": "Google Chrome", "version": "159"},
        {"brand": "Not/A)Brand", "version": "8"},
        {"brand": "Chromium", "version": "159"},
    ]
    assert release["fullVersionList"][1] == {"brand": "Not/A)Brand", "version": "8.0.0.0"}
    assert set(release["impersonate"].values()) == {None}


def test_chrome_141_has_no_curl_cffi_target() -> None:
    release = load_release(141)
    assert release["fullVersion"] == "141.0.7390.54"
    assert set(release["impersonate"].values()) == {None}


def test_unknown_major_lists_the_known_majors() -> None:
    with pytest.raises(CatalogError) as raised:
        load_release(150)
    assert str(raised.value) == (
        "no Chrome release 150 in the device catalog; available: 131, 141, 152, 159"
    )
