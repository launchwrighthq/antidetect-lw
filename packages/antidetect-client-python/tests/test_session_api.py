"""The 0.2.0 members against the stub daemon: tool names, arguments and result parsing."""

from __future__ import annotations

import base64
import gc
import json
from pathlib import Path

import pytest

from antidetect_client_python import (
    AntidetectError,
    Client,
    EvaluateError,
    NoSuchFrame,
    TimeoutError,
)
from antidetect_client_python.uploads import UploadFolder

TOOLS = "/api/profiles/p1/tools"


@pytest.fixture
def session(stub):
    stub.route("GET", "/api/profiles", body=[{"id": "p1", "tileStatus": "running"}])
    stub.tool("p1", "set_dialog_policy", body={"ok": True})
    stub.pinned_tab("p1")
    stub.route("POST", "/api/profiles/p1/stop", body={"id": "p1"})
    with Client(stub.url) as client:
        yield client.open("p1")


def sent(stub, tool):
    return stub.tool_bodies("p1", tool)


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


def entry(**extra):
    return {
        "requestId": "r1", "seq": 3, "state": "complete", "method": "POST",
        "url": "https://x.test/api/graphql", "redirects": [], "resourceType": "fetch",
        "source": "document", "frameId": "f1",
        "requestHeaders": [{"name": "X-Api-Key", "value": "demo-key"},
                           {"name": "Content-Type",
                            "value": "application/x-www-form-urlencoded"}],
        "requestBody": [{"type": "bytes", "size": 13, "truncated": False,
                         "dataBase64": b64(b"page=2&mode=1")}],
        "rawRequestHeaders": [{"name": "Cookie", "value": "sid=1"}],
        "status": 200, "mimeType": "application/json",
        "responseHeaders": [{"name": "Set-Cookie", "value": "a=1"},
                            {"name": "set-cookie", "value": "b=2"},
                            {"name": "Content-Type", "value": "application/json; charset=utf-8"}],
        "bodyState": "complete", "bodySize": 11, "startedAt": 1, **extra,
    }


def test_expect_response_arms_before_and_reads_after(stub, session):
    stub.tool("p1", "arm_response_wait", body={"waitId": "w1"})
    stub.tool("p1", "response_wait_outcome",
              body={"request": entry(), "body": {"dataBase64": b64(b'{"ok":true}'), "size": 11,
                                                 "truncated": False}})
    stub.tool("p1", "locator_click", body={"ok": True, "count": 1})
    with session.expect_response("*/api/graphql*", method="POST", timeout_ms=900) as wait:
        assert sent(stub, "response_wait_outcome") == []
        session.get_by_role("button", name="Next").click()
    response = wait.value
    assert sent(stub, "arm_response_wait") == [
        {"url": "*/api/graphql*", "method": "POST", "expireMs": 900 + 120000}
    ]
    assert sent(stub, "response_wait_outcome") == [{"waitId": "w1", "timeoutMs": 900}]
    assert (response.status, response.ok, response.json()) == (200, True, {"ok": True})
    assert response.headers["set-cookie"] == "a=1\nb=2"
    assert response.raw_headers is None
    request = response.request
    assert request.headers["x-api-key"] == "demo-key"
    assert request.raw_headers == [("Cookie", "sid=1")]
    assert request.post_data_form() == {"page": "2", "mode": "1"}
    assert request.frame_id == "f1"


def test_expect_response_timeout_raises_timeout_error(stub, session):
    stub.tool("p1", "arm_response_wait", body={"waitId": "w1"})
    stub.tool("p1", "response_wait_outcome", 408, {"code": "timeout", "message": "no response"})
    with pytest.raises(TimeoutError) as caught, session.expect_response("*/x"):
        pass
    assert caught.value.status == 408


