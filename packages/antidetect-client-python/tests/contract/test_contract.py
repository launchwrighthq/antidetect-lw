"""One suite for FakeSession and for a real Session on the fake engine (spec D6, D7).

A fake-backend test scripts what the fake engine answers, so both backends must agree.
"""

from __future__ import annotations

import base64

import pytest
from challenge_page import CHALLENGE_TOKEN, QUOTED_SELECTOR, TOKEN_INPUT, WIDGET_CENTER

from antidetect_client_python import NoSuchRef, NotLaunched, OutOfViewport

URL = "https://example.com/login"
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)
SNAPSHOT = {
    "url": URL,
    "title": "example.com/login",
    "tree": {"ref": "root", "role": "document", "name": "example.com/login", "children": []},
    "elements": [
        {"ref": "e2", "role": "textbox", "name": "Search", "focusable": True, "editable": True,
         "box": {"x": 16, "y": 64, "width": 320, "height": 40}},
    ],
}


@pytest.mark.scenario("core.navigate_returns_the_url")
def test_navigate_returns_the_url(backend, session):
    backend.script(session, "navigate", URL)
    assert session.navigate(URL) == URL


@pytest.mark.scenario("core.snapshot_lists_elements_with_refs")
def test_snapshot_lists_elements_with_refs(backend, session):
    backend.script(session, "navigate", URL)
    backend.script(session, "snapshot", SNAPSHOT)
    session.navigate(URL)
    snapshot = session.snapshot()
    assert snapshot["title"] == "example.com/login"
    assert all(isinstance(element["ref"], str) for element in snapshot["elements"])


@pytest.mark.scenario("core.screenshot_returns_png_bytes")
def test_screenshot_returns_png_bytes(backend, session):
    backend.script(session, "navigate", URL)
    backend.script(session, "screenshot", PNG)
    session.navigate(URL)
    assert session.screenshot().startswith(b"\x89PNG\r\n\x1a\n")


@pytest.mark.scenario("core.input_actions_return_none")
def test_input_actions_return_none(backend, session):
    backend.script(session, "navigate", URL)
    session.navigate(URL)
    assert session.click("e3") is None
    assert session.double_click("e3") is None
    assert session.hover("e4") is None
    assert session.type("e2", "hello") is None
    assert session.press_key("e2", "Enter") is None
    assert session.scroll(0, 120) is None
    assert session.mouse_move(40, 80) is None
    assert session.click_at(60, 140) is None
    assert session.wait_for(text="Welcome", timeout_ms=2000) is None


@pytest.mark.scenario("core.unknown_ref_raises_no_such_ref")
def test_unknown_ref_raises_no_such_ref(backend, session):
    backend.script(session, "navigate", URL)
    backend.script(session, "click", NoSuchRef("no_such_ref", "no element e999", 422))
    backend.script(session, "screenshot", NoSuchRef("no_such_ref", "no element e999", 422))
    session.navigate(URL)
    with pytest.raises(NoSuchRef):
        session.click("e999")
    with pytest.raises(NoSuchRef):
        session.screenshot("e999")


@pytest.mark.scenario("core.click_at_outside_the_viewport_raises")
def test_click_at_outside_the_viewport_raises(backend, session):
    backend.script(session, "navigate", URL)
    backend.script(session, "click_at", OutOfViewport("out_of_viewport", "outside", 422))
    session.navigate(URL)
    with pytest.raises(OutOfViewport):
        session.click_at(100000, 100000)


@pytest.mark.scenario("core.evaluate_returns_the_json_value")
def test_evaluate_returns_the_json_value(backend, session):
    backend.script(session, "navigate", URL)
    backend.script(session, "evaluate", None)
    session.navigate(URL)
    assert session.evaluate("void 0") is None


@pytest.mark.scenario("core.reads_return_lists")
def test_reads_return_lists(backend, session):
    backend.script(session, "navigate", URL)
    backend.script(session, "read_console", [{"level": "info", "text": "navigated"}])
    backend.script(session, "read_network", [{"requestId": "req-1", "url": URL}])
    backend.script(session, "get_cookies", [])
    session.navigate(URL)
    assert isinstance(session.read_console(), list)
    assert any(request["url"] == URL for request in session.read_network())
    assert isinstance(session.get_cookies(), list)


@pytest.mark.scenario("core.closed_session_refuses_calls")
def test_closed_session_refuses_calls(backend, session):
    session.close()
    session.close()
    with pytest.raises(NotLaunched):
        session.click("e3")


@pytest.mark.scenario("core.context_manager_closes_the_session")
def test_context_manager_closes_the_session(backend):
    with backend.open() as session:
        backend.script(session, "navigate", URL)
        session.navigate(URL)
    with pytest.raises(NotLaunched):
        session.navigate(URL)


@pytest.mark.scenario("core.input_value_reads_a_hidden_input")
def test_input_value_reads_a_hidden_input(backend, session):
    backend.challenge_page(session)
    assert session.input_value(TOKEN_INPUT) == ""
    assert session.input_value("#absent") is None


@pytest.mark.scenario("core.count_survives_a_quote_in_the_selector")
def test_count_survives_a_quote_in_the_selector(backend, session):
    backend.challenge_page(session)
    assert session.count(QUOTED_SELECTOR) == 1
    assert session.count("#absent") == 0


@pytest.mark.scenario("core.inner_text_reads_the_body")
def test_inner_text_reads_the_body(backend, session):
    backend.challenge_page(session)
    assert "Welcome" in session.inner_text()


@pytest.mark.scenario("core.click_at_on_the_widget_fills_the_token")
def test_click_at_on_the_widget_fills_the_token(backend, session):
    backend.challenge_page(session)
    assert session.input_value(TOKEN_INPUT) == ""
    session.mouse_move(*WIDGET_CENTER)
    session.click_at(*WIDGET_CENTER)
    backend.script(session, "input_value", CHALLENGE_TOKEN)
    assert session.input_value(TOKEN_INPUT) == CHALLENGE_TOKEN
