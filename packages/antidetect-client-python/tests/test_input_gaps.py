"""The 0.5.0 input and history members (input gaps spec D12): the tool, its arguments, the
request timeout, the error classes, and the same members on FakeSession."""

from __future__ import annotations

import pytest

from antidetect_client_python import (
    AntidetectError,
    ButtonHeld,
    ButtonNotHeld,
    Client,
    KeyHeld,
    KeyNotHeld,
    NavigationResult,
    NoHistory,
    TextInputUnavailable,
    TouchUnavailable,
)
from antidetect_client_python.session import WAIT_MARGIN_S
from antidetect_client_python.testing import FakeSession

OK = {"ok": True}
INPUT_TOOLS = (
    "click_at", "double_click_at", "mouse_drag", "mouse_press", "mouse_down", "mouse_up",
    "keyboard_press", "keyboard_down", "keyboard_up", "keyboard_insert_text", "touch_pinch",
    "touch_rotate", "locator_click", "locator_dblclick", "locator_drag_to", "locator_press",
    "locator_hold",
)


@pytest.fixture
def session(stub):
    stub.route("GET", "/api/profiles", body=[{"id": "p1", "tileStatus": "running"}])
    stub.tool("p1", "set_dialog_policy", body=OK)
    stub.pinned_tab("p1")
    stub.route("POST", "/api/profiles/p1/stop", body={"id": "p1"})
    for tool in INPUT_TOOLS:
        stub.tool("p1", tool, body=OK)
    with Client(stub.url) as client:
        yield client.open("p1")


def sent(stub, tool):
    return stub.tool_bodies("p1", tool)


def record_timeouts(session) -> dict[str, float | None]:
    """The HTTP timeout of each tool request, by tool name."""
    timeouts: dict[str, float | None] = {}
    request = session._transport.request

    def recording(method, path, body=None, timeout_s=None):
        timeouts[path.rsplit("/", 1)[-1]] = timeout_s
        return request(method, path, body, timeout_s=timeout_s)

    session._transport.request = recording
    return timeouts


def test_pointer_modifiers_and_double_click_at(stub, session):
    session.mouse.click(3, 4, "right", modifiers=["Control", "Shift"])
    session.mouse.click(3, 4, modifiers=[])
    session.mouse.dblclick(5, 6)
    session.mouse.dblclick(5, 6, "middle", modifiers=["Alt"])
    assert sent(stub, "click_at") == [
        {"x": 3, "y": 4, "button": "right", "modifiers": ["Control", "Shift"]},
        {"x": 3, "y": 4, "button": "left"},
    ]
    assert sent(stub, "double_click_at") == [
        {"x": 5, "y": 6, "button": "left"},
        {"x": 5, "y": 6, "button": "middle", "modifiers": ["Alt"]},
    ]


def test_drag_sends_modifiers_and_waypoints(stub, session):
    session.mouse.drag(1, 2, 9, 9, modifiers=("Meta",), via=[(3, 4), (5.5, 6)])
    session.mouse.drag(1, 2, 9, 9, via=[])
    assert sent(stub, "mouse_drag") == [
        {"fromX": 1, "fromY": 2, "toX": 9, "toY": 9, "button": "left", "modifiers": ["Meta"],
         "via": [{"x": 3, "y": 4}, {"x": 5.5, "y": 6}]},
        {"fromX": 1, "fromY": 2, "toX": 9, "toY": 9, "button": "left"},
    ]


def test_mouse_down_and_up(stub, session):
    session.mouse.down()
    session.mouse.up(7, 8, button="right")
    assert sent(stub, "mouse_down") == [{"button": "left"}]
    assert sent(stub, "mouse_up") == [{"button": "right", "x": 7, "y": 8}]
    with pytest.raises(ValueError, match="x and y together"):
        session.mouse.down(x=1)


