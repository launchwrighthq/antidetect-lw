"""Tests for the consistency validator: accept a coherent profile, reject each
mismatch case of spec section 2.8."""

from antidetect_data import validator
from antidetect_data.version import ChromeVersionRange, default_version_range
from conftest import coherent_config

RANGE = default_version_range()


def test_accepts_a_coherent_desktop_profile() -> None:
    report = validator.validate_consistency(coherent_config("windows-desktop"), version_range=RANGE)
    assert report.ok, report.errors


def test_accepts_a_coherent_mobile_profile() -> None:
    report = validator.validate_consistency(coherent_config("android-phone"), version_range=RANGE)
    assert report.ok, report.errors


def test_accepts_when_proxy_country_matches_timezone() -> None:
    config = coherent_config("windows-desktop")
    config.timezone = "America/New_York"
    report = validator.validate_consistency(config, version_range=RANGE, proxy_exit_country="US")
    assert report.ok, report.errors


def test_rejects_os_and_fonts() -> None:
    config = coherent_config("windows-desktop")
    config.fonts = [*config.fonts, "Menlo"]
    report = validator.validate_consistency(config, version_range=RANGE)
    assert validator.CASE_OS_FONTS in report.cases()


def test_rejects_os_and_ua() -> None:
    config = coherent_config("windows-desktop")
    config.navigator.user_agent = (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"  # publish-audit: allow version string
    )
    report = validator.validate_consistency(config, version_range=RANGE)
    assert validator.CASE_OS_UA in report.cases()


def test_rejects_gpu_and_webgl() -> None:
    config = coherent_config("windows-desktop")
    config.webgl.unmasked_vendor = "Qualcomm"
    config.webgl.unmasked_renderer = "ANGLE (Qualcomm, Adreno (TM) 735, OpenGL ES 3.2)"
    report = validator.validate_consistency(config, version_range=RANGE)
    assert validator.CASE_GPU_WEBGL in report.cases()


def test_rejects_version_out_of_range() -> None:
    config = coherent_config("windows-desktop")
    config.chrome_version = "300.0.0.0"
    report = validator.validate_consistency(config, version_range=RANGE)
    assert validator.CASE_VERSION in report.cases()


def test_accepts_version_in_a_wider_range() -> None:
    config = coherent_config("windows-desktop")
    config.chrome_version = "300.0.1.2"
    wider = ChromeVersionRange(base="300.0.1.2")
    report = validator.validate_consistency(config, version_range=wider)
    assert validator.CASE_VERSION not in report.cases()


def test_rejects_ip_and_clock_mismatch() -> None:
    config = coherent_config("windows-desktop")
    config.timezone = "America/New_York"
    report = validator.validate_consistency(config, version_range=RANGE, proxy_exit_country="DE")
    assert validator.CASE_IP_CLOCK in report.cases()


def test_ip_and_clock_passes_with_override() -> None:
    config = coherent_config("windows-desktop")
    config.timezone = "America/New_York"
    report = validator.validate_consistency(
        config, version_range=RANGE, proxy_exit_country="DE", timezone_override="America/New_York"
    )
    assert validator.CASE_IP_CLOCK not in report.cases()


def test_rejects_mobile_without_sensors() -> None:
    config = coherent_config("android-phone")
    config.sensors.available = False
    config.sensors.device_motion = False
    report = validator.validate_consistency(config, version_range=RANGE)
    assert validator.CASE_MOBILE in report.cases()


def test_rejects_desktop_with_sensor_stream() -> None:
    config = coherent_config("windows-desktop")
    config.sensors.available = True
    report = validator.validate_consistency(config, version_range=RANGE)
    assert validator.CASE_MOBILE in report.cases()
