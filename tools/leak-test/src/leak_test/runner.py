"""Runs the selected checks on each launch, then the cross checks over all launches (spec 2.3)."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

from antidetect_client_python import AntidetectError

from leak_test import plan
from leak_test.context import EngineConfigError, with_engine_config
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, skip
from leak_test.plan import Core, Launch, Log

PAGE_TEXT_SCRIPT = "document.body ? document.body.innerText : ''"
NOTE_LIMIT = 300
IP_CHECK_ID = "C1"
ENGINE_CONFIG_SIGNAL = "engine device config"
ENGINE_CONFIG_LOOKED_FOR = "the --antidetect-device-config arg of the engine process"

BuildContext = Callable[[Launch], Context]
Attach = Callable[[str], PageLike]
EngineConfig = Callable[[str], dict[str, Any]]
Readings = dict[str, dict[str, Reading | None]]


@dataclass
class RunResult:
    rows: list[Row] = field(default_factory=list)
    contexts: dict[str, Context] = field(default_factory=dict)


def run(
    core: Core,
    launches: Sequence[Launch],
    checks: Sequence[Check],
    build_context: BuildContext,
    attach: Attach,
    engine_config: EngineConfig,
    run_dir: Path,
    log: Log,
) -> RunResult:
    result = RunResult()
    readings: Readings = {check.id: {} for check in checks}
    for launch in launches:
        visit = Visit(checks, build_context(launch), run_dir / launch.id, readings, log)
        result.rows += run_launch(core, launch, attach, engine_config, visit)
        result.contexts[launch.id] = visit.ctx
    result.rows += cross_rows(checks, readings, result.contexts)
    return result


def run_launch(
    core: Core, launch: Launch, attach: Attach, engine_config: EngineConfig, visit: Visit
) -> list[Row]:
    """Launch hidden, attach, read the engine config, visit every check, stop. A launch the core
    refuses, or an engine config that cannot be read, is one broken row, and the run goes on with
    the next launch. A missing hidden display stops the run (StartError)."""
    try:
        plan.launch_hidden(core, launch.profile_id)
    except AntidetectError as error:
        return visit.launch_failed(f"launch: {error}")
    try:
        page = attach(launch.profile_id)
        visit.ctx = with_engine_config(visit.ctx, engine_config(launch.profile_id))
    except AntidetectError as error:
        return visit.launch_failed(f"attach: {error}")
    except EngineConfigError as error:
        return visit.launch_failed(str(error), ENGINE_CONFIG_SIGNAL, ENGINE_CONFIG_LOOKED_FOR)
    else:
        return visit.all(page)
    finally:
        plan.stop(core, launch.profile_id)


class Visit:
    """The checks of one launch: navigate, collect, save the page, judge."""

    def __init__(
        self, checks: Sequence[Check], ctx: Context, folder: Path, readings: Readings, log: Log
    ) -> None:
        self.checks = checks
        self.ctx = ctx
        self.folder = folder
        self.readings = readings
        self.log = log

    def all(self, page: PageLike) -> list[Row]:
        return [row for check in self.checks for row in self.one(page, check)]

    def one(self, page: PageLike, check: Check) -> list[Row]:
        if self.ctx.kind not in check.kinds:
            why = f"the check does not run on a {self.ctx.kind} profile"
            return self._stamp([skip(check.id, "kind", why)])
        reading, error = self._collect(page, check)
        self.readings[check.id][self.ctx.launch] = reading
        self.ctx = with_page_exit(self.ctx, check.id, reading)
        self._save(page, check.id)
        return self._stamp(judge_rows(check, reading, self.ctx, error))

    def launch_failed(
        self, error: str, signal: str = "launch", looked_for: str = "a hidden launch"
    ) -> list[Row]:
        for check in self.checks:
            if self.ctx.kind in check.kinds:
                self.readings[check.id][self.ctx.launch] = None
        launch_row = replace(broken("launch", signal, looked_for), note=error[:NOTE_LIMIT])
        return self._stamp([launch_row])

    def _collect(self, page: PageLike, check: Check) -> tuple[Reading | None, str]:
        try:
            url = page_url(check, self.ctx)
            if url:
                page.navigate(url)
            return check.collect(page, self.ctx), ""
        except Exception as error:  # any collector failure becomes a broken row (spec D5)
            return None, f"collect: {type(error).__name__}: {error}"

    def _save(self, page: PageLike, check_id: str) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        try:
            text = page.evaluate(PAGE_TEXT_SCRIPT)
            (self.folder / f"{check_id}.txt").write_text(str(text or ""), encoding="utf-8")
        except Exception as error:  # the rows stand without the page text
            self.log(f"{self.ctx.launch} {check_id}: no page text: {error}")
        try:
            (self.folder / f"{check_id}.png").write_bytes(page.screenshot())
        except Exception as error:  # the rows stand without the screenshot
            self.log(f"{self.ctx.launch} {check_id}: no screenshot: {error}")

    def _stamp(self, rows: list[Row]) -> list[Row]:
        return [replace(row, launch=self.ctx.launch) for row in rows]


def with_page_exit(ctx: Context, check_id: str, reading: Reading | None) -> Context:
    """Fills a missing exit country from the browserleaks IP page reading (spec 2.3)."""
    if check_id != IP_CHECK_ID or ctx.exit.country or not reading:
        return ctx
    country = reading.get("country")
    if not country:
        return ctx
    return replace(ctx, exit=replace(ctx.exit, country=str(country).upper()))


def page_url(check: Check, ctx: Context) -> str | None:
    """An absolute URL as it is, a relative one on the local probe server. An empty URL, or a
    relative one with no local server, means the collector navigates itself."""
    if check.url.startswith(("http://", "https://")):
        return check.url
    if check.url and ctx.local_base_url:
        return urljoin(ctx.local_base_url, check.url)
    return None


def judge_rows(check: Check, reading: Reading | None, ctx: Context, error: str) -> list[Row]:
    try:
        rows = check.judge(reading, ctx)
    except Exception as judge_error:  # a judge bug is a broken row, not a lost run
        rows = [replace(broken(check.id, "judge", "rows"), note=f"judge: {judge_error}")]
    if not rows:
        rows = [broken(check.id, "reading", "at least one row from the judge")]
    if reading is None:
        rows = [no_pass_without_reading(row) for row in rows]
    if error:
        rows = [with_note(row, error) for row in rows]
    return rows


def no_pass_without_reading(row: Row) -> Row:
    """Spec D5: a missing reading never passes, whatever the judge says."""
    if row.verdict != "pass":
        return row
    return replace(row, verdict="broken", note="no reading, but the judge said pass")


def with_note(row: Row, note: str) -> Row:
    if row.verdict != "broken" or row.note:
        return row
    return replace(row, note=note[:NOTE_LIMIT])


def cross_rows(
    checks: Sequence[Check], readings: Readings, contexts: dict[str, Context]
) -> list[Row]:
    rows: list[Row] = []
    for check in checks:
        if check.cross is None:
            continue
        got = readings[check.id]
        try:
            found = check.cross(got, {launch: contexts[launch] for launch in got})
        except Exception as error:  # a cross judge bug is a broken row
            found = [replace(broken(check.id, "cross", "rows"), note=f"cross: {error}")]
        rows += [row if row.launch else replace(row, launch="cross") for row in found]
    return rows
