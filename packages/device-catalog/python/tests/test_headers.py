import dataclasses

import pytest

from antidetect_device_catalog import CatalogError, Headers, get_device, headers, load_devices


def test_windows_device_at_152_gives_the_spec_headers() -> None:
    assert headers(get_device("dell-xps-15-9530-win11"), 152) == Headers(
        user_agent=(
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36"
        ),
        sec_ch_ua='"Chromium";v="152", "Not?A_Brand";v="24", "Google Chrome";v="152"',
        sec_ch_ua_mobile="?0",
        sec_ch_ua_platform='"Windows"',
        impersonate="chrome152",
        sec_ch_ua_model='""',
        sec_ch_ua_platform_version='"15.0.0"',
        sec_ch_ua_full_version_list=(
            '"Chromium";v="152.0.7977.54", "Not?A_Brand";v="24.0.0.0", '
            '"Google Chrome";v="152.0.7977.54"'
        ),
    )


def test_headers_are_frozen() -> None:
    sent = headers(get_device("dell-xps-15-9530-win11"), 152)
    with pytest.raises(dataclasses.FrozenInstanceError):
        sent.impersonate = "chrome141"  # type: ignore[misc]


def test_macos_device_gives_the_macos_target() -> None:
    sent = headers(get_device("macbook-pro-14-m3-2023-macos15"), 152)
    assert sent.impersonate == "chrome152_macos"
    assert sent.sec_ch_ua_platform == '"macOS"'


def test_linux_device_gives_the_desktop_target() -> None:
    sent = headers(get_device("custom-desktop-13400-rtx4060-ubuntu2404"), 152)
    assert (sent.impersonate, sent.sec_ch_ua_platform) == ("chrome152", '"Linux"')


def test_android_device_at_131_gives_the_android_target() -> None:
    assert headers(get_device("google-pixel-9-android15"), 131) == Headers(
        user_agent=(
            "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
        ),
        sec_ch_ua='"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
        sec_ch_ua_mobile="?1",
        sec_ch_ua_platform='"Android"',
        impersonate="chrome131_android",
        sec_ch_ua_model='"Pixel 9"',
        sec_ch_ua_platform_version='"15.0.0"',
        sec_ch_ua_full_version_list=(
            '"Google Chrome";v="131.0.6778.39", "Chromium";v="131.0.6778.39", '
            '"Not_A Brand";v="24.0.0.0"'
        ),
    )


def test_every_phone_that_131_offers_gets_the_android_target() -> None:
    phones = [entry for entry in load_devices(chrome=131) if entry["platform"] == "Android"]
    assert len(phones) == 20
    for entry in phones:
        sent = headers(entry, 131)
        model = entry["device"]["navigator"]["userAgentData"]["model"]
        assert (sent.impersonate, sent.sec_ch_ua_mobile) == ("chrome131_android", "?1")
        assert sent.sec_ch_ua_model == f'"{model}"' and model


@pytest.mark.parametrize("major", [141, 152])
def test_android_device_without_a_target_is_refused_by_name(major: int) -> None:
    with pytest.raises(CatalogError) as raised:
        headers(get_device("google-pixel-9-android15"), major)
    assert str(raised.value) == (
        f"no curl_cffi target for google-pixel-9-android15 (Android) at Chrome {major}; "
        "Android has a target at: 131"
    )


def test_phone_newer_than_the_release_gets_no_headers() -> None:
    with pytest.raises(CatalogError) as raised:
        headers(get_device("samsung-galaxy-s25-android15"), 131)
    assert str(raised.value) == (
        "samsung-galaxy-s25-android15 launched 2025-02-07, after Chrome 131 reached stable "
        "(2024-11-06); offered at: 141, 152, 159"
    )


def test_windows_device_at_131_has_no_target() -> None:
    with pytest.raises(CatalogError, match=r"\(Windows\) at Chrome 131; .* a target at: 152$"):
        headers(get_device("dell-xps-15-9530-win11"), 131)


@pytest.mark.parametrize("entry", load_devices(), ids=lambda entry: entry["id"])
def test_every_device_at_141_is_refused(entry: dict) -> None:
    with pytest.raises(CatalogError, match=rf"\({entry['platform']}\) at Chrome 141"):
        headers(entry, 141)
