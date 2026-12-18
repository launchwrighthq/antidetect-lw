"""Page state, frames, input, cookies and dialogs on FakeSession and on the fake engine.

Spec 2.5 to 2.7 and D5 to D8, D11.
"""

from __future__ import annotations

import pytest
from base_page import HEADING, OTHER_URL, SEARCH, SUBMIT, TITLE, URL

from antidetect_client_python import (
    AntidetectError,
    NavigationResult,
    NoHistory,
    NoSuchFrame,
    TimeoutError,
)

SHORT_MS = 300
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


@pytest.mark.scenario("page.navigate_returns_url_and_status")
def test_navigate_returns_url_and_status(backend, session):
    result = backend.base_page(session)
    assert isinstance(result, NavigationResult)
    assert result == URL
    assert (result.url, result.status) == (URL, 200)


@pytest.mark.scenario("page.url_title_and_content")
def test_url_title_and_content(backend, session):
    backend.base_page(session)
    assert session.url == URL
    assert session.title() == TITLE
    assert "Welcome" in session.content()


@pytest.mark.scenario("page.load_state_counts_navigations")
def test_load_state_counts_navigations(backend, session):
    backend.base_page(session)
    before = session.load_state()
    assert before["url"] == URL
    assert session.wait_for_load_state("load", timeout_ms=SHORT_MS)["phase"] == "load"
    with session.expect_navigation(timeout_ms=5000) as navigation:
        session.navigate(OTHER_URL)
    assert navigation.value == OTHER_URL
    assert session.load_state()["navigationCount"] == before["navigationCount"] + 1


@pytest.mark.scenario("page.wait_for_url")
def test_wait_for_url(backend, session):
    backend.base_page(session)
    assert session.wait_for_url("*/login", timeout_ms=SHORT_MS) == URL
    with pytest.raises(TimeoutError) as caught:
        session.wait_for_url("*/never-there", timeout_ms=SHORT_MS)
    assert (caught.value.code, caught.value.status) == ("timeout", 408)


@pytest.mark.scenario("page.wait_for_load_state_timeout_is_http_408")
def test_wait_for_load_state_timeout_is_http_408(backend, session):
    backend.base_page(session)
    with pytest.raises(TimeoutError) as caught, session.expect_navigation(timeout_ms=SHORT_MS):
        pass
    assert (caught.value.code, caught.value.status) == ("timeout", 408)


@pytest.mark.scenario("page.screenshot_clips_to_a_box_and_to_a_frame")
def test_screenshot_clips_to_a_box_and_to_a_frame(backend, session):
    backend.base_page(session)
    backend.script(session, "screenshot", PNG_SIGNATURE + b"clip")
    backend.script(session, "screenshot", PNG_SIGNATURE + b"frame")
    clip = {"x": 0, "y": 0, "width": 50, "height": 40}
    assert session.screenshot(clip=clip).startswith(PNG_SIGNATURE)
    assert session.screenshot(frame=session.frames()[0]).startswith(PNG_SIGNATURE)


@pytest.mark.scenario("page.wait_for_function_returns_the_truthy_value")
def test_wait_for_function_returns_the_truthy_value(backend, session):
    backend.base_page(session)
    backend.script(session, "wait_for_function", {"json": 7})
    value = session.wait_for_function("(n) => n + document.title.length - 17", 7,
                                      timeout_ms=2000)
    assert value == 7


@pytest.mark.scenario("page.evaluate_takes_a_json_argument_and_a_frame")
def test_evaluate_takes_a_json_argument_and_a_frame(backend, session):
    backend.base_page(session)
    backend.script(session, "evaluate", 42)
    backend.script(session, "evaluate", 2)
    assert session.evaluate("(a) => a.x * 2", {"x": 21}) == 42
    main = session.frames()[0]
    assert main.is_main and main.url == URL
    assert main.evaluate("1 + 1") == 2
    assert session.evaluate("1 + 1", frame=main.frame_id) == 2


@pytest.mark.scenario("page.frames_list_the_main_frame_and_find_by_url")
def test_frames_list_the_main_frame_and_find_by_url(backend, session):
    backend.base_page(session)
    frames = session.frames()
    assert frames[0].parent_id is None
    assert session.frame(url="https://example.com/*").frame_id == frames[0].frame_id
    with pytest.raises(NoSuchFrame):
        session.frame(url="*hcaptcha.com*")


@pytest.mark.scenario("page.frame_events_follow_navigation")
def test_frame_events_follow_navigation(backend, session):
    backend.base_page(session)
    events = session.frame_events()
    assert any(event["kind"] == "committed" and event["url"] == URL for event in events)
    later = session.frame_events(since=events[-1]["seq"])
    assert all(event["seq"] > events[-1]["seq"] for event in later)


