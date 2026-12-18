"""Check group score: C15 to C18 of spec 2.4, the scoring sites."""

from __future__ import annotations

from leak_test.checks import score_browserscan, score_creepjs, score_pixelscan, score_sannysoft
from leak_test.model import Check

CHECKS: tuple[Check, ...] = (
    score_creepjs.CHECK,
    score_pixelscan.CHECK,
    score_browserscan.CHECK,
    score_sannysoft.CHECK,
)
