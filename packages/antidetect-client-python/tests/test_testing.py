"""FakeSession and FakeClient scripting rules (python-client 2.7, browser-client 2.8)."""

from __future__ import annotations

import pytest

from antidetect_client_python import AntidetectError, NoSuchRef, NotLaunched, Proxy, TimeoutError
from antidetect_client_python.testing import FakeClient, FakeSession


def test_unscripted_value_method_names_the_method():
    with pytest.raises(AssertionError, match="FakeSession.snapshot"):
        FakeSession().snapshot()


def test_actions_need_no_answer_and_are_recorded():
    fake = FakeSession()
    fake.click("e1")
    fake.click_at(5, 6)
    fake.wait_for(text="Done")
    assert fake.calls == [
        ("click", {"ref": "e1"}),
        ("click_at", {"x": 5, "y": 6, "button": "left"}),
        ("wait_for", {"text": "Done", "ref": None, "network_idle": False, "timeout_ms": 5000}),
    ]


def test_answers_play_in_order_and_the_last_repeats():
    fake = FakeSession()
    fake.answer("evaluate", 1)
    fake.answer("evaluate", 2)
    assert [fake.evaluate("x"), fake.evaluate("x"), fake.evaluate("x")] == [1, 2, 2]


def test_exception_answer_is_raised():
    fake = FakeSession()
    fake.answer("click", NoSuchRef("no_such_ref", "gone", 422))
    with pytest.raises(NoSuchRef):
        fake.click("e9")


def test_answer_to_an_unknown_method_fails():
    with pytest.raises(AssertionError, match="no method"):
        FakeSession().answer("goto", "x")


def test_page_scripts_the_selector_helpers():
    fake = FakeSession()
    fake.page(text="Welcome back", inputs={"input[name=token]": "abc"})
    assert fake.inner_text() == "Welcome back"
    assert fake.input_value("input[name=token]") == "abc"
    assert fake.input_value("#missing") is None
    assert fake.count("input[name=token]") == 1
    assert fake.count("#missing") == 0
    with pytest.raises(AssertionError, match="inner_text"):
        fake.inner_text("h1")


def test_closed_fake_refuses_calls():
    fake = FakeSession()
    fake.close()
    assert fake.closed
    with pytest.raises(NotLaunched):
        fake.click("e1")


def test_fake_client_hands_out_the_given_sessions():
    scripted = FakeSession()
    client = FakeClient(scripted)
    proxy = Proxy("HTTP", "h", 8080)
    first = client.open_ephemeral(device_id="dev-1", proxy=proxy)
    second = client.open("p7")
    assert first is scripted
    assert (first.profile_id, first.ephemeral) == ("ephemeral-1", True)
    assert (second.profile_id, second.ephemeral) == ("p7", False)
    assert client.calls[0] == (
        "open_ephemeral", {"device_id": "dev-1", "proxy": proxy, "name": None}
    )


def test_fake_client_open_can_fail():
    client = FakeClient()
    client.answer("open", AntidetectError("not_found", "no profile p1", 404))
    with pytest.raises(AntidetectError):
        client.open("p1")


def test_tool_calls_are_recorded_with_their_arguments():
    fake = FakeSession()
    fake.add_element("#email")
    fake.locator("#email").fill("a@b.c")
    assert fake.calls[-1] == (
        "locator_fill", {"selector": "#email", "text": "a@b.c", "timeoutMs": 30000}
    )


def test_answer_overrides_a_tool():
    fake = FakeSession()
    fake.answer("load_state", {"navigationCount": 9, "url": "https://x.test/", "phase": "load",
                               "idle": True})
    assert fake.url == "https://x.test/"


def test_navigate_without_an_answer_commits_the_url():
    fake = FakeSession()
    result = fake.navigate("https://x.test/a")
    assert (result.url, result.status) == ("https://x.test/a", 200)
    assert fake.load_state()["navigationCount"] == 1


def test_queued_navigation_answers_navigation_waits():
    fake = FakeSession()
    fake.add_navigation("https://x.test/home")
    with fake.expect_navigation() as navigation:
        pass
    assert navigation.value == "https://x.test/home"
    fake.add_navigation("https://x.test/a")
    fake.add_navigation("https://x.test/done")
    assert fake.wait_for_url("*/done") == "https://x.test/done"
    with pytest.raises(TimeoutError):
        fake.wait_for_url("*/never")