@pytest.mark.scenario("page.keyboard_and_mouse_return_none")
def test_keyboard_and_mouse_return_none(backend, session):
    backend.base_page(session)
    assert session.mouse.move(40, 80) is None
    assert session.mouse.click(60, 140) is None
    assert session.mouse.drag(20, 130, 120, 130) is None
    session.locator(HEADING).count()
    assert session.keyboard.press("Tab") is None


@pytest.mark.scenario("page.history_goes_back_forward_and_reloads")
def test_history_goes_back_forward_and_reloads(backend, session):
    backend.base_page(session)
    session.navigate(OTHER_URL)
    back = session.go_back()
    assert isinstance(back, NavigationResult)
    assert back == URL
    assert session.url == URL
    assert session.go_forward(wait="domcontentloaded") == OTHER_URL
    assert session.reload() == OTHER_URL
    with pytest.raises(NoHistory) as caught:
        session.go_forward()
    assert caught.value.code == "no_history"


@pytest.mark.scenario("page.phase_one_input_returns_none")
def test_phase_one_input_returns_none(backend, session):
    backend.base_page(session)
    assert session.mouse.click(60, 140, modifiers=["Shift"]) is None
    assert session.mouse.dblclick(60, 140, modifiers=["Control"]) is None
    assert session.mouse.drag(20, 130, 120, 130, via=[(70, 100), (90, 135)]) is None
    assert session.keyboard.press("Shift+Tab") is None
    assert session.keyboard.press("Tab", modifiers=["Shift"]) is None
    assert session.locator(SUBMIT).click(modifiers=["Control"]) is None
    assert session.locator(SUBMIT).hold(50) is None
    assert session.locator(SEARCH).press("Control+a") is None


@pytest.mark.scenario("page.keyboard_types_into_the_focused_field")
def test_keyboard_types_into_the_focused_field(backend, session):
    backend.base_page(session)
    search = session.locator(SEARCH)
    search.focus()
    assert session.keyboard.type("abc") is None
    if not backend.scripted:
        assert search.input_value() == "abc"


@pytest.mark.scenario("page.cookies_round_trip")
def test_cookies_round_trip(backend, session):
    backend.base_page(session)
    cookie = {"name": "stored", "value": "jar-1", "domain": ".example.com", "path": "/",
              "httpOnly": True, "secure": True, "sameSite": "Lax", "expires": 4102444800}
    [result] = session.add_cookies([cookie])
    assert result["ok"] is True
    found = {c["name"]: c for c in session.get_cookies(["https://example.com/"])}
    assert found["stored"]["value"] == "jar-1"
    assert found["stored"]["httpOnly"] is True
    assert session.clear_cookies(domain="example.com", name="stored") == 1
    names = {c["name"] for c in session.get_cookies(["https://example.com/"])}
    assert "stored" not in names


@pytest.mark.scenario("page.cookie_without_url_or_domain_is_refused")
def test_cookie_without_url_or_domain_is_refused(backend, session):
    backend.base_page(session)
    with pytest.raises(AntidetectError) as caught:
        session.add_cookies([{"name": "x", "value": "1"}])
    assert (caught.value.code, caught.value.status) == ("invalid_argument", 400)


@pytest.mark.scenario("page.dialog_policy_and_history")
def test_dialog_policy_and_history(backend, session):
    backend.base_page(session)
    session.set_dialog_policy("accept", prompt_text="ok", delay_ms=(800, 900))
    backend.fake_only(session, lambda s: s.add_dialog("Saved"))
    dialogs = session.dialogs()
    if backend.scripted:
        assert [(d.message, d.outcome) for d in dialogs] == [("Saved", "accepted")]
    assert session.dialogs(since=dialogs[-1].seq if dialogs else 0) == []
    with pytest.raises(ValueError):
        session.set_dialog_policy("dismiss", delay_ms=(900, 800))
    assert session.set_dialog_policy("show") is None


@pytest.mark.scenario("page.show_and_hide_move_a_running_profile")
def test_show_and_hide_move_a_running_profile(backend, session):
    profile_id = session.profile_id
    backend.base_page(session)
    tab_id = session.tab_id
    assert session.hide() == {"id": profile_id, "display": "hidden"}
    assert session.hide() == {"id": profile_id, "display": "hidden"}
    assert session.url == URL
    assert session.show() == {"id": profile_id, "display": "visible", "restarted": False}
    assert session.show() == {"id": profile_id, "display": "visible", "restarted": False}
    assert session.url == URL
    assert session.tab_id == tab_id


@pytest.mark.scenario("page.saved_profile_lifecycle")
def test_saved_profile_lifecycle(backend):
    client = backend.client
    profile_id = client.create_profile(backend.device_id, name="contract-lifecycle")
    try:
        assert profile_id in {summary["id"] for summary in client.profiles()}
        with client.open(profile_id) as session:
            assert not session.ephemeral
            assert session.navigate(URL) == URL
    finally:
        client.delete_profile(profile_id)
    assert profile_id not in {summary["id"] for summary in client.profiles()}
