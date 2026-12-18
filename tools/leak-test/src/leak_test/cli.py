"""The leak-test command (spec 2.2). main() returns the exit code."""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path

from antidetect_client_python.transport import Transport

from leak_test import context, plan, report, runner
from leak_test.model import Check

DEFAULT_CORE = "http://127.0.0.1:4765"
DEFAULT_OUT = Path.home() / ".antidetect-lw" / "leak-tests"
GROUPS = ("net", "fp", "score", "local")
EXIT_NOT_STARTED = 3
CORE_TIMEOUT_S = 60.0


class UsageError(Exception):
    pass


class Parser(argparse.ArgumentParser):
    """argparse exits 2 on a bad option, which this tool uses for broken rows. A bad option is a
    run that could not start (exit 3)."""

    def error(self, message: str) -> None:  # type: ignore[override]
        raise UsageError(message)


def build_parser() -> Parser:
    parser = Parser(
        prog="leak-test",
        description="Test hidden clones of a profile on the check sites, one verdict per signal.",
    )
    parser.add_argument("--from", dest="source", required=True, help="source profile id")
    parser.add_argument(
        "--core", default=DEFAULT_CORE, help=f"core base URL (default {DEFAULT_CORE})"
    )
    picks = parser.add_mutually_exclusive_group()
    picks.add_argument("--checks", help="comma-separated check ids, such as C1,C3")
    picks.add_argument("--groups", help=f"comma-separated groups of {','.join(GROUPS)}")
    parser.add_argument(
        "--desktop-device", help="device id of the desktop clones (default: source)"
    )
    parser.add_argument(
        "--phone-device", help="device id of the phone clone (default: first Android)"
    )
    parser.add_argument("--no-phone", action="store_true", help="test no phone clone")
    parser.add_argument(
        "--out", type=Path, default=DEFAULT_OUT, help=f"report root (default {DEFAULT_OUT})"
    )
    parser.add_argument("--keep-profiles", action="store_true", help="do not delete the clones")
    return parser


def split(value: str) -> list[str]:
    return [part.strip() for part in value.split(",") if part.strip()]


def select_checks(
    catalogue: Sequence[Check], checks: str | None, groups: str | None
) -> list[Check]:
    if checks:
        wanted = split(checks)
        unknown = sorted(set(wanted) - {check.id for check in catalogue})
        if unknown:
            raise UsageError(f"no check {', '.join(unknown)} in the catalogue")
        return [check for check in catalogue if check.id in wanted]
    if groups:
        wanted = split(groups)
        unknown = sorted(set(wanted) - set(GROUPS))
        if unknown:
            raise UsageError(f"no group {', '.join(unknown)}; the groups are {', '.join(GROUPS)}")
        return [check for check in catalogue if check.group in wanted]
    return list(catalogue)


def log(message: str) -> None:
    print(f"leak-test: {message}", file=sys.stderr, flush=True)


def catalogue() -> tuple[Check, ...]:
    # Imported at call time, so a test of the runner replaces the catalogue without loading it.
    from leak_test.checks import CATALOGUE

    return CATALOGUE


def main(argv: Sequence[str] | None = None) -> int:
    try:
        args = build_parser().parse_args(argv)
        checks = select_checks(catalogue(), args.checks, args.groups)
    except UsageError as error:
        log(str(error))
        return EXIT_NOT_STARTED
    try:
        return run(args, checks)
    except plan.StartError as error:
        log(f"the run could not start: {error}")
        return EXIT_NOT_STARTED


def run(args: argparse.Namespace, checks: list[Check]) -> int:
    options = plan.PlanOptions(
        source_id=args.source,
        desktop_device=args.desktop_device,
        phone_device=args.phone_device,
        phone=not args.no_phone,
        keep_profiles=args.keep_profiles,
    )
    started = datetime.now(UTC)
    run_dir = args.out / started.strftime("%Y-%m-%dT%H%M%SZ")
    transport = Transport(args.core, CORE_TIMEOUT_S)
    core = plan.Core(transport)
    try:
        plan.check_core(core, args.core)
        host = context.host_addresses(log)
        with plan.clone_set(core, options, log) as launches:
            contexts = context.ContextSource(core, host, None)
            result = runner.run(
                core,
                launches,
                checks,
                contexts.for_launch,
                lambda profile_id: plan.attach_session(core, profile_id),
                lambda profile_id: context.engine_config(profile_id),
                run_dir,
                log,
            )
    finally:
        transport.close()
    return finish(args, run_dir, started, checks, result)


def finish(
    args: argparse.Namespace,
    run_dir: Path,
    started: datetime,
    checks: list[Check],
    result: runner.RunResult,
) -> int:
    previous = report.find_previous(args.out, run_dir)
    meta = {"source_profile": args.source, "core": args.core, "checks": [c.id for c in checks]}
    time = started.isoformat(timespec="seconds")
    report.write(run_dir, time, meta, result.rows, result.contexts, previous)
    print(report.summary(result.rows, result.contexts, run_dir, previous))
    return report.exit_code(result.rows)
