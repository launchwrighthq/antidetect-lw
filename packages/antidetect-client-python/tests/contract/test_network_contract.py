"""Response waits and captures on FakeSession and on the fake engine (spec 2.2, 2.3, D3, D11).

The fake engine records each navigation as a document request with status 200.
"""

from __future__ import annotations

import pytest
from base_page import OTHER_URL

from antidetect_client_python import TimeoutError

SHORT_MS = 300


@pytest.mark.scenario("network.expect_response_returns_the_response_the_action_caused")
def test_expect_response_returns_the_response_the_action_caused(backend, session):
    backend.base_page(session)
    backend.fake_only(session, lambda s: s.add_response(
        OTHER_URL, body="<html>inbox</html>", resource_type="document",
        headers={"content-type": "text/html"},
    ))
    with session.expect_response("*/inbox", method="GET", timeout_ms=5000) as wait:
        session.navigate(OTHER_URL)
    response = wait.value
    assert (response.status, response.url) == (200, OTHER_URL)
    assert response.request.method == "GET"
    assert isinstance(response.body, bytes)
    assert isinstance(response.headers, dict)


@pytest.mark.scenario("network.expect_response_miss_raises_timeout")
def test_expect_response_miss_raises_timeout(backend, session):
    backend.base_page(session)
    with pytest.raises(TimeoutError) as caught, session.expect_response(
        "*/never*", timeout_ms=SHORT_MS
    ):
        pass
    assert caught.value.code == "timeout"


@pytest.mark.scenario("network.capture_lists_requests_and_bodies")
def test_capture_lists_requests_and_bodies(backend, session):
    backend.base_page(session)
    backend.fake_only(session, lambda s: s.add_response(
        OTHER_URL, body=b"<html>inbox</html>", resource_type="document"
    ))
    with session.capture(["https://example.com/*"]) as capture:
        session.navigate(OTHER_URL)
        requests = capture.requests()
        [request] = [r for r in requests if r.url == OTHER_URL]
        assert request.method == "GET"
        assert capture.cursor >= request.seq
        assert capture.requests(since=capture.cursor) == []
        response = request.response
        assert response is not None and response.status == 200
        assert response.ok is True
        assert isinstance(response.body, bytes)
        assert capture.body(request.request_id) == response.body
        assert "inbox" in response.text()
        capture.stop()


@pytest.mark.scenario("network.wire_headers_carry_cookie_and_set_cookie")
def test_wire_headers_carry_cookie_and_set_cookie(backend, session):
    """The fake engine sets sid and prefs on each document and sends them back (spec D2)."""
    backend.base_page(session)
    backend.fake_only(session, lambda s: s.add_response(
        OTHER_URL, body="<html>inbox</html>", resource_type="document",
        raw_request_headers=[("Cookie", "sid=sid-example.com; prefs=theme=light")],
        raw_response_headers=[("Set-Cookie", "sid=sid-example.com; Path=/; HttpOnly")],
    ))
    with session.capture(["*/inbox"]) as capture:
        session.navigate(OTHER_URL)
        [request] = [r for r in capture.requests() if r.url == OTHER_URL]
    sent = {name.lower(): value for name, value in request.raw_headers or []}
    assert "sid=sid-example.com" in sent["cookie"]
    received = [value for name, value in request.response.raw_headers or []
                if name.lower() == "set-cookie"]
    assert any(value.startswith("sid=") for value in received)
    assert "set-cookie" not in request.response.headers


@pytest.mark.scenario("network.graphql_request_fields_on_the_fake")
def test_graphql_request_fields_on_the_fake(backend, session):
    if not backend.scripted:
        pytest.skip("no fake engine fixture sends a GraphQL request with wire headers")
    backend.base_page(session)
    session.add_response(
        "https://api.example.com/api/graphql", method="POST", body={"data": {"ok": True}},
        request_headers={"x-api-key": "demo-key"},
        request_body="query=items&page=2&limit=10",
        raw_request_headers=[("Cookie", "theme=dark; lang=en")],
        raw_response_headers=[("Set-Cookie", "a=1"), ("Set-Cookie", "b=2")],
    )
    with session.capture(["*/api/graphql*"]) as capture:
        [request] = capture.requests()
    assert request.headers["x-api-key"] == "demo-key"
    assert request.post_data_form()["query"] == "items"
    assert dict(request.raw_headers)["Cookie"].startswith("theme=")
    assert request.response.raw_headers == [("Set-Cookie", "a=1"), ("Set-Cookie", "b=2")]
    assert request.response.json() == {"data": {"ok": True}}
