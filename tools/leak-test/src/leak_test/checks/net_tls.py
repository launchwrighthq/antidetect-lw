"""C4: the TLS and HTTP/2 fingerprints. The JA4 and the Akamai HTTP/2 fingerprint equal the
stock Chrome reference of the claimed major, and the UA equals the config (spec 2.4, 2.5)."""

from __future__ import annotations

import json
from functools import cache
from pathlib import Path
from typing import Any

from antidetect_client_python import AntidetectError

from leak_test.checks.net_headers import user_agent_row
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row

ID = "C4"
URL = "https://tls.browserleaks.com/json"
PEET_URL = "https://tls.peet.ws/api/all"
REFERENCES = Path(__file__).resolve().parents[3] / "references" / "tls.json"

# Each JSON view picks its fields here, so the exit IP of the peet answer stays out of the reading.
BROWSERLEAKS_JS = """(() => {
  const pre = document.querySelector("pre");
  try {
    const d = JSON.parse((pre || document.body).innerText);
    return { ja4: d.ja4, ja3n: d.ja3n_hash, akamai: d.akamai_text, akamaiHash: d.akamai_hash,
             userAgent: d.user_agent };
  } catch (e) { return { error: "no JSON on the page: " + String(e) }; }
})()"""
PEET_JS = """(() => {
  const pre = document.querySelector("pre");
  try {
    const d = JSON.parse((pre || document.body).innerText);
    const tls = d.tls || {}, h2 = d.http2 || {};
    return { ja4: tls.ja4, akamai: h2.akamai_fingerprint, akamaiHash: h2.akamai_fingerprint_hash,
             userAgent: d.user_agent };
  } catch (e) { return { error: "no JSON on the page: " + String(e) }; }
})()"""


def collect(page: PageLike, ctx: Context) -> Reading | None:
    """The peet page is a second source, read first. The collector then loads URL again and reads
    it last, so the page that the runner saves is the browserleaks one. A failed load stays in
    the reading as an error."""
    return {"peet": _read(page, PEET_URL, PEET_JS),
            "browserleaks": _read(page, URL, BROWSERLEAKS_JS)}


def _read(page: PageLike, url: str, script: str) -> Any:
    try:
        page.navigate(url)
    except AntidetectError as exc:
        return {"error": f"{url}: {exc}"}
    return page.evaluate(script, world="main")


@cache
def references() -> tuple[dict[str, Any], ...]:
    return tuple(json.loads(REFERENCES.read_text())["entries"])


def claimed_major(ctx: Context) -> int:
    version = str(ctx.config.get("chromeVersion") or "")
    head = version.split(".")[0]
    return int(head) if head.isdigit() else ctx.engine_major


def reference_for(major: int) -> dict[str, Any] | None:
    return next((e for e in references() if e["chromeMajor"] == major), None)


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    main = (reading or {}).get("browserleaks") or {}
    if not main.get("ja4"):
        return [broken(ID, "JA4", main.get("error") or f"the ja4 field of {URL}")]
    major = claimed_major(ctx)
    ref = reference_for(major)
    rows = _source_rows("", main, ref, major)
    rows.append(user_agent_row(ID, "TLS page user agent", main.get("userAgent"), ctx.config))
    return rows + _peet_rows((reading or {}).get("peet"), ref, major)


def _source_rows(source: str, data: dict, ref: dict | None, major: int) -> list[Row]:
    pairs = [("JA4", "ja4", "ja4"), ("Akamai HTTP/2", "akamai", "akamai_h2")]
    if "ja3n" in data:
        pairs.append(("JA3N", "ja3n", "ja3n"))
    return [_compare(f"{label}{source}", data.get(key), ref, ref_key, major)
            for label, key, ref_key in pairs]


def _compare(signal: str, observed: Any, ref: dict | None, ref_key: str, major: int) -> Row:
    if not observed:
        return broken(ID, signal, f"the {signal} value")
    if ref is None or ref_key not in ref:
        return row(ID, signal, f"no reference for Chrome {major}", observed, "warn",
                   note="add a stock Chrome value to references/tls.json")
    verdict = "pass" if observed == ref[ref_key] else "fail"
    return row(ID, signal, ref[ref_key], observed, verdict)


def _peet_rows(peet: dict | None, ref: dict | None, major: int) -> list[Row]:
    if not peet or peet.get("error"):
        looked = (peet or {}).get("error") or f"the JSON of {PEET_URL}"
        return [broken(ID, "JA4 (tls.peet.ws)", looked)]
    return _source_rows(" (tls.peet.ws)", peet, ref, major)


CHECK = Check(id=ID, name="TLS and HTTP/2 fingerprint", group="net", url=URL, collect=collect,
              judge=judge)