def test_expect_response_drops_the_wait_when_the_block_raises(stub, session):
    stub.tool("p1", "arm_response_wait", body={"waitId": "w1"})
    stub.tool("p1", "response_wait_outcome", 408, {"code": "timeout", "message": "none"})
    with pytest.raises(KeyError), session.expect_response("*/x") as wait:
        raise KeyError("in the block")
    assert sent(stub, "response_wait_outcome") == [{"waitId": "w1", "timeoutMs": 0}]
    with pytest.raises(RuntimeError):
        _ = wait.value


def test_expect_response_caps_expire_ms_at_the_engine_maximum(stub, session):
    stub.tool("p1", "arm_response_wait", body={"waitId": "w1"})
    stub.tool("p1", "response_wait_outcome", 408, {"code": "timeout", "message": "no response"})
    with pytest.raises(TimeoutError), session.expect_response("*/x", timeout_ms=590000):
        pass
    assert sent(stub, "arm_response_wait")[0]["expireMs"] == 600000


def test_expect_response_names_an_expired_wait(stub, session):
    stub.tool("p1", "arm_response_wait", body={"waitId": "w1"})
    stub.tool("p1", "response_wait_outcome", 422, {"code": "no_such_wait", "message": "gone"})
    with pytest.raises(AntidetectError) as caught, session.expect_response("*/x", timeout_ms=100):
        pass
    assert (caught.value.code, caught.value.status) == ("no_such_wait", 422)
    assert "expires 120100 ms after the arm" in caught.value.message


def test_expect_response_keeps_the_block_error_when_the_wait_expired(stub, session):
    stub.tool("p1", "arm_response_wait", body={"waitId": "w1"})
    stub.tool("p1", "response_wait_outcome", 422, {"code": "no_such_wait", "message": "gone"})
    with pytest.raises(KeyError), session.expect_response("*/x"):
        raise KeyError("in the block")


def test_capture_merges_entries_and_reads_the_body_in_chunks(stub, session):
    stub.tool("p1", "start_network_capture", body={"startedAt": 5})
    first = entry(state="pending", seq=1, status=None, bodyState="capturing")
    stub.tool("p1", "read_captured_requests",
              body={"requests": [first, entry()], "cursor": 3, "truncated": False,
                    "capturing": True})
    stub.tool("p1", "read_response_body",
              body={"requestId": "r1", "bodyState": "complete", "offset": 0, "size": 11,
                    "totalSize": 11, "dataBase64": b64(b'{"ok":true}'), "eof": True})
    stub.tool("p1", "stop_network_capture", body={"ok": True})
    with session.capture(["*/api/graphql*"], raw_headers=False) as capture:
        [request] = capture.requests()
        assert capture.cursor == 3
        assert request.state == "complete"
        assert request.response.json() == {"ok": True}
    assert sent(stub, "start_network_capture") == [{
        "urls": ["*/api/graphql*"], "captureRequestBodies": True, "captureResponseBodies": True,
        "rawHeaders": False,
    }]
    assert sent(stub, "read_captured_requests") == [{"limit": 2000}]
    assert sent(stub, "read_response_body") == [
        {"requestId": "r1", "offset": 0, "length": 4 * 1024 * 1024}
    ]
    assert sent(stub, "stop_network_capture") == [{}]


