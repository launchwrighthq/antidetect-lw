"""C12: browserleaks geolocation, spec Q2 default. The collector reads the permission state and
never calls getCurrentPosition, which would prompt. The judge compares the config position
(config key geolocation) with the proxy exit position."""

from __future__ import annotations

import math
from typing import Any

from leak_test.checks.fp_page import poll
from leak_test.model import Check, Context, Exit, PageLike, Reading, Row, broken, row, skip

ID = "C12"
URL = "https://browserleaks.com/geo"
MAX_DISTANCE_KM = 100.0
EARTH_RADIUS_KM = 6371.0
# geo.js shows one div of #geo-orig (origin) and #geo-glob (third-party iframe) per state, such as
# #orig-prompt, and hides the others with class "n". All start hidden. The client awaits the
# promise of the async call.
GEO_JS = """(async () => {
  let permission = null;
  try {
    permission = (await navigator.permissions.query({ name: "geolocation" })).state;
  } catch (e) {
    permission = "error " + e.name;
  }
  const shown = (cell) => {
    const div = [...document.querySelectorAll(`#${cell} div`)]
      .find((d) => !d.classList.contains("n"));
    return div ? div.id.split("-").pop() : null;
  };
  const warn = document.getElementById("geo-warn");
  return { api: "geolocation" in navigator, permission, pageOrigin: shown("geo-orig"),
           pageGlobal: shown("geo-glob"), pageMessage: warn ? warn.textContent.trim() : null };
})()"""
TIMEOUT_S = 10.0
PAGE_NOTES = (("pageOrigin", "page origin permission"),
              ("pageGlobal", "page third-party permission"), ("pageMessage", "page message"))


def collect(page: PageLike, ctx: Context) -> Reading | None:
    return poll(page, GEO_JS, None, _settled, TIMEOUT_S)


def _settled(value: dict[str, Any]) -> bool:
    return value.get("permission") is not None and value.get("pageOrigin") is not None


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    rows = _page_rows(reading)
    rows.append(_position_row(ctx.config.get("geolocation"), ctx.exit))
    rows.append(skip(ID, "live position fix", "spec Q2: no permission grant, so no live fix"))
    return rows


def _page_rows(found: Reading | None) -> list[Row]:
    reading = found or {}
    state = permission_state(reading)
    if state is None:
        return [broken(ID, "geolocation permission state",
                       "navigator.permissions.query or a shown #geo-orig div")]
    note = "; ".join(f"{label} {reading[key]}" for key, label in PAGE_NOTES if reading.get(key))
    return [row(ID, "Geolocation API present", True, reading.get("api"),
                "pass" if reading.get("api") is True else "fail"),
            row(ID, "geolocation permission state", "", state, "info", note=note)]


def permission_state(reading: Reading) -> str | None:
    """The main-world query state, else the state the page shows for the origin."""
    query = reading.get("permission")
    if query and not str(query).startswith("error"):
        return str(query)
    return reading.get("pageOrigin") or query


def _position_row(claimed: dict[str, Any] | None, exit_: Exit) -> Row:
    signal = f"config position within {MAX_DISTANCE_KM:g} km of the proxy exit"
    if not claimed:
        return skip(ID, signal, "the config has no geolocation")
    if exit_.latitude is None or exit_.longitude is None:
        return skip(ID, signal, "the proxy exit has no position")
    km = distance_km(claimed["latitude"], claimed["longitude"], exit_.latitude, exit_.longitude)
    verdict = "pass" if km <= MAX_DISTANCE_KM else "warn"
    return row(ID, signal, f"<= {MAX_DISTANCE_KM:g} km", f"{km:.0f} km", verdict)


def distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance by the haversine formula."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(h))


CHECK = Check(id=ID, name="browserleaks geolocation", group="fp", url=URL, collect=collect,
              judge=judge)
