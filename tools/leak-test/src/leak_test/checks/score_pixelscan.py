"""C16: Pixelscan. Its consistency verdict and its masking verdict are clean (spec 2.4). The bot,
browser, location and proxy cards of the same scan give rows too."""

from __future__ import annotations

from leak_test.checks.fp_page import poll
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row

ID = "C16"
URL = "https://pixelscan.net/fingerprint-check"
TIMEOUT_S = 45.0
COLLECTING = "Collecting Data"
CARDS = ("browser", "location", "proxy", "masking", "bot")

# The scan starts on load. Each card is an Angular element that reads "Collecting Data..." until
# its part of the scan ends, and the heading reads "scanning..." until every part ends.
PIXELSCAN_JS = """(() => {
  const card = (tag) => {
    const el = document.querySelector(tag);
    return el ? el.innerText.trim().replace(/\\s+/g, " ").slice(0, 300) : null;
  };
  const lead = "Your Browser Fingerprint is";
  const head = [...document.querySelectorAll("p")].find((p) => p.textContent.includes(lead));
  return {
    status: head ? head.textContent.replace(lead, "").trim() : null,
    browser: card("pxlscn-browser-integrity"), location: card("pxlscn-location-masking"),
    proxy: card("pxlscn-proxy"), masking: card("pxlscn-fingerprint-masking"),
    bot: card("pxlscn-bot-detection"),
  };
})()"""


def collect(page: PageLike, ctx: Context) -> Reading | None:
    return poll(page, PIXELSCAN_JS, None, _scan_done, TIMEOUT_S)


def _scan_done(value: Reading) -> bool:
    cards = [value.get(name) or "" for name in CARDS]
    return value.get("status") in ("consistent", "inconsistent") and not any(
        COLLECTING in text for text in cards)


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    if not reading:
        return [broken(ID, "consistency", "the Pixelscan fingerprint scan")]
    return [
        _consistency_row(reading.get("status")),
        _card_row("masking", reading.get("masking"), "No masking detected", "Masking detected"),
        _card_row("bot", reading.get("bot"), "No automated behavior detected",
                  "Automated behavior detected"),
        _browser_row(reading.get("browser")),
        _location_row(reading.get("location")),
        _info_row("proxy", reading.get("proxy")),
    ]


def _consistency_row(status: str | None) -> Row:
    if status == "consistent":
        return row(ID, "consistency", "consistent", status, "pass")
    if status == "inconsistent":
        return row(ID, "consistency", "consistent", status, "fail")
    return broken(ID, "consistency", "the consistent or inconsistent verdict")


def _card_row(signal: str, text: str | None, clean: str, dirty: str) -> Row:
    if not _read(text):
        return broken(ID, signal, f"the {signal} card verdict")
    if clean in text:
        return row(ID, signal, clean, clean, "pass")
    if dirty in text:
        return row(ID, signal, clean, dirty, "fail")
    return broken(ID, signal, f"'{clean}' or '{dirty}'")


def _browser_row(text: str | None) -> Row:
    if not _read(text):
        return broken(ID, "browser", "the browser card")
    verdict = "fail" if "Anti-detect browser" in text else "pass"
    return row(ID, "browser", "a browser name, not Anti-detect browser", text, verdict)


def _location_row(text: str | None) -> Row:
    if not _read(text):
        return broken(ID, "location", "the location card")
    flagged = "Timezone spoofed" in text or "Location not detected" in text
    return row(ID, "location", "a location that matches the timezone", text,
               "warn" if flagged else "info")


def _info_row(signal: str, text: str | None) -> Row:
    if not _read(text):
        return broken(ID, signal, f"the {signal} card")
    return row(ID, signal, "", text, "info")


def _read(text: str | None) -> bool:
    return bool(text) and COLLECTING not in text


CHECK = Check(id=ID, name="Pixelscan", group="score", url=URL, collect=collect, judge=judge)
