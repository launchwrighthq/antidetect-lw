"""Tab.pin, unpin and move against the stub daemon and the fake tab strip (tab pin spec D13)."""

from __future__ import annotations

import pytest

from antidetect_client_python import AntidetectError, ButtonHeld, Client
from antidetect_client_python.testing import FakeSession

TOOLS = "/api/profiles/p1/tools"
TAB = {"id": "tab-1", "url": "about:blank", "title": "", "windowId": "window-1", "active": True,
       "default": True}
EXTENSION = "a" * 32


@pytest.fixture
def tab(stub):
    stub.route("GET", "/api/profiles", body=[{"id": "p1", "tileStatus": "running"}])
    stub.route("POST", "/api/profiles/p1/stop", body={"id": "p1"})
    stub.tool("p1", "list_tabs", body={"tabs": [TAB]})
    stub.tool("p1", "set_dialog_policy", body={"ok": True})
    with Client(stub.url) as client:
        session = client.open("p1")
        yield session.tab("tab-1")


def strip_calls(stub):
    names = ("pin_tab", "unpin_tab", "move_tab")
    return [(path.removeprefix(f"{TOOLS}/"), body) for method, path, body in stub.requests
            if method == "POST" and path.removeprefix(f"{TOOLS}/") in names]


def test_a_tab_without_the_fields_is_unpinned_with_no_index(tab):
    assert (tab.pinned, tab.index) == (False, None)


def test_pin_unpin_and_move_send_the_tab_and_return_the_new_state(stub, tab):
    stub.tool("p1", "pin_tab", body={"tab": {**TAB, "pinned": True, "index": 0}})
    stub.tool("p1", "unpin_tab", body={"tab": {**TAB, "pinned": False, "index": 2}})
    stub.tool("p1", "move_tab", body={"tab": {**TAB, "windowId": "window-2", "index": 1}})
    pinned = tab.pin()
    unpinned = tab.unpin()
    moved = tab.move(1, "window-2")
    assert (pinned.pinned, pinned.index) == (True, 0)
    assert (unpinned.pinned, unpinned.index) == (False, 2)
    assert (moved.window_id, moved.index, moved.id) == ("window-2", 1, "tab-1")
    assert (tab.pinned, tab.index) == (False, None)
    assert strip_calls(stub) == [
        ("pin_tab", {"tab": "tab-1"}),
        ("unpin_tab", {"tab": "tab-1"}),
        ("move_tab", {"tab": "tab-1", "index": 1, "window": "window-2"}),
    ]


def test_move_sends_only_the_given_arguments(stub, tab):
    stub.tool("p1", "move_tab", body={"tab": {**TAB, "index": 0}})
    tab.move(index=0)
    tab.move(window="new")
    assert [body for _, body in strip_calls(stub)] == [
        {"tab": "tab-1", "index": 0}, {"tab": "tab-1", "window": "new"},
    ]


def test_move_with_neither_index_nor_window_raises_before_any_call(stub, tab):
    with pytest.raises(ValueError, match="index, window or both"):
        tab.move()
    with pytest.raises(ValueError):
        FakeSession().tabs()[0].move()
    assert strip_calls(stub) == []


def test_an_engine_error_maps_to_its_code(stub, tab):
    stub.tool("p1", "move_tab", 422, {"code": "no_such_window", "message": "no window w9"})
    with pytest.raises(AntidetectError) as caught:
        tab.move(window="w9")
    assert caught.value.code == "no_such_window"


def places(fake):
    return [(tab.id, tab.window_id, tab.index, tab.pinned, tab.active) for tab in fake.tabs()]


def strip_of_four():
    """window-1 with tab-1 to tab-4, tab-1 and tab-2 pinned, tab-1 active."""
    fake = FakeSession()
    for _ in range(3):
        fake.new_tab(window=False)
    first, second = fake.tabs()[:2]
    first.pin()
    second.pin()
    return fake


def test_the_fake_pins_to_the_end_of_the_pinned_tabs_and_unpins_after_them():
    fake = strip_of_four()
    assert fake.tab("tab-4").pin().index == 2
    assert fake.tab("tab-1").unpin().index == 2
    assert [(t.id, t.index, t.pinned) for t in fake.tabs()] == [
        ("tab-2", 0, True), ("tab-4", 1, True), ("tab-1", 2, False), ("tab-3", 3, False),
    ]


def test_the_fake_leaves_a_tab_already_in_the_asked_state_in_place():
    fake = strip_of_four()
    assert fake.tab("tab-1").pin().index == 0
    assert fake.tab("tab-4").unpin().index == 3


def test_the_fake_clamps_a_move_to_the_zone_of_the_pinned_state():
    fake = strip_of_four()
    assert fake.tab("tab-4").move(0).index == 2
    assert fake.tab("tab-3").move(99).index == 3
    assert fake.tab("tab-1").move(99).index == 1
    assert fake.tab("tab-1").move(window="window-1").index == 1


def test_the_fake_moves_a_tab_into_another_window_in_the_background():
    fake = FakeSession()
    other = fake.new_tab()
    moved = fake.tab("tab-1").move(0, other.window_id)
    assert (moved.id, moved.window_id, moved.index, moved.active) == ("tab-1", "window-2", 0, False)
    assert places(fake) == [
        ("tab-1", "window-2", 0, False, False), ("tab-2", "window-2", 1, False, True),
    ]


def test_the_fake_keeps_the_pinned_state_in_another_window():
    fake = FakeSession()
    fake.new_tab(window=False)
    other = fake.new_tab()
    moved = fake.tab("tab-2").pin().move(window=other.window_id)
    assert (moved.window_id, moved.index, moved.pinned) == ("window-2", 0, True)
    assert fake.tab("tab-1").active


def test_the_fake_opens_a_new_window_for_a_tab_and_keeps_an_only_tab_in_place():
    fake = FakeSession()
    fake.new_tab(window=False)
    moved = fake.tab("tab-2").move(window="new")
    assert (moved.window_id, moved.index, moved.active) == ("window-2", 0, True)
    again = fake.tab("tab-2").move(window="new")
    assert places(fake) == [
        ("tab-1", "window-1", 0, False, True), ("tab-2", "window-2", 0, False, True),
    ]
    assert again.window_id == "window-2"


def test_the_fake_refuses_a_surface_an_unknown_window_and_a_bad_index():
    fake = FakeSession()
    fake.extension_automation = True
    fake.add_extension(EXTENSION)
    popup = fake.click_extension_action(EXTENSION)
    assert (popup.pinned, popup.index) == (False, None)
    tab = fake.tab("tab-1")
    for call, code in [
        (popup.pin, "not_normal_window"),
        (lambda: tab.move(window="window-9"), "no_such_window"),
        (lambda: tab.move(-1), "invalid_argument"),
    ]:
        with pytest.raises(AntidetectError) as caught:
            call()
        assert caught.value.code == code


def test_the_fake_refuses_a_move_out_of_the_window_while_a_button_is_held():
    fake = FakeSession()
    fake.new_tab()
    tab = fake.tab("tab-1")
    tab.mouse.down(1, 1)
    before = places(fake)
    with pytest.raises(ButtonHeld):
        tab.move(window="window-2")
    assert places(fake) == before
    assert tab.move(0).index == 0
