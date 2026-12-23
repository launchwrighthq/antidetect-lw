"""The public surface matches spec 2.6 to 2.8, and the fakes match it (spec D5, D7, D9, D10)."""

from __future__ import annotations

import inspect
import re

import antidetect_client_python
from antidetect_client_python import Client, Frame, Locator, Proxy, Session, Tab
from antidetect_client_python.input_devices import Keyboard, Mouse, Touch
from antidetect_client_python.testing import FakeClient, FakeSession, FakeTab

# The signatures written as inspect prints them.

SESSION = {
    'add_cookies': "(self, cookies: 'Sequence[dict[str, Any]]') -> 'list[dict[str, Any]]'",
    'backup': "(self, wait: 'bool' = True, timeout: 'float' = 600.0) -> 'dict'",
    'capture': (
        "(self, urls: 'Sequence[str] | None' = None, *, "
        "resource_types: 'Sequence[str] | None' = None, "
        "sources: 'Sequence[str] | None' = None, request_bodies: 'bool' = True, "
        "response_bodies: 'bool' = True, max_request_body_bytes: 'int | None' = None, "
        "max_response_body_bytes: 'int | None' = None, "
        "max_total_body_bytes: 'int | None' = None, "
        "raw_headers: 'bool' = True) -> 'Capture'"
    ),
    'captcha_state': "(self) -> 'list[dict[str, Any]]'",
    'clear_cookies': "(self, domain: 'str | None' = None, name: 'str | None' = None) -> 'int'",
    'click': "(self, ref: 'str') -> 'None'",
    'click_at': "(self, x: 'float', y: 'float', button: 'str' = 'left') -> 'None'",
    'clear_domain_proxy': "(self, domains: 'Sequence[str]') -> 'list[str]'",
    'close': "(self) -> 'None'",
    'content': "(self, frame: 'Frame | str | None' = None) -> 'str'",
    'list_backups': "(self) -> 'list[dict]'",
    'list_proxies': "(self) -> 'ProxyRules'",
    'set_domain_proxy': (
        "(self, domains: 'Sequence[str]', proxy: 'ProxyInput') -> 'DomainProxyResult'"
    ),
    'count': "(self, selector: 'str') -> 'int'",
    'dialogs': "(self, since: 'int | None' = None) -> 'list[Dialog]'",
    'downloads': (
        "(self, policy: 'PolicyKind' = 'memory', *, folder: 'str | None' = None, "
        "filename: 'str | None' = None, overwrite: 'bool | None' = None, "
        "max_download_bytes: 'int | None' = None, accept_danger: 'bool | None' = None) -> "
        "'Downloads'"
    ),
    'double_click': "(self, ref: 'str') -> 'None'",
    'drop_files': "(self, ref: 'str', paths: 'list[str]') -> 'None'",
    'evaluate': (
        "(self, script: 'str', arg: 'Any' = None, *, world: 'World' = 'isolated', "
        "frame: 'Frame | str | None' = None) -> 'Any'"
    ),
    'expect_popup': "(self, timeout_ms: 'int' = 30000) -> 'PopupWait'",
    'export': (
        "(self, passphrase: 'str', include_secrets: 'bool' = True, wait: 'bool' = True, "
        "timeout: 'float' = 600.0, download_to: 'str | os.PathLike[str] | None' = None) -> 'dict'"
    ),
    'expect_navigation': (
        "(self, wait: 'LoadWait' = 'load', timeout_ms: 'int' = 30000) -> 'NavigationWait'"
    ),
    'expect_response': (
        "(self, url: 'str', method: 'str | None' = None, status: 'int | None' = None, "
        "timeout_ms: 'int' = 30000, "
        "max_body_bytes: 'int | None' = None) -> 'ResponseWait'"
    ),
    'frame': "(self, url: 'str | None' = None, name: 'str | None' = None) -> 'Frame'",
    'frame_events': "(self, since: 'int | None' = None) -> 'list[dict[str, Any]]'",
    'frames': "(self) -> 'list[Frame]'",
    'get_by_label': "(self, text: 'str', exact: 'bool' = False) -> 'Locator'",
    'get_by_placeholder': "(self, text: 'str', exact: 'bool' = False) -> 'Locator'",
    'get_by_role': (
        "(self, role: 'str', name: 'str | None' = None, "
        "exact: 'bool' = False) -> 'Locator'"
    ),
    'get_by_text': "(self, text: 'str', exact: 'bool' = False) -> 'Locator'",
    'get_cookies': "(self, urls: 'list[str] | None' = None) -> 'list[dict]'",
    'go_back': "(self, wait: 'LoadWait' = 'load') -> 'NavigationResult'",
    'go_forward': "(self, wait: 'LoadWait' = 'load') -> 'NavigationResult'",
    'hide': "(self) -> 'dict'",
    'hover': "(self, ref: 'str') -> 'None'",
    'inner_text': "(self, selector: 'str' = 'body') -> 'str'",
    'input_value': "(self, selector: 'str') -> 'str | None'",
    'load_state': "(self) -> 'dict[str, Any]'",
    'locator': "(self, selector: 'str') -> 'Locator'",
    'mouse_move': "(self, x: 'float', y: 'float') -> 'None'",
    'navigate': "(self, url: 'str', wait: 'LoadWait' = 'load') -> 'NavigationResult'",
    'new_tab': (
        "(self, url: 'str | None' = None, window: 'bool' = True, "
        "proxy: 'ProxyInput | None' = None) -> 'Tab'"
    ),
    'press_key': "(self, ref: 'str', key: 'str') -> 'None'",
    'read_console': "(self) -> 'list[dict]'",
    'read_network': "(self) -> 'list[dict]'",
    'reload': "(self, wait: 'LoadWait' = 'load') -> 'NavigationResult'",
    'screenshot': (
        "(self, ref: 'str | None' = None, *, clip: 'dict[str, float] | None' = None, "
        "frame: 'Frame | str | None' = None) -> 'bytes'"
    ),
    'scroll': "(self, delta_x: 'float', delta_y: 'float', ref: 'str | None' = None) -> 'None'",
    'set_dialog_policy': (
        "(self, action: 'DialogAction' = 'dismiss', prompt_text: 'str | None' = None, "
        "delay_ms: 'tuple[int, int]' = (800, 2500)) -> 'None'"
    ),
    'set_input_files': (
        "(self, ref: 'str', paths: 'Sequence[FileInput]', "
        "timeout_ms: 'int' = 5000) -> 'None'"
    ),
    'show': "(self) -> 'dict'",
    'sleep': "(self, ms: 'int') -> 'None'",
    'solve_captcha': "(self, timeout_ms: 'int' = 300000) -> 'dict[str, Any]'",
    'snapshot': "(self) -> 'dict'",
    'tab': "(self, id: 'str') -> 'Tab'",
    'tabs': "(self) -> 'list[Tab]'",
    'title': "(self) -> 'str'",
    'type': "(self, ref: 'str', text: 'str') -> 'None'",
    'wait_for': (
        "(self, *, text: 'str | None' = None, ref: 'str | None' = None, "
        "network_idle: 'bool' = False, timeout_ms: 'int' = 5000) -> 'None'"
    ),
    'wait_for_function': (
        "(self, expression: 'str', arg: 'Any' = None, polling_ms: 'int' = 100, *, "
        "world: 'World' = 'isolated', frame: 'Frame | str | None' = None, "
        "timeout_ms: 'int' = 30000) -> 'Any'"
    ),
    'wait_for_load_state': (
        "(self, state: 'LoadWait' = 'load', timeout_ms: 'int' = 30000) -> 'dict[str, "
        "Any]'"
    ),
    'wait_for_url': (
        "(self, glob: 'str', wait: 'LoadWait' = 'commit', "
        "timeout_ms: 'int' = 30000) -> 'str'"
    ),
    # Extension automation (extension-automation spec 2.4 to 2.8).
    'extensions': "(self) -> 'list[dict[str, Any]]'",
    'install_extension': "(self, source: 'str') -> 'dict[str, Any]'",
    'set_extension_enabled': (
        "(self, extension: 'str', enabled: 'bool') -> 'dict[str, Any]'"
    ),
    'remove_extension_data': "(self, extension: 'str') -> 'str'",
    'click_extension_action': (
        "(self, extension: 'str', window: 'str | None' = None) -> 'Tab | None'"
    ),
    'open_extension_page': (
        "(self, extension: 'str', path: 'str | None' = None, "
        "window: 'bool' = True) -> 'Tab'"
    ),
    'open_extension_side_panel': (
        "(self, extension: 'str', window: 'str | None' = None) -> 'Tab'"
    ),
    'wait_for_extension_surface': (
        "(self, extension: 'str | None' = None, kind: 'SurfaceKind | None' = None, "
        "timeout_ms: 'int' = 30000) -> 'Tab'"
    ),
    'evaluate_extension_background': (
        "(self, extension: 'str', script: 'str', "
        "context: 'BackgroundContext' = 'worker') -> 'Any'"
    ),
    'read_extension_prompts': "(self) -> 'list[dict[str, Any]]'",
    'answer_extension_prompt': "(self, id: 'str', accept: 'bool') -> 'bool'",
    'set_extension_site_access': (
        "(self, extension: 'str', access: 'SiteAccess', url: 'str | None' = None) -> 'str'"
    ),
    'run_extension_command': "(self, extension: 'str', command: 'str') -> 'None'",
    'extension_menu_items': (
        "(self, x: 'float', y: 'float', "
        "frame: 'Frame | str | None' = None) -> 'list[dict[str, Any]]'"
    ),
    'run_extension_menu_item': (
        "(self, x: 'float', y: 'float', extension: 'str', item: 'str', "
        "frame: 'Frame | str | None' = None) -> 'None'"
    ),
}

