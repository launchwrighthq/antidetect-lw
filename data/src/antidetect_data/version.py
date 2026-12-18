"""The presentable Chrome version range (spec section 2.3 and 2.9, D5).

The engine presents a claimed Chrome version only within the range its base
Chromium can render in every signal. The generator reads this range and never
issues a profile outside it. A newer base widens the range and flags older
profiles for a bump.
"""

import random
from dataclasses import dataclass, field


def parse_version(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in version.split("."))


@dataclass(frozen=True)
class ChromeVersionRange:
    base: str
    presentable: tuple[str, ...] = field(default=())

    @property
    def major(self) -> int:
        return parse_version(self.base)[0]

    @property
    def valid_min(self) -> str:
        return f"{self.major}.0.0.0"

    @property
    def valid_max(self) -> str:
        return f"{self.major}.9999.9999.9999"

    def contains(self, version: str) -> bool:
        value = parse_version(version)
        return parse_version(self.valid_min) <= value <= parse_version(self.valid_max)

    def sample(self, rng: random.Random) -> str:
        options = self.presentable or (self.base,)
        return rng.choice(options)


def default_version_range() -> ChromeVersionRange:
    base = "141.0.7390.54"
    return ChromeVersionRange(base=base, presentable=(base, "141.0.7390.47", "141.0.7339.207"))
