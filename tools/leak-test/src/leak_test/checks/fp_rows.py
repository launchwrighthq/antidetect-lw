"""Row builders shared by the fp judges: one compared value, and the R1 cross rows."""

from __future__ import annotations

from typing import Any

from leak_test.model import Context, Cross, Reading, Row, broken, row, skip


def compare(check: str, signal: str, want: Any, got: Any, looked_for: str) -> Row:
    """pass when got equals want. No config value is skip, no page value is broken (D5)."""
    if want is None:
        return skip(check, signal, f"the config has no value for {signal}")
    if got is None:
        return broken(check, signal, looked_for)
    return row(check, signal, want, got, "pass" if got == want else "fail")


def text(value: Any) -> str:
    """A config value as browserleaks prints it: true and false in lower case."""
    if isinstance(value, bool):
        return str(value).lower()
    return str(value)


def stability_cross(check: str, field: str, unique: bool) -> Cross:
    """Spec R1: field is equal across A1 and A2, and, when unique, differs between A1 and B."""

    def cross(readings: dict[str, Reading | None], contexts: dict[str, Context]) -> list[Row]:
        a1, a2, b = (_field(readings.get(launch), field) for launch in ("A1", "A2", "B"))
        rows = [_pair(check, f"{field} stable A1 vs A2", a1, a2, same=True)]
        if unique:
            rows.append(_pair(check, f"{field} unique A vs B", a1, b, same=False))
        return rows

    return cross


def _field(reading: Reading | None, field: str) -> Any:
    return reading.get(field) if isinstance(reading, dict) else None


def _pair(check: str, signal: str, first: Any, second: Any, same: bool) -> Row:
    if first in (None, "") or second in (None, ""):
        return broken(check, signal, "a reading from both launches")
    verdict = "pass" if (first == second) == same else "fail"
    return row(check, signal, "equal" if same else "different", f"{first} / {second}", verdict)
