"""The errors the client raises. Each daemon error code maps to one class (spec 2.6)."""

from __future__ import annotations


class AntidetectError(Exception):
    """A daemon or client failure. status is the HTTP status, or None when no response came."""

    def __init__(self, code: str, message: str, status: int | None = None) -> None:
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message
        self.status = status


class NotLaunched(AntidetectError):
    """The profile is not running, or this session is closed."""


class NoSuchRef(AntidetectError):
    """The ref does not resolve in the driven tab."""


class Busy(AntidetectError):
    """The engine refuses a second client."""


class OutOfViewport(AntidetectError):
    """A coordinate tool got a point outside the viewport."""


class FileChooserNotOpened(AntidetectError):
    """The page opened no file chooser in time."""


class NavigationFailed(AntidetectError):
    """The navigation did not commit."""


class EvaluateError(AntidetectError):
    """The page script threw."""


class DaemonUnreachable(AntidetectError):
    """No daemon answers at the base URL."""


class TimeoutError(AntidetectError):
    """A wait ran out: code timeout, HTTP 408 from the daemon, or a client HTTP read timeout."""


class NoSuchFrame(AntidetectError):
    """The frame id names no frame of the page, or no frame matches a lookup."""


class NoSuchTab(AntidetectError):
    """The tab id names no open tab of the profile, such as a closed tab."""


class SyncActive(AntidetectError):
    """A window sync drives this profile, so an input tool is refused (HTTP 409).

    Read tools still work. The message names the sync leader. Stop the sync on the
    app's Sync screen, or drop this profile from it, to drive the profile again.
    """


class NoHistory(AntidetectError):
    """go_back has no back entry, or go_forward has no forward entry."""


class ButtonHeld(AntidetectError):
    """mouse.down of a button that is held already."""


class ButtonNotHeld(AntidetectError):
    """mouse.up of a button that is not held."""


class KeyHeld(AntidetectError):
    """keyboard.down of a key that is held already."""


class KeyNotHeld(AntidetectError):
    """keyboard.up of a key that is not held."""


class TextInputUnavailable(AntidetectError):
    """keyboard.insert_text found no focused editable element."""


class TouchUnavailable(AntidetectError):
    """A two-finger touch tool on a profile with no touch screen."""


class ExtensionError(AntidetectError):
    """A failure of an extension tool (extension-automation spec 2.13). Each code has a subclass."""


class ExtensionAutomationOff(ExtensionError):
    """The extension switch of the profile is off. Turn on "Let agents drive extensions" in the
    Automation group of the profile editor."""


class EngineWithoutExtensionAutomation(ExtensionError):
    """The engine of the running profile has no extension automation. Update the engine."""


class ExtensionNotLoaded(ExtensionError):
    """The extension id is not loaded in the running profile."""


class ExtensionNotInLibrary(ExtensionError):
    """The extension id is not in the extension library."""


class NoAction(ExtensionError):
    """The extension has no toolbar action."""


class ActionDisabled(ExtensionError):
    """The extension turned its toolbar action off for the active tab."""


class NoToolbarWindow(ExtensionError):
    """No window shows a toolbar, or the window id names no such window."""


class PopupFailed(ExtensionError):
    """The toolbar popup did not commit its page in 10 s."""


class NoOptionsPage(ExtensionError):
    """The manifest names no options page."""


class InvalidExtensionPath(ExtensionError):
    """The extension path starts with / or holds .., : or \\."""


class NoSidePanel(ExtensionError):
    """The extension has no side panel."""


class NoWorker(ExtensionError):
    """The extension has no background service worker."""


class WorkerStartTimeout(ExtensionError):
    """The stopped service worker did not start in 10 s."""


class NoOffscreenDocument(ExtensionError):
    """The extension has no offscreen document open."""


class NoPrompt(ExtensionError):
    """The prompt id names no open permission prompt."""


class NoHostPermissions(ExtensionError):
    """The extension asks for no host access, so site access does not apply."""


class InvalidUrl(ExtensionError):
    """Site access on_site got no URL, or a URL that is not absolute."""


class UnknownCommand(ExtensionError):
    """The extension has no command of that name."""


class NoMenu(ExtensionError):
    """The right click at the point opened no context menu."""


class UnknownMenuItem(ExtensionError):
    """The context menu holds no item of that extension and id."""


class ItemDisabled(ExtensionError):
    """The context menu item is disabled."""


class LiveLoadFailed(ExtensionError):
    """The running profile did not load the extension."""


class UnloadFailed(ExtensionError):
    """The running profile did not unload the extension."""


class InvalidAutomationExtensions(ExtensionError):
    """The options route got an extension switch value that is not a boolean."""


class BackupError(AntidetectError):
    """A backup that the core refused, or a backup job that failed (live-backup spec 2.6)."""


class ProfileBusy(BackupError):
    """A restore, an export or another backup of the profile runs now (HTTP 409)."""


class ProfileEphemeral(BackupError):
    """An ephemeral profile has no backup."""