@pytest.mark.parametrize(
    ("call", "tool", "body"),
    [
        (lambda s: s.locator("#email").fill("a@b.c"), "locator_fill",
         {"selector": "#email", "text": "a@b.c", "timeoutMs": 30000}),
        (lambda s: s.get_by_label("Email", exact=True).type("x", timeout_ms=500),
         "locator_type", {"selector": 'label="Email"', "text": "x", "timeoutMs": 500}),
        (lambda s: s.get_by_text("Sign in").last.press("Enter"), "locator_press",
         {"selector": "text=Sign in", "nth": -1, "key": "Enter", "timeoutMs": 30000}),
        (lambda s: s.get_by_placeholder("Search").nth(2).click(position=(3, 4)),
         "locator_click", {"selector": "placeholder=Search", "nth": 2,
                           "position": {"x": 3, "y": 4}, "button": "left", "timeoutMs": 30000}),
        (lambda s: s.locator("li").filter(has_text="Pro", has="a.buy").first.hover(),
         "locator_hover", {"selector": "li", "nth": 0, "hasText": "Pro", "has": "a.buy",
                           "timeoutMs": 30000}),
        (lambda s: s.locator("#c").check(), "locator_check",
         {"selector": "#c", "timeoutMs": 30000}),
        (lambda s: s.locator("#c").uncheck(), "locator_uncheck",
         {"selector": "#c", "timeoutMs": 30000}),
        (lambda s: s.locator("#e").focus(), "locator_focus",
         {"selector": "#e", "timeoutMs": 30000}),
        (lambda s: s.locator("#e").blur(), "locator_blur",
         {"selector": "#e", "timeoutMs": 30000}),
        (lambda s: s.locator("#e").double_click(), "locator_dblclick",
         {"selector": "#e", "timeoutMs": 30000}),
        (lambda s: s.locator("select").select_option(label="Canada"), "locator_select_option",
         {"selector": "select", "label": "Canada", "timeoutMs": 30000}),
        (lambda s: s.locator("#k").drag_by(120, 0), "locator_drag_to",
         {"selector": "#k", "deltaX": 120, "deltaY": 0, "timeoutMs": 30000}),
        (lambda s: s.locator("#k").drag_to(s.locator("#slot").nth(1)), "locator_drag_to",
         {"selector": "#k", "targetSelector": "#slot", "targetNth": 1, "timeoutMs": 30000}),
        (lambda s: s.locator("#e").scroll_into_view(), "locator_scroll_into_view",
         {"selector": "#e", "timeoutMs": 30000}),
        (lambda s: s.locator("#e").wait_for("detached", 100), "locator_wait_for",
         {"selector": "#e", "state": "detached", "timeoutMs": 100}),
    ],
)
def test_locator_action_sends_the_tool_arguments(stub, session, call, tool, body):
    stub.tool("p1", tool, body={"ok": True, "count": 1})
    assert call(session) is None
    assert sent(stub, tool) == [body]


def test_role_selector_quotes_the_name(stub, session):
    stub.tool("p1", "locator_click", body={"ok": True, "count": 1})
    session.get_by_role("button", name='Say "hi"', exact=True).click()
    [body] = sent(stub, "locator_click")
    assert body["selector"] == 'role=button[name="Say \\"hi\\"" s]'


def test_selector_values_keep_non_ascii_letters(stub, session):
    stub.tool("p1", "locator_click", body={"ok": True, "count": 1})
    session.get_by_role("button", name="Iniciar sesión", exact=True).click()
    session.get_by_text("Später", exact=True).click()
    selectors = [body["selector"] for body in sent(stub, "locator_click")]
    assert selectors == ['role=button[name="Iniciar sesión" s]', 'text="Später"']


@pytest.mark.parametrize("text", ['"Next', " 'Next' ", "'Next'"])
def test_substring_selector_refuses_a_value_the_engine_reads_as_exact(session, text):
    with pytest.raises(ValueError, match="exact=True"):
        session.get_by_text(text)
    assert session.get_by_text("'Tis the season").selector == "text='Tis the season"


def test_locator_reads_use_one_query_when_the_element_is_there(stub, session):
    stub.tool("p1", "locator_query", body={
        "count": 2, "visible": True, "checked": False, "box": {"x": 1, "y": 2, "width": 3,
                                                              "height": 4},
        "text": " Hi ", "innerText": "Hi", "value": "v", "attribute": "https://x.test/",
    })
    loc = session.locator("a")
    assert loc.count() == 2
    assert loc.is_visible() is True
    assert loc.is_checked() is False
    assert loc.bounding_box() == {"x": 1, "y": 2, "width": 3, "height": 4}
    assert (loc.text(), loc.inner_text(), loc.input_value()) == (" Hi ", "Hi", "v")
    assert loc.get_attribute("href") == "https://x.test/"
    assert sent(stub, "locator_query")[-1] == {"selector": "a", "attribute": "href"}
    assert sent(stub, "locator_wait_for") == []