def test_each_response_wait_takes_the_next_matching_exchange():
    fake = FakeSession()
    fake.add_response("https://x.test/check", body={"free": False})
    fake.add_response("https://x.test/other")
    fake.add_response("https://x.test/check", body={"free": True})
    for expected in (False, True):
        with fake.expect_response("*/check") as wait:
            pass
        assert wait.value.json() == {"free": expected}
        assert wait.value.headers["content-type"] == "application/json"
    with pytest.raises(TimeoutError), fake.expect_response("*/check"):
        pass


def test_response_wait_ids_stay_unique_when_an_older_wait_ends_first():
    fake = FakeSession()
    fake.add_response("https://x.test/a", body=b"a")
    fake.add_response("https://x.test/b", body=b"b")
    fake.add_response("https://x.test/c", body=b"c")
    first = fake.expect_response("*/a").__enter__()
    second = fake.expect_response("*/b").__enter__()
    first.__exit__(None, None, None)
    third = fake.expect_response("*/c").__enter__()
    second.__exit__(None, None, None)
    third.__exit__(None, None, None)
    assert [w.value.body for w in (first, second, third)] == [b"a", b"b", b"c"]


def test_failed_request_matches_only_a_wait_without_status():
    fake = FakeSession()
    fake.add_response("https://x.test/api", net_error="ERR_CONNECTION_RESET")
    with pytest.raises(TimeoutError), fake.expect_response("*/api", status=200):
        pass
    with fake.expect_response("*/api") as wait:
        pass
    assert (wait.value.status, wait.value.net_error) == (None, "ERR_CONNECTION_RESET")


def test_hidden_element_has_no_box():
    fake = FakeSession()
    fake.add_element("#hidden", visible=False)
    assert fake.locator("#hidden").bounding_box() is None


def test_check_refuses_an_element_that_is_not_checkable():
    fake = FakeSession()
    fake.add_element("#plain")
    with pytest.raises(AntidetectError) as raised:
        fake.locator("#plain").check()
    assert (raised.value.code, raised.value.status) == ("invalid_argument", 400)


def test_dialog_outcome_follows_the_policy():
    fake = FakeSession()
    fake.add_dialog("first")
    fake.set_dialog_policy("accept")
    fake.add_dialog("Name?", type="prompt", default_prompt="x")
    fake.set_dialog_policy("show")
    fake.add_dialog("blocked")
    assert [(d.message, d.outcome) for d in fake.dialogs()] == [
        ("first", "dismissed"), ("Name?", "accepted"), ("blocked", "pending")
    ]
    assert [d.message for d in fake.dialogs(since=2)] == ["blocked"]


def test_dismiss_accepts_a_beforeunload():
    fake = FakeSession()
    fake.add_dialog("Leave site?", type="beforeunload")
    fake.add_dialog("Sure?", type="confirm")
    assert [(d.type, d.outcome) for d in fake.dialogs()] == [
        ("beforeunload", "accepted"), ("confirm", "dismissed")
    ]


def test_cookie_jar_restores_and_clears():
    fake = FakeSession()
    saved = [{"name": "sid", "value": "1", "url": "https://app.x.test/"},
             {"name": "lang", "value": "en", "domain": ".x.test", "path": "/"}]
    assert [r["ok"] for r in fake.add_cookies(saved)] == [True, True]
    assert {c["name"] for c in fake.get_cookies(["https://app.x.test/"])} == {"sid", "lang"}
    assert fake.get_cookies(["https://other.test/"]) == []
    assert fake.clear_cookies(domain="x.test") == 2
    assert fake.cookies == []


def test_upload_bytes_are_kept_by_path():
    fake = FakeSession()
    fake.add_element("#file")
    fake.locator("#file").set_input_files([("photo.jpg", b"jpeg")])
    [(path, data)] = fake.uploads.items()
    assert path.endswith("/photo.jpg") and data == b"jpeg"
    assert fake.calls[-1][1]["paths"] == [path]


def test_hidden_element_refuses_an_action_but_allows_focus():
    fake = FakeSession()
    fake.add_element("#hidden", visible=False)
    with pytest.raises(TimeoutError):
        fake.locator("#hidden").click()
    fake.locator("#hidden").focus()
    assert fake.locator("#hidden").is_visible() is False


