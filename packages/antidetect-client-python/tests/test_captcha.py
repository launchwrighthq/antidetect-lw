"""captcha_state and solve_captcha (captcha-solvers spec 2.11, puzzle mode spec 2.7): the tool
calls against the stub daemon, and the scripted captchas of FakeSession and FakeTab."""

from __future__ import annotations

import pytest

from antidetect_client_python import AntidetectError, Client, SyncActive
from antidetect_client_python.testing import FakeSession

TURNSTILE = {"kind": "turnstile", "frameId": "f3", "host": "example.com",
             "siteKey": "1x00000000000000000000AA", "coveredBy": ["builtin", "capsolver"],
             "covering": [{"id": "builtin", "mode": "puzzle"},
                          {"id": "capsolver", "mode": "token"}]}
SOLVED = {"outcome": "solved", "kind": "turnstile", "solverId": "builtin", "mode": "puzzle",
          "attempts": 1, "errorCode": None}


@pytest.fixture
def session(stub):
    stub.route("GET", "/api/profiles", body=[{"id": "p1", "tileStatus": "running"}])
    stub.tool("p1", "set_dialog_policy", body={"ok": True})
    stub.pinned_tab("p1")
    stub.route("POST", "/api/profiles/p1/stop", body={"id": "p1"})
    with Client(stub.url) as client:
        yield client.open("p1")


def test_captcha_state_returns_the_challenges_of_the_pinned_tab(stub, session):
    stub.tool("p1", "captcha_state", body={"challenges": [TURNSTILE]})
    assert session.captcha_state() == [TURNSTILE]
    assert stub.tool_bodies("p1", "captcha_state") == [{}]


def test_solve_captcha_sends_the_default_timeout_and_returns_the_result(stub, session):
    stub.tool("p1", "solve_captcha", body=SOLVED)
    assert session.solve_captcha() == SOLVED
    session.solve_captcha(timeout_ms=45000)
    assert stub.tool_bodies("p1", "solve_captcha") == [{"timeoutMs": 300000}, {"timeoutMs": 45000}]


def test_solve_captcha_raises_bad_result_without_an_outcome(stub, session):
    stub.tool("p1", "solve_captcha", body={"attempts": 1})
    with pytest.raises(AntidetectError) as caught:
        session.solve_captcha()
    assert caught.value.code == "bad_result"


def test_solve_captcha_on_a_sync_follower_raises_sync_active(stub, session):
    stub.tool("p1", "solve_captcha", 409, {"code": "sync_active", "message": "a sync drives it"})
    with pytest.raises(SyncActive):
        session.solve_captcha()


def test_a_tab_sends_its_own_id(stub, session):
    stub.tool("p1", "captcha_state", body={"challenges": []})
    stub.tool("p1", "list_tabs", body={"tabs": [
        {"id": "tab-1", "url": "about:blank", "title": "", "windowId": "window-1",
         "active": True, "default": True},
        {"id": "tab-2", "url": "about:blank", "title": "", "windowId": "window-1",
         "active": False, "default": False},
    ]})
    assert session.tab("tab-2").captcha_state() == []
    bodies = stub.bodies("POST", "/api/profiles/p1/tools/captcha_state")
    assert bodies == [{"tab": "tab-2"}]


def test_fake_session_lists_and_solves_a_scripted_captcha():
    fake = FakeSession()
    assert fake.captcha_state() == []
    assert fake.solve_captcha()["outcome"] == "gone"
    fake.add_captcha("turnstile", frame="f3", site_key="1x00000000000000000000AA",
                     covered_by=["builtin", "capsolver"])
    assert fake.captcha_state() == [TURNSTILE]
    assert fake.solve_captcha(timeout_ms=5000) == SOLVED
    assert fake.captcha_state() == []
    assert ("solve_captcha", {"timeoutMs": 5000}) in fake.calls


def test_fake_session_solves_with_the_first_scripted_chain_entry():
    fake = FakeSession()
    fake.add_captcha("recaptcha-v2", covering=[{"id": "capsolver", "mode": "puzzle"},
                                               {"id": "capsolver", "mode": "token"}])
    [entry] = fake.captcha_state()
    assert (entry["coveredBy"], len(entry["covering"])) == (["capsolver"], 2)
    result = fake.solve_captcha()
    assert (result["outcome"], result["solverId"], result["mode"]) == (
        "solved", "capsolver", "puzzle")


def test_fake_session_answers_no_solver_and_keeps_the_captcha():
    fake = FakeSession()
    fake.add_captcha("hcaptcha", host="example.com", covered_by=[])
    result = fake.solve_captcha()
    assert (result["outcome"], result["kind"]) == ("no-solver", "hcaptcha")
    assert (result["solverId"], result["mode"]) == (None, None)
    assert len(fake.captcha_state()) == 1


def test_a_fake_answer_overrides_the_run():
    fake = FakeSession()
    fake.add_captcha("recaptcha-v2")
    failed = {"outcome": "failed", "kind": "recaptcha-v2", "solverId": "capzy", "mode": "token",
              "attempts": 4, "errorCode": "ERROR_CAPTCHA_UNSOLVABLE"}
    fake.answer("solve_captcha", failed)
    assert fake.solve_captcha() == failed


def test_each_fake_tab_has_its_own_captchas():
    fake = FakeSession()
    tab = fake.new_tab("https://example.com/")
    tab.add_captcha("arkose", covered_by=["2captcha"])
    assert fake.captcha_state() == []
    assert tab.captcha_state()[0]["kind"] == "arkose"
