"""Tabs and popups on FakeSession and on the fake engine (tabs spec 3.3)."""

from __future__ import annotations

import pytest
from base_page import OTHER_URL, SEARCH, URL

from antidetect_client_python import AntidetectError, NoSuchTab, TimeoutError

OPENER_URL = "https://example.com/opener"
POPUP_URL = "https://example.com/popup"
POPUP_LINK = 'role=link[name="Open in new tab"]'
SHORT_MS = 300


def defaults(session):
    return [tab.default for tab in session.tabs()]


@pytest.mark.scenario("tab.a_fresh_profile_lists_one_default_tab")
def test_a_fresh_profile_lists_one_default_tab(session):
    tabs = session.tabs()
    assert len(tabs) == 1
    assert (tabs[0].active, tabs[0].default) == (True, True)
    assert session.tab(tabs[0].id).id == tabs[0].id


@pytest.mark.scenario("tab.new_tab_loads_its_url_and_becomes_the_default")
def test_new_tab_loads_its_url_and_becomes_the_default(session):
    first = session.tabs()[0]
    tab = session.new_tab(OTHER_URL)
    assert tab.url == OTHER_URL
    assert tab.window_id != first.window_id
    assert [t.id for t in session.tabs()] == [first.id, tab.id]
    assert defaults(session) == [False, True]


@pytest.mark.scenario("tab.session_calls_stay_on_the_session_tab_after_new_tab")
def test_session_calls_stay_on_the_session_tab_after_new_tab(backend, session):
    first = session.tabs()[0]
    assert session.tab_id == first.id
    backend.base_page(session, URL)
    tab = session.new_tab(OTHER_URL)
    backend.base_page(tab, OTHER_URL)
    assert defaults(session) == [False, True]
    assert (session.url, tab.url) == (URL, OTHER_URL)
    session.locator(SEARCH).fill("session tab")
    assert first.locator(SEARCH).input_value() == "session tab"
    assert tab.locator(SEARCH).input_value() == ""
    assert session.tab_id == first.id


@pytest.mark.scenario("tab.session_calls_raise_no_such_tab_after_the_session_tab_closes")
def test_session_calls_raise_no_such_tab_after_the_session_tab_closes(session):
    session.new_tab(OTHER_URL)
    session.tab(session.tab_id).close()
    with pytest.raises(NoSuchTab) as caught:
        session.load_state()
    assert caught.value.code == "no_such_tab"
    assert len(session.tabs()) == 1


@pytest.mark.scenario("tab.a_background_tab_leaves_the_default")
def test_a_background_tab_leaves_the_default(session):
    first = session.tabs()[0]
    tab = session.new_tab(OTHER_URL, window=False)
    assert (tab.window_id, tab.active, tab.default) == (first.window_id, False, False)
    assert defaults(session) == [True, False]


@pytest.mark.scenario("tab.actions_on_a_tab_do_not_reach_the_first_tab")
def test_actions_on_a_tab_do_not_reach_the_first_tab(backend, session):
    first = session.tabs()[0]
    backend.base_page(first, URL)
    tab = session.new_tab(OTHER_URL)
    backend.base_page(tab, OTHER_URL)
    tab.locator(SEARCH).fill("second tab")
    assert tab.locator(SEARCH).input_value() == "second tab"
    assert first.locator(SEARCH).input_value() == ""
    tab.navigate(URL + "?moved")
    assert (first.url, tab.url) == (URL, URL + "?moved")
    assert [frame.url for frame in tab.frames()][:1] == [URL + "?moved"]


@pytest.mark.scenario("tab.a_target_blank_click_inside_expect_popup_returns_the_new_tab")
def test_a_target_blank_click_inside_expect_popup_returns_the_new_tab(backend, session):
    backend.base_page(session, OPENER_URL)
    backend.fake_only(session, lambda fake: fake.add_element(POPUP_LINK, text="Open in new tab"))
    opener = session.tabs()[0]
    with session.expect_popup(timeout_ms=5000) as popup:
        session.locator(POPUP_LINK).click()
        backend.fake_only(session, lambda fake: fake.open_popup(POPUP_URL))
    assert popup.value.id != opener.id
    assert popup.value.url == POPUP_URL
    assert popup.value.window_id == opener.window_id
    assert opener.url == OPENER_URL
    assert defaults(session) == [False, True]
    assert (session.tab_id, session.url) == (opener.id, OPENER_URL)


@pytest.mark.scenario("tab.a_tab_waits_for_its_own_popup")
def test_a_tab_waits_for_its_own_popup(backend, session):
    tab = session.new_tab()
    backend.base_page(tab, OPENER_URL)
    backend.fake_only(tab, lambda fake: fake.add_element(POPUP_LINK, text="Open in new tab"))
    with tab.expect_popup(timeout_ms=5000) as popup:
        tab.get_by_role("link", name="Open in new tab").click()
        backend.fake_only(tab, lambda fake: fake.open_popup(POPUP_URL))
    assert popup.value.url == POPUP_URL
    assert popup.value.window_id == tab.window_id


@pytest.mark.scenario("tab.expect_popup_raises_timeout_error_when_no_tab_opens")
def test_expect_popup_raises_timeout_error_when_no_tab_opens(session):
    with pytest.raises(TimeoutError) as caught, session.expect_popup(timeout_ms=SHORT_MS):
        pass
    assert caught.value.code == "timeout"


@pytest.mark.scenario("tab.close_removes_the_tab")
def test_close_removes_the_tab(session):
    tab = session.new_tab(OTHER_URL)
    tab.close()
    assert tab.id not in [t.id for t in session.tabs()]
    assert defaults(session) == [True]


@pytest.mark.scenario("tab.the_last_tab_gives_last_tab")
def test_the_last_tab_gives_last_tab(session):
    only = session.tabs()[0]
    with pytest.raises(AntidetectError) as caught:
        only.close()
    assert caught.value.code == "last_tab"
    assert not isinstance(caught.value, NoSuchTab)
    assert len(session.tabs()) == 1


@pytest.mark.scenario("tab.a_call_on_a_closed_tab_gives_no_such_tab")
def test_a_call_on_a_closed_tab_gives_no_such_tab(session):
    tab = session.new_tab(OTHER_URL)
    tab.close()
    with pytest.raises(NoSuchTab) as navigating:
        tab.navigate(URL)
    assert navigating.value.code == "no_such_tab"
    with pytest.raises(NoSuchTab):
        tab.locator(SEARCH).count()
    with pytest.raises(NoSuchTab):
        tab.close()
    with pytest.raises(NoSuchTab):
        session.tab(tab.id)
