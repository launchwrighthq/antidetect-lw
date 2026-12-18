"""Client and Session against the stub daemon: request shapes and error mapping (spec R4)."""

from __future__ import annotations

import base64
import socket

import pytest

from antidetect_client_python import (
    AntidetectError,
    Busy,
    Client,
    DaemonUnreachable,
    EvaluateError,
    FileChooserNotOpened,
    NavigationFailed,
    NoSuchFrame,
    NoSuchRef,
    NotLaunched,
    OutOfViewport,
    Proxy,
    TimeoutError,
)

PNG = b"\x89PNG\r\n\x1a\nrest"


def running(stub, profile_id="p1", status="running", **extra):
    stub.route("GET", "/api/profiles", body=[{"id": profile_id, "tileStatus": status, **extra}])
    stub.tool(profile_id, "set_dialog_policy", body={"ok": True})
    stub.pinned_tab(profile_id)


@pytest.fixture
def session(stub):
    running(stub)
    with Client(stub.url) as client:
        yield client.open("p1")


@pytest.mark.parametrize(
    ("code", "status", "cls"),
    [
        ("not_launched", 409, NotLaunched),
        ("no_such_ref", 422, NoSuchRef),
        ("busy", 422, Busy),
        ("out_of_viewport", 422, OutOfViewport),
        ("file_chooser_not_opened", 422, FileChooserNotOpened),
        ("navigation_failed", 422, NavigationFailed),
        ("timeout", 408, TimeoutError),
        ("no_such_frame", 422, NoSuchFrame),
        ("unknown_tool", 404, AntidetectError),
        ("internal", 500, AntidetectError),
    ],
)
def test_daemon_error_code_raises_its_class(stub, session, code, status, cls):
    stub.tool("p1", "click", status, {"code": code, "message": "from the daemon"})
    with pytest.raises(cls) as caught:
        session.click("e1")
    assert type(caught.value) is cls
    assert (caught.value.code, caught.value.message, caught.value.status) == (
        code,
        "from the daemon",
        status,
    )


def test_message_only_body_takes_the_code_of_its_status(stub):
    stub.route("POST", "/api/profiles", 400, {"message": "device x is not in the device database"})
    with Client(stub.url) as client, pytest.raises(AntidetectError) as caught:
        client.open_ephemeral(device_id="x")
    assert caught.value.code == "invalid_argument"
    assert caught.value.status == 400


def test_closed_port_raises_daemon_unreachable():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    base_url = f"http://127.0.0.1:{port}"
    with Client(base_url, timeout_s=2) as client, pytest.raises(DaemonUnreachable) as caught:
        client.health()
    assert base_url in str(caught.value)
    assert caught.value.code == "daemon_unreachable"


def test_open_launches_an_idle_profile(stub):
    running(stub, status="idle")
    stub.route("POST", "/api/profiles/p1/launch", body={"sessionId": "s1"})
    with Client(stub.url) as client:
        session = client.open("p1")
    assert session.profile_id == "p1"
    assert session.ephemeral is False
    assert stub.bodies("POST", "/api/profiles/p1/launch") == [None]


def test_open_reuses_a_running_profile(stub):
    running(stub, ephemeral=True)
    with Client(stub.url) as client:
        session = client.open("p1")
    assert session.ephemeral is True
    assert stub.bodies("POST", "/api/profiles/p1/launch") == []


def test_open_unknown_profile_raises_not_found(stub):
    running(stub)
    with Client(stub.url) as client, pytest.raises(AntidetectError) as caught:
        client.open("missing")
    assert caught.value.code == "not_found"


def test_devices_returns_the_rows_of_the_daemon(stub):
    rows = [
        {"id": "dell-xps-15-9530-win11", "os": "Windows", "formFactor": "desktop"},
        {"id": "google-pixel-9-android15", "os": "Android", "formFactor": "mobile"},
    ]
    stub.route("GET", "/api/devices", body=rows)
    with Client(stub.url) as client:
        devices = client.devices()
    assert devices == rows
    phones = [device["id"] for device in devices if device["formFactor"] == "mobile"]
    assert phones == ["google-pixel-9-android15"]


def test_devices_refuses_a_body_that_is_not_a_list(stub):
    stub.route("GET", "/api/devices", body={"message": "no"})
    with Client(stub.url) as client, pytest.raises(AntidetectError) as raised:
        client.devices()
    assert raised.value.code == "bad_response"