def test_locator_read_waits_for_an_absent_element(stub, session):
    stub.tool("p1", "locator_query", body={"count": 0})
    stub.tool("p1", "locator_wait_for", 408, {"code": "timeout", "message": "no match"})
    loc = session.locator("#late")
    assert loc.is_visible() is False
    assert loc.bounding_box() is None
    with pytest.raises(TimeoutError):
        loc.inner_text(timeout_ms=50)
    assert sent(stub, "locator_wait_for") == [
        {"selector": "#late", "state": "attached", "timeoutMs": 50}
    ]


def test_locator_evaluate_and_screenshot(stub, session):
    stub.tool("p1", "locator_evaluate", body={"ok": True, "json": "x"})
    stub.tool("p1", "locator_screenshot", body={"pngBase64": b64(b"\x89PNG")})
    loc = session.locator("#a")
    assert loc.evaluate("(el, k) => el.dataset[k]", "key") == "x"
    assert loc.screenshot() == b"\x89PNG"
    assert sent(stub, "locator_evaluate") == [
        {"selector": "#a", "script": "(el, k) => el.dataset[k]", "arg": "key", "timeoutMs": 30000}
    ]
    stub.tool("p1", "locator_evaluate", body={"ok": False, "error": "TypeError: x"})
    with pytest.raises(EvaluateError, match="TypeError"):
        loc.evaluate("el => el.x.y")


def test_locator_set_input_files_writes_bytes_to_a_temp_file(stub, session):
    stub.tool("p1", "locator_set_input_files", body={"ok": True, "count": 1})
    session.locator("#photo").set_input_files([("photo.jpg", b"\xff\xd8jpeg")])
    [body] = sent(stub, "locator_set_input_files")
    [path] = body["paths"]
    assert Path(path).name == "photo.jpg"
    assert Path(path).read_bytes() == b"\xff\xd8jpeg"
    assert body["chooserTimeoutMs"] == 5000
    session.close()
    assert not Path(path).exists()


def test_upload_temp_files_go_with_a_session_that_never_closed():
    folder = UploadFolder()
    [path] = folder.paths([("a.txt", b"a")])
    assert Path(path).exists()
    del folder
    gc.collect()
    assert not Path(path).parent.parent.exists()


def test_set_input_files_by_ref_accepts_bytes_and_paths(stub, session, tmp_path):
    stub.tool("p1", "set_input_files", body={"ok": True})
    on_disk = tmp_path / "a.png"
    on_disk.write_bytes(b"png")
    session.set_input_files("e8", [str(on_disk), ("b.txt", b"hi")])
    [body] = sent(stub, "set_input_files")
    assert body["paths"][0] == str(on_disk)
    assert Path(body["paths"][1]).read_bytes() == b"hi"
    with pytest.raises(ValueError):
        session.set_input_files("e8", [("../x", b"")])


