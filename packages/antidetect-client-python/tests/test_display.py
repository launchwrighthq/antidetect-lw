"""Session.show, Session.hide and their fakes (agent-display spec 2.7)."""

from __future__ import annotations

import json

import httpx
import pytest

from antidetect_client_python import AntidetectError, Client, NotLaunched, Session
from antidetect_client_python.testing import FakeSession

SHOW = ("POST", "/api/profiles/p%201/show")
HIDE = ("POST", "/api/profiles/p%201/hide")
LIST_TABS = ("POST", "/api/profiles/p%201/tools/list_tabs")
DIALOG_POLICY = ("POST", "/api/profiles/p%201/tools/set_dialog_policy")
STOP = ("POST", "/api/profiles/p%201/stop")


def tabs(tab_id: str) -> httpx.Response:
    tab = {"id": tab_id, "url": "about:blank", "title": "", "windowId": "w1", "active": True,
           "default": True}
    return httpx.Response(200, json={"tabs": [tab]})


def stub_session(answers: dict[tuple[str, str], httpx.Response]):
    """A Session with the pinned tab t1 over a mock daemon that answers each route once."""
    seen: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        request.read()
        seen.append(request)
        return answers[(request.method, request.url.raw_path.decode())]

    client = Client("http://127.0.0.1:1")
    client._transport._http = httpx.Client(
        base_url="http://127.0.0.1:1", transport=httpx.MockTransport(answer)
    )
    session = Session(client._transport, "p 1", False)
    session._tab_id = "t1"
    return client, session, seen


def routes(seen: list[httpx.Request]) -> list[tuple[str, str]]:
    return [(request.method, request.url.raw_path.decode()) for request in seen]


def test_hide_posts_the_hide_route_and_returns_the_display():
    client, session, seen = stub_session(
        {HIDE: httpx.Response(200, json={"id": "p 1", "display": "hidden"})}
    )
    with client:
        assert session.hide() == {"id": "p 1", "display": "hidden"}
    assert routes(seen) == [HIDE]
    assert session.tab_id == "t1"


def test_a_live_show_keeps_the_pinned_tab():
    client, session, seen = stub_session({
        SHOW: httpx.Response(200, json={"display": "visible", "restarted": False}),
    })
    with client:
        assert session.show() == {"id": "p 1", "display": "visible", "restarted": False}
    assert routes(seen) == [SHOW]
    assert session.tab_id == "t1"


def test_a_show_that_restarted_pins_the_new_default_tab_and_dismisses_dialogs():
    client, session, seen = stub_session({
        SHOW: httpx.Response(200, json={"display": "visible", "restarted": True}),
        LIST_TABS: tabs("t9"),
        DIALOG_POLICY: httpx.Response(200, json={"ok": True}),
    })
    with client:
        assert session.show() == {"id": "p 1", "display": "visible", "restarted": True}
    assert routes(seen) == [SHOW, LIST_TABS, DIALOG_POLICY]
    assert session.tab_id == "t9"
    assert json.loads(seen[2].content)["action"] == "dismiss"


def test_a_show_reply_with_no_restarted_raises_bad_result():
    client, session, _ = stub_session(
        {SHOW: httpx.Response(200, json={"sessionId": "s1", "display": "visible"})}
    )
    with client, pytest.raises(AntidetectError) as raised:
        session.show()
    assert raised.value.code == "bad_result"


@pytest.mark.parametrize(
    ("route", "code", "status"),
    [
        (HIDE, "engine_too_old", 409),
        (HIDE, "display_unavailable", 422),
        (SHOW, "display_failed", 503),
    ],
)
def test_a_refused_move_raises_the_code_of_the_daemon(route, code, status):
    client, session, _ = stub_session(
        {route: httpx.Response(status, json={"code": code, "message": "refused"})}
    )
    with client, pytest.raises(AntidetectError) as raised:
        session.show() if route == SHOW else session.hide()
    assert (raised.value.code, raised.value.status) == (code, status)


def test_a_closed_session_sends_no_move():
    client, session, seen = stub_session({STOP: httpx.Response(200, json={})})
    with client:
        session.close()
        with pytest.raises(NotLaunched):
            session.show()
        with pytest.raises(NotLaunched):
            session.hide()
    assert routes(seen) == [STOP]


def test_the_fake_moves_its_display_and_records_each_call():
    fake = FakeSession(profile_id="f1")
    assert fake.display == "visible"
    assert fake.hide() == {"id": "f1", "display": "hidden"}
    assert fake.display == "hidden"
    assert fake.show() == {"id": "f1", "display": "visible", "restarted": False}
    assert fake.display == "visible"
    assert fake.calls == [("hide", {}), ("show", {})]


def test_the_fake_plays_an_answer_and_refuses_a_closed_session():
    fake = FakeSession(profile_id="f1")
    fake.answer("show", {"id": "f1", "display": "visible", "restarted": True})
    fake.answer("hide", AntidetectError("engine_too_old", "update the engine", 409))
    assert fake.show()["restarted"] is True
    with pytest.raises(AntidetectError, match="engine_too_old"):
        fake.hide()
    fake.close()
    with pytest.raises(NotLaunched):
        fake.show()