def test_open_ephemeral_creates_and_launches(stub):
    stub.route("POST", "/api/profiles", body={"id": "eph1"})
    stub.route("POST", "/api/profiles/eph1/launch", body={"sessionId": "s1"})
    stub.pinned_tab("eph1")
    stub.tool("eph1", "set_dialog_policy", body={"ok": True})
    proxy = Proxy("SOCKS5", "192.0.2.1", 1080, "user", "secret")
    with Client(stub.url) as client:
        session = client.open_ephemeral(device_id="dev-1", proxy=proxy, name="signup")
    assert (session.profile_id, session.ephemeral) == ("eph1", True)
    assert stub.bodies("POST", "/api/profiles") == [
        {
            "deviceProfileId": "dev-1",
            "ephemeral": True,
            "name": "signup",
            "proxy": {
                "type": "SOCKS5",
                "host": "192.0.2.1",
                "port": 1080,
                "username": "user",
                "password": "secret",
            },
        }
    ]
    assert "secret" not in repr(proxy)
    assert stub.tool_bodies("eph1", "set_dialog_policy") == [
        {"action": "dismiss", "minDelayMs": 800, "maxDelayMs": 2500}
    ]


def test_open_ephemeral_closes_the_session_when_the_dialog_policy_fails(stub):
    stub.route("POST", "/api/profiles", body={"id": "eph1"})
    stub.route("POST", "/api/profiles/eph1/launch", body={"sessionId": "s1"})
    stub.pinned_tab("eph1")
    stub.tool("eph1", "set_dialog_policy", 500, {"code": "internal", "message": "x"})
    stub.route("POST", "/api/profiles/eph1/stop", body={"id": "eph1"})
    with Client(stub.url) as client, pytest.raises(AntidetectError):
        client.open_ephemeral(device_id="dev-1")
    assert stub.bodies("POST", "/api/profiles/eph1/stop") == [None]


def test_open_ephemeral_deletes_the_profile_when_the_launch_fails(stub):
    stub.route("POST", "/api/profiles", body={"id": "eph1"})
    stub.route("POST", "/api/profiles/eph1/launch", 409, {"message": "proxy gate refused"})
    stub.route("DELETE", "/api/profiles/eph1", 204)
    with Client(stub.url) as client, pytest.raises(AntidetectError) as caught:
        client.open_ephemeral(device_id="dev-1")
    assert caught.value.message == "proxy gate refused"
    assert stub.bodies("DELETE", "/api/profiles/eph1") == [None]


def test_failed_delete_after_a_failed_launch_is_noted(stub):
    stub.route("POST", "/api/profiles", body={"id": "eph1"})
    stub.route("POST", "/api/profiles/eph1/launch", 500, {"message": "internal error"})
    with Client(stub.url) as client, pytest.raises(AntidetectError) as caught:
        client.open_ephemeral(device_id="dev-1")
    assert caught.value.code == "internal"
    assert any("eph1" in note for note in caught.value.__notes__)


def test_delete_profile_deletes_at_once_past_the_trash(stub):
    stub.route("DELETE", "/api/profiles/p%2F1?permanent=true", 204)
    with Client(stub.url) as client:
        client.delete_profile("p/1")
    sent = [(method, path) for method, path, _ in stub.requests]
    assert sent == [("DELETE", "/api/profiles/p%2F1?permanent=true")]