CLIENT = {
    '__init__': (
        "(self, base_url: 'str' = 'http://127.0.0.1:4765', "
        "timeout_s: 'float' = 60.0) -> 'None'"
    ),
    'backup_job': "(self, job_id: 'str') -> 'dict'",
    'close': "(self) -> 'None'",
    'create_profile': (
        "(self, device_id: 'str', proxy: 'Proxy | None' = None, "
        "name: 'str | None' = None) -> 'str'"
    ),
    'delete_profile': "(self, profile_id: 'str') -> 'None'",
    'devices': "(self) -> 'list[dict]'",
    'export_cookies': (
        "(self, profile_id: 'str', path: 'str | os.PathLike[str]', format: 'str' = 'json', "
        "domains: 'list[str] | None' = None) -> 'dict'"
    ),
    'health': "(self) -> 'dict'",
    'import_profile': (
        "(self, path: 'str | os.PathLike[str]', passphrase: 'str | None' = None, "
        "recovery_key: 'str | None' = None, on_clash: 'str | None' = None, "
        "preview: 'bool' = False) -> 'dict'"
    ),
    'import_cookies': (
        "(self, profile_id: 'str', path: 'str | os.PathLike[str]', format: 'str' = 'auto', "
        "mode: 'str' = 'merge', dry_run: 'bool' = False) -> 'dict'"
    ),
    'open': "(self, profile_id: 'str') -> 'Session'",
    'open_ephemeral': (
        "(self, *, device_id: 'str', proxy: 'Proxy | None' = None, "
        "name: 'str | None' = None) -> 'Session'"
    ),
    'profiles': "(self) -> 'list[dict]'",
}

