"""captcha_state and solve_captcha on FakeSession and on the fake engine (captcha-solvers R4).

The base page of the fake engine holds no captcha, so both backends answer an empty state and a
run with outcome gone and kind None. The daemon run needs the solver service wired into the core.
"""

from __future__ import annotations

import pytest

SHORT_MS = 5000


@pytest.mark.scenario("captcha.captcha_state_of_a_page_with_no_captcha_is_empty")
def test_captcha_state_of_a_page_with_no_captcha_is_empty(backend, session):
    backend.base_page(session)
    assert session.captcha_state() == []


@pytest.mark.scenario("captcha.solve_captcha_with_no_captcha_answers_gone")
def test_solve_captcha_with_no_captcha_answers_gone(backend, session):
    backend.base_page(session)
    result = session.solve_captcha(timeout_ms=SHORT_MS)
    assert (result["outcome"], result["kind"], result["solverId"], result["mode"]) == (
        "gone", None, None, None)
    assert result["attempts"] == 0


@pytest.mark.scenario("captcha.a_tab_reads_its_own_captchas")
def test_a_tab_reads_its_own_captchas(backend, session):
    backend.base_page(session)
    tab = session.new_tab("https://example.com/login")
    backend.fake_only(tab, lambda fake: fake.page(text="Welcome", url="https://example.com/login"))
    assert tab.captcha_state() == []
