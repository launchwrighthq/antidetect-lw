"""Judges and collectors of check group score (C15 to C18)."""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any, Literal

import pytest

from leak_test.checks import (
    score,
    score_browserscan,
    score_creepjs,
    score_pixelscan,
    score_sannysoft,
)
from leak_test.model import Context, Exit, Host, Row

FIXTURES = Path(__file__).parent / "fixtures"


def ctx(kind: Literal["desktop", "phone"] = "desktop",
        config: dict[str, Any] | None = None) -> Context:
    return Context(launch="A1", kind=kind, profile_id="p1", config=config or {},
                   exit=Exit(ip="203.0.113.7"), host=Host(None, None))


def verdicts(rows: list[Row]) -> dict[str, str]:
    return {r.signal: r.verdict for r in rows}


def fixture(name: str) -> dict[str, Any]:
    return json.loads((FIXTURES / name).read_text())


class ScriptedPage:
    """Answers each evaluate with the next queued value and records the navigations."""

    def __init__(self, *answers: Any) -> None:
        self.answers = list(answers)
        self.urls: list[str] = []
        self.worlds: list[str] = []
        self.args: list[Any] = []

    def navigate(self, url: str, wait: str = "load") -> str:
        self.urls.append(url)
        return url

    def evaluate(self, script: str, arg: Any = None, *, world: str = "isolated") -> Any:
        self.worlds.append(world)
        self.args.append(arg)
        return self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]

    def content(self) -> str:
        return ""

    def screenshot(self) -> bytes:
        return b""


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("time.sleep", lambda s: None)


def test_group_lists_c15_to_c18() -> None:
    assert [c.id for c in score.CHECKS] == ["C15", "C16", "C17", "C18"]
    assert {c.group for c in score.CHECKS} == {"score"}


# C15 CreepJS


def creep_pass() -> dict[str, Any]:
    reading = fixture("creepjs/l2-dell-win11.json")
    reading.update(lies={}, totalLies=0)
    return reading


def test_creepjs_pass() -> None:
    v = verdicts(score_creepjs.judge(creep_pass(), ctx()))
    assert v["lies"] == "pass"
    assert v["headless percent"] == "pass"
    assert v["stealth percent"] == "pass"
    assert v["like-headless percent"] == "info"
    assert v["worker lies"] == "pass"
    assert v["worker userAgent equals page"] == "pass"
    assert v["worker webglRenderer equals page"] == "pass"
    assert v["trust score"] == "skip"


def test_creepjs_recorded_lies_fail_and_name_each_api() -> None:
    rows = score_creepjs.judge(fixture("creepjs/l2-dell-win11.json"), ctx())
    lies = next(r for r in rows if r.signal == "lies")
    assert lies.verdict == "fail"
    assert "AudioBuffer: audio is fake" in lies.observed
    assert "CanvasRenderingContext2D.getImageData" in lies.observed


def test_creepjs_headless_and_worker_mismatch_fail() -> None:
    reading = creep_pass()
    reading["headlessRating"] = 33
    reading["page"]["hardwareConcurrency"] = 8
    v = verdicts(score_creepjs.judge(reading, ctx()))
    assert v["headless percent"] == "fail"
    assert v["worker hardwareConcurrency equals page"] == "fail"


def test_creepjs_trust_score_is_info() -> None:
    reading = creep_pass()
    reading["trustScore"] = "71.5%"
    assert verdicts(score_creepjs.judge(reading, ctx()))["trust score"] == "info"


@pytest.mark.parametrize("reading", [None, {}])
def test_creepjs_empty_is_broken(reading: Any) -> None:
    assert [r.verdict for r in score_creepjs.judge(reading, ctx())] == ["broken"]


def test_creepjs_missing_worker_value_is_broken() -> None:
    reading = creep_pass()
    reading["worker"]["platform"] = None
    assert verdicts(score_creepjs.judge(reading, ctx()))["worker platform equals page"] == "broken"


def test_creepjs_collect_reads_main_world() -> None:
    page = ScriptedPage(None, creep_pass())
    assert score_creepjs.collect(page, ctx())["totalLies"] == 0
    assert set(page.worlds) == {"main"}


