"""Tab against the stub daemon: each tab-scoped call carries the tab id, and no profile-wide call
does (tabs spec 2.2, D1)."""

from __future__ import annotations

import base64

import pytest

from antidetect_client_python import AntidetectError, Client, NoSuchTab, Tab

TOOLS = "/api/profiles/p1/tools"
URL = "https://x.test/"
PNG = base64.b64encode(b"\x89PNG\r\n\x1a\n").decode()
OK = {"ok": True}
STATE = {"navigationCount": 1, "url": URL, "phase": "load", "idle": True}
FIRST = {"id": "tab-1", "url": URL, "title": "x", "windowId": "window-1", "active": True,
         "default": False}
SECOND = {"id": "tab-2", "url": URL, "title": "x", "windowId": "window-2", "active": True,
          "default": True}
MAIN_FRAME = {"frameId": "f9", "url": URL, "name": "", "origin": "https://x.test",
              "isOOPIF": False, "visible": True, "loadState": "load"}
ANSWERS = {
    "navigate": {"url": URL, "status": 200},
    "snapshot": {},
    "screenshot": {"pngBase64": PNG},
    "evaluate": {"ok": True, "json": "text"},
    "read_console": {"messages": []},
    "read_network": {"requests": []},
    "load_state": STATE,
    "wait_for_load_state": {**STATE, "navigationCount": 2},
    "wait_for_url": {"url": URL},
    "wait_for_function": {"json": 1},
    "frame_events": {"events": [], "cursor": 0},
    "page_content": {"html": "<p>"},
    "list_frames": {"frames": [MAIN_FRAME]},
    "arm_response_wait": {"waitId": "w1"},
    "start_network_capture": {"startedAt": 1},
    "read_captured_requests": {"requests": [], "cursor": 0},
    "read_dialogs": {"dialogs": [], "cursor": 0},
    "locator_query": {"count": 1, "visible": True, "text": "t", "innerText": "t"},
    "list_tabs": {"tabs": [FIRST, SECOND]},
    "new_tab": {"tab": SECOND},
    "get_cookies": {"cookies": []},
    "set_cookies": {"results": [{"name": "a", "ok": True}]},
    "clear_cookies": {"removed": 0},
}
VOID_TOOLS = (
    "click", "double_click", "hover", "type", "press_key", "scroll", "mouse_move", "click_at",
    "wait_for", "set_input_files", "drop_files", "keyboard_press", "keyboard_type", "mouse_drag",
    "set_dialog_policy", "stop_network_capture", "locator_click", "locator_fill",
    "locator_set_input_files", "close_tab",
)
PROFILE_WIDE = {"list_tabs", "new_tab", "get_cookies", "set_cookies", "clear_cookies"}


@pytest.fixture
def session(stub):
    stub.route("GET", "/api/profiles", body=[{"id": "p1", "tileStatus": "running"}])
    stub.route("POST", "/api/profiles/p1/stop", body={"id": "p1"})
    for tool, body in ANSWERS.items():
        stub.tool("p1", tool, body=body)
    for tool in VOID_TOOLS:
        stub.tool("p1", tool, body=OK)
    stub.tool("p1", "response_wait_outcome", 408, {"code": "timeout", "message": "none"})
    with Client(stub.url) as client:
        yield client.open("p1")


def tool_calls(stub):
    prefix = f"{TOOLS}/"
    return [(path[len(prefix):], body) for method, path, body in stub.requests
            if method == "POST" and path.startswith(prefix)]


def drive_every_page_member(tab: Tab) -> None:
    tab.navigate(URL)
    tab.snapshot()
    tab.screenshot()
    tab.click("e1")
    tab.double_click("e1")
    tab.hover("e1")
    tab.type("e1", "a")
    tab.press_key("e1", "Enter")
    tab.scroll(0, 10)
    tab.mouse_move(1, 2)
    tab.click_at(1, 2)
    tab.wait_for(text="a")
    tab.evaluate("1")
    tab.title()
    tab.inner_text()
    tab.set_input_files("e1", [("a.txt", b"a")])
    tab.drop_files("e1", ["/tmp/a"])
    tab.read_console()
    tab.read_network()
    assert tab.url == URL
    tab.load_state()
    tab.wait_for_load_state()
    with tab.expect_navigation():
        pass
    tab.wait_for_url("*")
    tab.wait_for_function("1")
    tab.frame_events()
    tab.content()
    tab.frame(url="*").evaluate("1")
    with pytest.raises(RuntimeError), tab.expect_response("*"):
        raise RuntimeError("the block failed")
    with tab.capture() as capture:
        capture.requests()
    tab.set_dialog_policy("accept")
    tab.dialogs()
    tab.keyboard.press("a")
    tab.keyboard.type("a")
    tab.mouse.drag(1, 2, 3, 4)
    tab.get_by_text("t").click()
    tab.locator("#a").fill("x")
    tab.locator("#a").set_input_files([("a.txt", b"a")])
    assert tab.locator("#a").text() == "t"


