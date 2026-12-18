"""C13: browserleaks features. Each API of the Chrome 141 platform table of the claimed OS
(hardware-probe/platform_checks.py) reads as the table says. The browserleaks features are info."""

from __future__ import annotations

from typing import Any

from leak_test.checks import fp_platform
from leak_test.checks.fp_page import read_cells
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row

ID = "C13"
URL = "https://browserleaks.com/features"
ABSENT_JS = """(() => [...document.querySelectorAll("#ft-table tr.row")]
  .filter((tr) => tr.cells[1] && tr.cells[1].querySelector(".false"))
  .map((tr) => tr.cells[0].textContent.trim()))()"""


def collect(page: PageLike, ctx: Context) -> Reading | None:
    cells = read_cells(page, ("ft-hash", "ft-count", "ft-total"), ("ft-hash",))
    if cells is None:
        return None
    reading: dict[str, Any] = {"hash": cells.get("ft-hash"), "found": cells.get("ft-count"),
                               "total": cells.get("ft-total"),
                               "absent": page.evaluate(ABSENT_JS, world="main")}
    try:
        reading["platformApis"] = page.evaluate(fp_platform.presence_script(), world="main")
    except FileNotFoundError as error:
        reading["platformApis"] = None
        reading["probeError"] = str(error)
    return reading


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    if not reading:
        return [broken(ID, "features page", "#ft-hash")]
    return _platform_rows(reading, ctx.config) + _page_rows(reading)


def _platform_rows(reading: Reading, cfg: dict[str, Any]) -> list[Row]:
    presence = reading.get("platformApis")
    if not isinstance(presence, dict):
        looked_for = reading.get("probeError") or "the platformApis() result of platform-apis.js"
        return [broken(ID, "Chrome 141 platform APIs", looked_for)]
    try:
        table = fp_platform.load_platform_checks()
    except FileNotFoundError as error:
        return [broken(ID, "Chrome 141 platform table", str(error))]
    found = table.platform_api_rows(cfg, {"platformApis": presence, "platformCalls": {}})
    # The call rows need a claimed call, which the leak test never makes.
    return [_platform_row(name, want, got) for _, name, want, got, *_ in found
            if not name.startswith("call ")]


def _platform_row(name: str, want: Any, got: Any) -> Row:
    if got is None:
        return broken(ID, name, "the platformApis() key of platform-apis.js")
    return row(ID, name, want, got, "pass" if got == want else "fail")


def _page_rows(reading: Reading) -> list[Row]:
    if not reading.get("hash"):
        return [broken(ID, "browserleaks features hash", "#ft-hash")]
    return [row(ID, "browserleaks features hash", "", reading["hash"], "info"),
            row(ID, "browserleaks features found", "", f"{reading.get('found')} of "
                f"{reading.get('total')}", "info"),
            row(ID, "browserleaks features that read false", "", reading.get("absent"), "info")]


CHECK = Check(id=ID, name="browserleaks features", group="fp", url=URL, collect=collect,
              judge=judge)
