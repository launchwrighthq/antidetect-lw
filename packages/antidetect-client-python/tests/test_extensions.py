"""The extension members against the stub daemon and on FakeSession (extension-automation spec
2.3 to 2.8, 2.12, 2.13)."""

from __future__ import annotations

import pytest

import antidetect_client_python as client_api
from antidetect_client_python import (
    Client,
    EvaluateError,
    ExtensionAutomationOff,
    ExtensionError,
    ExtensionNotInLibrary,
    InvalidExtensionPath,
    ItemDisabled,
    NoPrompt,
    TimeoutError,
    UnknownCommand,
)
from antidetect_client_python.errors import ERROR_CLASSES
from antidetect_client_python.testing import FakeSession

TOOLS = "/api/profiles/p1/tools"
EXT = "a" * 32
PAGE = {"id": "tab-1", "url": "about:blank", "title": "", "windowId": "window-1",
        "active": True, "default": True, "kind": "tab"}
POPUP = {"id": "popup-1", "url": f"chrome-extension://{EXT}/popup.html", "title": "Wallet",
         "windowId": "window-1", "active": True, "default": False, "kind": "extension_popup",
         "extensionId": EXT}
PANEL = {**POPUP, "id": "panel-1", "kind": "side_panel"}
ENTRY = {"id": EXT, "name": "Wallet", "version": "1.0.0", "manifestVersion": 3,
         "action": {"title": "Wallet", "popup": True}, "sidePanel": True, "worker": True,
         "optionsPage": True, "commands": [], "siteAccess": "on_click", "loaded": True,
         "inLaunchSet": True, "source": "profile"}
# The 24 codes of EXTENSION_AUTOMATION_ERROR_CODES in contracts/src/extensionAutomation.ts.
SPEC_CODES = [
    "extension_automation_off", "engine_without_extension_automation", "extension_not_loaded",
    "extension_not_in_library", "no_action", "action_disabled", "no_toolbar_window",
    "popup_failed", "no_options_page", "invalid_extension_path", "no_side_panel", "no_worker",
    "worker_start_timeout", "no_offscreen_document", "no_prompt", "no_host_permissions",
    "invalid_url", "unknown_command", "no_menu", "unknown_menu_item", "item_disabled",
    "live_load_failed", "unload_failed", "invalid_automation_extensions",
]
ANSWERS = {
    "list_tabs": {"tabs": [PAGE, POPUP, PANEL]},
    "list_extensions": {"extensions": [ENTRY]},
    "install_extension": {"entry": ENTRY, "permissions": ["storage"]},
    "set_extension_enabled": ENTRY,
    "remove_extension_data": {"removesAt": "next_launch"},
    "click_extension_action": {"outcome": "popup", "tab": "popup-1"},
    "open_extension_page": {"tab": "popup-1"},
    "open_extension_side_panel": {"tab": "panel-1"},
    "wait_for_extension_surface": PANEL,
    "evaluate_extension_background": {"ok": True, "json": EXT},
    "read_extension_prompts": {"prompts": []},
    "answer_extension_prompt": {"accepted": True},
    "set_extension_site_access": {"access": "on_site"},
    "run_extension_command": {"ran": True},
    "list_extension_menu_items": {"items": []},
    "run_extension_menu_item": {"ran": True},
}
TAB_TOOLS = {"run_extension_command", "list_extension_menu_items", "run_extension_menu_item"}


@pytest.fixture
def session(stub):
    stub.route("GET", "/api/profiles", body=[{"id": "p1", "tileStatus": "running"}])
    stub.tool("p1", "set_dialog_policy", body={"ok": True})
    for tool, body in ANSWERS.items():
        stub.tool("p1", tool, body=body)
    with Client(stub.url) as client:
        yield client.open("p1")


def tool_calls(stub):
    prefix = f"{TOOLS}/"
    return [(path[len(prefix):], body) for method, path, body in stub.requests
            if method == "POST" and path.startswith(prefix) and not path.endswith("/list_tabs")]


