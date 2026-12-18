"""Check group local, C19 of spec 2.4: the hardware probe scripts injected into a public page,
judged by the rows of engine/build/hardware-probe/compare.py for the clone's config."""

from __future__ import annotations

import time

from leak_test.checks.fp_page import POLL_INTERVAL_S
from leak_test.checks.local_compare import compare_rows
from leak_test.checks.local_probe import start_script
from leak_test.model import Check, Context, PageLike, Reading, Row, broken

ID = "C19"
# A neutral public page: a clone reaches no local probe server (spec 2.4).
URL = "https://example.com/"
# run.py gives the probe the 90 s CDP evaluate timeout. Speech and WebGPU wait 8 s each inside.
PROBE_TIMEOUT_S = 90.0
OUTCOME_JS = "(() => window.__leakProbe || null)()"


class ProbeError(RuntimeError):
    """window.__probe rejected."""


def collect(page: PageLike, ctx: Context) -> Reading | None:
    page.evaluate(start_script(), {"fonts": ctx.config.get("fonts", [])}, world="main")
    return _await_result(page)


def _await_result(page: PageLike) -> Reading | None:
    deadline = time.monotonic() + PROBE_TIMEOUT_S
    while time.monotonic() < deadline:
        outcome = page.evaluate(OUTCOME_JS, world="main") or {}
        if outcome.get("state") == "done":
            return outcome.get("result")
        if outcome.get("state") == "error":
            raise ProbeError(f"window.__probe rejected: {outcome.get('error')}")
        time.sleep(POLL_INTERVAL_S)
    return None


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    if not reading or not reading.get("navigator"):
        return [broken(ID, "probe", f"the result of window.__probe on {URL}")]
    return compare_rows(ID, ctx.config, reading, ctx.extra.get("shortfalls", ()))


CHECK = Check(id=ID, name="Hardware probe page", group="local", url=URL, collect=collect,
              judge=judge)

CHECKS: tuple[Check, ...] = (CHECK,)
