"""C5: browserleaks client hints. The Sec-CH-UA headers and the userAgentData values the page
reads equal navigator.userAgentData of the config (spec 2.4)."""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

from leak_test.checks.fp_page import poll, read_cells
from leak_test.checks.net_headers import navigator, user_agent_row
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row, skip

ID = "C5"
URL = "https://browserleaks.com/client-hints"

JS_IDS = ("brands", "mobile", "platform", "platformVersion", "architecture", "bitness", "wow64",
          "model", "uaFullVersion", "fullVersionList", "formFactors")
# The header rows arrive from an iframe by postMessage. A hint the page did not get reads null.
HEADERS_JS = """(() => {
  const headers = {};
  document.querySelectorAll("tbody.clienthints-postanswer tr").forEach((tr) => {
    const td = tr.querySelectorAll("td");
    if (td.length !== 2) return;
    headers[td[0].innerText.trim()] = td[1].querySelector("i") ? null : td[1].innerText.trim();
  });
  const ua = document.querySelector("table.clienthints tr:nth-child(2) td:last-child");
  return { userAgent: ua ? ua.innerText.trim() : null, headers };
})()"""

Want = Callable[[dict[str, Any]], Any]


def collect(page: PageLike, ctx: Context) -> Reading | None:
    js = read_cells(page, JS_IDS, ("brands", "platform"))
    http = poll(page, HEADERS_JS, None, lambda v: bool(v.get("headers")))
    if js is None and http is None:
        return None
    return {"js": js or {}, **(http or {})}


def _uad(cfg: dict[str, Any]) -> dict[str, Any]:
    return navigator(cfg).get("userAgentData", {})


def _brand_header(brands: list[dict[str, str]]) -> str:
    return ", ".join(f'"{b["brand"]}";v="{b["version"]}"' for b in brands)


def _flag(value: bool) -> str:
    return "?1" if value else "?0"


def _quoted(key: str) -> Want:
    return lambda cfg: f'"{_uad(cfg)[key]}"'


def _form_factor(cfg: dict[str, Any]) -> str:
    return "Mobile" if _uad(cfg).get("mobile") else "Desktop"


HEADER_WANTS: tuple[tuple[str, Want], ...] = (
    ("Sec-CH-UA", lambda cfg: _brand_header(_uad(cfg)["brands"])),
    ("Sec-CH-UA-Mobile", lambda cfg: _flag(_uad(cfg)["mobile"])),
    ("Sec-CH-UA-Platform", _quoted("platform")),
    ("Sec-CH-UA-Platform-Version", _quoted("platformVersion")),
    ("Sec-CH-UA-Arch", _quoted("architecture")),
    ("Sec-CH-UA-Bitness", _quoted("bitness")),
    ("Sec-CH-UA-Model", _quoted("model")),
    ("Sec-CH-UA-WoW64", lambda cfg: _flag(_uad(cfg)["wow64"])),
    ("Sec-CH-UA-Full-Version", lambda cfg: f'"{cfg["chromeVersion"]}"'),
    ("Sec-CH-UA-Full-Version-List", lambda cfg: _brand_header(_uad(cfg)["fullVersionList"])),
    ("Sec-CH-UA-Form-Factors", lambda cfg: f'"{_form_factor(cfg)}"'),
)
JS_WANTS: tuple[tuple[str, Want], ...] = (
    ("brands", lambda cfg: _uad(cfg)["brands"]),
    ("mobile", lambda cfg: _uad(cfg)["mobile"]),
    ("platform", lambda cfg: _uad(cfg)["platform"]),
    ("platformVersion", lambda cfg: _uad(cfg)["platformVersion"]),
    ("architecture", lambda cfg: _uad(cfg)["architecture"]),
    ("bitness", lambda cfg: _uad(cfg)["bitness"]),
    ("model", lambda cfg: _uad(cfg)["model"]),
    ("wow64", lambda cfg: _uad(cfg)["wow64"]),
    ("uaFullVersion", lambda cfg: cfg["chromeVersion"]),
    ("fullVersionList", lambda cfg: _uad(cfg)["fullVersionList"]),
    ("formFactors", lambda cfg: [_form_factor(cfg)]),
)
# Hints whose value is a number the config also gives to navigator or screen.
NUMBER_WANTS: tuple[tuple[str, Want], ...] = (
    ("Sec-CH-Device-Memory", lambda cfg: navigator(cfg)["deviceMemory"]),
    ("Sec-CH-DPR", lambda cfg: cfg["screen"]["devicePixelRatio"]),
)


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    reading = reading or {}
    js, headers = reading.get("js") or {}, reading.get("headers") or {}
    if not any(js.values()) and not headers:
        return [broken(ID, "client hints", "the #brands cell and the header rows")]
    rows = [_js_row(name, want, js.get(name), ctx.config) for name, want in JS_WANTS]
    if not headers:
        return [*rows, broken(ID, "client hint headers", "tbody.clienthints-postanswer rows")]
    rows += [_header_row(name, want, headers.get(name), ctx.config) for name, want in HEADER_WANTS]
    rows += [_number_row(name, want, headers.get(name), ctx.config) for name, want in NUMBER_WANTS]
    rows.append(user_agent_row(ID, "HTTP User-Agent", reading.get("userAgent"), ctx.config))
    return rows


def _expected(want: Want, cfg: dict[str, Any]) -> Any:
    try:
        return want(cfg)
    except KeyError:
        return None


def _header_row(name: str, want: Want, observed: str | None, cfg: dict[str, Any]) -> Row:
    expected = _expected(want, cfg)
    if expected is None:
        return skip(ID, name, "the config has no value for this hint")
    if observed is None:
        return row(ID, name, expected, "not received", "fail")
    return row(ID, name, expected, observed, "pass" if observed == expected else "fail")


def _js_row(name: str, want: Want, observed: str | None, cfg: dict[str, Any]) -> Row:
    signal = f"userAgentData.{name}"
    expected = _expected(want, cfg)
    if expected is None:
        return skip(ID, signal, "the config has no value for this field")
    if observed is None:
        return broken(ID, signal, f"#{name}")
    shown = json.dumps(expected) if isinstance(expected, list) else _js_text(expected)
    return row(ID, signal, shown, observed, "pass" if _same_js(expected, observed) else "fail")


def _js_text(value: Any) -> str:
    return str(value).lower() if isinstance(value, bool) else str(value)


def _same_js(expected: Any, observed: str) -> bool:
    if isinstance(expected, list):
        try:
            return json.loads(observed) == expected
        except json.JSONDecodeError:
            return False
    return observed == _js_text(expected)


def _number_row(name: str, want: Want, observed: str | None, cfg: dict[str, Any]) -> Row:
    expected = _expected(want, cfg)
    if expected is None or observed is None:
        return row(ID, name, expected, observed or "not received", "info")
    try:
        same = float(observed.strip('"')) == float(expected)
    except ValueError:
        same = False
    return row(ID, name, expected, observed, "pass" if same else "fail")


CHECK = Check(id=ID, name="browserleaks client hints", group="net", url=URL, collect=collect,
              judge=judge)