def test_creepjs_collect_gives_none_when_fingerprint_never_appears(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(score_creepjs, "TIMEOUT_S", 0.0)
    assert score_creepjs.collect(ScriptedPage(None), ctx()) is None


# C16 Pixelscan

PIXEL_CLEAN = {
    "status": "consistent",
    "browser": "Browser Chrome 141 on Windows",
    "location": "Location Germany/Berlin",
    "proxy": "Proxy No proxy detected",
    "masking": "Fingerprint No masking detected",
    "bot": "Bot check No automated behavior detected",
}


def test_pixelscan_pass() -> None:
    v = verdicts(score_pixelscan.judge(PIXEL_CLEAN, ctx()))
    assert v == {"consistency": "pass", "masking": "pass", "bot": "pass", "browser": "pass",
                 "location": "info", "proxy": "info"}


def test_pixelscan_fail() -> None:
    reading = dict(PIXEL_CLEAN, status="inconsistent", masking="Fingerprint Masking detected",
                   bot="Bot check Automated behavior detected",
                   browser="Browser Anti-detect browser", location="Location Timezone spoofed")
    v = verdicts(score_pixelscan.judge(reading, ctx()))
    assert v == {"consistency": "fail", "masking": "fail", "bot": "fail", "browser": "fail",
                 "location": "warn", "proxy": "info"}


@pytest.mark.parametrize("reading", [None, {}])
def test_pixelscan_empty_is_broken(reading: Any) -> None:
    assert {r.verdict for r in score_pixelscan.judge(reading, ctx())} == {"broken"}


def test_pixelscan_unfinished_scan_is_broken() -> None:
    reading = dict(PIXEL_CLEAN, status="scanning…", masking="Fingerprint Collecting Data…")
    v = verdicts(score_pixelscan.judge(reading, ctx()))
    assert v["consistency"] == "broken"
    assert v["masking"] == "broken"
    assert v["bot"] == "pass"


def test_pixelscan_collect_waits_for_the_scan() -> None:
    scanning = dict(PIXEL_CLEAN, status="scanning…")
    page = ScriptedPage(scanning, PIXEL_CLEAN)
    assert score_pixelscan.collect(page, ctx())["status"] == "consistent"


# C17 BrowserScan

HOME = {"authenticity": 100, "botSummary": "No", "deductions": []}
ITEMS = [{"name": n, "flagged": False} for n in ("Webdriver", "User-Agent", "CDP", "Navigator")]
BOT = {"verdict": "Normal", "icon": "#status_success", "items": ITEMS,
       "tests": [{"name": "WebDriver", "icon": "#status_success", "status": "Normal"}]}


def test_browserscan_pass() -> None:
    rows = score_browserscan.judge({"home": HOME, "bot": BOT}, ctx())
    assert verdicts(rows) == {"authenticity percent": "pass", "bot detection (home)": "pass",
                              "bot verdict": "pass", "bot test items": "pass"}
    assert rows[3].observed == "Webdriver, User-Agent, CDP, Navigator"


def test_browserscan_90_percent_passes() -> None:
    home = dict(HOME, authenticity=90, deductions=["Different time zones -10%"])
    rows = score_browserscan.judge({"home": home, "bot": BOT}, ctx())
    assert rows[0].verdict == "pass"


def test_browserscan_low_percent_warns_and_robot_fails() -> None:
    home = dict(HOME, authenticity=80, botSummary="Yes",
                deductions=["Different time zones -10%", "Different languages -10%"])
    items = [dict(i, flagged=i["name"] == "User-Agent") for i in ITEMS]
    bot = {"verdict": "Robot", "icon": "#status_fail", "items": items,
           "tests": [{"name": "Headless Chrome", "icon": "#status_fail", "status": "Robot"},
                     {"name": "CDP", "icon": "#status_success", "status": "Normal"}]}
    rows = score_browserscan.judge({"home": home, "bot": bot}, ctx())
    v = verdicts(rows)
    assert v == {"authenticity percent": "warn", "bot detection (home)": "fail",
                 "bot verdict": "fail", "bot test items": "fail"}
    assert "Different languages -10%" in rows[0].note
    assert rows[2].note == "Headless Chrome: Robot"
    assert rows[3].observed == "flagged: User-Agent"


def test_browserscan_bot_page_without_items_is_broken() -> None:
    bot = dict(BOT, items=[])
    v = verdicts(score_browserscan.judge({"home": HOME, "bot": bot}, ctx()))
    assert v["bot test items"] == "broken"
    assert v["bot verdict"] == "pass"


@pytest.mark.parametrize("reading", [None, {}, {"home": {}, "bot": {}}])
def test_browserscan_empty_is_broken(reading: Any) -> None:
    assert {r.verdict for r in score_browserscan.judge(reading, ctx())} == {"broken"}


def test_browserscan_bot_page_error_is_broken_with_the_error() -> None:
    rows = score_browserscan.judge({"home": HOME, "bot": {"error": "net::ERR_TIMED_OUT"}}, ctx())
    assert rows[2].verdict == "broken"
    assert rows[2].expected == "net::ERR_TIMED_OUT"


def test_browserscan_collect_waits_for_a_settled_percent_then_reads_the_bot_page() -> None:
    climbing = dict(HOME, authenticity=60)
    no_bot_answer = dict(HOME, botSummary=None)
    no_items = dict(BOT, items=[])
    page = ScriptedPage(climbing, no_bot_answer, HOME, HOME, no_items, BOT)
    reading = score_browserscan.collect(page, ctx())
    assert reading == {"home": HOME, "bot": BOT}
    assert page.urls == [score_browserscan.BOT_URL]


def test_browserscan_home_wait_is_bounded_at_40_s() -> None:
    assert score_browserscan.HOME_TIMEOUT_S == 40.0


def test_browserscan_home_script_reads_by_element_not_body_text() -> None:
    """The phone layout hides the percent label, and the bot answer reads "NoDetection"."""
    assert "body.innerText" not in score_browserscan.HOME_JS
    assert 'after("h3", "Bot Detection:")' in score_browserscan.HOME_JS


# C18 Sannysoft


def test_sannysoft_recorded_headless_page_fails_naming_each_row() -> None:
    rows = score_sannysoft.judge(fixture("sannysoft/headless-chrome-149.json"), ctx())
    v = verdicts(rows)
    assert v["rows passed"] == "fail"
    assert v["row User Agent"] == "fail"
    assert v["row HEADCHR_UA"] == "fail"
    assert v["row CHR_MEMORY"] == "fail"
    assert "row WebDriver" not in v


def test_sannysoft_pass() -> None:
    reading = copy.deepcopy(fixture("sannysoft/headless-chrome-149.json"))
    for r in reading["rows"]:
        r["state"] = "passed"
    rows = score_sannysoft.judge(reading, ctx())
    assert [(r.signal, r.verdict) for r in rows] == [("rows passed", "pass")]
    assert rows[0].expected == "all 31"


def test_sannysoft_warn_row_warns() -> None:
    reading = {"rows": [{"name": "A", "state": "passed", "value": "ok"},
                        {"name": "B", "state": "warn", "value": "maybe"}], "fpScannerRows": 1}
    assert verdicts(score_sannysoft.judge(reading, ctx())) == {"rows passed": "warn",
                                                                "row B": "warn"}


PHONE_ROWS = {"rows": [{"name": "WebDriver", "state": "passed", "value": "missing (passed)"},
                       {"name": "Plugins Length", "state": "failed", "value": "0"},
                       {"name": "Plugins is of type PluginArray", "state": "failed",
                        "value": "failed"},
                       {"name": "HEADCHR_PLUGINS", "state": "warn", "value": "WARN"}],
              "fpScannerRows": 1}


@pytest.mark.parametrize("phone", [ctx(kind="phone"), ctx(config={"plugins": []})])
def test_sannysoft_plugin_rows_pass_on_a_phone(phone: Context) -> None:
    rows = score_sannysoft.judge(PHONE_ROWS, phone)
    assert set(verdicts(rows).values()) == {"pass"}
    assert rows[0].observed == "4"
    assert {r.note for r in rows[1:]} == {score_sannysoft.NO_PLUGINS_NOTE}


def test_sannysoft_plugin_rows_fail_on_a_desktop() -> None:
    rows = score_sannysoft.judge(PHONE_ROWS, ctx(config={"plugins": [{"name": "PDF Viewer"}]}))
    assert verdicts(rows) == {"rows passed": "fail", "row Plugins Length": "fail",
                              "row Plugins is of type PluginArray": "fail",
                              "row HEADCHR_PLUGINS": "warn"}


def test_sannysoft_phone_still_fails_other_rows() -> None:
    reading = copy.deepcopy(PHONE_ROWS)
    reading["rows"][0]["state"] = "failed"
    v = verdicts(score_sannysoft.judge(reading, ctx(kind="phone")))
    assert v["rows passed"] == "fail"
    assert v["row WebDriver"] == "fail"
    assert v["row Plugins Length"] == "pass"


@pytest.mark.parametrize("reading", [None, {}, {"rows": [], "fpScannerRows": 0}])
def test_sannysoft_empty_is_broken(reading: Any) -> None:
    assert [r.verdict for r in score_sannysoft.judge(reading, ctx())] == ["broken"]