def test_each_member_sends_its_tool_with_the_spec_arguments(stub, session):
    stub.requests.clear()
    assert session.extensions() == [ENTRY]
    assert session.install_extension("/srv/wallet")["permissions"] == ["storage"]
    assert session.set_extension_enabled(EXT, False)["id"] == EXT
    assert session.remove_extension_data(EXT) == "next_launch"
    session.click_extension_action(EXT, window="window-1")
    session.open_extension_page(EXT, path="home.html", window=False)
    session.open_extension_side_panel(EXT)
    session.wait_for_extension_surface(EXT, kind="side_panel", timeout_ms=500)
    assert session.evaluate_extension_background(EXT, "chrome.runtime.id") == EXT
    assert session.read_extension_prompts() == []
    assert session.answer_extension_prompt("prompt-1", True) is True
    assert session.set_extension_site_access(EXT, "on_site", "https://x.test/") == "on_site"
    session.run_extension_command(EXT, "_execute_action")
    assert session.extension_menu_items(10, 20, frame="f2") == []
    session.run_extension_menu_item(10, 20, EXT, "save")
    assert tool_calls(stub) == [
        ("list_extensions", {}),
        ("install_extension", {"source": "/srv/wallet"}),
        ("set_extension_enabled", {"extension": EXT, "enabled": False}),
        ("remove_extension_data", {"extension": EXT}),
        ("click_extension_action", {"extension": EXT, "window": "window-1"}),
        ("open_extension_page", {"extension": EXT, "path": "home.html", "window": False}),
        ("open_extension_side_panel", {"extension": EXT}),
        ("wait_for_extension_surface", {"extension": EXT, "kind": "side_panel", "timeoutMs": 500}),
        ("evaluate_extension_background",
         {"extension": EXT, "script": "chrome.runtime.id", "context": "worker"}),
        ("read_extension_prompts", {}),
        ("answer_extension_prompt", {"id": "prompt-1", "accept": True}),
        ("set_extension_site_access",
         {"extension": EXT, "access": "on_site", "url": "https://x.test/"}),
        ("run_extension_command", {"extension": EXT, "command": "_execute_action", "tab": "tab-1"}),
        ("list_extension_menu_items", {"x": 10, "y": 20, "frameId": "f2", "tab": "tab-1"}),
        ("run_extension_menu_item",
         {"x": 10, "y": 20, "extension": EXT, "item": "save", "tab": "tab-1"}),
    ]
    assert {tool for tool, body in tool_calls(stub) if "tab" in body} == TAB_TOOLS


def test_a_tab_sends_its_own_id_on_the_tab_scoped_tools(stub, session):
    panel = session.tab("panel-1")
    stub.requests.clear()
    panel.run_extension_command(EXT, "open")
    panel.extension_menu_items(1, 2)
    panel.run_extension_menu_item(1, 2, EXT, "save")
    assert [body["tab"] for _, body in tool_calls(stub)] == ["panel-1"] * 3


def test_surfaces_become_tabs_with_their_kind_and_extension(session):
    popup = session.click_extension_action(EXT)
    assert (popup.id, popup.kind, popup.extension_id, popup.default) == (
        "popup-1", "extension_popup", EXT, False)
    panel = session.wait_for_extension_surface()
    assert (panel.id, panel.kind, panel.extension_id) == ("panel-1", "side_panel", EXT)
    page = session.tab("tab-1")
    assert (page.kind, page.extension_id) == ("tab", None)


def test_a_click_without_a_popup_returns_none(stub, session):
    stub.tool("p1", "click_extension_action", body={"outcome": "clicked"})
    assert session.click_extension_action(EXT) is None


def test_a_tab_info_without_kind_reads_as_a_tab(stub, session):
    stub.tool("p1", "list_tabs", body={"tabs": [{k: v for k, v in PAGE.items() if k != "kind"}]})
    assert session.tabs()[0].kind == "tab"


def test_a_background_script_that_threw_raises_evaluate_error(stub, session):
    stub.tool("p1", "evaluate_extension_background", body={"ok": False, "error": "boom"})
    with pytest.raises(EvaluateError, match="boom"):
        session.evaluate_extension_background(EXT, "throw new Error('boom')", "offscreen")


@pytest.mark.parametrize("code", SPEC_CODES)
def test_each_spec_code_raises_its_extension_error(stub, session, code):
    stub.tool("p1", "list_extensions", 422, {"code": code, "message": "refused"})
    with pytest.raises(ExtensionError) as caught:
        session.extensions()
    assert type(caught.value) is ERROR_CLASSES[code]
    assert caught.value.code == code
    assert type(caught.value).__name__ in client_api.__all__


def fake_with_wallet(**fields) -> FakeSession:
    fake = FakeSession()
    fake.extension_automation = True
    fake.add_extension(EXT, "Wallet", side_panel=True, options_page=True, **fields)
    return fake


