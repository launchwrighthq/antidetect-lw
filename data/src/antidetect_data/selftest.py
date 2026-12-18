"""The self-test runner (spec section 2.8, D13).

It visits public detection sites, records each site's verdict and failing
signals, and combines them into one trust score with a date. A real run visits a
launched profile through an injected visitor; a test passes a recorded visitor,
so the runner needs no browser. The pass threshold is open (Q4), so the runner
records raw scores and lets the caller set the threshold.
"""

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

DETECTION_SITES = ("creepjs", "browserleaks", "pixelscan", "amiunique")

PASS = "pass"
WARN = "warn"
FAIL = "fail"


@dataclass(frozen=True)
class SiteObservation:
    site: str
    score: int
    failing_signals: list[str] = field(default_factory=list)
    raw: dict = field(default_factory=dict)


@dataclass(frozen=True)
class SiteVerdict:
    site: str
    verdict: str
    score: int
    failing_signals: list[str]


@dataclass(frozen=True)
class SelfTestReport:
    run_at: str
    trust_score: int
    verdicts: list[SiteVerdict]

    def failing_signals(self) -> list[str]:
        signals: list[str] = []
        for verdict in self.verdicts:
            for signal in verdict.failing_signals:
                label = f"{verdict.site}: {signal}"
                if label not in signals:
                    signals.append(label)
        return signals


SiteVisitor = Callable[[str], SiteObservation]


class SelfTestRunner:
    def __init__(
        self,
        sites: tuple[str, ...] = DETECTION_SITES,
        pass_threshold: int = 80,
        warn_threshold: int = 50,
    ) -> None:
        if warn_threshold > pass_threshold:
            raise ValueError("warn threshold cannot exceed pass threshold")
        self._sites = sites
        self._pass = pass_threshold
        self._warn = warn_threshold

    def _verdict(self, observation: SiteObservation) -> SiteVerdict:
        if observation.score >= self._pass:
            label = PASS
        elif observation.score >= self._warn:
            label = WARN
        else:
            label = FAIL
        return SiteVerdict(
            site=observation.site,
            verdict=label,
            score=observation.score,
            failing_signals=list(observation.failing_signals),
        )

    def run(self, visitor: SiteVisitor, *, run_at: str | None = None) -> SelfTestReport:
        verdicts = [self._verdict(visitor(site)) for site in self._sites]
        scores = [verdict.score for verdict in verdicts]
        trust = round(sum(scores) / len(scores)) if scores else 0
        stamp = run_at or datetime.now(UTC).isoformat()
        return SelfTestReport(run_at=stamp, trust_score=trust, verdicts=verdicts)


def recorded_visitor(recorded: dict[str, SiteObservation]) -> SiteVisitor:
    def visit(site: str) -> SiteObservation:
        if site not in recorded:
            raise KeyError(f"no recorded observation for site: {site}")
        return recorded[site]

    return visit


def load_fixture(path: Path) -> dict[str, SiteObservation]:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    observations: dict[str, SiteObservation] = {}
    for site, entry in data.items():
        observations[site] = SiteObservation(
            site=site,
            score=int(entry["score"]),
            failing_signals=list(entry.get("failingSignals", [])),
            raw=dict(entry.get("raw", {})),
        )
    return observations
