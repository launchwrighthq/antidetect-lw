from collections import Counter
from pathlib import Path

import pytest
from conftest import read_json, write_json

from antidetect_device_catalog import CatalogError, get_device, load_devices
from antidetect_device_catalog.device_check import RELEASE_FIELDS
from antidetect_device_catalog.paths import DATA_DIR

XPS = "dell-xps-15-9530-win11"


def test_loads_55_devices_26_phones_and_29_desktops() -> None:
    devices = load_devices()
    assert len(devices) == 55
    assert Counter(entry["class"] for entry in devices) == {"mobile": 26, "desktop": 29}
    assert [entry["id"] for entry in devices] == sorted(entry["id"] for entry in devices)


def test_no_device_file_holds_a_release_field() -> None:
    for path in sorted((DATA_DIR / "devices").glob("*.json")):
        device = read_json(path)["device"]
        for field in RELEASE_FIELDS:
            node = device
            for key in field[:-1]:
                node = node[key]
            assert field[-1] not in node, f"{path.name} holds {'.'.join(field)}"


def test_retired_device_leaves_the_list_and_loads_by_id(data_copy: Path) -> None:
    path = data_copy / "devices" / f"{XPS}.json"
    write_json(path, {**read_json(path), "retired": True})
    assert XPS not in {entry["id"] for entry in load_devices(root=data_copy)}
    assert len(load_devices(root=data_copy)) == 54
    assert len(load_devices(include_retired=True, root=data_copy)) == 55
    assert get_device(XPS, root=data_copy)["retired"] is True


def test_unknown_and_invalid_ids_are_refused() -> None:
    with pytest.raises(CatalogError, match="no device nokia-3310 in the device catalog"):
        get_device("nokia-3310")
    with pytest.raises(CatalogError, match="invalid device id"):
        get_device("../releases/chrome-141")


def _break_xps(data_copy: Path, change) -> None:
    path = data_copy / "devices" / f"{XPS}.json"
    entry = read_json(path)
    change(entry)
    write_json(path, entry)


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (lambda e: e["device"].update(chromeVersion="141.0.7390.54"), "device.chromeVersion"),
        (lambda e: e["device"].update(tls={"templateId": "x"}), "device.tls"),
        (lambda e: e["device"]["navigator"].update(userAgent="x"), "navigator.userAgent"),
        (lambda e: e["device"]["navigator"]["userAgentData"].update(brands=[]), "brands"),
        (lambda e: e.pop("label"), "missing required field label"),
        (lambda e: e["device"].pop("screen"), "missing required field device.screen"),
        (lambda e: e.update(platform="ChromeOS"), "unknown platform 'ChromeOS'"),
        (lambda e: e.update(id="dell-xps-15-9530-win10"), "file name must be"),
    ],
)
def test_invalid_device_file_is_refused_with_its_name(data_copy: Path, change, message) -> None:
    _break_xps(data_copy, change)
    with pytest.raises(CatalogError, match=f"{XPS}.json") as raised:
        load_devices(root=data_copy)
    assert message in str(raised.value)