def test_the_fake_switch_starts_off_and_hides_every_surface():
    fake = fake_with_wallet()
    popup = fake.click_extension_action(EXT)
    fake.extension_automation = False
    assert [tab.id for tab in fake.tabs()] == [fake.tab_id]
    with pytest.raises(ExtensionAutomationOff) as caught:
        fake.extensions()
    assert caught.value.code == "extension_automation_off"
    assert FakeSession().extension_automation is False
    fake.extension_automation = True
    assert popup.id in [tab.id for tab in fake.tabs()]


def test_the_fake_opens_drives_and_closes_surfaces():
    fake = fake_with_wallet()
    popup = fake.click_extension_action(EXT)
    panel = fake.open_extension_side_panel(EXT)
    options = fake.open_extension_page(EXT)
    assert [(t.id, t.kind) for t in (popup, panel, options)] == [
        ("popup-1", "extension_popup"), ("panel-1", "side_panel"), ("tab-2", "extension_page")]
    assert options.url == f"chrome-extension://{EXT}/options.html"
    assert [tab.id for tab in fake.tabs() if tab.default] == [fake.tab_id]
    popup.click_at(5, 5)
    assert fake.calls[-1] == ("click_at", {"x": 5, "y": 5, "button": "left", "tab": "popup-1"})
    popup.close()
    fake.tab(fake.tab_id)
    assert "popup-1" not in [tab.id for tab in fake.tabs()]


def test_the_fake_refuses_an_unsafe_path_and_a_missing_extension():
    fake = fake_with_wallet()
    for path in ("/abs.html", "../up.html", "javascript:x", "a\\b.html"):
        with pytest.raises(InvalidExtensionPath):
            fake.open_extension_page(EXT, path)
    with pytest.raises(ExtensionNotInLibrary):
        fake.set_extension_enabled("b" * 32, True)


def test_turning_an_extension_off_in_the_fake_closes_its_surfaces():
    fake = fake_with_wallet()
    fake.click_extension_action(EXT)
    fake.open_extension_page(EXT, "home.html")
    entry = fake.set_extension_enabled(EXT, False)
    assert (entry["loaded"], entry["inLaunchSet"]) == (False, False)
    assert [tab.kind for tab in fake.tabs()] == ["tab"]


def test_the_fake_installs_a_scripted_extension():
    fake = FakeSession()
    fake.extension_automation = True
    fake.add_extension(EXT, loaded=False, permissions=["storage"])
    result = fake.install_extension(EXT)
    assert (result["entry"]["loaded"], result["permissions"]) == (True, ["storage"])


def test_the_fake_wait_opens_the_queued_surface_or_times_out():
    fake = fake_with_wallet()
    fake.queue_extension_surface(EXT, "extension_window", f"chrome-extension://{EXT}/confirm.html")
    with pytest.raises(TimeoutError):
        fake.wait_for_extension_surface(kind="side_panel")
    window = fake.wait_for_extension_surface(EXT)
    assert (window.kind, window.extension_id, window.default) == ("extension_window", EXT, False)
    assert window.window_id != fake.tab(fake.tab_id).window_id


def test_the_fake_prompts_commands_and_menu_items():
    fake = fake_with_wallet(commands=[{"name": "open", "description": "", "shortcut": ""}])
    prompt = fake.add_extension_prompt(EXT, ["clipboardRead"])
    assert [p["id"] for p in fake.read_extension_prompts()] == [prompt]
    assert fake.answer_extension_prompt(prompt, False) is False
    with pytest.raises(NoPrompt):
        fake.answer_extension_prompt(prompt, True)
    fake.run_extension_command(EXT, "open")
    with pytest.raises(UnknownCommand):
        fake.run_extension_command(EXT, "missing")
    fake.add_extension_menu_item(EXT, "save", "Save link", enabled=False)
    assert [item["id"] for item in fake.extension_menu_items(1, 2)] == ["save"]
    with pytest.raises(ItemDisabled):
        fake.run_extension_menu_item(1, 2, EXT, "save")


def test_the_fake_background_script_needs_an_answer():
    fake = fake_with_wallet()
    with pytest.raises(AssertionError, match="evaluate_extension_background"):
        fake.evaluate_extension_background(EXT, "1")
    fake.answer("evaluate_extension_background", {"ok": True, "json": 7})
    assert fake.evaluate_extension_background(EXT, "1") == 7
