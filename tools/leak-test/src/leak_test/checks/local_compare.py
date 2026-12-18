"""The rows of engine/build/hardware-probe/compare.py for one probe result, as leak test rows."""

from __future__ import annotations

import importlib.util
import json
import re
import sys
from collections.abc import Callable, Sequence
from dataclasses import replace
from functools import cache
from pathlib import Path
from types import ModuleType
from typing import Any

from leak_test.model import Reading, Row, Verdict, broken, row, skip

PROBE_DIR = Path(__file__).resolve().parents[5] / "engine" / "build" / "hardware-probe"
VERDICTS: dict[str, Verdict] = {"ok": "pass", "FAIL": "fail", "hostfit": "warn", "nodata": "skip",
                                "info": "info", "accepted": "info"}
NOTES = {"accepted": "accepted gap", "hostfit": "host shortfall of the device (core deviceFit)"}
# The surfaces of spec C19. masking_rows is left out: it needs the two relaunches of run.py.
SURFACES = re.compile(
    r"iframe|worker|audio|battery|media device|connection\.|downlinkmax|voice|speak", re.I)
# A probe result that lacks a section makes a compare.py builder or predicate raise one of these.
READ_ERRORS = (KeyError, TypeError, IndexError, AttributeError)
NO_REFERENCE = "no OS key: a core launch gives no launch-plan.ts record"
# The error prefix of a probe section that needs the probe server (local_probe.py), and the row
# names of compare.py that read each such section.
NO_SERVER = "no server: "
SERVER_SECTIONS = {
    "crossSiteIframe": re.compile(r"crossSiteIframe|cross-site iframe"),
    "serviceWorker": re.compile(r"serviceWorker"),
    "headers": re.compile(r"\bheader\b"),
}


@cache
def load_compare(probe_dir: Path = PROBE_DIR) -> ModuleType:
    """compare.py is a script that imports its siblings from its own folder, so it loads by path
    with that folder on sys.path for the import only."""
    path = probe_dir / "compare.py"
    spec = importlib.util.spec_from_file_location("hardware_probe_compare", path)
    if spec is None or spec.loader is None:
        raise FileNotFoundError(f"no compare.py in {probe_dir}")
    module = importlib.util.module_from_spec(spec)
    saved_path, saved_bytecode = list(sys.path), sys.dont_write_bytecode
    try:
        spec.loader.exec_module(module)
    finally:
        sys.path[:], sys.dont_write_bytecode = saved_path, saved_bytecode
    return module


def builders(compare: ModuleType) -> dict[str, Callable[[dict, Reading], list[tuple]]]:
    """The row builders of compare.main(), each as a function of the config and the result."""
    return {
        "navigator_rows": compare.navigator_rows,
        "screen_rows": lambda cfg, r: compare.screen_rows(cfg, r, True),
        "font_rows": lambda cfg, r: compare.font_rows(cfg, r, None, NO_REFERENCE),
        "gpu_rows": compare.gpu_rows,
        "voice_rows": compare.voice_rows,
        "plugin_rows": compare.plugin_rows,
        "platform_api_rows": compare.platform_api_rows,
        "consistency_rows": compare.consistency_rows,
    }


def compare_rows(
    check: str, config: dict[str, Any], result: Reading, shortfalls: Sequence[str] = ()
) -> list[Row]:
    """Every row of the C19 surfaces, or every row when none of them matches. A builder or a
    predicate that cannot read the result gives a broken row with the error. A failed row whose
    keys are all host shortfalls of the device is a warn, as in compare.py."""
    compare = load_compare()
    fit_keys = compare.shortfall_keys({"shortfalls": list(shortfalls)}) if shortfalls else None
    errors: list[Row] = []
    probe_rows: list[tuple] = []
    for name, build in builders(compare).items():
        try:
            probe_rows += build(config, result)
        except READ_ERRORS as error:
            errors.append(_error_row(check, f"compare.py {name}", "rows for the config", error))
    kept = [r for r in probe_rows if r[0] == "voices" or SURFACES.search(r[1])] or probe_rows
    gaps = server_gaps(result)
    rows = (gap_row(check, r, gaps) or to_row(check, compare, r, fit_keys) for r in kept)
    return [*errors, *rows]


def server_gaps(result: Reading) -> dict[str, str]:
    """The error of each section that did not run for want of the probe server."""
    gaps = {}
    for name in SERVER_SECTIONS:
        error = (result.get(name) or {}).get("error")
        if isinstance(error, str) and error.startswith(NO_SERVER):
            gaps[name] = error
    return gaps


def gap_row(check: str, probe_row: tuple, gaps: dict[str, str]) -> Row | None:
    """A skip row when the probe row reads a section of gaps, else None."""
    group, name = probe_row[:2]
    for section, error in gaps.items():
        if SERVER_SECTIONS[section].search(name):
            return skip(check, f"{group}: {name}", error)
    return None


def to_row(
    check: str, compare: ModuleType, probe_row: tuple, fit_keys: set[str] | None = None
) -> Row:
    group, name, want, got = probe_row[:4]
    signal = f"{group}: {name}"
    try:
        verdict = compare.verdict(probe_row, fit_keys)
    except READ_ERRORS as error:
        return _error_row(check, signal, _cell(want), error)
    note = NOTES.get(verdict, "")
    return row(check, signal, _cell(want), _cell(got), VERDICTS[verdict], note=note)


def _error_row(check: str, signal: str, looked_for: Any, error: Exception) -> Row:
    failed = broken(check, signal, str(looked_for))
    return replace(failed, note=f"{type(error).__name__}: {error}")


def _cell(value: Any) -> Any:
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    if isinstance(value, list) and value and all(isinstance(v, (str, int, float)) for v in value):
        return value
    return json.dumps(value, sort_keys=True)
