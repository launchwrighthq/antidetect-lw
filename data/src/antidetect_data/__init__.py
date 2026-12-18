"""Antidetect LW device data package (spec section 2.3).

This package holds the device database over the contracts schema, the public
collector, the joint-distribution generator, the consistency validator and the
self-test runner. The schema lives in the contracts package at
contracts/db/device-schema.sql.
"""

from antidetect_data.collector_sample import CollectorSampleRecord
from antidetect_data.device_config import DeviceConfig
from antidetect_data.device_profile import DEVICE_SOURCES, DeviceProfileRecord
from antidetect_data.generator import GeneratedProfile, Generator, build_record
from antidetect_data.joint_model import JointModel
from antidetect_data.selftest import (
    SelfTestReport,
    SelfTestRunner,
    SiteObservation,
    recorded_visitor,
)
from antidetect_data.store import DeviceStore
from antidetect_data.validator import ConsistencyReport, validate_consistency
from antidetect_data.version import ChromeVersionRange, default_version_range

__all__ = [
    "DEVICE_SOURCES",
    "ChromeVersionRange",
    "CollectorSampleRecord",
    "ConsistencyReport",
    "DeviceConfig",
    "DeviceProfileRecord",
    "DeviceStore",
    "GeneratedProfile",
    "Generator",
    "JointModel",
    "SelfTestReport",
    "SelfTestRunner",
    "SiteObservation",
    "build_record",
    "default_version_range",
    "recorded_visitor",
    "validate_consistency",
]
