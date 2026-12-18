"""Judges and collectors of check group fp (C7 to C14), and the R1 cross rows."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from leak_test.checks import (
    fp,
    fp_canvas,
    fp_features,
    fp_fonts,
    fp_geo,
    fp_javascript,
    fp_platform,
    fp_rects,
    fp_webgl,
    fp_webgpu,
)
from leak_test.model import Context, Exit, Host, Row

FIXTURES = Path(__file__).parent / "fixtures"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/141.0.0.0 Safari/537.36")  # publish-audit: allow version string
BRANDS = [{"brand": "Google Chrome", "version": "141"}, {"brand": "Not?A_Brand", "version": "8"},
          {"brand": "Chromium", "version": "141"}]
FULL = [{"brand": "Google Chrome", "version": "141.0.7390.54"},
        {"brand": "Not?A_Brand", "version": "8.0.0.0"},  # publish-audit: allow version string
        {"brand": "Chromium", "version": "141.0.7390.54"}]


def config(**changes: Any) -> dict[str, Any]:
    cfg = {
        "navigator": {
            "userAgent": UA, "appVersion": UA[len("Mozilla/"):], "platform": "Win32",
            "vendor": "Google Inc.", "hardwareConcurrency": 8, "deviceMemory": 8,
            "languages": ["de-DE", "de"], "maxTouchPoints": 0,
            "userAgentData": {"mobile": False, "model": "", "platform": "Windows",
                              "platformVersion": "15.0.0", "architecture": "x86",
                              "bitness": "64", "wow64": False, "brands": BRANDS,
                              "fullVersionList": FULL}},
        "screen": {"width": 1920, "height": 1080, "availWidth": 1920, "availHeight": 1040,
                   "colorDepth": 24, "pixelDepth": 24, "devicePixelRatio": 1,
                   "orientation": {"type": "landscape-primary", "angle": 0}},
        "webgl": {"unmaskedVendor": "Google Inc. (NVIDIA)",
                  "unmaskedRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)"},
        "webgl2": {"parameters": {}, "extensions": []},
        "fonts": ["Arial", "Courier New", "MS Gothic"],
        "timezone": "Europe/Berlin", "locale": "de-DE",
        "plugins": [{"name": "PDF Viewer"}, {"name": "Chrome PDF Viewer"}],
        "networkInfo": {"effectiveType": "4g"},
    }
    cfg.update(changes)
    return cfg


def ctx(cfg: dict[str, Any] | None = None, launch: str = "A1", **exit_fields: Any) -> Context:
    fields = {"timezone": "Europe/Berlin", "latitude": 52.52, "longitude": 13.405}
    fields.update(exit_fields)
    return Context(launch=launch, kind="desktop", profile_id="p1", config=cfg or config(),
                   exit=Exit(ip="203.0.113.7", **fields), host=Host(None, None))


def verdicts(rows: list[Row]) -> dict[str, str]:
    return {r.signal: r.verdict for r in rows}


def assert_all(rows: list[Row], verdict: str) -> None:
    off = [r for r in rows if r.verdict != verdict]
    assert rows and not off, off


class FakePage:
    """Answers evaluate() from a list of values in call order and records the world."""

    def __init__(self, *answers: Any) -> None:
        self.answers = list(answers)
        self.worlds: list[str] = []
        self.calls: list[tuple[str, Any]] = []

    def navigate(self, url: str, wait: str = "load") -> None:
        raise AssertionError("the runner navigates, not the collector")

    def evaluate(self, script: str, arg: Any = None, *, world: str = "isolated") -> Any:
        self.worlds.append(world)
        self.calls.append((script, arg))
        return self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]


class FastClock:
    """Each monotonic() call moves 100 s on, so a poll gives up after its second read."""

    def __init__(self) -> None:
        self.now = 0.0

    def monotonic(self) -> float:
        self.now += 100.0
        return self.now

    def sleep(self, seconds: float) -> None:
        return None


@pytest.fixture
def no_wait(monkeypatch: Any) -> None:
    monkeypatch.setattr("leak_test.checks.fp_page.time", FastClock())


def test_every_script_without_an_arg_is_a_call() -> None:
    """The client evaluates a script with no arg as it is, so a bare arrow function reads null."""
    scripts = (fp_canvas.GUESS_JS, fp_webgpu.WEBGPU_JS, fp_fonts.FONTS_JS, fp_geo.GEO_JS,
               fp_features.ABSENT_JS)
    for script in scripts:
        assert script.lstrip().startswith("(") and script.rstrip().endswith(")()"), script

    def content(self) -> str:
        return ""

    def screenshot(self) -> bytes:
        return b""


def test_catalogue_holds_c7_to_c14_in_group_fp() -> None:
    assert [c.id for c in fp.CHECKS] == [f"C{n}" for n in range(7, 15)]
    assert {c.group for c in fp.CHECKS} == {"fp"}
    assert all(c.url.startswith("https://browserleaks.com/") for c in fp.CHECKS)
    assert {c.id for c in fp.CHECKS if c.cross} == {"C8", "C9", "C14"}


@pytest.mark.parametrize("check", fp.CHECKS, ids=lambda c: c.id)
def test_every_judge_gives_broken_on_an_empty_reading(check: Any) -> None:
    for empty in (None, {}):
        rows = check.judge(empty, ctx())
        assert any(r.verdict == "broken" for r in rows)
        assert not any(r.verdict == "pass" for r in rows)


# C7 JavaScript


def js_reading(cfg: dict[str, Any]) -> dict[str, Any]:
    nav, uad, scr = cfg["navigator"], cfg["navigator"]["userAgentData"], cfg["screen"]
    cells = {f"js-{k}": str(nav[k]) for k in fp_javascript.NAVIGATOR}
    cells |= {f"js-{k}": str(scr[k]) for k in fp_javascript.SCREEN}
    cells |= {f"js-uadata-{k}": str(uad[k]).lower() if isinstance(uad[k], bool) else uad[k]
              for k in fp_javascript.UADATA}
    cells |= {"js-uadata-brands": json.dumps(uad["brands"]),
              "js-uadata-fullVersionList": json.dumps(uad["fullVersionList"]),
              "js-language": nav["languages"][0], "js-languages": json.dumps(nav["languages"]),
              "js-webdriver": "false", "js-devicePixelRatio": "1",
              "js-orientation-type": "landscape-primary",
              "js-plugins": "PDF Viewer, internal-pdf-viewer, Portable Document Format\n"
                            "Chrome PDF Viewer, internal-pdf-viewer, Portable Document Format",
              "js-timeZone": cfg["timezone"], "js-locale": cfg["locale"]}
    return cells


def test_c7_pass_when_every_value_equals_the_config() -> None:
    assert_all(fp_javascript.judge(js_reading(config()), ctx()), "pass")


def test_c7_fail_on_a_host_value_and_warn_on_an_exit_timezone() -> None:
    reading = js_reading(config()) | {"js-platform": "Linux x86_64", "js-hardwareConcurrency": "16"}
    got = verdicts(fp_javascript.judge(reading, ctx(timezone="Europe/Paris")))
    assert got["navigator.platform"] == "fail"
    assert got["navigator.hardwareConcurrency"] == "fail"
    assert got["Intl timeZone"] == "pass"
    assert got["Intl timeZone vs proxy exit"] == "warn"


def test_c7_missing_cell_is_broken_and_no_exit_timezone_is_skip() -> None:
    reading = js_reading(config())
    del reading["js-userAgent"]
    got = verdicts(fp_javascript.judge(reading, ctx(timezone=None)))
    assert got["navigator.userAgent"] == "broken"
    assert got["Intl timeZone vs proxy exit"] == "skip"


@pytest.mark.parametrize("cell", ["0", ""])
def test_c7_no_plugins_pass_when_the_page_shows_zero_or_nothing(cell: str) -> None:
    reading = js_reading(config()) | {"js-plugins": cell}
    assert verdicts(fp_javascript.judge(reading, ctx(config(plugins=[]))))[
        "navigator.plugins names"] == "pass"


def test_c7_plugins_fail_on_a_mismatch_and_broken_without_the_cell() -> None:
    signal = "navigator.plugins names"
    reading = js_reading(config()) | {"js-plugins": "0"}
    assert verdicts(fp_javascript.judge(reading, ctx()))[signal] == "fail"
    reading["js-plugins"] = "undefined"
    assert verdicts(fp_javascript.judge(reading, ctx(config(plugins=[]))))[signal] == "fail"
    del reading["js-plugins"]
    assert verdicts(fp_javascript.judge(reading, ctx(config(plugins=[]))))[signal] == "broken"


def test_c7_collector_reads_the_cells_in_the_main_world() -> None:
    page = FakePage(js_reading(config()))
    assert fp_javascript.collect(page, ctx()) == js_reading(config())
    assert page.worlds == ["main"]


# C8 canvas, C9 WebGL, C14 rects: the per-launch rows


def test_c8_pass_with_a_hash_and_warn_on_a_guess_of_another_os() -> None:
    signal = "OS guessed from the canvas signature"
    reading = {"hash": "f73cb0e4", "guessedOs": "Windows 10", "uniqueness": "99%"}
    assert verdicts(fp_canvas.judge(reading, ctx()))[signal] == "pass"
    reading["guessedOs"] = "GNU/Linux"
    rows = fp_canvas.judge(reading, ctx())
    assert verdicts(rows)[signal] == "warn"
    assert not any(r.verdict == "fail" for r in rows)


def test_c8_collector_reads_the_shown_os_guess() -> None:
    page = FakePage({"canvas-hash": "f73cb0e4", "canvas-ratio": "99.87%"}, "Windows 10")
    reading = fp_canvas.collect(page, ctx())
    assert reading == {"hash": "f73cb0e4", "uniqueness": "99.87%", "guessedOs": "Windows 10"}
    assert page.worlds == ["main", "main"]
    assert verdicts(fp_canvas.judge(reading, ctx()))["OS guessed from the canvas signature"] == (
        "pass")


def test_c8_hidden_guess_line_gives_info_not_warn(no_wait: None) -> None:
    page = FakePage({"canvas-hash": "d363", "canvas-ratio": ""}, None)
    reading = fp_canvas.collect(page, ctx())
    assert reading is not None and reading["guessedOs"] is None
    row = next(r for r in fp_canvas.judge(reading, ctx())
               if r.signal == "OS guessed from the canvas signature")
    assert (row.verdict, row.observed) == ("info", "no guess")


def test_c8_collector_gives_none_on_an_empty_page(no_wait: None) -> None:
    page = FakePage({"canvas-hash": None, "canvas-ratio": None})
    reading = fp_canvas.collect(page, ctx())
    assert reading is None
    assert fp_canvas.judge(reading, ctx())[0].verdict == "broken"


def test_c9_pass_and_fail_on_the_unmasked_renderer() -> None:
    cfg = config()
    reading = {"webgl1": True, "webgl2": True, "vendor": cfg["webgl"]["unmaskedVendor"],
               "renderer": cfg["webgl"]["unmaskedRenderer"], "imageHash": "5f72",
               "reportHash": "83"}
    assert {r.verdict for r in fp_webgl.judge(reading, ctx())} == {"pass", "info"}
    reading["renderer"] = "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))"
    assert verdicts(fp_webgl.judge(reading, ctx()))["unmasked renderer"] == "fail"


def test_c9_no_webgl_context_is_fail() -> None:
    reading = {"webgl1": False, "webgl2": False, "vendor": None, "renderer": None}
    got = verdicts(fp_webgl.judge(reading, ctx()))
    assert got["WebGL1 available"] == "fail"
    assert got["unmasked renderer"] == "broken"


def test_c14_hash_is_info() -> None:
    rows = fp_rects.judge({"hash": "84c0", "strings": ["f5", "5c", "6d"]}, ctx())
    assert_all(rows, "info")


# R1: the stability and uniqueness cross rows


@pytest.mark.parametrize("check, field", [(fp_canvas.CHECK, "hash"),
                                          (fp_webgl.CHECK, "imageHash"),
                                          (fp_rects.CHECK, "hash")])
def test_r1_two_different_hashes_of_a_fail(check: Any, field: str) -> None:
    readings = {"A1": {field: "aaa"}, "A2": {field: "bbb"}, "B": {field: "ccc"}}
    rows = check.cross(readings, {})
    assert verdicts(rows)[f"{field} stable A1 vs A2"] == "fail"


@pytest.mark.parametrize("check, field", [(fp_canvas.CHECK, "hash"),
                                          (fp_webgl.CHECK, "imageHash")])
def test_r1_equal_hash_of_a_and_b_fails_and_the_clean_case_passes(check: Any, field: str) -> None:
    same = {"A1": {field: "aaa"}, "A2": {field: "aaa"}, "B": {field: "aaa"}}
    assert verdicts(check.cross(same, {}))[f"{field} unique A vs B"] == "fail"
    clean = {"A1": {field: "aaa"}, "A2": {field: "aaa"}, "B": {field: "bbb"}}
    assert_all(check.cross(clean, {}), "pass")


def test_r1_rects_checks_stability_only() -> None:
    rows = fp_rects.CHECK.cross({"A1": {"hash": "a"}, "A2": {"hash": "a"}, "B": {"hash": "a"}}, {})
    assert [(r.signal, r.verdict) for r in rows] == [("hash stable A1 vs A2", "pass")]


@pytest.mark.parametrize("check", [fp_canvas.CHECK, fp_webgl.CHECK, fp_rects.CHECK])
def test_r1_missing_readings_are_broken(check: Any) -> None:
    rows = check.cross({"A1": None, "B": {}}, {})
    assert_all(rows, "broken")


# C10 WebGPU


def test_c10_no_webgpu_block_wants_no_adapter() -> None:
    absent = {"status": "✔ True", "adapters": "✖ No adapters found", "info": {"vendor": "-"}}
    signal = "WebGPU adapter (no webgpu block: none)"
    assert verdicts(fp_webgpu.judge(absent, ctx()))[signal] == "pass"
    present = {"status": "✔ True", "adapters": "#1",
               "info": {"vendor": "google", "architecture": "swiftshader"}}
    rows = fp_webgpu.judge(present, ctx())
    assert rows[0].verdict == "fail" and "swiftshader" in rows[0].observed


def test_c10_adapter_info_against_the_webgpu_block() -> None:
    cfg = config(webgpu={"info": {"vendor": "nvidia", "architecture": "ampere"}})
    reading = {"status": "✔ True", "adapters": "#1",
               "info": {"vendor": "nvidia", "architecture": "ampere"}}
    assert_all(fp_webgpu.judge(reading, ctx(cfg)), "pass")
    reading["info"]["architecture"] = "swiftshader"
    assert verdicts(fp_webgpu.judge(reading, ctx(cfg)))["adapter architecture"] == "fail"
    gone = {"status": "✖ False", "adapters": "", "info": {}}
    assert_all(fp_webgpu.judge(gone, ctx(cfg)), "fail")


def test_c10_collector_waits_until_the_adapter_cell_fills(monkeypatch: Any) -> None:
    monkeypatch.setattr("leak_test.checks.fp_page.POLL_INTERVAL_S", 0)
    filled = {"status": "✔ True", "adapters": "#1", "info": {"vendor": "nvidia"}}
    page = FakePage({"status": "✔ True", "adapters": "", "info": {}}, filled)
    assert fp_webgpu.collect(page, ctx()) == filled
    assert page.worlds == ["main", "main"]
    assert page.calls[0] == (fp_webgpu.WEBGPU_JS, None)


def test_c10_collector_settles_on_no_adapter_and_on_no_webgpu(monkeypatch: Any) -> None:
    monkeypatch.setattr("leak_test.checks.fp_page.POLL_INTERVAL_S", 0)
    none = {"status": "✔ True", "adapters": "✖  No adapters found", "info": {"vendor": "-"}}
    assert fp_webgpu.collect(FakePage(none), ctx()) == none
    off = {"status": "✖ False", "adapters": "", "info": {}}
    assert fp_webgpu.collect(FakePage(off), ctx()) == off
    signal = "WebGPU adapter (no webgpu block: none)"
    assert verdicts(fp_webgpu.judge(none, ctx()))[signal] == "pass"


def test_c10_page_before_its_script_runs_is_broken(no_wait: None) -> None:
    unfilled = {"status": "", "adapters": "", "info": {"vendor": "-"}}
    reading = fp_webgpu.collect(FakePage(unfilled), ctx())
    assert not fp_webgpu._settled(unfilled)
    assert [r.verdict for r in fp_webgpu.judge(reading, ctx())] == ["broken"]


# C11 fonts


def metrics_output() -> str:
    return (FIXTURES / "fonts" / "metrics-output.txt").read_text()


def test_c11_detected_groups_drop_the_fallback_group_and_generics() -> None:
    groups = fp_fonts.detected_groups(metrics_output())
    names = {n for g in groups for n in g}
    assert "Arial" in names and "Liberation Sans" in names and "mry_KacstQurn" in names
    assert not names & {"default", "serif", "sans-serif", "monospace", "system-ui", "fantasy"}


def test_c11_a_host_font_outside_the_list_fails_by_name() -> None:
    rows = fp_fonts.judge({"output": metrics_output(), "report": "279 fonts"}, ctx())
    leak = next(r for r in rows if r.signal == "detected fonts outside the config list")
    assert leak.verdict == "fail"
    assert "DejaVu Sans" in leak.observed and "Arial" not in leak.observed.split(", ")


def test_c11_pass_when_every_detected_font_is_listed_or_a_localized_name() -> None:
    output = ("4227,142\tdefault, serif\n4263,143\tsans-serif, Arial\n"
              "3325,185\tMS Gothic, ＭＳ ゴシック\n")
    got = verdicts(fp_fonts.judge({"output": output}, ctx()))
    assert got["detected fonts outside the config list"] == "pass"
    assert got["localized names of listed fonts"] == "info"


def test_c11_blink_alternate_and_unsettable_names_in_a_listed_group_pass() -> None:
    # On a Linux host, Courier resolves to Courier New, and "Courier 10 Pitch" is
    # not CSS, so the page measures it as Courier.
    output = ("2307,291\tdefault, serif\n2097,298\tmonospace\n"
              "2067,291\tCourier, Courier 10 Pitch, Courier New, Liberation Mono\n")
    listed = config(fonts=["Courier New", "Liberation Mono"])
    got = verdicts(fp_fonts.judge({"output": output}, ctx(listed)))
    assert got["detected fonts outside the config list"] == "pass"


def test_c11_alternate_name_with_its_own_face_still_fails() -> None:
    output = "2307,291\tdefault\n2067,291\tCourier New\n2081,308\tCourier, Courier 10 Pitch\n"
    rows = fp_fonts.judge({"output": output}, ctx())
    leak = next(r for r in rows if r.signal == "detected fonts outside the config list")
    assert leak.verdict == "fail" and leak.observed == "Courier"


def test_c11_settable_names() -> None:
    assert fp_fonts.settable("Courier New") and fp_fonts.settable("ＭＳ ゴシック")
    assert fp_fonts.settable("-apple-system") and fp_fonts.settable("mry_KacstQurn")
    assert not fp_fonts.settable("Courier 10 Pitch") and not fp_fonts.settable("8514oem")


def test_c11_collector_waits_for_the_metrics_textarea(monkeypatch: Any) -> None:
    monkeypatch.setattr("leak_test.checks.fp_page.POLL_INTERVAL_S", 0)
    filled = {"output": metrics_output(), "report": "279 fonts and 132 unique metrics found"}
    page = FakePage({"output": "", "report": ""}, filled)
    reading = fp_fonts.collect(page, ctx())
    assert reading == filled
    assert page.calls[0] == (fp_fonts.FONTS_JS, None) and page.worlds == ["main", "main"]
    got = verdicts(fp_fonts.judge(reading, ctx()))
    assert got["detected fonts outside the config list"] == "fail"


def test_c11_scan_that_never_ends_is_broken(no_wait: None) -> None:
    reading = fp_fonts.collect(FakePage({"output": "", "report": ""}), ctx())
    assert reading is None
    assert [r.verdict for r in fp_fonts.judge(reading, ctx())] == ["broken"]


# C12 geolocation


def test_c12_pass_near_the_exit_and_live_fix_is_skip() -> None:
    reading = {"api": True, "permission": "prompt", "pageMessage": ""}
    cfg = config(geolocation={"latitude": 52.5, "longitude": 13.4, "accuracy": 20})
    got = verdicts(fp_geo.judge(reading, ctx(cfg)))
    assert got["config position within 100 km of the proxy exit"] == "pass"
    assert got["live position fix"] == "skip"
    assert got["geolocation permission state"] == "info"


def test_c12_warn_far_from_the_exit_and_fail_without_the_api() -> None:
    cfg = config(geolocation={"latitude": 48.137, "longitude": 11.575, "accuracy": 20})
    got = verdicts(fp_geo.judge({"api": False, "permission": "denied"}, ctx(cfg)))
    assert got["config position within 100 km of the proxy exit"] == "warn"
    assert got["Geolocation API present"] == "fail"


def test_c12_collector_waits_for_the_query_and_the_page_cell(monkeypatch: Any) -> None:
    monkeypatch.setattr("leak_test.checks.fp_page.POLL_INTERVAL_S", 0)
    filled = {"api": True, "permission": "prompt", "pageOrigin": "prompt",
              "pageGlobal": "denied", "pageMessage": ""}
    page = FakePage(filled | {"pageOrigin": None}, filled)
    reading = fp_geo.collect(page, ctx())
    assert reading == filled
    assert page.calls[0] == (fp_geo.GEO_JS, None) and page.worlds == ["main", "main"]
    state = next(r for r in fp_geo.judge(reading, ctx())
                 if r.signal == "geolocation permission state")
    assert (state.verdict, state.observed) == ("info", "prompt")
    assert "page origin permission prompt" in state.note
    assert "getCurrentPosition" not in fp_geo.GEO_JS and "watchPosition" not in fp_geo.GEO_JS


def test_c12_page_cell_stands_in_for_a_failed_query() -> None:
    reading = {"api": True, "permission": "error TypeError", "pageOrigin": "prompt"}
    got = {r.signal: r.observed for r in fp_geo.judge(reading, ctx())}
    assert got["geolocation permission state"] == "prompt"
    reading = {"api": True, "permission": None, "pageOrigin": "denied"}
    got = {r.signal: r.observed for r in fp_geo.judge(reading, ctx())}
    assert got["geolocation permission state"] == "denied"


def test_c12_no_query_and_no_page_cell_is_broken(no_wait: None) -> None:
    empty = {"api": True, "permission": None, "pageOrigin": None, "pageMessage": None}
    reading = fp_geo.collect(FakePage(empty), ctx())
    assert verdicts(fp_geo.judge(reading, ctx()))["geolocation permission state"] == "broken"


def test_c12_distance_berlin_munich() -> None:
    assert 500 < fp_geo.distance_km(52.52, 13.405, 48.137, 11.575) < 510


def test_c12_no_config_position_or_exit_position_is_skip() -> None:
    reading = {"api": True, "permission": "prompt"}
    signal = "config position within 100 km of the proxy exit"
    assert verdicts(fp_geo.judge(reading, ctx()))[signal] == "skip"
    cfg = config(geolocation={"latitude": 52.5, "longitude": 13.4, "accuracy": 20})
    assert verdicts(fp_geo.judge(reading, ctx(cfg, latitude=None)))[signal] == "skip"


# C13 features


def windows_presence() -> dict[str, Any]:
    table = fp_platform.load_platform_checks()
    column = table.COLUMNS.index("windows")
    presence = {key: want[column] for key, want in table.PLATFORM_APIS.items()}
    return presence | {"connectionType": "undefined", "downlinkMaxValue": "undefined"}


def features_reading(presence: dict[str, Any]) -> dict[str, Any]:
    return {"hash": "8a2a", "found": "322", "total": "322", "absent": [],
            "platformApis": presence}


def test_c13_pass_when_every_api_reads_as_the_windows_column() -> None:
    rows = fp_features.judge(features_reading(windows_presence()), ctx())
    platform = [r for r in rows if r.signal.endswith("present") or "connection" in r.signal]
    assert len(platform) > 40
    assert_all(platform, "pass")
    assert not any(r.signal.startswith("call ") for r in rows)


def test_c13_fail_on_an_api_of_another_os() -> None:
    presence = windows_presence() | {"EyeDropper": False, "ContactsManager": True}
    got = verdicts(fp_features.judge(features_reading(presence), ctx()))
    assert got["EyeDropper present"] == "fail"
    assert got["ContactsManager present"] == "fail"


def test_c13_missing_probe_table_is_broken(monkeypatch: Any, tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError):
        fp_platform.load_platform_checks(tmp_path)
    with pytest.raises(FileNotFoundError):
        fp_platform.presence_script(tmp_path)

    def missing() -> None:
        raise FileNotFoundError("the hardware probe file platform_checks.py is missing")

    reading = features_reading(windows_presence())
    monkeypatch.setattr(fp_platform, "load_platform_checks", missing)
    rows = fp_features.judge(reading, ctx())
    assert rows[0].verdict == "broken" and "platform_checks.py" in rows[0].expected


def test_c13_presence_script_keeps_the_tests_and_drops_the_calls() -> None:
    script = fp_platform.presence_script()
    assert "PLATFORM_API_TESTS" in script and "return platformApis(window);" in script
    assert "PLATFORM_API_CALLS" not in script and "__platformCall" not in script