def test_every_tab_call_carries_the_tab_id(stub, session):
    tab = session.tab("tab-2")
    assert (tab.id, tab.window_id, tab.active, tab.default) == ("tab-2", "window-2", True, True)
    stub.requests.clear()
    drive_every_page_member(tab)
    with pytest.raises(RuntimeError), tab.expect_popup():
        raise RuntimeError("the block failed")
    tab.close()
    calls = tool_calls(stub)
    scoped = [(tool, body) for tool, body in calls if tool != "list_tabs"]
    assert {tool for tool, _ in scoped} >= set(VOID_TOOLS) | set(ANSWERS) - PROFILE_WIDE
    assert [tool for tool, body in scoped if body.get("tab") != "tab-2"] == []
    assert [body for tool, body in calls if tool == "list_tabs"] == [{}]


def test_profile_wide_calls_carry_no_tab(stub, session):
    stub.requests.clear()
    session.tabs()
    session.new_tab(window=False)
    session.get_cookies()
    session.add_cookies([{"name": "a", "value": "1", "url": URL}])
    session.clear_cookies()
    calls = tool_calls(stub)
    assert {tool for tool, _ in calls} == PROFILE_WIDE
    assert [tool for tool, body in calls if "tab" in body] == []


def test_every_session_page_call_carries_the_pinned_tab(stub, session):
    assert session.tab_id == "tab-2"
    stub.requests.clear()
    drive_every_page_member(session)
    with pytest.raises(RuntimeError), session.expect_popup():
        raise RuntimeError("the block failed")
    calls = tool_calls(stub)
    scoped = [(tool, body) for tool, body in calls if tool not in PROFILE_WIDE]
    assert {tool for tool, _ in scoped} >= set(VOID_TOOLS) - {"close_tab"}
    assert [tool for tool, body in scoped if body.get("tab") != "tab-2"] == []
    assert [body for tool, body in calls if tool in PROFILE_WIDE] == [{}]


def test_new_tab_with_a_url_opens_a_blank_tab_and_navigates_it(stub, session):
    stub.requests.clear()
    tab = session.new_tab(URL)
    assert tool_calls(stub) == [
        ("new_tab", {"window": True}),
        ("navigate", {"url": URL, "waitUntil": "load", "tab": tab.id}),
    ]


def test_open_pins_the_default_tab_and_refuses_a_list_without_one(stub):
    stub.route("GET", "/api/profiles", body=[{"id": "p1", "tileStatus": "running"}])
    stub.tool("p1", "list_tabs", body={"tabs": [FIRST]})
    with Client(stub.url) as client, pytest.raises(AntidetectError) as caught:
        client.open("p1")
    assert caught.value.code == "no_default_tab"
    assert tool_calls(stub) == [("list_tabs", {})]


def test_tabs_and_new_tab_read_the_tab_info(session):
    tabs = session.tabs()
    assert [(tab.id, tab.default) for tab in tabs] == [("tab-1", False), ("tab-2", True)]
    assert session.new_tab().id == "tab-2"


def test_tab_of_an_unknown_id_raises_no_such_tab(session):
    with pytest.raises(NoSuchTab) as caught:
        session.tab("tab-9")
    assert caught.value.code == "no_such_tab"


def test_close_maps_no_such_tab_and_last_tab(stub, session):
    tab = session.tab("tab-1")
    stub.tool("p1", "close_tab", 422, {"code": "no_such_tab", "message": "no open tab tab-1"})
    with pytest.raises(NoSuchTab):
        tab.close()
    stub.tool("p1", "close_tab", 422, {"code": "last_tab", "message": "tab-1 is the only tab"})
    with pytest.raises(AntidetectError) as caught:
        tab.close()
    assert (caught.value.code, type(caught.value)) == ("last_tab", AntidetectError)
