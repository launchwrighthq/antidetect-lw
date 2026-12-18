"""The shared types of the leak test (spec docs/specs/2026-11-28-leak-test-skill.md 2.3 to 2.5)."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

Verdict = Literal["pass", "fail", "warn", "broken", "skip", "info"]
Group = Literal["net", "fp", "score", "local"]
# A1 and A2 are the two launches of desktop clone A, B the second desktop clone, P the phone clone.
LaunchId = Literal["A1", "A2", "B", "P"]
Reading = dict[str, Any]


@dataclass(frozen=True)
class Row:
    check: str
    signal: str
    expected: str
    observed: str
    verdict: Verdict
    launch: str = ""
    note: str = ""


def row(
    check: str, signal: str, expected: Any, observed: Any, verdict: Verdict, note: str = ""
) -> Row:
    return Row(check, signal, _cell(expected), _cell(observed), verdict, note=note)


def broken(check: str, signal: str, looked_for: str) -> Row:
    """An empty or failed collection. Never a pass (spec D5)."""
    return Row(check, signal, looked_for, "nothing found", "broken")


def skip(check: str, signal: str, why: str) -> Row:
    return Row(check, signal, "", "", "skip", note=why)


def _cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (list, tuple)):
        return ", ".join(str(v) for v in value)
    return str(value)


@dataclass(frozen=True)
class Exit:
    """The proxy exit of a clone. A field the sources did not give is None."""

    ip: str
    country: str | None = None
    city: str | None = None
    timezone: str | None = None
    latitude: float | None = None
    longitude: float | None = None


@dataclass(frozen=True)
class Host:
    """The host seen with no proxy: public addresses and every local interface address."""

    public_ipv4: str | None
    public_ipv6: str | None
    local_addrs: tuple[str, ...] = ()

    def addresses(self) -> set[str]:
        found = {a for a in (self.public_ipv4, self.public_ipv6) if a}
        return found | set(self.local_addrs)


@dataclass(frozen=True)
class Context:
    launch: LaunchId
    kind: Literal["desktop", "phone"]
    profile_id: str
    config: dict[str, Any]
    exit: Exit
    host: Host
    extensions: tuple[dict[str, Any], ...] = ()
    engine_major: int = 141
    # The base URL of the local probe server (check group local), or None when it does not run.
    local_base_url: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)


class PageLike(Protocol):
    """The part of antidetect_client_python's Session that a collector uses."""

    def navigate(self, url: str, wait: str = ...) -> Any: ...

    def evaluate(self, script: str, arg: Any = None, *, world: str = ...) -> Any: ...

    def content(self) -> str: ...

    def screenshot(self) -> bytes: ...


Collect = Callable[[PageLike, Context], Reading | None]
Judge = Callable[[Reading | None, Context], list[Row]]
# Readings of one check keyed by launch id, for the stability and uniqueness rows (spec R1).
Cross = Callable[[dict[str, Reading | None], dict[str, Context]], list[Row]]


@dataclass(frozen=True)
class Check:
    id: str
    name: str
    group: Group
    url: str
    collect: Collect
    judge: Judge
    cross: Cross | None = None
    # Launch kinds the check runs for. A check that skips a kind gives one skip row there.
    kinds: tuple[str, ...] = ("desktop", "phone")