def test_frames_and_frame_lookup(stub, session):
    frames = [
        {"frameId": "f1", "url": "https://x.test/", "name": "", "origin": "https://x.test",
         "isOOPIF": False, "visible": True, "loadState": "load"},
        {"frameId": "f7", "parentFrameId": "f1", "name": "hc",
         "url": "https://newassets.hcaptcha.com/captcha/v1/x#sitekey=abc",
         "origin": "https://newassets.hcaptcha.com", "isOOPIF": True,
         "box": {"x": 10, "y": 20, "width": 300, "height": 80}, "visible": True,
         "loadState": "load"},
    ]
    stub.tool("p1", "list_frames", body={"frames": frames})
    stub.tool("p1", "evaluate", body={"kind": "script", "world": "isolated", "ok": True,
                                      "json": "abc"})
    stub.tool("p1", "page_content", body={"url": frames[1]["url"], "html": "<html></html>"})
    stub.tool("p1", "screenshot", body={"pngBase64": b64(b"\x89PNG")})
    stub.tool("p1", "locator_click", body={"ok": True, "count": 1})
    frame = session.frame(url="*hcaptcha.com*")
    assert (frame.frame_id, frame.is_oopif, frame.box["width"]) == ("f7", True, 300)
    assert session.frames()[0].is_main
    assert frame.evaluate("location.hash", world="main") == "abc"
    assert frame.content() == "<html></html>"
    assert frame.screenshot() == b"\x89PNG"
    frame.locator("#checkbox").click()
    assert sent(stub, "evaluate") == [{"script": "location.hash", "world": "main",
                                       "frameId": "f7"}]
    assert sent(stub, "page_content") == [{"frameId": "f7"}]
    assert sent(stub, "screenshot") == [{"frameId": "f7"}]
    assert sent(stub, "locator_click")[0]["frameId"] == "f7"
    with pytest.raises(NoSuchFrame):
        session.frame(name="absent")


def test_evaluate_passes_the_argument_as_json(stub, session):
    stub.tool("p1", "evaluate", body={"kind": "script", "world": "isolated", "ok": True,
                                      "json": 3})
    assert session.evaluate("(a) => a.x + 1", {"x": 2}) == 3
    [body] = sent(stub, "evaluate")
    assert body == {"script": '((a) => a.x + 1)({"x": 2})', "world": "isolated"}


def test_page_state_members(stub, session):
    state = {"navigationCount": 4, "url": "https://x.test/a", "phase": "load", "idle": True,
             "status": 200}
    stub.tool("p1", "load_state", body=state)
    stub.tool("p1", "wait_for_load_state", body={**state, "navigationCount": 5,
                                                 "url": "https://x.test/b"})
    stub.tool("p1", "wait_for_url", body={"url": "https://x.test/inbox"})
    stub.tool("p1", "wait_for_function", body={"json": True})
    stub.tool("p1", "evaluate", body={"kind": "script", "world": "isolated", "ok": True,
                                      "json": "Inbox"})
    stub.tool("p1", "frame_events", body={"events": [{"seq": 1, "kind": "load"}], "cursor": 1,
                                          "truncated": False})
    stub.tool("p1", "page_content", body={"url": "https://x.test/a", "html": "<p>"})
    assert session.url == "https://x.test/a"
    assert session.title() == "Inbox"
    with session.expect_navigation(wait="domcontentloaded", timeout_ms=700) as nav:
        pass
    assert (nav.value.url, nav.value.status) == ("https://x.test/b", 200)
    assert sent(stub, "wait_for_load_state")[-1] == {
        "state": "domcontentloaded", "minNavigationCount": 5, "timeoutMs": 700
    }
    assert session.wait_for_load_state("networkidle")["idle"] is True
    assert session.wait_for_url("*/inbox") == "https://x.test/inbox"
    assert session.wait_for_function("(n) => n > 1", 2, polling_ms=50) is True
    assert sent(stub, "wait_for_function") == [{
        "expression": "((n) => n > 1)(2)", "world": "isolated", "pollingMs": 50,
        "timeoutMs": 30000,
    }]
    assert session.frame_events(since=0) == [{"seq": 1, "kind": "load"}]
    assert session.content() == "<p>"


def test_keyboard_and_mouse(stub, session):
    tools = ("keyboard_press", "keyboard_type", "mouse_drag", "mouse_move", "click_at")
    for tool in (*tools, "mouse_press"):
        stub.tool("p1", tool, body={"ok": True})
    session.keyboard.press("Tab")
    session.keyboard.type("abc")
    session.mouse.move(1, 2)
    session.mouse.click(3, 4, "right")
    session.mouse.drag(5, 6, 7, 8)
    session.mouse.press(9, 10, 4000)
    assert sent(stub, "keyboard_press") == [{"key": "Tab"}]
    assert sent(stub, "keyboard_type") == [{"text": "abc"}]
    assert sent(stub, "click_at") == [{"x": 3, "y": 4, "button": "right"}]
    assert sent(stub, "mouse_drag") == [
        {"fromX": 5, "fromY": 6, "toX": 7, "toY": 8, "button": "left"}
    ]
    assert sent(stub, "mouse_press") == [
        {"x": 9, "y": 10, "durationMs": 4000, "button": "left"}
    ]


