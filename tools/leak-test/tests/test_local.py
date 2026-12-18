"""Collector and judge of check group local (C19), over compare.py of the hardware probe."""

from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from leak_test.checks import local, local_compare, local_probe
from leak_test.model import Context, Exit, Host, Row
from test_score import ScriptedPage

CONFIG = Path(__file__).parent / "fixtures" / "local" / "dell-xps-15-9530-win11.config.json"
SCOPES = ("iframe", "dedicatedWorker", "sharedWorker")
NO_SERVER = {
    "crossSiteIframe": "no server: the cross-site iframe needs a second host name",
    "serviceWorker": "no server: the service worker script is /sw.js",
    "headers": "no server: the header echo is /echo",
}


def config() -> dict[str, Any]:
    return json.loads(CONFIG.read_text())


def ctx() -> Context:
    return Context(launch="A1", kind="desktop", profile_id="p1", config=config(),
                   exit=Exit(ip="203.0.113.7"), host=Host(None, None))


def probe_result(cfg: dict[str, Any]) -> dict[str, Any]:
    """The sections of the injected window.__probe that the C19 surfaces read, as the config
    claims them. The sections that need the probe server hold its error."""
    n = cfg["navigator"]
    nav = {k: n[k] for k in ("hardwareConcurrency", "deviceMemory", "platform", "userAgent")}
    result: dict[str, Any] = {scope: {"navigator": dict(nav)} for scope in SCOPES}
    result["navigator"] = dict(nav, timezone=cfg["timezone"])
    result["dedicatedWorker"]["navigator"]["timezone"] = cfg["timezone"]
    result["dedicatedWorker"]["high"] = {"platformVersion": n["userAgentData"]["platformVersion"]}
    result["battery"] = {"level": cfg["battery"]["level"], "charging": True}
    result["mediaDevices"] = [d["kind"] for d in cfg["mediaDevices"]]
    result["voices"] = {"voices": cfg["voices"]}
    result["speak"] = {"events": [{"type": "start"}, {"type": "end"}]}
    result["platformApis"] = {"connectionType": "undefined", "downlinkMaxValue": "undefined",
                              "downlinkMax": False, "SharedWorker": True}
    result["audioHash"] = "5f1e"
    result.update({name: {"error": error} for name, error in NO_SERVER.items()})
    return result


def verdicts(rows: list[Row]) -> dict[str, str]:
    return {r.signal: r.verdict for r in rows}


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("time.sleep", lambda s: None)


def test_group_lists_c19() -> None:
    assert [c.id for c in local.CHECKS] == ["C19"]
    assert local.CHECK.group == "local"
    assert local.CHECK.url == "https://example.com/"


def test_pass_rows_of_the_surfaces() -> None:
    v = verdicts(local.judge(probe_result(config()), ctx()))
    for signal in ("navigator: cores (dedicatedWorker)", "navigator: user agent (iframe)",
                   "navigator: platform (sharedWorker)", "navigator: timezone (worker)",
                   "navigator: battery level", "navigator: media device kinds",
                   "voices: getVoices()", "voices: speak() fires start and end",
                   "platform: connection.type", "platform: connection.downlinkMax",
                   "platform: SharedWorker present"):
        assert v[signal] == "pass", signal
    assert v["noise: audio hash (per seed)"] == "info"


def test_rows_outside_the_surfaces_are_left_out() -> None:
    v = verdicts(local.judge(probe_result(config()), ctx()))
    assert "navigator: languages" not in v
    assert "screen: colorDepth" not in v
    assert not any(s.startswith("masking:") for s in v)


def test_fail_rows_name_the_surface() -> None:
    result = probe_result(config())
    result["dedicatedWorker"]["navigator"]["hardwareConcurrency"] = 4
    result["battery"]["level"] = 0.42
    result["speak"] = {"events": [{"type": "start"}]}
    rows = local.judge(result, ctx())
    v = verdicts(rows)
    assert v["navigator: cores (dedicatedWorker)"] == "fail"
    assert v["navigator: battery level"] == "fail"
    assert v["voices: speak() fires start and end"] == "fail"
    battery = next(r for r in rows if r.signal == "navigator: battery level")
    assert (battery.expected, battery.observed) == ("1", "0.42")


