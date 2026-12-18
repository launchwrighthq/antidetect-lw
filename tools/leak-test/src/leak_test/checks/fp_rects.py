"""C14: browserleaks rects. The getClientRects hashes are stable across A1 and A2 (spec R1)."""

from __future__ import annotations

from leak_test.checks.fp_page import read_cells
from leak_test.checks.fp_rows import stability_cross
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row

ID = "C14"
URL = "https://browserleaks.com/rects"
STRING_CELLS = ("rects-fp0", "rects-fp1", "rects-fp2")


def collect(page: PageLike, ctx: Context) -> Reading | None:
    cells = read_cells(page, ("rects-fp-full", *STRING_CELLS), ("rects-fp-full",))
    if cells is None:
        return None
    return {"hash": cells.get("rects-fp-full"), "strings": [cells.get(c) for c in STRING_CELLS]}


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    if not reading or not reading.get("hash"):
        return [broken(ID, "rects hash", "#rects-fp-full")]
    return [row(ID, "rects hash", "", reading["hash"], "info"),
            row(ID, "rects hash per string", "", reading.get("strings"), "info")]


CHECK = Check(id=ID, name="browserleaks rects", group="fp", url=URL, collect=collect, judge=judge,
              cross=stability_cross(ID, "hash", unique=False))