def test_cookies_and_dialogs(stub, session):
    stub.tool("p1", "set_cookies", body={"results": [{"name": "sid", "domain": ".x.test",
                                                      "path": "/", "ok": True}]})
    stub.tool("p1", "clear_cookies", body={"removed": 3})
    stub.tool("p1", "read_dialogs", body={"dialogs": [{
        "seq": 2, "type": "alert", "message": "Saved", "url": "https://x.test/", "frameId": "f1",
        "action": "dismiss", "outcome": "dismissed", "openedAt": 10, "closedAt": 900,
    }], "cursor": 2, "truncated": False})
    cookie = {"name": "sid", "value": "1", "domain": ".x.test", "httpOnly": True}
    assert session.add_cookies([cookie])[0]["ok"] is True
    assert sent(stub, "set_cookies") == [{"cookies": [cookie]}]
    assert session.clear_cookies(domain="x.test") == 3
    session.set_dialog_policy("accept", prompt_text="yes", delay_ms=(100, 200))
    assert sent(stub, "set_dialog_policy")[-1] == {
        "action": "accept", "promptText": "yes", "minDelayMs": 100, "maxDelayMs": 200
    }
    [dialog] = session.dialogs(since=1)
    assert (dialog.message, dialog.outcome, dialog.closed_at) == ("Saved", "dismissed", 900)
    with pytest.raises(ValueError):
        session.add_cookies([])


def test_client_profiles(stub):
    stub.route("POST", "/api/profiles", body={"id": "saved1"})
    stub.route("DELETE", "/api/profiles/saved1?permanent=true", 204)
    stub.route("GET", "/api/profiles", body=[{"id": "saved1", "name": "work"}])
    with Client(stub.url) as client:
        assert client.create_profile("dev-1", name="work") == "saved1"
        assert client.profiles() == [{"id": "saved1", "name": "work"}]
        client.delete_profile("saved1")
    assert stub.bodies("POST", "/api/profiles") == [{"deviceProfileId": "dev-1", "name": "work"}]
    assert stub.bodies("DELETE", "/api/profiles/saved1?permanent=true") == [None]


def test_create_profile_names_a_profile_without_a_name(stub):
    stub.route("POST", "/api/profiles", body={"id": "saved2"})
    with Client(stub.url) as client:
        client.create_profile("dev-1")
    [body] = stub.bodies("POST", "/api/profiles")
    assert body["name"].startswith("client-")
    assert "ephemeral" not in body


def test_message_only_408_maps_to_timeout(stub, session):
    stub.tool("p1", "wait_for_url", 408, {"message": "slow"})
    with pytest.raises(TimeoutError) as caught:
        session.wait_for_url("*/never", timeout_ms=10)
    assert caught.value.code == "timeout"
    assert isinstance(caught.value, AntidetectError)


def test_json_body_of_a_text_request(stub, session):
    body = json.dumps({"a": 1}).encode()
    stub.tool("p1", "arm_response_wait", body={"waitId": "w1"})
    stub.tool("p1", "response_wait_outcome", body={
        "request": entry(requestBody=[{"type": "bytes", "size": len(body), "truncated": False,
                                       "dataBase64": b64(body)}]),
        "body": {"dataBase64": "", "size": 0, "truncated": False},
    })
    with session.expect_response("*") as wait:
        pass
    assert wait.value.request.post_data_json() == {"a": 1}
    assert wait.value.body == b""
