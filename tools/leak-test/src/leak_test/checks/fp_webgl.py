"""C9: browserleaks WebGL. Unmasked vendor and renderer equal the config. The image hash is stable
for A and unique between A and B (spec R1). The report hash depends only on the device data, so it
is info: two clones of one device share it."""

from __future__ import annotations

from leak_test.checks.fp_page import read_cells, status_true
from leak_test.checks.fp_rows import compare, stability_cross
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row

ID = "C9"
URL = "https://browserleaks.com/webgl"
CELLS = ("gl1-status", "gl2-status", "UNMASKED_VENDOR_WEBGL", "UNMASKED_RENDERER_WEBGL",
         "gl-image-hash", "gl-report-hash")


def collect(page: PageLike, ctx: Context) -> Reading | None:
    cells = read_cells(page, CELLS, ("gl1-status", "gl-image-hash"))
    if cells is None:
        return None
    return {"webgl1": status_true(cells.get("gl1-status")),
            "webgl2": status_true(cells.get("gl2-status")),
            "vendor": cells.get("UNMASKED_VENDOR_WEBGL"),
            "renderer": cells.get("UNMASKED_RENDERER_WEBGL"),
            "imageHash": cells.get("gl-image-hash"), "reportHash": cells.get("gl-report-hash")}


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    if not reading or reading.get("webgl1") is None:
        return [broken(ID, "WebGL report", "#gl1-status")]
    gl = ctx.config.get("webgl", {})
    want_gl2 = True if ctx.config.get("webgl2") else None
    rows = [compare(ID, "WebGL1 available", True, reading["webgl1"], "#gl1-status"),
            compare(ID, "WebGL2 available", want_gl2, reading.get("webgl2"), "#gl2-status"),
            compare(ID, "unmasked vendor", gl.get("unmaskedVendor"), reading.get("vendor"),
                    "#UNMASKED_VENDOR_WEBGL"),
            compare(ID, "unmasked renderer", gl.get("unmaskedRenderer"), reading.get("renderer"),
                    "#UNMASKED_RENDERER_WEBGL")]
    image = reading.get("imageHash")
    rows.append(row(ID, "WebGL image hash", "", image, "info") if image
                else broken(ID, "WebGL image hash", "#gl-image-hash"))
    return rows + [row(ID, "WebGL report hash", "", reading.get("reportHash"), "info")]


CHECK = Check(id=ID, name="browserleaks WebGL", group="fp", url=URL, collect=collect, judge=judge,
              cross=stability_cross(ID, "imageHash", unique=True))
