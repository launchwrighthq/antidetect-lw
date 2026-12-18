"""Spec D4: each check C1 to C19 is one catalogue entry with a judge test."""

from __future__ import annotations

import re
from pathlib import Path

from leak_test.checks import CATALOGUE

TESTS = Path(__file__).parent
IDS = [f"C{n}" for n in range(1, 20)]


def judge_calls() -> set[str]:
    """The module names that a test calls as <module>.judge(...)."""
    text = "\n".join(path.read_text(encoding="utf-8") for path in TESTS.glob("test_*.py"))
    return set(re.findall(r"\b([a-z_]+)\.judge\(", text))


def test_each_id_is_in_the_catalogue_once() -> None:
    assert sorted(check.id for check in CATALOGUE) == sorted(IDS)


def test_each_check_has_a_judge_test() -> None:
    called = judge_calls()
    missing = [
        check.id
        for check in CATALOGUE
        if check.judge.__module__.rsplit(".", 1)[-1] not in called
    ]
    assert missing == []


def test_each_check_has_a_url_and_a_group() -> None:
    for check in CATALOGUE:
        assert check.url, check.id
        assert check.group in ("net", "fp", "score", "local"), check.id
