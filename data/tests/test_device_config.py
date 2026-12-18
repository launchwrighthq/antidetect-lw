"""Tests for the DeviceConfig model and its camelCase JSON round-trip."""

import pytest
from pydantic import ValidationError

from antidetect_data.device_config import DeviceConfig
from conftest import coherent_config


def test_json_uses_camel_case_keys() -> None:
    raw = coherent_config("windows-desktop").to_json()
    assert '"userAgent"' in raw
    assert '"firstDayOfWeek"' in raw
    assert '"deviceMemory"' in raw
    assert '"user_agent"' not in raw


def test_round_trips_through_json() -> None:
    config = coherent_config("android-phone")
    restored = DeviceConfig.from_json(config.to_json())
    assert restored == config


def test_rejects_an_unknown_field() -> None:
    raw = coherent_config("windows-desktop").to_json()
    broken = raw[:-1] + ', "trackingId": "abc"}'
    with pytest.raises(ValidationError):
        DeviceConfig.from_json(broken)


def test_rejects_a_bad_chrome_version() -> None:
    config = coherent_config("windows-desktop")
    data = config.model_dump(by_alias=True)
    data["chromeVersion"] = "141"
    with pytest.raises(ValidationError):
        DeviceConfig.model_validate(data)


def test_accepts_an_optional_geolocation() -> None:
    data = coherent_config("windows-desktop").model_dump(by_alias=True, exclude_none=True)
    data["geolocation"] = {"latitude": 51.5072, "longitude": -0.1276, "accuracy": 20}
    restored = DeviceConfig.from_json(DeviceConfig.model_validate(data).to_json())
    assert restored.geolocation is not None
    assert restored.geolocation.accuracy == 20
    data["geolocation"]["latitude"] = 91
    with pytest.raises(ValidationError):
        DeviceConfig.model_validate(data)