def test_keyboard_chords_holds_and_insert_text(stub, session):
    session.keyboard.press("Control+a")
    session.keyboard.press("Tab", modifiers=["Shift"])
    session.keyboard.press("+", modifiers=[])
    session.keyboard.down("Shift")
    session.keyboard.up("Shift")
    session.keyboard.insert_text("Tab")
    assert sent(stub, "keyboard_press") == [
        {"key": "Control+a"}, {"key": "Tab", "modifiers": ["Shift"]}, {"key": "+"},
    ]
    assert sent(stub, "keyboard_down") == [{"key": "Shift"}]
    assert sent(stub, "keyboard_up") == [{"key": "Shift"}]
    assert sent(stub, "keyboard_insert_text") == [{"text": "Tab"}]


def test_touch_pinch_and_rotate(stub, session):
    session.touch.pinch(100, 200, 2.5)
    session.touch.pinch(100, 200, 0.5, duration_ms=800)
    session.touch.rotate(50, 60, -90)
    session.touch.rotate(50, 60, 45, duration_ms=600)
    assert sent(stub, "touch_pinch") == [
        {"x": 100, "y": 200, "scale": 2.5},
        {"x": 100, "y": 200, "scale": 0.5, "durationMs": 800},
    ]
    assert sent(stub, "touch_rotate") == [
        {"x": 50, "y": 60, "degrees": -90},
        {"x": 50, "y": 60, "degrees": 45, "durationMs": 600},
    ]


def test_locator_modifiers_chord_and_hold(stub, session):
    link = session.locator("a.item")
    link.click(modifiers=["Control"])
    link.double_click(position=(2, 3), modifiers=["Shift"])
    link.press("Control+Enter")
    link.press("Enter", modifiers=["Alt"])
    link.drag_to(session.locator("#zone"), modifiers=["Alt"])
    link.hold(5000)
    link.hold(1, position=(4, 5), timeout_ms=900)
    match = {"selector": "a.item", "timeoutMs": 30000}
    assert sent(stub, "locator_click") == [{**match, "button": "left", "modifiers": ["Control"]}]
    assert sent(stub, "locator_dblclick") == [
        {**match, "position": {"x": 2, "y": 3}, "modifiers": ["Shift"]}
    ]
    assert sent(stub, "locator_press") == [
        {**match, "key": "Control+Enter"}, {**match, "key": "Enter", "modifiers": ["Alt"]},
    ]
    assert sent(stub, "locator_drag_to") == [
        {**match, "targetSelector": "#zone", "modifiers": ["Alt"]}
    ]
    assert sent(stub, "locator_hold") == [
        {**match, "durationMs": 5000},
        {"selector": "a.item", "durationMs": 1, "position": {"x": 4, "y": 5}, "timeoutMs": 900},
    ]


def test_a_long_hold_extends_the_request_timeout(stub, session):
    timeouts = record_timeouts(session)
    session.mouse.press(9, 10, 120000)
    assert sent(stub, "mouse_press") == [
        {"x": 9, "y": 10, "durationMs": 120000, "button": "left"}
    ]
    assert timeouts["mouse_press"] == 120 + WAIT_MARGIN_S
    session.locator("#hold").hold(120000, timeout_ms=5000)
    assert timeouts["locator_hold"] == 5 + 120 + WAIT_MARGIN_S


@pytest.mark.parametrize("tool", ["go_back", "go_forward", "reload"])
def test_history_tools_return_the_url(stub, session, tool):
    stub.tool("p1", tool, body={"url": "https://x.test/a"})
    result = getattr(session, tool)()
    getattr(session, tool)(wait="domcontentloaded")
    assert isinstance(result, NavigationResult)
    assert (result.url, result.status) == ("https://x.test/a", None)
    assert sent(stub, tool) == [{"waitUntil": "load"}, {"waitUntil": "domcontentloaded"}]


def test_a_tab_sends_history_and_input_with_its_id(stub, session):
    stub.tool("p1", "list_tabs", body={"tabs": [
        {"id": "tab-1", "url": "about:blank", "title": "", "windowId": "w1", "active": True,
         "default": True},
        {"id": "tab-2", "url": "about:blank", "title": "", "windowId": "w2", "active": True,
         "default": False},
    ]})
    stub.tool("p1", "go_back", body={"url": "https://x.test/"})
    tab = session.tab("tab-2")
    assert tab.go_back() == "https://x.test/"
    tab.touch.pinch(1, 2, 2)
    tab.mouse.dblclick(1, 2)
    bodies = stub.bodies("POST", "/api/profiles/p1/tools/go_back")
    bodies += stub.bodies("POST", "/api/profiles/p1/tools/touch_pinch")
    bodies += stub.bodies("POST", "/api/profiles/p1/tools/double_click_at")
    assert [body["tab"] for body in bodies] == ["tab-2"] * 3


