"""Tests for the SQLite device store round-trip."""

import random
from pathlib import Path

from antidetect_data.collector_sample import CollectorSampleRecord
from antidetect_data.generator import Generator, build_record
from antidetect_data.joint_model import JointModel
from antidetect_data.samples import reference_samples
from antidetect_data.store import DeviceStore
from antidetect_data.version import default_version_range
from conftest import coherent_config


def _store(tmp_path: Path) -> DeviceStore:
    return DeviceStore(tmp_path / "device.db")


def _record(device_class: str, seed: int = 3):
    generator = Generator(
        JointModel.from_samples([s for s in reference_samples() if s.device_class == device_class]),
        default_version_range(),
    )
    generated = generator.generate(random.Random(seed))
    return build_record(generated, default_version_range(), collected_at="2026-11-18T00:00:00Z")


def test_device_profile_round_trips(tmp_path: Path) -> None:
    store = _store(tmp_path)
    record = _record("windows-desktop")
    store.add_device_profile(record)
    loaded = store.get_device_profile(record.id)
    assert loaded == record


def test_missing_device_profile_is_none(tmp_path: Path) -> None:
    store = _store(tmp_path)
    assert store.get_device_profile("absent") is None


def test_list_device_profiles_filters_by_class(tmp_path: Path) -> None:
    store = _store(tmp_path)
    windows = _record("windows-desktop", seed=1)
    android = _record("android-phone", seed=2)
    store.add_device_profile(windows)
    store.add_device_profile(android)
    listed = store.list_device_profiles(device_class="android-phone")
    assert [r.id for r in listed] == [android.id]
    assert len(store.list_device_profiles()) == 2


def test_collector_sample_round_trips(tmp_path: Path) -> None:
    store = _store(tmp_path)
    config = coherent_config("mac-laptop")
    sample = CollectorSampleRecord(
        id="sample-1",
        device_class="mac-laptop",
        collected_at="2026-11-18T00:00:00Z",
        surface_json=config.to_json(),
    )
    store.add_collector_sample(sample)
    loaded = store.get_collector_sample("sample-1")
    assert loaded == sample
    assert [s.id for s in store.list_collector_samples("mac-laptop")] == ["sample-1"]
