"""Tests for the device profile record model."""

import pytest
from pydantic import ValidationError

from antidetect_data.device_profile import DEVICE_SOURCES, DeviceProfileRecord


def make_record(**overrides: object) -> DeviceProfileRecord:
    base: dict[str, object] = {
        "id": "dev-1",
        "device_class": "windows-laptop",
        "os": "Windows",
        "chrome_version": "141.0.7390.54",
        "valid_version_min": "141.0.0.0",  # publish-audit: allow version string
        "valid_version_max": "141.9999.9999.9999",
        "source": "generator",
        "collected_at": "2026-11-18T00:00:00Z",
        "config_json": "{}",
    }
    base.update(overrides)
    return DeviceProfileRecord(**base)


def test_accepts_a_valid_record() -> None:
    record = make_record()
    assert record.source in DEVICE_SOURCES
    assert record.needs_version_bump is False


def test_rejects_an_unknown_source() -> None:
    with pytest.raises(ValidationError):
        make_record(source="scraper")


def test_round_trips_through_json() -> None:
    record = make_record(source="collector")
    restored = DeviceProfileRecord.model_validate_json(record.model_dump_json())
    assert restored == record
