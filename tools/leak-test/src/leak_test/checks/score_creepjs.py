"""C15: CreepJS. The lies list is empty, the headless and stealth percent are 0, and the worker
values equal the page values. The trust score is info (spec 2.4)."""

from __future__ import annotations

import json
from typing import Any

from leak_test.checks.fp_page import poll
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row, skip

ID = "C15"
URL = "https://abrahamjuliot.github.io/creepjs/"
TIMEOUT_S = 30.0
# The workerScope keys of window.Fingerprint that the page also exposes.
WORKER_KEYS = ("userAgent", "platform", "hardwareConcurrency", "deviceMemory", "language",
               "languages", "timezoneLocation", "webglVendor", "webglRenderer")

# CreepJS sets window.Fingerprint when its run ends. The page values come from the page itself,
# so a lie that CreepJS misses in the page still shows against the worker.
CREEP_JS = """(() => {
  const f = window.Fingerprint;
  if (!f || !f.lies || !f.headless || !f.workerScope) return null;
  const w = f.workerScope;
  const gl = (f.canvasWebgl && f.canvasWebgl.parameters) || {};
  const keys = __KEYS__;
  const page = {
    userAgent: navigator.userAgent, platform: navigator.platform,
    hardwareConcurrency: navigator.hardwareConcurrency, deviceMemory: navigator.deviceMemory,
    language: navigator.language, languages: navigator.languages.join(","),
    timezoneLocation: Intl.DateTimeFormat().resolvedOptions().timeZone,
    webglVendor: gl.UNMASKED_VENDOR_WEBGL, webglRenderer: gl.UNMASKED_RENDERER_WEBGL,
  };
  const trust = (document.body.innerText.match(/trust score:?\\s*([\\d.]+\\s*%?)/i) || [])[1];
  return {
    lies: f.lies.data || {}, totalLies: f.lies.totalLies,
    headlessRating: f.headless.headlessRating, stealthRating: f.headless.stealthRating,
    likeHeadlessRating: f.headless.likeHeadlessRating,
    workerLied: w.lied, worker: Object.fromEntries(keys.map((k) => [k, w[k]])), page,
    trustScore: trust || null,
  };
})()""".replace("__KEYS__", json.dumps(list(WORKER_KEYS)))


def collect(page: PageLike, ctx: Context) -> Reading | None:
    return poll(page, CREEP_JS, None, lambda v: "lies" in v, TIMEOUT_S)


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    if not reading:
        return [broken(ID, "lies", "window.Fingerprint of CreepJS")]
    return [
        _lies_row(reading),
        _rating_row(reading, "headlessRating", "headless percent"),
        _rating_row(reading, "stealthRating", "stealth percent"),
        _like_headless_row(reading),
        _worker_lies_row(reading),
        *_worker_rows(reading.get("worker") or {}, reading.get("page") or {}),
        _trust_row(reading.get("trustScore")),
    ]


def _lies_row(reading: Reading) -> Row:
    lies = reading.get("lies")
    if not isinstance(lies, dict):
        return broken(ID, "lies", "the CreepJS lies list")
    named = [f"{api}: {'; '.join(map(str, why))}" for api, why in sorted(lies.items())]
    return row(ID, "lies", "none", named or "none", "fail" if named else "pass")


def _rating_row(reading: Reading, key: str, signal: str) -> Row:
    value = reading.get(key)
    if not isinstance(value, (int, float)):
        return broken(ID, signal, f"the CreepJS {key}")
    return row(ID, signal, 0, value, "pass" if value == 0 else "fail")


def _like_headless_row(reading: Reading) -> Row:
    value = reading.get("likeHeadlessRating")
    if not isinstance(value, (int, float)):
        return broken(ID, "like-headless percent", "the CreepJS likeHeadlessRating")
    return row(ID, "like-headless percent", "", value, "info")


def _worker_lies_row(reading: Reading) -> Row:
    value = reading.get("workerLied")
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return broken(ID, "worker lies", "workerScope.lied of CreepJS")
    return row(ID, "worker lies", 0, value, "pass" if value == 0 else "fail")


def _worker_rows(worker: dict[str, Any], page: dict[str, Any]) -> list[Row]:
    rows = []
    for key in WORKER_KEYS:
        signal = f"worker {key} equals page"
        got, want = worker.get(key), page.get(key)
        if got in (None, "") or want in (None, ""):
            rows.append(broken(ID, signal, f"the page and worker {key}"))
        else:
            rows.append(row(ID, signal, want, got, "pass" if got == want else "fail"))
    return rows


def _trust_row(score: Any) -> Row:
    if not score:
        return skip(ID, "trust score", "the CreepJS page shows no trust score")
    return row(ID, "trust score", "", score, "info")


CHECK = Check(id=ID, name="CreepJS", group="score", url=URL, collect=collect, judge=judge)
