"""C7: browserleaks JavaScript. Navigator, screen, client hints and Intl values vs the config."""

from __future__ import annotations

import json
from typing import Any

from leak_test.checks.fp_page import read_cells
from leak_test.checks.fp_rows import compare, text
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row, skip

ID = "C7"
URL = "https://browserleaks.com/javascript"
NAVIGATOR = ("userAgent", "appVersion", "platform", "vendor", "hardwareConcurrency",
             "deviceMemory", "maxTouchPoints")
SCREEN = ("width", "height", "availWidth", "availHeight", "colorDepth", "pixelDepth")
UADATA = ("mobile", "platform", "platformVersion", "architecture", "bitness", "model", "wow64")
UADATA_JSON = ("brands", "fullVersionList")
OTHER = ("js-language", "js-languages", "js-webdriver", "js-devicePixelRatio",
         "js-orientation-type", "js-plugins", "js-timeZone", "js-locale")
CELLS = (*(f"js-{k}" for k in NAVIGATOR + SCREEN), *OTHER,
         *(f"js-uadata-{k}" for k in UADATA + UADATA_JSON))


def collect(page: PageLike, ctx: Context) -> Reading | None:
    return read_cells(page, CELLS, ("js-userAgent", "js-timeZone", "js-width"))


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    if not reading:
        return [broken(ID, "JavaScript page values", "the js-* cells of " + URL)]
    cfg = ctx.config
    nav, uad = cfg.get("navigator", {}), cfg.get("navigator", {}).get("userAgentData", {})
    rows = [_cell(reading, f"navigator.{k}", nav.get(k), f"js-{k}") for k in NAVIGATOR]
    rows += _language_rows(reading, nav.get("languages"))
    rows.append(compare(ID, "navigator.webdriver", "false", reading.get("js-webdriver"),
                        "#js-webdriver"))
    rows += _screen_rows(reading, cfg.get("screen", {}))
    rows += [_cell(reading, f"userAgentData.{k}", uad.get(k), f"js-uadata-{k}") for k in UADATA]
    rows += [_json_cell(reading, f"userAgentData.{k}", uad.get(k), f"js-uadata-{k}")
             for k in UADATA_JSON]
    rows.append(_plugin_row(reading, cfg.get("plugins")))
    rows.append(_cell(reading, "Intl locale", cfg.get("locale"), "js-locale"))
    rows += _timezone_rows(reading, cfg.get("timezone"), ctx.exit.timezone)
    return rows


def _cell(reading: Reading, signal: str, want: Any, cell: str) -> Row:
    return compare(ID, signal, None if want is None else text(want), reading.get(cell), f"#{cell}")


def _json_cell(reading: Reading, signal: str, want: Any, cell: str) -> Row:
    got = reading.get(cell)
    if want is None or got is None:
        return compare(ID, signal, want, got, f"#{cell}")
    try:
        parsed = json.loads(got)
    except json.JSONDecodeError:
        return row(ID, signal, json.dumps(want), got, "fail", note="the cell holds no JSON")
    verdict = "pass" if parsed == want else "fail"
    return row(ID, signal, json.dumps(want), json.dumps(parsed), verdict)


def _language_rows(reading: Reading, languages: list[str] | None) -> list[Row]:
    first = languages[0] if languages else None
    return [_cell(reading, "navigator.language", first, "js-language"),
            _json_cell(reading, "navigator.languages", languages, "js-languages")]


def _screen_rows(reading: Reading, screen: dict[str, Any]) -> list[Row]:
    rows = [_cell(reading, f"screen.{k}", screen.get(k), f"js-{k}") for k in SCREEN]
    orientation = (screen.get("orientation") or {}).get("type")
    rows.append(_cell(reading, "screen.orientation.type", orientation, "js-orientation-type"))
    rows.append(_dpr_row(reading.get("js-devicePixelRatio"), screen.get("devicePixelRatio")))
    return rows


def _dpr_row(got: str | None, want: float | None) -> Row:
    signal = "window.devicePixelRatio"
    if want is None or got is None:
        return compare(ID, signal, want, got, "#js-devicePixelRatio")
    try:
        same = float(got) == float(want)
    except ValueError:
        same = False
    return row(ID, signal, want, got, "pass" if same else "fail")


def _plugin_row(reading: Reading, plugins: list[dict[str, Any]] | None) -> Row:
    want = None if plugins is None else [p["name"] for p in plugins]
    names = plugin_names(reading.get("js-plugins"))
    return compare(ID, "navigator.plugins names", want, names, "#js-plugins")


def plugin_names(cell: str | None) -> list[str] | None:
    """Browserleaks prints "0" for an empty navigator.plugins, else one line per plugin."""
    if cell is None:
        return None
    if cell.strip() in ("", "0"):
        return []
    return [line.split(",")[0].strip() for line in cell.splitlines() if line.strip()]


def _timezone_rows(reading: Reading, want: str | None, exit_zone: str | None) -> list[Row]:
    got = reading.get("js-timeZone")
    rows = [compare(ID, "Intl timeZone", want, got, "#js-timeZone")]
    signal = "Intl timeZone vs proxy exit"
    if not exit_zone:
        rows.append(skip(ID, signal, "the proxy exit has no timezone"))
    elif got is None:
        rows.append(broken(ID, signal, "#js-timeZone"))
    else:
        rows.append(row(ID, signal, exit_zone, got, "pass" if got == exit_zone else "warn"))
    return rows


CHECK = Check(id=ID, name="browserleaks JavaScript", group="fp", url=URL, collect=collect,
              judge=judge)
