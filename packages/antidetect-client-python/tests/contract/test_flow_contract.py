"""The flows of spec 1.4 on the /form and /frames fixtures, on FakeSession and the fake engine.

Spec D3 to D8: a register form with a response check, a select, a hidden checkbox, a drag
slider, a dialog, a navigation, a capture with worker sources and a cross-origin frame.
"""

from __future__ import annotations

import pytest
from flow_pages import (
    CHALLENGE_FRAME_URL,
    COUNTRY,
    DONE_URL,
    EMAIL,
    EMAIL_PLACEHOLDER,
    FAR_BUTTON,
    FORM_URL,
    FRAMES_URL,
    HUMAN,
    NEWS,
    NEXT_PAGE,
    REGISTER,
    SHOW_ALERT,
    SLIDER,
    TERMS,
    VERIFY,
    script_form_page,
    script_frames_page,
)

ADDRESS = "new.user@example.com"


@pytest.fixture
def form(backend, session):
    backend.fake_only(session, script_form_page)
    session.navigate(FORM_URL)
    return session


@pytest.fixture
def frames(backend, session):
    backend.fake_only(session, script_frames_page)
    session.navigate(FRAMES_URL)
    return session


@pytest.mark.scenario("flow.register_form_with_a_response_check")
def test_register_form_with_a_response_check(form):
    form.locator(EMAIL).fill(ADDRESS)
    form.locator(TERMS).check()
    form.locator(COUNTRY).select_option(label="Italy")
    assert form.locator(EMAIL).input_value() == ADDRESS
    assert form.locator(TERMS).is_checked() is True
    assert form.locator(COUNTRY).input_value() == "it"
    with form.expect_response("*/api/register", method="POST", timeout_ms=5000) as wait:
        form.locator(REGISTER).click()
    response = wait.value
    assert response.status == 200
    assert response.json() == {"ok": True, "user": {"email": ADDRESS, "country": "it"}}
    request = response.request
    assert request.post_data_json() == {"email": ADDRESS, "country": "it", "agree": True}
    assert request.headers["x-csrf-token"] == "fake-csrf-token"
    assert request.headers["x-requested-with"] == "XMLHttpRequest"


@pytest.mark.scenario("flow.hidden_checkbox_checks_through_its_label")
def test_hidden_checkbox_checks_through_its_label(form):
    form.locator(NEWS).check()
    assert form.locator(NEWS).is_checked() is True
    form.locator(NEWS).uncheck()
    assert form.locator(NEWS).is_checked() is False


@pytest.mark.scenario("flow.label_placeholder_and_exact_selectors")
def test_label_placeholder_and_exact_selectors(backend, form):
    email = form.get_by_placeholder(EMAIL_PLACEHOLDER)
    email.fill(ADDRESS)
    assert email.input_value() == ADDRESS
    if not backend.scripted:
        assert form.get_by_label("Email").input_value() == ADDRESS
    assert form.get_by_label("Email", exact=True).count() == 1
    assert form.get_by_role("button", name="Register", exact=True).count() == 1
    assert form.get_by_text("Next page", exact=True).count() == 1


@pytest.mark.scenario("flow.far_button_scrolls_into_view")
def test_far_button_scrolls_into_view(form):
    form.locator(FAR_BUTTON).scroll_into_view()
    box = form.locator(FAR_BUTTON).bounding_box()
    assert box is not None
    assert form.locator(FAR_BUTTON).click() is None


@pytest.mark.scenario("flow.drag_slider")
def test_drag_slider(form):
    form.locator(SLIDER).drag_by(140, 0)
    assert int(float(form.locator(SLIDER).get_attribute("aria-valuenow") or "0")) > 80


@pytest.mark.scenario("flow.dialog_is_answered_and_recorded")
def test_dialog_is_answered_and_recorded(backend, form):
    form.set_dialog_policy("accept", delay_ms=(0, 0))
    form.locator(SHOW_ALERT).click()
    backend.fake_only(form, lambda s: s.add_dialog("Saved as draft"))
    [dialog] = form.dialogs()
    assert (dialog.type, dialog.message, dialog.outcome) == ("alert", "Saved as draft",
                                                             "accepted")


@pytest.mark.scenario("flow.link_click_navigates")
def test_link_click_navigates(form):
    with form.expect_navigation(timeout_ms=5000) as navigation:
        form.locator(NEXT_PAGE).click()
    assert navigation.value == DONE_URL
    assert form.url == DONE_URL


@pytest.mark.scenario("flow.capture_holds_bodies_and_sources")
def test_capture_holds_bodies_and_sources(backend, form):
    with form.capture(["https://example.com/*"]) as capture:
        form.navigate(FORM_URL)
        requests = {request.url: request for request in capture.requests()}
    config = requests["https://example.com/api/config"]
    assert config.response.json() == {"feature": "register", "version": 3}
    if not backend.scripted:
        sources = {request.source for request in requests.values()}
        assert {"navigation", "document", "dedicatedWorker", "serviceWorker"} <= sources


@pytest.mark.scenario("flow.cross_origin_captcha_frame")
def test_cross_origin_captcha_frame(frames):
    frame = frames.frame(url="*sitekey=*")
    assert frame.url == CHALLENGE_FRAME_URL
    assert frame.is_oopif is True
    assert frame.visible is True
    assert frame.box is not None and frame.box["y"] >= 216
    assert frame.evaluate("location.href") == CHALLENGE_FRAME_URL
    assert frame.screenshot().startswith(b"\x89PNG\r\n\x1a\n")
    assert "Select all images" in frame.content()
    frame.get_by_label("I am human").check()
    assert frame.locator(HUMAN).is_checked() is True
    assert frame.get_by_role("button", name="Verify").count() == 1
    with frames.expect_response("*/api/verify", method="POST", timeout_ms=5000) as wait:
        frame.locator(VERIFY).click()
    assert wait.value.json() == {"pass": True}
    assert wait.value.request.frame_id == frame.frame_id
    inner = frames.frame(name="inner")
    assert inner.visible is False
    assert any(e["frameId"] == frame.frame_id for e in frames.frame_events())
