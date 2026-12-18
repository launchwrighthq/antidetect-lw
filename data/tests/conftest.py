"""Shared test helpers: coherent device configs per class."""

import random

from antidetect_data.device_config import DeviceConfig
from antidetect_data.generator import Generator
from antidetect_data.joint_model import JointModel
from antidetect_data.samples import reference_samples
from antidetect_data.version import default_version_range


def model_for_class(device_class: str) -> JointModel:
    samples = [s for s in reference_samples() if s.device_class == device_class]
    return JointModel.from_samples(samples)


def coherent_config(device_class: str, seed: int = 0) -> DeviceConfig:
    generator = Generator(model_for_class(device_class), default_version_range())
    return generator.generate(random.Random(seed)).config
