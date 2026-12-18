"""The joint distribution over device samples (spec section 2.3, D4).

The generator samples a device class first, then draws each component from that
class. A class scopes compatibility, so a draw cannot pair a Windows UA with a
macOS GPU. Each pool repeats a component once per sample, so a draw follows the
observed frequency.
"""

import random
from collections.abc import Iterable
from dataclasses import dataclass, field

from antidetect_data.samples import (
    DeviceSample,
    GpuComponent,
    LocaleComponent,
    ModelComponent,
    OsComponent,
    reference_samples,
)


@dataclass
class ClassPools:
    device_class: str
    gpus: list[GpuComponent] = field(default_factory=list)
    oses: list[OsComponent] = field(default_factory=list)
    models: list[ModelComponent] = field(default_factory=list)
    locales: list[LocaleComponent] = field(default_factory=list)

    @property
    def weight(self) -> int:
        return len(self.gpus)

    def add(self, sample: DeviceSample) -> None:
        self.gpus.append(sample.gpu)
        self.oses.append(sample.os)
        self.models.append(sample.model)
        self.locales.append(sample.locale)


class JointModel:
    def __init__(self, classes: dict[str, ClassPools]) -> None:
        if not classes:
            raise ValueError("joint model needs at least one sample")
        self._classes = classes

    @classmethod
    def from_samples(cls, samples: Iterable[DeviceSample]) -> "JointModel":
        classes: dict[str, ClassPools] = {}
        for sample in samples:
            pool = classes.setdefault(sample.device_class, ClassPools(sample.device_class))
            pool.add(sample)
        return cls(classes)

    @classmethod
    def from_reference(cls) -> "JointModel":
        return cls.from_samples(reference_samples())

    def class_names(self) -> list[str]:
        return sorted(self._classes)

    def pools(self, device_class: str) -> ClassPools:
        return self._classes[device_class]

    def sample_class(self, rng: random.Random) -> ClassPools:
        pools = list(self._classes.values())
        weights = [pool.weight for pool in pools]
        return rng.choices(pools, weights=weights, k=1)[0]
