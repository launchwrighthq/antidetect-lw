"""C11: browserleaks fonts. Every detected font is in the config font list (config key fonts)."""

from __future__ import annotations

import re

from leak_test.checks.fp_page import poll
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row, skip

ID = "C11"
URL = "https://browserleaks.com/fonts"
# The textarea holds one line per metric group: "<width>,<height>\t<name>, <name>". The group
# that holds "default" is the fallback face, so its fonts are not installed. fonts.js runs the
# scan by itself after load and fills the textarea and the report at the end, in one step.
FONTS_JS = """(() => {
  const out = document.getElementById("fonts-metrics-output");
  const report = document.getElementById("fonts-metrics-report");
  return { output: out ? out.value : null, report: report ? report.textContent.trim() : null };
})()"""
GENERICS = {"default", "serif", "sans-serif", "monospace", "system-ui", "cursive", "fantasy"}
# fonts.js sets style.fontFamily to each name without quotes. A name that is not a sequence of CSS
# identifiers, such as "Courier 10 Pitch", leaves the declaration as it was, so it measures as the
# name before it in the list (stock Chrome on Ubuntu 24.04 and the engine).
CSS_IDENT = re.compile(r"(?:--|-?[A-Za-z_\u0080-\U0010ffff])[\w\-\u0080-\U0010ffff]*")
# Blink finds each name of a pair under the other (alternate_font_family.h) on every platform, so
# a page finds Courier wherever Courier New is installed, and the two share one metric group.
BLINK_ALTERNATES = {"courier": "courier new", "courier new": "courier",
                    "times": "times new roman", "times new roman": "times",
                    "arial": "helvetica", "helvetica": "arial"}
# The scan measures each name of a long font list, so it can run past the 20 s default.
TIMEOUT_S = 45.0


def collect(page: PageLike, ctx: Context) -> Reading | None:
    return poll(page, FONTS_JS, None, lambda v: bool(v.get("output")), TIMEOUT_S)


def detected_groups(output: str) -> list[list[str]]:
    """The metric groups of installed fonts, without the CSS generic names."""
    groups = []
    for line in output.splitlines():
        names = [n.strip() for n in line.partition("\t")[2].split(",") if n.strip()]
        if names and "default" not in names:
            groups.append([n for n in names if n not in GENERICS])
    return [g for g in groups if g]


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    if not reading or not reading.get("output"):
        return [broken(ID, "detected fonts", "#fonts-metrics-output")]
    fonts = ctx.config.get("fonts")
    if fonts is None:
        return [skip(ID, "detected fonts outside the config list", "the config has no fonts")]
    groups = detected_groups(reading["output"])
    outside, localized = _sort_names(groups, {f.casefold() for f in fonts})
    signal = "detected fonts outside the config list"
    rows = [row(ID, signal, [], outside, "fail" if outside else "pass"),
            row(ID, "detected fonts", "", sum(len(g) for g in groups), "info",
                note=reading.get("report") or "")]
    if localized:
        rows.append(row(ID, "localized names of listed fonts", "", localized, "info"))
    return rows


def settable(name: str) -> bool:
    """True when the page can set the name as an unquoted CSS font-family."""
    return all(CSS_IDENT.fullmatch(token) for token in name.split())


def _sort_names(groups: list[list[str]], listed: set[str]) -> tuple[list[str], list[str]]:
    """A non-ASCII name in the metric group of a listed font is that font's localized name,
    such as "ＭＳ ゴシック" for MS Gothic on Windows, so it is not a host font. A name that the
    page cannot set, and a Blink alternate name in the group of its listed pair, are no font."""
    outside: list[str] = []
    localized: list[str] = []
    for group in groups:
        folded = {n.casefold() for n in group}
        known = bool(folded & listed)
        for name in group:
            alternate = BLINK_ALTERNATES.get(name.casefold())
            if name.casefold() in listed or not settable(name) or (
                    alternate in listed and alternate in folded):
                continue
            (localized if known and not name.isascii() else outside).append(name)
    return outside, localized


CHECK = Check(id=ID, name="browserleaks fonts", group="fp", url=URL, collect=collect, judge=judge)