LOCATOR = {
    'blur': "(self, timeout_ms: 'int' = 30000) -> 'None'",
    'bounding_box': "(self) -> 'dict[str, float] | None'",
    'check': "(self, timeout_ms: 'int' = 30000) -> 'None'",
    'click': (
        "(self, position: 'Position | None' = None, button: 'str' = 'left', "
        "timeout_ms: 'int' = 30000, modifiers: 'Sequence[Modifier] | None' = None) -> 'None'"
    ),
    'count': "(self) -> 'int'",
    'double_click': (
        "(self, position: 'Position | None' = None, timeout_ms: 'int' = 30000, "
        "modifiers: 'Sequence[Modifier] | None' = None) -> 'None'"
    ),
    'drag_by': "(self, dx: 'float', dy: 'float', timeout_ms: 'int' = 30000) -> 'None'",
    'drag_to': (
        "(self, target: 'Locator', timeout_ms: 'int' = 30000, "
        "modifiers: 'Sequence[Modifier] | None' = None) -> 'None'"
    ),
    'evaluate': "(self, fn: 'str', arg: 'Any' = None, timeout_ms: 'int' = 30000) -> 'Any'",
    'fill': "(self, text: 'str', timeout_ms: 'int' = 30000) -> 'None'",
    'filter': (
        "(self, has_text: 'str | None' = None, "
        "has: 'Locator | str | None' = None) -> 'Locator'"
    ),
    'focus': "(self, timeout_ms: 'int' = 30000) -> 'None'",
    'get_attribute': "(self, name: 'str', timeout_ms: 'int' = 30000) -> 'str | None'",
    'hold': (
        "(self, duration_ms: 'int', position: 'Position | None' = None, "
        "timeout_ms: 'int' = 30000) -> 'None'"
    ),
    'hover': "(self, position: 'Position | None' = None, timeout_ms: 'int' = 30000) -> 'None'",
    'inner_text': "(self, timeout_ms: 'int' = 30000) -> 'str'",
    'input_value': "(self, timeout_ms: 'int' = 30000) -> 'str | None'",
    'is_checked': "(self, timeout_ms: 'int' = 30000) -> 'bool'",
    'is_visible': "(self) -> 'bool'",
    'nth': "(self, index: 'int') -> 'Locator'",
    'press': (
        "(self, key: 'str', timeout_ms: 'int' = 30000, "
        "modifiers: 'Sequence[Modifier] | None' = None) -> 'None'"
    ),
    'screenshot': "(self, timeout_ms: 'int' = 30000) -> 'bytes'",
    'scroll_into_view': "(self, timeout_ms: 'int' = 30000) -> 'None'",
    'select_option': (
        "(self, value: 'str | None' = None, label: 'str | None' = None, "
        "timeout_ms: 'int' = 30000) -> 'None'"
    ),
    'set_input_files': (
        "(self, files: 'Sequence[FileInput]', timeout_ms: 'int' = 30000, "
        "chooser_timeout_ms: 'int' = 5000) -> 'None'"
    ),
    'text': "(self, timeout_ms: 'int' = 30000) -> 'str'",
    'type': "(self, text: 'str', timeout_ms: 'int' = 30000) -> 'None'",
    'uncheck': "(self, timeout_ms: 'int' = 30000) -> 'None'",
    'wait_for': "(self, state: 'WaitState' = 'visible', timeout_ms: 'int' = 30000) -> 'None'",
}

