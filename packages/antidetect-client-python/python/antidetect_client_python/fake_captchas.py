"""The captcha tools of FakeSession and FakeTab (captcha-solvers spec 2.11, puzzle mode spec 2.7).

add_captcha puts a challenge on the tab's page. captcha_state lists the challenges. solve_captcha
takes the first one: with no entry in covering it answers no-solver, else the first entry
solves it in one attempt and the challenge leaves the page. With no challenge it answers gone.
answer(tool, result) overrides either tool, for a failed run or a provider error code.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from .fake_page import Handler

# The solvers whose only chain entry is puzzle (captcha puzzle mode spec 2.2).
_PUZZLE_ONLY = ("builtin", "claude-vision", "openai-vision")


def scripted_covering(covered_by: Sequence[str],
                      covering: Sequence[Mapping[str, str]] | None) -> list[dict[str, str]]:
    """The given entries, else one entry per id of covered_by in its default mode."""
    if covering is not None:
        return [{"id": entry["id"], "mode": entry["mode"]} for entry in covering]
    return [{"id": solver, "mode": "puzzle" if solver in _PUZZLE_ONLY else "token"}
            for solver in covered_by]


def covered_ids(covering: Sequence[Mapping[str, str]]) -> list[str]:
    """The ids of the entries, each once, in order."""
    return list(dict.fromkeys(entry["id"] for entry in covering))


class FakeCaptchas:
    def __init__(self) -> None:
        self.challenges: list[dict[str, Any]] = []

    def tools(self) -> dict[str, Handler]:
        return {
            "captcha_state": lambda args: {"challenges": [_copy(c) for c in self.challenges]},
            "solve_captcha": lambda args: self._solve(),
        }

    def _solve(self) -> dict[str, Any]:
        if not self.challenges:
            return _result("gone", None, None, 0)
        challenge = self.challenges[0]
        if not challenge["covering"]:
            return _result("no-solver", challenge["kind"], None, 0)
        self.challenges.pop(0)
        return _result("solved", challenge["kind"], challenge["covering"][0], 1)


def _copy(challenge: dict[str, Any]) -> dict[str, Any]:
    return {**challenge, "coveredBy": list(challenge["coveredBy"]),
            "covering": [dict(entry) for entry in challenge["covering"]]}


def _result(outcome: str, kind: str | None, entry: Mapping[str, str] | None,
            attempts: int) -> dict[str, Any]:
    return {"outcome": outcome, "kind": kind,
            "solverId": entry["id"] if entry else None, "mode": entry["mode"] if entry else None,
            "attempts": attempts, "errorCode": None}
