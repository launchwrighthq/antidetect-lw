"""Tests for the generator: internal consistency and determinism."""

import random

from antidetect_data.generator import Generator, build_record
from antidetect_data.validator import validate_consistency
from antidetect_data.version import default_version_range


def test_generated_profiles_pass_the_validator() -> None:
    generator = Generator.from_reference()
    version_range = default_version_range()
    seen: set[str] = set()
    for seed in range(200):
        generated = generator.generate(random.Random(seed))
        report = validate_consistency(generated.config, version_range=version_range)
        assert report.ok, (generated.device_class, report.errors)
        seen.add(generated.device_class)
    assert len(seen) >= 3


def test_generator_is_deterministic() -> None:
    generator = Generator.from_reference()
    first = generator.generate(random.Random(42))
    second = generator.generate(random.Random(42))
    assert first.config.to_json() == second.config.to_json()
    assert first.profile_id == second.profile_id


def test_build_record_sets_source_and_range() -> None:
    generator = Generator.from_reference()
    version_range = default_version_range()
    generated = generator.generate(random.Random(1))
    record = build_record(generated, version_range, collected_at="2026-11-18T00:00:00Z")
    assert record.source == "generator"
    assert record.valid_version_min == version_range.valid_min
    assert record.valid_version_max == version_range.valid_max
    assert version_range.contains(record.chrome_version)
    assert record.config_json


def test_android_profile_is_mobile_and_arm() -> None:
    generator = Generator.from_reference()
    for seed in range(100):
        generated = generator.generate(random.Random(seed))
        if generated.device_class != "android-phone":
            continue
        ua_data = generated.config.navigator.user_agent_data
        assert ua_data.mobile is True
        assert ua_data.architecture == "arm"
        assert generated.config.sensors.available is True
        return
    raise AssertionError("no android profile generated in 100 seeds")