FRAME = {
    'content': "(self) -> 'str'",
    'evaluate': "(self, script: 'str', arg: 'Any' = None, world: 'World' = 'isolated') -> 'Any'",
    'get_by_label': "(self, text: 'str', exact: 'bool' = False) -> 'Locator'",
    'get_by_placeholder': "(self, text: 'str', exact: 'bool' = False) -> 'Locator'",
    'get_by_role': (
        "(self, role: 'str', name: 'str | None' = None, "
        "exact: 'bool' = False) -> 'Locator'"
    ),
    'get_by_text': "(self, text: 'str', exact: 'bool' = False) -> 'Locator'",
    'locator': "(self, selector: 'str') -> 'Locator'",
    'screenshot': "(self, clip: 'dict[str, float] | None' = None) -> 'bytes'",
    'wait_for_function': (
        "(self, expression: 'str', arg: 'Any' = None, polling_ms: 'int' = 100, "
        "world: 'World' = 'isolated', timeout_ms: 'int' = 30000) -> 'Any'"
    ),
}

SESSION_PROPERTIES = {"url", "keyboard", "mouse", "touch"}
# The id of the tab that a Session pins at open (tabs D4). A Tab has its id as an attribute.
PINNED_TAB_PROPERTY = {"tab_id"}

# The members of Session that act on the whole profile, so a Tab does not have them (tabs D1).
PROFILE_ONLY = {
    "add_cookies", "clear_cookies", "get_cookies", "tabs", "new_tab", "tab", "extensions",
    "install_extension", "set_extension_enabled", "remove_extension_data",
    "click_extension_action", "open_extension_page", "open_extension_side_panel",
    "wait_for_extension_surface", "evaluate_extension_background", "read_extension_prompts",
    "answer_extension_prompt", "set_extension_site_access", "backup", "list_backups", "export",
    "set_domain_proxy", "clear_domain_proxy", "list_proxies", "show", "hide",
}
TAB = {name: text for name, text in SESSION.items() if name not in PROFILE_ONLY}
# The tab strip members of a Tab (tab pin spec D13).
TAB_STRIP = {
    'pin': "(self) -> 'Tab'",
    'unpin': "(self) -> 'Tab'",
    'move': "(self, index: 'int | None' = None, window: 'str | None' = None) -> 'Tab'",
}

# The tab proxy members of a Tab (tab-and-domain-proxy spec 2.9).
TAB_PROXY = {
    'set_proxy': "(self, proxy: 'ProxyInput') -> 'TabProxyResult'",
    'clear_proxy': "(self) -> 'Tab'",
}