class LiveCopyTorn(BackupError):
    """A database of the running profile failed the check of 3 copies. The message names it."""


class LiveCopyLocked(BackupError):
    """A file of the running profile stayed locked in 3 copies. The message names it."""


class DiskFull(BackupError):
    """The backup folder has no space for the backup."""


class TransferError(AntidetectError):
    """An export or an import that the core refused."""


class PassphraseTooShort(TransferError):
    """The export passphrase has fewer than 12 characters."""


class WrongPassphrase(TransferError):
    """The passphrase or the recovery key does not open the file."""


class NotAProfileFile(TransferError):
    """The file is not an export or a backup of a profile."""


class ArchiveDamaged(TransferError):
    """The file is cut short or changed. The message names the broken part."""


class EngineTooOld(AntidetectError):
    """The engine is too old: older than the engine of an import file, or without the live move
    of show and hide. The message names the versions."""


class ProfileExists(TransferError):
    """A profile with the archived id exists. Pass on_clash "replace" or "copy"."""


class ExportFileMissing(TransferError):
    """The job is not a done export, or its file is gone from the export folder (HTTP 404)."""


class ProxyRuleError(AntidetectError):
    """A tab or domain proxy that the core refused (tab-and-domain-proxy spec 2.9)."""


class ProxyUnreachable(ProxyRuleError):
    """The check or the lease of the new proxy failed. Nothing changed."""


class InvalidProxy(ProxyRuleError):
    """The proxy does not parse. The message never repeats a proxy line."""


class InvalidDomain(ProxyRuleError):
    """A name is not a domain, or it names a port."""


class DomainTaken(ProxyRuleError):
    """Another rule of the profile holds the domain."""


class TooManyRules(ProxyRuleError):
    """The profile holds 50 rules of that kind."""


class EngineLacksProxyRules(ProxyRuleError):
    """The engine of the profile cannot route proxy rules. Update the engine. The launch of a
    profile with rules raises it too."""


ERROR_CLASSES: dict[str, type[AntidetectError]] = {
    "not_launched": NotLaunched,
    "no_such_ref": NoSuchRef,
    "busy": Busy,
    "out_of_viewport": OutOfViewport,
    "file_chooser_not_opened": FileChooserNotOpened,
    "navigation_failed": NavigationFailed,
    "timeout": TimeoutError,
    "no_such_frame": NoSuchFrame,
    "no_such_tab": NoSuchTab,
    "sync_active": SyncActive,
    "no_history": NoHistory,
    "button_held": ButtonHeld,
    "button_not_held": ButtonNotHeld,
    "key_held": KeyHeld,
    "key_not_held": KeyNotHeld,
    "text_input_unavailable": TextInputUnavailable,
    "touch_unavailable": TouchUnavailable,
    "extension_automation_off": ExtensionAutomationOff,
    "engine_without_extension_automation": EngineWithoutExtensionAutomation,
    "extension_not_loaded": ExtensionNotLoaded,
    "extension_not_in_library": ExtensionNotInLibrary,
    "no_action": NoAction,
    "action_disabled": ActionDisabled,
    "no_toolbar_window": NoToolbarWindow,
    "popup_failed": PopupFailed,
    "no_options_page": NoOptionsPage,
    "invalid_extension_path": InvalidExtensionPath,
    "no_side_panel": NoSidePanel,
    "no_worker": NoWorker,
    "worker_start_timeout": WorkerStartTimeout,
    "no_offscreen_document": NoOffscreenDocument,
    "no_prompt": NoPrompt,
    "no_host_permissions": NoHostPermissions,
    "invalid_url": InvalidUrl,
    "unknown_command": UnknownCommand,
    "no_menu": NoMenu,
    "unknown_menu_item": UnknownMenuItem,
    "item_disabled": ItemDisabled,
    "live_load_failed": LiveLoadFailed,
    "unload_failed": UnloadFailed,
    "invalid_automation_extensions": InvalidAutomationExtensions,
    "profile_busy": ProfileBusy,
    "profile_ephemeral": ProfileEphemeral,
    "live_copy_torn": LiveCopyTorn,
    "live_copy_locked": LiveCopyLocked,
    "disk_full": DiskFull,
    "passphrase_too_short": PassphraseTooShort,
    "wrong_passphrase": WrongPassphrase,
    "not_a_profile_file": NotAProfileFile,
    "archive_damaged": ArchiveDamaged,
    "engine_too_old": EngineTooOld,
    "profile_exists": ProfileExists,
    "export_file_missing": ExportFileMissing,
    "proxy_unreachable": ProxyUnreachable,
    "invalid_proxy": InvalidProxy,
    "invalid_domain": InvalidDomain,
    "domain_taken": DomainTaken,
    "too_many_rules": TooManyRules,
    "engine_lacks_proxy_rules": EngineLacksProxyRules,
}


def error_for(code: str, message: str, status: int | None) -> AntidetectError:
    return ERROR_CLASSES.get(code, AntidetectError)(code, message, status)