def test_fake_client_lists_the_scripted_devices_or_none():
    client = FakeClient()
    assert client.devices() == []
    client.answer("devices", [{"id": "google-pixel-9-android15", "formFactor": "mobile"}])
    assert [device["id"] for device in client.devices()] == ["google-pixel-9-android15"]


def test_fake_client_manages_profiles():
    client = FakeClient()
    profile_id = client.create_profile("dev-1", name="demo")
    assert [p["id"] for p in client.profiles()] == [profile_id]
    client.delete_profile(profile_id)
    assert client.profiles() == []


def test_response_wait_expires_without_an_outcome_call(monkeypatch):
    fake = FakeSession()
    fake.add_response("https://x.test/check", body=b"late")
    clock = [1000.0]
    monkeypatch.setattr("antidetect_client_python.fake_network.time.monotonic", lambda: clock[0])
    wait = fake.expect_response("*/check", timeout_ms=1000).__enter__()
    clock[0] += 121.0
    with pytest.raises(AntidetectError) as caught:
        wait.__exit__(None, None, None)
    assert (caught.value.code, caught.value.status) == ("no_such_wait", 422)


def test_second_outcome_call_answers_no_such_wait():
    fake = FakeSession()
    fake.add_response("https://x.test/check")
    wait_id = fake._tool("arm_response_wait", {"url": "*/check"})["waitId"]
    fake._tool("response_wait_outcome", {"waitId": wait_id, "timeoutMs": 0})
    with pytest.raises(AntidetectError) as caught:
        fake._tool("response_wait_outcome", {"waitId": wait_id, "timeoutMs": 0})
    assert caught.value.code == "no_such_wait"
    with pytest.raises(AntidetectError, match="expireMs"):
        fake._tool("arm_response_wait", {"url": "*", "expireMs": 600001})


def test_set_input_files_takes_a_hidden_input_by_its_label():
    fake = FakeSession()
    labelled = fake.add_element(
        "#avatar", visible=False, box=None, label_box={"x": 0, "y": 0, "width": 80, "height": 20}
    )
    fake.add_element("#bare", visible=False, box=None)
    fake.locator("#avatar").set_input_files([("a.png", b"png")])
    assert [path.rsplit("/", 1)[-1] for path in labelled.files] == ["a.png"]
    with pytest.raises(AntidetectError) as caught:
        fake.locator("#bare").set_input_files([("a.png", b"png")])
    assert caught.value.code == "invalid_argument"
    assert "pass the locator of the visible control" in caught.value.message


def test_each_fake_tab_has_its_own_page_and_answers():
    fake = FakeSession()
    fake.page(text="first page")
    fake.answer("evaluate", "first")
    second = fake.new_tab("https://x.test/two", window=False)
    second.page(text="second page")
    second.answer("evaluate", "second")
    second.add_element("#a", value="kept")
    assert (fake.inner_text(), second.inner_text()) == ("first page", "second page")
    assert (fake.evaluate("1"), second.evaluate("1")) == ("first", "second")
    assert fake.locator("#a").count() == 0
    assert second.locator("#a").input_value() == "kept"


def test_fake_tab_calls_carry_the_tab_and_cookies_stay_on_the_session():
    fake = FakeSession()
    tab = fake.new_tab()
    fake.calls.clear()
    tab.click("e1")
    tab.load_state()
    fake.add_cookies([{"name": "a", "value": "1", "url": "https://x.test/"}])
    assert fake.calls[:2] == [("click", {"ref": "e1", "tab": tab.id}),
                              ("load_state", {"tab": tab.id})]
    assert "tab" not in fake.calls[2][1]
    assert [cookie["name"] for cookie in fake.get_cookies()] == ["a"]


def test_a_fake_tab_page_tool_keeps_no_tab_in_its_state():
    fake = FakeSession()
    tab = fake.new_tab()
    tab.set_dialog_policy("accept", delay_ms=(0, 0))
    assert tab.dialog_policy == {"action": "accept", "minDelayMs": 0, "maxDelayMs": 0}
    assert fake.calls[-1] == ("set_dialog_policy", {**tab.dialog_policy, "tab": tab.id})


def test_a_closed_session_refuses_a_tab_call_with_not_launched():
    fake = FakeSession()
    tab = fake.tabs()[0]
    fake.close()
    with pytest.raises(NotLaunched):
        tab.navigate("https://x.test/")