# Every 0.1.0 Session and Client name (python-client spec 2.6) stays.
NAMES_0_1 = {
    "navigate", "snapshot", "screenshot", "click", "double_click", "hover", "type", "press_key",
    "scroll", "mouse_move", "click_at", "wait_for", "evaluate", "input_value", "count",
    "inner_text", "set_input_files", "drop_files", "get_cookies", "read_console",
    "read_network", "sleep", "close",
}

USER_AGENT = re.compile(r"user_?agent|^ua$|_ua$|^ua_", re.IGNORECASE)


def public_methods(cls: type) -> set[str]:
    return {name for name, _ in inspect.getmembers(cls, inspect.isfunction) if name[0] != "_"}


def public_properties(cls: type) -> set[str]:
    return {
        name for name, value in inspect.getmembers(cls, lambda m: isinstance(m, property))
        if name[0] != "_"
    }


def check_signatures(cls: type, expected: dict[str, str]) -> None:
    assert public_methods(cls) == set(expected) - {"__init__"}
    for name, text in expected.items():
        assert str(inspect.signature(getattr(cls, name))) == text, name


def test_session_has_the_spec_signatures():
    check_signatures(Session, SESSION)
    assert public_properties(Session) == SESSION_PROPERTIES | PINNED_TAB_PROPERTY
    assert NAMES_0_1 <= set(SESSION)


def test_client_has_the_spec_signatures():
    check_signatures(Client, CLIENT)
    assert {"health", "open", "open_ephemeral", "close"} <= set(CLIENT)


def test_locator_has_the_spec_members():
    check_signatures(Locator, LOCATOR)
    assert public_properties(Locator) == {"first", "last"}


def test_frame_has_the_spec_members():
    check_signatures(Frame, FRAME)


def test_tab_has_every_page_member_of_session_with_its_signature():
    check_signatures(Tab, TAB | TAB_STRIP | TAB_PROXY)
    assert public_properties(Tab) == SESSION_PROPERTIES


def test_fake_tab_has_every_tab_member_with_its_parameters():
    assert SESSION_PROPERTIES <= public_properties(FakeTab)
    for name in TAB | TAB_STRIP | TAB_PROXY:
        fake = inspect.signature(getattr(FakeTab, name))
        real = inspect.signature(getattr(Tab, name))
        assert fake.parameters == real.parameters, name
    assert "open_popup" in public_methods(FakeSession) & public_methods(FakeTab)


def test_proxy_fields():
    proxy = Proxy("HTTP", "h", 1)
    assert (proxy.username, proxy.password) == (None, None)
    assert [f for f in Proxy.__dataclass_fields__] == ["type", "host", "port", "username",
                                                       "password"]


def test_fake_session_has_every_session_member_with_its_signature():
    assert SESSION_PROPERTIES | PINNED_TAB_PROPERTY <= public_properties(FakeSession)
    for name in SESSION:
        fake = inspect.signature(getattr(FakeSession, name))
        real = inspect.signature(getattr(Session, name))
        assert fake.parameters == real.parameters, name


def test_fake_client_has_every_client_member_with_its_parameters():
    for name in set(CLIENT) - {"__init__"}:
        fake = inspect.signature(getattr(FakeClient, name))
        real = inspect.signature(getattr(Client, name))
        assert fake.parameters == real.parameters, name


def test_session_and_client_are_sync():
    for cls in (Client, Session, Tab, Locator, Frame):
        for name in public_methods(cls):
            assert not inspect.iscoroutinefunction(getattr(cls, name)), name


def test_no_member_sets_a_user_agent():
    for cls in (Client, Session, Tab, Locator, Frame, FakeClient, FakeSession, FakeTab, Proxy):
        assert not any(USER_AGENT.search(name) for name in dir(cls)), cls
        for name in public_methods(cls) | {"__init__"}:
            for parameter in inspect.signature(getattr(cls, name)).parameters:
                assert not USER_AGENT.search(parameter), f"{cls.__name__}.{name}({parameter})"


