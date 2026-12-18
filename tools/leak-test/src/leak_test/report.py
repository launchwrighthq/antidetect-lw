"""report.md, report.json, the stdout summary and the rerun diff (spec 2.6, D5, D6)."""

from __future__ import annotations

import ipaddress
import json
from collections.abc import Iterable, Sequence
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from leak_test.model import Context, Row

VERDICTS = ("pass", "fail", "warn", "broken", "skip", "info")
LAUNCH_ORDER = ("A1", "A2", "B", "P", "cross")
CELL_LIMIT = 120
COLUMNS = ("check", "signal", "expected", "observed", "verdict")


@dataclass(frozen=True)
class Change:
    check: str
    launch: str
    signal: str
    before: str
    after: str


@dataclass(frozen=True)
class Previous:
    time: str
    rows: list[dict[str, Any]]


def exit_code(rows: Iterable[Row]) -> int:
    """Spec 2.2: 1 with a fail row, 2 with broken rows and no fail, else 0."""
    verdicts = {row.verdict for row in rows}
    if "fail" in verdicts:
        return 1
    if "broken" in verdicts:
        return 2
    return 0


def counts(rows: Iterable[Row]) -> dict[str, int]:
    found = dict.fromkeys(VERDICTS, 0)
    for row in rows:
        found[row.verdict] += 1
    return found


def cell(value: str) -> str:
    flat = " ".join(str(value).split()).replace("|", "\\|")
    return flat if len(flat) <= CELL_LIMIT else flat[: CELL_LIMIT - 3] + "..."


def mask_ip(address: str) -> str:
    """The first two octets of an IPv4 address, or the first two groups of an IPv6 address."""
    parsed = ipaddress.ip_address(address)
    if parsed.version == 4:
        return ".".join(address.split(".")[:2] + ["x", "x"])
    groups = [f"{int(group, 16):x}" for group in parsed.exploded.split(":")[:2]]
    return ":".join([*groups, "x"])


def find_previous(out_root: Path, run_dir: Path) -> Previous | None:
    """The newest report.json under out_root from a folder older than run_dir."""
    earlier = sorted(
        path
        for path in out_root.glob("*/report.json")
        if path.parent.name < run_dir.name and path.parent != run_dir
    )
    if not earlier:
        return None
    data = json.loads(earlier[-1].read_text(encoding="utf-8"))
    return Previous(time=data["time"], rows=data["rows"])


def diff(previous: Previous, rows: Sequence[Row]) -> list[Change]:
    """The rows whose verdict changed, keyed by check, launch and signal."""
    before = {(r["check"], r["launch"], r["signal"]): r["verdict"] for r in previous.rows}
    changes = []
    for row in rows:
        old = before.get((row.check, row.launch, row.signal))
        if old is not None and old != row.verdict:
            changes.append(Change(row.check, row.launch, row.signal, old, row.verdict))
    return changes


def report_json(
    time: str, meta: dict[str, Any], rows: Sequence[Row], contexts: dict[str, Context]
) -> str:
    launches = {
        launch: {
            "kind": ctx.kind,
            "profile_id": ctx.profile_id,
            "device_id": ctx.extra.get("device_id"),
            "engine_major": ctx.engine_major,
            "exit": asdict(ctx.exit),
        }
        for launch, ctx in contexts.items()
    }
    data = {
        "time": time,
        **meta,
        "counts": counts(rows),
        "launches": launches,
        "rows": [asdict(row) for row in rows],
    }
    return json.dumps(data, indent=1, ensure_ascii=False) + "\n"


def report_md(time: str, rows: Sequence[Row], previous: Previous | None) -> str:
    total = counts(rows)
    lines = [f"# Leak test {time}", "", ", ".join(f"{total[v]} {v}" for v in VERDICTS), ""]
    for launch in launch_ids(rows):
        lines += [
            f"## {launch}",
            "",
            table_head(),
            *table_rows(r for r in rows if r.launch == launch),
        ]
        lines.append("")
    if previous is not None:
        lines += changed_section(previous, rows)
    return "\n".join(lines).rstrip() + "\n"


def launch_ids(rows: Sequence[Row]) -> list[str]:
    seen = list(dict.fromkeys(row.launch for row in rows))
    known = [launch for launch in LAUNCH_ORDER if launch in seen]
    return known + [launch for launch in seen if launch not in LAUNCH_ORDER]


def table_head() -> str:
    return "| " + " | ".join(COLUMNS) + " |\n|" + "---|" * len(COLUMNS)


def table_rows(rows: Iterable[Row]) -> list[str]:
    out = []
    for row in rows:
        observed = row.observed if not row.note else f"{row.observed} ({row.note})".strip()
        cells = (row.check, row.signal, row.expected, observed, row.verdict)
        out.append("| " + " | ".join(cell(c) for c in cells) + " |")
    return out


def changed_section(previous: Previous, rows: Sequence[Row]) -> list[str]:
    changes = diff(previous, rows)
    lines = [f"## Changed since {previous.time}", ""]
    if not changes:
        return [*lines, "No verdict changed.", ""]
    lines += ["| check | launch | signal | before | after |", "|---|---|---|---|---|"]
    for c in changes:
        lines.append(
            "| "
            + " | ".join(cell(v) for v in (c.check, c.launch, c.signal, c.before, c.after))
            + " |"
        )
    return [*lines, ""]


def write(
    run_dir: Path,
    time: str,
    meta: dict[str, Any],
    rows: Sequence[Row],
    contexts: dict[str, Context],
    previous: Previous | None,
) -> None:
    run_dir.mkdir(parents=True, exist_ok=True)
    (run_dir / "report.json").write_text(report_json(time, meta, rows, contexts), encoding="utf-8")
    (run_dir / "report.md").write_text(report_md(time, rows, previous), encoding="utf-8")


def sensitive_addresses(contexts: dict[str, Context]) -> set[str]:
    found: set[str] = set()
    for ctx in contexts.values():
        found.add(ctx.exit.ip)
        found |= ctx.host.addresses()
    return found


def masked(text: str, addresses: Iterable[str]) -> str:
    for address in sorted(addresses, key=len, reverse=True):
        text = text.replace(address, mask_ip(address))
    return text


def summary(
    rows: Sequence[Row], contexts: dict[str, Context], run_dir: Path, previous: Previous | None
) -> str:
    """The stdout text. No address of the exit or the host shows in full (spec 2.6)."""
    total = counts(rows)
    lines = ["leak test: " + ", ".join(f"{total[v]} {v}" for v in VERDICTS)]
    exits = {(ctx.exit.ip, ctx.exit.country) for ctx in contexts.values()}
    lines += [
        f"proxy exit {ip} ({country or 'country unknown'})"
        for ip, country in sorted(exits, key=str)
    ]
    for row in rows:
        if row.verdict in ("fail", "warn", "broken"):
            note = f" ({cell(row.note)})" if row.note else ""
            lines.append(
                f"{row.verdict:6} {row.launch:5} {row.check} {row.signal}: expected "
                f"{cell(row.expected)}, observed {cell(row.observed)}{note}"
            )
    if previous is not None:
        lines.append(f"changed since {previous.time}: {len(diff(previous, rows))} rows")
    lines.append(f"report: {run_dir / 'report.md'}")
    return masked("\n".join(lines), sensitive_addresses(contexts))