def test_a_host_shortfall_of_the_device_is_a_warn() -> None:
    result = probe_result(config())
    result["iframe"]["webgl"] = {"MAX_TEXTURE_SIZE": 8192}
    signal = "webgl: WebGL1 MAX_TEXTURE_SIZE (iframe)"
    assert verdicts(local.judge(result, ctx()))[signal] == "fail"
    shortfall = "WebGL MAX_TEXTURE_SIZE 16384 exceeds the host 8192"
    short = replace(ctx(), extra={"shortfalls": [shortfall]})
    row = next(r for r in local.judge(result, short) if r.signal == signal)
    assert (row.verdict, row.note) == ("warn", local_compare.NOTES["hostfit"])


@pytest.mark.parametrize("reading", [None, {}, {"error": "x"}])
def test_empty_is_broken(reading: Any) -> None:
    assert [r.verdict for r in local.judge(reading, ctx())] == ["broken"]


def test_sections_that_need_the_probe_server_are_skip_rows_with_the_reason() -> None:
    rows = {r.signal: r for r in local.judge(probe_result(config()), ctx())}
    for signal, section in (("navigator: cores (serviceWorker)", "serviceWorker"),
                            ("navigator: user agent (crossSiteIframe)", "crossSiteIframe"),
                            ("screen: devicePixelRatio (cross-site iframe)", "crossSiteIframe"),
                            ("screen: Sec-CH-DPR header (iframe)", "headers"),
                            ("webgl: WebGL1 renderer (serviceWorker)", "serviceWorker")):
        assert (rows[signal].verdict, rows[signal].note) == ("skip", NO_SERVER[section]), signal
    server_rows = [r for s, r in rows.items() if "serviceWorker" in s or "header" in s
                   or "crossSiteIframe" in s or "cross-site" in s]
    assert server_rows and {r.verdict for r in server_rows} == {"skip"}


def test_a_server_section_with_another_error_is_judged_as_usual() -> None:
    result = probe_result(config())
    result["serviceWorker"] = {"error": "timeout service worker"}
    v = verdicts(local.judge(result, ctx()))
    assert v["navigator: cores (serviceWorker)"] == "fail"


def test_config_that_compare_cannot_read_is_broken_with_the_error() -> None:
    cfg = config()
    del cfg["battery"]
    rows = local_compare.compare_rows("C19", cfg, probe_result(config()))
    nav = next(r for r in rows if r.signal == "compare.py navigator_rows")
    assert nav.verdict == "broken"
    assert "KeyError" in nav.note


def test_verdict_map_covers_compare() -> None:
    assert local_compare.VERDICTS == {"ok": "pass", "FAIL": "fail", "hostfit": "warn",
                                      "nodata": "skip", "info": "info", "accepted": "info"}


def test_collect_injects_the_probe_with_the_config_fonts() -> None:
    result = {"navigator": {"platform": "Win32"}}
    page = ScriptedPage(True, {"state": "running"}, {"state": "done", "result": result})
    assert local.collect(page, ctx()) == result
    assert page.args[0] == {"fonts": config()["fonts"]}
    assert set(page.worlds) == {"main"}


def test_injected_script_holds_the_probe_files_without_server_loads() -> None:
    script = local_probe.start_script()
    assert script.startswith("(options) => {")
    assert "window.__probe = async (options)" in script
    assert json.dumps('importScripts("/common.js");') not in script
    for name in ("crossSiteOrigin", "iframeProbe", "serviceWorker", "headers"):
        assert f"\n  {name} = " in script, name


def test_injected_script_needs_the_probe_files(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError):
        local_probe.start_script(tmp_path)


def test_collect_gives_none_when_the_probe_never_ends(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(local, "PROBE_TIMEOUT_S", 0.0)
    assert local.collect(ScriptedPage(True, {"state": "running"}), ctx()) is None


def test_collect_raises_when_the_probe_rejects() -> None:
    page = ScriptedPage(True, {"state": "error", "error": "TypeError: x"})
    with pytest.raises(local.ProbeError, match="TypeError: x"):
        local.collect(page, ctx())


def test_compare_loads_from_the_repo_without_leaving_sys_path() -> None:
    import sys

    before = list(sys.path)
    local_compare.load_compare.cache_clear()
    module = local_compare.load_compare()
    assert hasattr(module, "verdict")
    assert sys.path == before