# The errors of live-backup spec 2.6.
BACKUP_EXPORTS = {
    "BackupError", "ProfileBusy", "ProfileEphemeral", "LiveCopyTorn", "LiveCopyLocked", "DiskFull",
}
# The errors of an export and an import.
TRANSFER_EXPORTS = {
    "TransferError", "PassphraseTooShort", "WrongPassphrase", "NotAProfileFile", "ArchiveDamaged",
    "EngineTooOld", "ProfileExists", "ExportFileMissing",
}
# The errors of extension-automation spec 2.13.
EXTENSION_EXPORTS = {
    "ExtensionError", "ExtensionAutomationOff", "EngineWithoutExtensionAutomation",
    "ExtensionNotLoaded", "ExtensionNotInLibrary", "NoAction", "ActionDisabled",
    "NoToolbarWindow", "PopupFailed", "NoOptionsPage", "InvalidExtensionPath", "NoSidePanel",
    "NoWorker", "WorkerStartTimeout", "NoOffscreenDocument", "NoPrompt", "NoHostPermissions",
    "InvalidUrl", "UnknownCommand", "NoMenu", "UnknownMenuItem", "ItemDisabled",
    "LiveLoadFailed", "UnloadFailed", "InvalidAutomationExtensions",
}
# The proxies and the errors of tab-and-domain-proxy spec 2.9.
PROXY_EXPORTS = {
    "ProviderProxy", "ScriptProxy", "ProxyRuleError", "ProxyUnreachable", "InvalidProxy",
    "InvalidDomain", "DomainTaken", "TooManyRules", "EngineLacksProxyRules",
}
EXPORTS = EXTENSION_EXPORTS | BACKUP_EXPORTS | TRANSFER_EXPORTS | PROXY_EXPORTS | {
    "AntidetectError", "Busy", "ButtonHeld", "ButtonNotHeld", "Capture", "Client",
    "DaemonUnreachable", "Dialog", "Downloads", "EvaluateError", "FileChooserNotOpened", "Frame",
    "KeyHeld", "KeyNotHeld", "Locator", "NavigationFailed", "NavigationResult",
    "NavigationWait", "NoHistory", "NoSuchFrame", "NoSuchRef", "NoSuchTab", "NotLaunched",
    "OutOfViewport", "PopupWait", "Proxy", "Request", "Response", "ResponseWait", "Session",
    "SyncActive", "Tab", "TextInputUnavailable", "TimeoutError", "TouchUnavailable",
    "install", "launch",
}


def test_package_exports():
    assert set(antidetect_client_python.__all__) == EXPORTS


KEYBOARD = {
    'down': "(self, key: 'str') -> 'None'",
    'insert_text': "(self, text: 'str') -> 'None'",
    'press': "(self, key: 'str', modifiers: 'Sequence[Modifier] | None' = None) -> 'None'",
    'type': "(self, text: 'str') -> 'None'",
    'up': "(self, key: 'str') -> 'None'",
}

MOUSE = {
    'click': (
        "(self, x: 'float', y: 'float', button: 'str' = 'left', "
        "modifiers: 'Sequence[Modifier] | None' = None) -> 'None'"
    ),
    'dblclick': (
        "(self, x: 'float', y: 'float', button: 'str' = 'left', "
        "modifiers: 'Sequence[Modifier] | None' = None) -> 'None'"
    ),
    'down': (
        "(self, x: 'float | None' = None, y: 'float | None' = None, "
        "button: 'str' = 'left') -> 'None'"
    ),
    'drag': (
        "(self, x1: 'float', y1: 'float', x2: 'float', y2: 'float', button: 'str' = 'left', "
        "modifiers: 'Sequence[Modifier] | None' = None, "
        "via: 'Sequence[Point] | None' = None) -> 'None'"
    ),
    'move': "(self, x: 'float', y: 'float') -> 'None'",
    'press': (
        "(self, x: 'float', y: 'float', duration_ms: 'int', button: 'str' = 'left') -> 'None'"
    ),
    'up': (
        "(self, x: 'float | None' = None, y: 'float | None' = None, "
        "button: 'str' = 'left') -> 'None'"
    ),
}

TOUCH = {
    'pinch': (
        "(self, x: 'float', y: 'float', scale: 'float', "
        "duration_ms: 'int | None' = None) -> 'None'"
    ),
    'rotate': (
        "(self, x: 'float', y: 'float', degrees: 'float', "
        "duration_ms: 'int | None' = None) -> 'None'"
    ),
}


def test_input_devices_have_the_spec_signatures():
    check_signatures(Keyboard, KEYBOARD)
    check_signatures(Mouse, MOUSE)
    check_signatures(Touch, TOUCH)
