import re
from pathlib import Path

import pytest
from conftest import COMPLETE_ID, FIXTURES_141, read_json, write_json

from antidetect_device_catalog import CatalogError, get_device, load_devices, load_profiles, render

GOLDEN = (
    "google-pixel-9-android15",
    "dell-xps-15-9530-win11",
    "macbook-pro-14-m3-2023-macos15",
    "macbook-pro-14-m4-2024-macos15",
)
TEMPLATE = re.compile(r"chrome-(131|141|152)-(win|mac|linux|android)-(x64|arm64)")


@pytest.mark.parametrize("device_id", GOLDEN)
def test_render_at_141_equals_the_golden_fixture(device_id: str) -> None:
    assert render(get_device(device_id), 141) == read_json(FIXTURES_141 / f"{device_id}.json")


def test_fixture_folder_holds_exactly_the_golden_devices() -> None:
    assert sorted(path.stem for path in FIXTURES_141.glob("*.json")) == sorted(GOLDEN)


@pytest.mark.parametrize(("major", "count"), [(131, 49), (141, 55), (152, 55)])
def test_every_offered_device_renders_with_the_release_fields(major: int, count: int) -> None:
    offered = load_devices(chrome=major)
    assert len(offered) == count
    for entry in offered:
        config = render(entry, major)
        navigator = config["navigator"]
        assert config["chromeVersion"].startswith(f"{major}.0.")
        assert f"Chrome/{major}.0.0.0" in navigator["userAgent"]
        assert "Mozilla/" + navigator["appVersion"] == navigator["userAgent"]
        assert navigator["userAgentData"]["brands"]
        assert TEMPLATE.fullmatch(config["tls"]["templateId"]), entry["id"]
        assert (config["plugins"] == []) == (entry["class"] == "mobile")


NEWER_THAN_131 = (
    "google-pixel-10-android16",
    "google-pixel-10-pro-android16",
    "google-pixel-10-pro-xl-android16",
    "oneplus-13r-android15",
    "samsung-galaxy-s25-android15",
    "samsung-galaxy-s25-ultra-android15",
)


def test_131_offers_every_device_but_the_phones_that_launched_later() -> None:
    offered = {entry["id"] for entry in load_devices(chrome=131)}
    assert {entry["id"] for entry in load_devices()} - offered == set(NEWER_THAN_131)


@pytest.mark.parametrize("device_id", NEWER_THAN_131)
def test_render_refuses_a_phone_newer_than_the_release(device_id: str) -> None:
    with pytest.raises(CatalogError, match=rf"{device_id} launched 2025-.* after Chrome 131"):
        render(get_device(device_id), 131)


def test_refusal_names_both_dates_and_the_majors_that_offer_the_phone() -> None:
    with pytest.raises(CatalogError) as raised:
        render(get_device("google-pixel-10-android16"), 131)
    assert str(raised.value) == (
        "google-pixel-10-android16 launched 2025-08-28, after Chrome 131 reached stable "
        "(2024-11-06); offered at: 141, 152, 159"
    )


def test_render_does_not_change_the_device() -> None:
    entry = get_device("dell-xps-15-9530-win11")
    render(entry, 152)
    assert "userAgent" not in entry["device"]["navigator"]
    assert "chromeVersion" not in entry["device"]


def test_intel_mac_gets_the_x64_template() -> None:
    config = render(get_device("macbook-pro-13-2020-intel-macos13"), 152)
    assert config["tls"] == {"templateId": "chrome-152-mac-x64"}


def test_render_at_unknown_major_lists_the_known_majors() -> None:
    with pytest.raises(CatalogError, match="available: 131, 141, 152"):
        render(get_device("dell-xps-15-9530-win11"), 150)


def test_complete_device_gets_every_profile_field() -> None:
    config = render(get_device(COMPLETE_ID), 152)
    assert config["webgpu"]["info"]["architecture"] == "metal-3"
    assert config["webgl2"]["parameters"]["MAX_3D_TEXTURE_SIZE"] == 2048
    assert config["voices"][0] == {
        "name": "Samantha",
        "lang": "en-US",
        "localService": True,
        "default": True,
        "voiceURI": "Samantha",
    }
    assert "speakEvents" not in config
    assert config["emojiFamily"] == "Apple Color Emoji"
    assert config["genericFonts"]["monospace"] == "Menlo"
    assert config["voiceTiming"]["charsPerSecond"] > 0


def test_device_webgl1_values_win_over_the_gpu_profile() -> None:
    entry = get_device(COMPLETE_ID)
    webgl = render(entry, 152)["webgl"]
    own = entry["device"]["webgl"]
    assert webgl["extensions"] == own["extensions"]
    assert webgl["shaderPrecision"] == own["shaderPrecision"]
    assert all(webgl["parameters"][name] == value for name, value in own["parameters"].items())
    assert webgl["parameters"]["DEPTH_BITS"] == 24
    assert "UNMASKED_RENDERER_WEBGL" not in webgl["parameters"]


def test_phone_gets_its_android_profiles() -> None:
    config = render(get_device("google-pixel-9-android15"), 141)
    assert config["webgpu"]["info"] == {
        "vendor": "arm",
        "architecture": "valhall",
        "device": "",
        "description": "",
        "subgroupMinSize": 16,
        "subgroupMaxSize": 16,
        "isFallbackAdapter": False,
    }
    assert "subgroup-size-control" not in config["webgpu"]["features"]
    assert "maxImmediateSize" not in config["webgpu"]["limits"]
    assert len(config["voices"]) == 73
    assert config["genericFonts"]["monospace"] == "sans-serif-monospace"
    assert config["emojiFamily"] == "Noto Color Emoji"


def test_phone_with_a_blocked_webgpu_adapter_renders_without_webgpu() -> None:
    config = render(get_device("samsung-galaxy-s22-android12"), 141)
    assert "webgpu" not in config
    assert "EXT_color_buffer_float" in config["webgl2"]["extensions"]


def test_macos_version_marker_families_follow_the_device_families() -> None:
    entry = get_device("macbook-air-m1-2020-macos12")
    extra = [item["family"] for item in load_profiles().os["macos-12"]["extraFonts"]]
    assert extra == ["Noto Sans Gunjala Gondi", "Noto Sans Masaram Gondi", "Noto Serif Yezidi"]
    assert render(entry, 141)["fonts"] == entry["device"]["fonts"] + extra
    assert "extraFonts" not in load_profiles().os["windows-11"]


def test_extra_family_the_device_lists_is_added_once(data_copy: Path) -> None:
    path = data_copy / "os" / "macos-12.json"
    profile = read_json(path)
    profile["extraFonts"] = [
        {"family": "Noto Serif Yezidi", "source": "test"},
        {"family": "Helvetica", "source": "test"},
    ]
    write_json(path, profile)
    entry = get_device("macbook-air-m1-2020-macos12", data_copy)
    fonts = render(entry, 141, data_copy)["fonts"]
    assert fonts == entry["device"]["fonts"] + ["Noto Serif Yezidi"]
    assert "Noto Serif Yezidi" not in entry["device"]["fonts"]


def test_os_profile_alone_adds_only_the_os_fields() -> None:
    config = render(get_device("custom-desktop-7600-rx7600-win11"), 152)
    assert config["emojiFamily"] == "Segoe UI Emoji"
    assert "webgl2" not in config
    assert "webgpu" not in config