@pytest.mark.parametrize(("code", "error_class"), [
    ("no_history", NoHistory),
    ("button_held", ButtonHeld),
    ("button_not_held", ButtonNotHeld),
    ("key_held", KeyHeld),
    ("key_not_held", KeyNotHeld),
    ("text_input_unavailable", TextInputUnavailable),
    ("touch_unavailable", TouchUnavailable),
])
def test_new_codes_raise_their_class(stub, session, code, error_class):
    stub.tool("p1", "keyboard_insert_text", 422, {"code": code, "message": "refused"})
    with pytest.raises(error_class) as caught:
        session.keyboard.insert_text("x")
    assert isinstance(caught.value, AntidetectError)
    assert (caught.value.code, caught.value.status) == (code, 422)


def test_fake_session_runs_every_new_tool():
    fake = FakeSession()
    fake.mouse.click(1, 2, modifiers=["Control"])
    fake.mouse.dblclick(1, 2)
    fake.mouse.drag(1, 2, 3, 4, via=[(2, 3)])
    fake.mouse.press(1, 2, 120000)
    fake.keyboard.press("Control+a")
    fake.keyboard.insert_text("hello")
    fake.touch.pinch(1, 2, 2)
    fake.touch.rotate(1, 2, 90)
    element = fake.add_element("#hold")
    fake.locator("#hold").hold(3000)
    fake.locator("#hold").click(modifiers=["Shift"])
    assert [tool for tool, _ in fake.calls] == [
        "click_at", "double_click_at", "mouse_drag", "mouse_press", "keyboard_press",
        "keyboard_insert_text", "touch_pinch", "touch_rotate", "locator_hold", "locator_click",
    ]
    assert fake.calls[2][1]["via"] == [{"x": 2, "y": 3}]
    assert fake.calls[8][1]["durationMs"] == 3000
    assert element.count == 1


def test_fake_session_keeps_held_buttons_and_keys():
    fake = FakeSession()
    with pytest.raises(ButtonNotHeld):
        fake.mouse.up()
    fake.mouse.down(10, 20)
    with pytest.raises(ButtonHeld):
        fake.mouse.down()
    fake.mouse.down(button="right")
    fake.mouse.up()
    fake.mouse.up(button="right")
    fake.keyboard.down("Shift")
    with pytest.raises(KeyHeld):
        fake.keyboard.down("Shift")
    fake.keyboard.up("Shift")
    with pytest.raises(KeyNotHeld):
        fake.keyboard.up("Shift")


def test_fake_session_history():
    fake = FakeSession()
    with pytest.raises(NoHistory):
        fake.go_back()
    fake.navigate("https://x.test/a")
    fake.navigate("https://x.test/b")
    with pytest.raises(NoHistory):
        fake.go_forward()
    assert fake.go_back() == "https://x.test/a"
    assert fake.url == "https://x.test/a"
    assert fake.go_forward() == "https://x.test/b"
    count = fake.load_state()["navigationCount"]
    assert fake.reload() == "https://x.test/b"
    assert fake.load_state()["navigationCount"] == count + 1
    fake.go_back()
    fake.navigate("https://x.test/c")
    with pytest.raises(NoHistory):
        fake.go_forward()
    assert fake.go_back() == "https://x.test/a"


def test_fake_answer_overrides_a_new_tool():
    fake = FakeSession()
    fake.answer("touch_pinch", TouchUnavailable("touch_unavailable", "no touch screen", 422))
    fake.answer("go_back", {"url": "https://x.test/scripted"})
    with pytest.raises(TouchUnavailable):
        fake.touch.pinch(1, 2, 2)
    assert fake.go_back() == "https://x.test/scripted"