@pytest.mark.parametrize(
    ("call", "tool", "body"),
    [
        (lambda s: s.click_at(10.5, 20), "click_at", {"x": 10.5, "y": 20, "button": "left"}),
        (lambda s: s.click_at(1, 2, "right"), "click_at", {"x": 1, "y": 2, "button": "right"}),
        (lambda s: s.mouse_move(3, 4), "mouse_move", {"x": 3, "y": 4}),
        (lambda s: s.scroll(0, 300), "scroll", {"deltaX": 0, "deltaY": 300}),
        (lambda s: s.scroll(1, 2, "e4"), "scroll", {"deltaX": 1, "deltaY": 2, "ref": "e4"}),
        (
            lambda s: s.wait_for(text="Done", network_idle=True, timeout_ms=900),
            "wait_for",
            {"text": "Done", "networkIdle": True, "timeoutMs": 900},
        ),
        (lambda s: s.type("e2", "hi"), "type", {"ref": "e2", "text": "hi"}),
        (lambda s: s.press_key("e2", "Enter"), "press_key", {"ref": "e2", "key": "Enter"}),
        (lambda s: s.double_click("e3"), "double_click", {"ref": "e3"}),
        (lambda s: s.hover("e3"), "hover", {"ref": "e3"}),
        (
            lambda s: s.set_input_files("e5", ["/tmp/a.png"]),
            "set_input_files",
            {"ref": "e5", "paths": ["/tmp/a.png"], "timeoutMs": 5000},
        ),
        (
            lambda s: s.drop_files("e10", ["/tmp/a.png"]),
            "drop_files",
            {"ref": "e10", "paths": ["/tmp/a.png"]},
        ),
    ],
)
def test_action_sends_the_tool_arguments(stub, session, call, tool, body):
    stub.tool("p1", tool, body={"ok": True})
    assert call(session) is None
    assert stub.tool_bodies("p1", tool) == [body]


def test_results_unwrap(stub, session):
    stub.tool("p1", "navigate", body={"url": "https://example.com/", "status": 201})
    stub.tool("p1", "screenshot", body={"pngBase64": base64.b64encode(PNG).decode()})
    stub.tool("p1", "get_cookies", body={"cookies": [{"name": "a"}]})
    stub.tool("p1", "read_console", body={"messages": [{"text": "m"}]})
    stub.tool("p1", "read_network", body={"requests": [{"url": "u"}]})
    result = session.navigate("https://example.com/")
    assert result == "https://example.com/"
    assert (result.url, result.status) == ("https://example.com/", 201)
    assert session.screenshot() == PNG
    assert session.get_cookies(["https://example.com/"]) == [{"name": "a"}]
    assert session.read_console() == [{"text": "m"}]
    assert session.read_network() == [{"url": "u"}]
    assert stub.tool_bodies("p1", "get_cookies") == [
        {"urls": ["https://example.com/"]}
    ]


def test_evaluate_returns_json_or_raises(stub, session):
    stub.tool("p1", "evaluate", body={"kind": "script", "world": "main", "ok": True, "json": [1]})
    assert session.evaluate("[1]", world="main") == [1]
    assert stub.tool_bodies("p1", "evaluate") == [
        {"script": "[1]", "world": "main"}
    ]
    stub.tool("p1", "evaluate", body={"kind": "script", "world": "isolated", "ok": False,
                                      "error": "ReferenceError: x"})
    with pytest.raises(EvaluateError, match="ReferenceError"):
        session.evaluate("x")


def test_selector_helpers_send_the_selector_as_a_json_literal(stub, session):
    selector = 'a[title="x\'y"]'
    stub.tool("p1", "evaluate", body={"kind": "script", "world": "isolated", "ok": True, "json": 2})
    assert session.count(selector) == 2
    [body] = stub.tool_bodies("p1", "evaluate")
    assert body["world"] == "isolated"
    assert '"a[title=\\"x\'y\\"]"' in body["script"]


def test_close_stops_once_and_then_refuses_calls(stub, session):
    stub.route("POST", "/api/profiles/p1/stop", body={"id": "p1"})
    session.close()
    session.close()
    assert stub.bodies("POST", "/api/profiles/p1/stop") == [None]
    with pytest.raises(NotLaunched):
        session.click("e1")


def test_close_of_a_profile_the_daemon_deleted_closes(stub, session):
    stub.route("POST", "/api/profiles/p1/stop", 404, {"message": "no profile p1"})
    session.close()
    with pytest.raises(NotLaunched):
        session.click("e1")


def test_failed_close_raises_and_a_second_close_retries(stub, session):
    stub.route("POST", "/api/profiles/p1/stop", 500, {"code": "internal", "message": "x"})
    with pytest.raises(AntidetectError):
        session.close()
    stub.route("POST", "/api/profiles/p1/stop", body={"id": "p1"})
    session.close()
    assert stub.bodies("POST", "/api/profiles/p1/stop") == [None, None]


def test_non_json_success_raises_bad_response(stub, session):
    stub.tool("p1", "snapshot", body=b"<html>")
    with pytest.raises(AntidetectError) as caught:
        session.snapshot()
    assert caught.value.code == "bad_response"
