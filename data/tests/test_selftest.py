"""Tests for the self-test runner over a recorded fixture."""

from pathlib import Path

import pytest

from antidetect_data.selftest import (
    DETECTION_SITES,
    SelfTestRunner,
    SiteObservation,
    load_fixture,
    recorded_visitor,
)

FIXTURE = Path(__file__).parent / "fixtures" / "selftest_desktop.json"


def test_runs_each_site_and_combines_the_score() -> None:
    recorded = load_fixture(FIXTURE)
    report = SelfTestRunner().run(recorded_visitor(recorded), run_at="2026-11-18T00:00:00Z")
    assert [v.site for v in report.verdicts] == list(DETECTION_SITES)
    assert report.trust_score == round((92 + 88 + 41 + 70) / 4)
    assert report.run_at == "2026-11-18T00:00:00Z"


def test_verdict_labels_follow_thresholds() -> None:
    recorded = load_fixture(FIXTURE)
    report = SelfTestRunner(pass_threshold=80, warn_threshold=50).run(recorded_visitor(recorded))
    labels = {v.site: v.verdict for v in report.verdicts}
    assert labels["creepjs"] == "pass"
    assert labels["amiunique"] == "warn"
    assert labels["pixelscan"] == "fail"


def test_low_score_names_the_failing_signal() -> None:
    recorded = load_fixture(FIXTURE)
    report = SelfTestRunner().run(recorded_visitor(recorded))
    assert "pixelscan: timezone mismatch" in report.failing_signals()


def test_missing_site_raises() -> None:
    recorded = {"creepjs": SiteObservation(site="creepjs", score=90)}
    with pytest.raises(KeyError):
        SelfTestRunner().run(recorded_visitor(recorded))
