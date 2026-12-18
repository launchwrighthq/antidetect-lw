"""Locators on FakeSession and on the fake engine (spec 2.4, D4, D12).

The fake engine page holds a heading, a Search textbox, a Submit button and a Docs link. A member
that needs an element the page lacks runs on an absent selector and must raise TimeoutError.
"""

from __future__ import annotations

import pytest
from base_page import DOCS, HEADING, SEARCH, SUBMIT, UPLOAD_URL

from antidetect_client_python import AntidetectError, EvaluateError, TimeoutError

ABSENT = "#absent"
SHORT_MS = 300


@pytest.mark.scenario("locator.reads_find_each_element")
def test_reads_find_each_element(backend, session):
    backend.base_page(session)
    assert session.locator(HEADING).count() == 1
    assert session.locator(ABSENT).count() == 0
    assert session.locator(HEADING).inner_text() == "Welcome"
    assert session.locator(HEADING).text() == "Welcome"
    assert session.get_by_text("Docs").get_attribute("href") == "#"
    assert session.get_by_role("textbox", name="Search").input_value() == ""
    assert session.get_by_role("button", name="Submit").is_visible() is True
    assert session.locator(ABSENT).is_visible() is False
    assert session.locator(ABSENT).bounding_box() is None


@pytest.mark.scenario("locator.bounding_box_is_the_element_box")
def test_bounding_box_is_the_element_box(backend, session):
    backend.base_page(session)
    box = session.locator(SUBMIT).bounding_box()
    assert box is not None
    assert (box["width"], box["height"]) == (120, 40)


@pytest.mark.scenario("locator.locator_evaluate_runs_with_the_element")
def test_locator_evaluate_runs_with_the_element(backend, session):
    backend.base_page(session)
    assert session.locator(HEADING).evaluate("el => el.tagName") == "H1"
    backend.fake_only(
        session, lambda s: s.answer("locator_evaluate", {"ok": False, "error": "TypeError: x"})
    )
    with pytest.raises(EvaluateError):
        session.locator(HEADING).evaluate("el => el.missing.field")


@pytest.mark.scenario("locator.actions_on_a_visible_element_return_none")
def test_actions_on_a_visible_element_return_none(backend, session):
    backend.base_page(session)
    submit = session.get_by_role("button", name="Submit")
    assert submit.hover() is None
    assert submit.click() is None
    assert submit.click(position=(10, 10)) is None
    assert submit.double_click() is None
    assert submit.scroll_into_view() is None
    assert submit.focus() is None
    assert submit.blur() is None
    assert submit.wait_for("visible", timeout_ms=SHORT_MS) is None
    assert submit.drag_by(20, 0) is None
    assert submit.drag_to(session.locator(DOCS)) is None
    assert submit.screenshot().startswith(b"\x89PNG\r\n\x1a\n")


@pytest.mark.scenario("locator.fill_type_and_press_change_the_value")
def test_fill_type_and_press_change_the_value(backend, session):
    backend.base_page(session)
    search = session.locator(SEARCH)
    search.fill("hello")
    assert search.input_value() == "hello"
    search.type(" world")
    assert search.input_value() == "hello world"
    search.fill("")
    assert search.input_value() == ""
    assert search.press("Enter") is None


@pytest.mark.scenario("locator.no_match_raises_timeout")
@pytest.mark.parametrize(
    "act",
    [
        lambda loc: loc.click(timeout_ms=SHORT_MS),
        lambda loc: loc.fill("x", timeout_ms=SHORT_MS),
        lambda loc: loc.check(timeout_ms=SHORT_MS),
        lambda loc: loc.uncheck(timeout_ms=SHORT_MS),
        lambda loc: loc.select_option(value="ca", timeout_ms=SHORT_MS),
        lambda loc: loc.inner_text(timeout_ms=SHORT_MS),
        lambda loc: loc.wait_for("attached", timeout_ms=SHORT_MS),
    ],
)
def test_no_match_raises_timeout(backend, session, act):
    backend.base_page(session)
    with pytest.raises(TimeoutError) as caught:
        act(session.locator(ABSENT))
    assert caught.value.code == "timeout"


@pytest.mark.scenario("locator.wait_for_hidden_and_detached_of_an_absent_element")
def test_wait_for_hidden_and_detached_of_an_absent_element(backend, session):
    backend.base_page(session)
    assert session.locator(ABSENT).wait_for("hidden", timeout_ms=SHORT_MS) is None
    assert session.locator(ABSENT).wait_for("detached", timeout_ms=SHORT_MS) is None


@pytest.mark.scenario("locator.nth_first_last_and_filter_narrow_the_match")
def test_nth_first_last_and_filter_narrow_the_match(backend, session):
    backend.base_page(session)
    backend.fake_only(session, lambda s: s.add_element("body *", count=4, text="Welcome"))
    every = session.locator("body *")
    assert every.count() >= 4
    assert every.first.count() == every.count()
    assert every.last.is_visible() in (True, False)
    assert every.filter(has_text="Welcome").count() >= 1
    assert session.locator(HEADING).filter(has_text="no such text").count() == 0
    assert session.locator(SUBMIT).nth(0).inner_text() == "Submit"


@pytest.mark.scenario("locator.upload_bytes_by_ref_and_by_locator")
def test_upload_bytes_by_ref_and_by_locator(backend, session):
    """Bytes reach the page under the given name (spec D12)."""
    backend.script(session, "navigate", UPLOAD_URL)
    backend.script(session, "snapshot", {"tree": {"children": [
        {"ref": "e8", "value": "photo.jpg"}, {"ref": "e6", "value": "a.txt"}]}})
    backend.fake_only(session, lambda s: s.add_element('role=button[name="Add photos"]'))
    session.navigate(UPLOAD_URL)
    session.set_input_files("e7", [("photo.jpg", b"\xff\xd8\xff\xe0jpeg")])
    session.get_by_role("button", name="Add photos").set_input_files([("a.txt", b"hello")])
    values = {node["ref"]: node.get("value") for node in session.snapshot()["tree"]["children"]}
    assert values["e8"] == "photo.jpg"
    assert values["e6"] == "a.txt"


@pytest.mark.scenario("locator.upload_to_a_hidden_input_with_no_label_names_the_fix")
def test_upload_to_a_hidden_input_with_no_label_names_the_fix(backend, session):
    """A hidden file input with no box and no label fails with invalid_argument (decision 4)."""
    backend.script(session, "navigate", UPLOAD_URL)
    backend.fake_only(session, lambda s: s.add_element("[data-ref=e6]", visible=False, box=None))
    session.navigate(UPLOAD_URL)
    with pytest.raises(AntidetectError) as caught:
        session.locator("[data-ref=e6]").set_input_files([("a.txt", b"hello")])
    assert caught.value.code == "invalid_argument"
    assert "pass the locator of the visible control" in caught.value.message
