// The errors the client throws. Each daemon error code maps to one class, with the codes and
// class names of the Python client (python-client spec 2.6).

/** A daemon or client failure. status is the HTTP status, or null when no response came. */
export class AntidetectError extends Error {
  readonly code: string;
  readonly status: number | null;
  readonly notes: string[] = [];

  constructor(code: string, message: string, status: number | null = null, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
    this.status = status;
  }

  /** Add a fact about a later failure, such as a cleanup that failed too. */
  addNote(note: string): void {
    this.notes.push(note);
    if (this.stack !== undefined) this.stack = `${this.stack}\n${note}`;
  }

  override toString(): string {
    return `${this.name} ${this.code}: ${this.message}`;
  }
}

/** The profile is not running, or this session is closed. */
export class NotLaunched extends AntidetectError {}

/** The ref does not resolve in the driven tab. */
export class NoSuchRef extends AntidetectError {}

/** The engine refuses a second client. */
export class Busy extends AntidetectError {}

/** A coordinate tool got a point outside the viewport. */
export class OutOfViewport extends AntidetectError {}

/** The page opened no file chooser in time. */
export class FileChooserNotOpened extends AntidetectError {}

/** The navigation did not commit. */
export class NavigationFailed extends AntidetectError {}

/** The page script threw. */
export class EvaluateError extends AntidetectError {}

/** No daemon answers at the base URL. */
export class DaemonUnreachable extends AntidetectError {}

/** A wait ran out: code timeout, HTTP 408 from the daemon, or a client HTTP timeout. */
export class TimeoutError extends AntidetectError {}

/** The frame id names no frame of the page, or no frame matches a lookup. */
export class NoSuchFrame extends AntidetectError {}

/** The tab id names no open tab of the profile, such as a closed tab. */
export class NoSuchTab extends AntidetectError {}

/**
 * A window sync drives this profile, so an input tool is refused (HTTP 409). Read tools still
 * work. Stop the sync on the app's Sync screen, or drop this profile from it.
 */
export class SyncActive extends AntidetectError {}

/** goBack has no back entry, or goForward has no forward entry. */
export class NoHistory extends AntidetectError {}

/** mouse.down of a button that is held already. */
export class ButtonHeld extends AntidetectError {}

/** mouse.up of a button that is not held. */
export class ButtonNotHeld extends AntidetectError {}

/** keyboard.down of a key that is held already. */
export class KeyHeld extends AntidetectError {}

/** keyboard.up of a key that is not held. */
export class KeyNotHeld extends AntidetectError {}

/** keyboard.insertText found no focused editable element. */
export class TextInputUnavailable extends AntidetectError {}

/** A two-finger touch tool on a profile with no touch screen. */
export class TouchUnavailable extends AntidetectError {}

/** A failure of an extension tool (extension-automation spec 2.13). Each code has a subclass. */
export class ExtensionError extends AntidetectError {}

/** The extension switch of the profile is off. Turn on "Let agents drive extensions" in the Automation group of the profile editor. */
export class ExtensionAutomationOff extends ExtensionError {}

/** The engine of the running profile has no extension automation. Update the engine. */
export class EngineWithoutExtensionAutomation extends ExtensionError {}

/** The extension id is not loaded in the running profile. */
export class ExtensionNotLoaded extends ExtensionError {}

/** The extension id is not in the extension library. */
export class ExtensionNotInLibrary extends ExtensionError {}

/** The extension has no toolbar action. */
export class NoAction extends ExtensionError {}

/** The extension turned its toolbar action off for the active tab. */
export class ActionDisabled extends ExtensionError {}

/** No window shows a toolbar, or the window id names no such window. */
export class NoToolbarWindow extends ExtensionError {}

/** The toolbar popup did not commit its page in 10 s. */
export class PopupFailed extends ExtensionError {}

/** The manifest names no options page. */
export class NoOptionsPage extends ExtensionError {}

/** The extension path starts with / or holds .., : or \. */
export class InvalidExtensionPath extends ExtensionError {}

/** The extension has no side panel. */
export class NoSidePanel extends ExtensionError {}

/** The extension has no background service worker. */
export class NoWorker extends ExtensionError {}

/** The stopped service worker did not start in 10 s. */
export class WorkerStartTimeout extends ExtensionError {}

/** The extension has no offscreen document open. */
export class NoOffscreenDocument extends ExtensionError {}

/** The prompt id names no open permission prompt. */
export class NoPrompt extends ExtensionError {}

/** The extension asks for no host access, so site access does not apply. */
export class NoHostPermissions extends ExtensionError {}

/** Site access on_site got no URL, or a URL that is not absolute. */
export class InvalidUrl extends ExtensionError {}

/** The extension has no command of that name. */
export class UnknownCommand extends ExtensionError {}

/** The right click at the point opened no context menu. */
export class NoMenu extends ExtensionError {}

/** The context menu holds no item of that extension and id. */
export class UnknownMenuItem extends ExtensionError {}

/** The context menu item is disabled. */
export class ItemDisabled extends ExtensionError {}

/** The running profile did not load the extension. */
export class LiveLoadFailed extends ExtensionError {}

/** The running profile did not unload the extension. */
export class UnloadFailed extends ExtensionError {}

/** The options route got an extension switch value that is not a boolean. */
export class InvalidAutomationExtensions extends ExtensionError {}

/** A backup that the core refused, or a backup job that failed (live-backup spec 2.6). */
export class BackupError extends AntidetectError {}

/** A restore, an export or another backup of the profile runs now (HTTP 409). */
export class ProfileBusy extends BackupError {}

/** An ephemeral profile has no backup. */
export class ProfileEphemeral extends BackupError {}

/** A database of the running profile failed the check of 3 copies. The message names it. */
export class LiveCopyTorn extends BackupError {}

/** A file of the running profile stayed locked in 3 copies. The message names it. */
export class LiveCopyLocked extends BackupError {}

/** The backup folder has no space for the backup. */
export class DiskFull extends BackupError {}

/** An export or an import that the core refused. */
export class TransferError extends AntidetectError {}

/** The export passphrase has fewer than 12 characters. */
export class PassphraseTooShort extends TransferError {}

/** The passphrase or the recovery key does not open the file. */
export class WrongPassphrase extends TransferError {}

/** The file is not an export or a backup of a profile. */
export class NotAProfileFile extends TransferError {}

/** The file is cut short or changed. The message names the broken part. */
export class ArchiveDamaged extends TransferError {}

/** The engine is too old: older than the engine of an import file, or without the live move of show and hide. The message names the versions. */
export class EngineTooOld extends AntidetectError {}

/** A profile with the archived id exists. Pass onClash "replace" or "copy". */
export class ProfileExists extends TransferError {}

/** The job is not a done export, or its file is gone from the export folder (HTTP 404). */
export class ExportFileMissing extends TransferError {}

/** A tab or domain proxy that the core refused (tab-and-domain-proxy spec 2.9). */
export class ProxyRuleError extends AntidetectError {}

/** The check or the lease of the new proxy failed. Nothing changed. */
export class ProxyUnreachable extends ProxyRuleError {}

/** The proxy does not parse. The message never repeats a proxy line. */
export class InvalidProxy extends ProxyRuleError {}

/** A name is not a domain, or it names a port. */
export class InvalidDomain extends ProxyRuleError {}

/** Another rule of the profile holds the domain. */
export class DomainTaken extends ProxyRuleError {}

/** The profile holds 50 rules of that kind. */
export class TooManyRules extends ProxyRuleError {}

/** The engine of the profile cannot route proxy rules. Update the engine. The launch of a profile with rules throws it too. */
export class EngineLacksProxyRules extends ProxyRuleError {}

type ErrorClass = new (code: string, message: string, status: number | null, options?: ErrorOptions) => AntidetectError;

export const ERROR_CLASSES: Readonly<Record<string, ErrorClass>> = {
  not_launched: NotLaunched,
  no_such_ref: NoSuchRef,
  busy: Busy,
  out_of_viewport: OutOfViewport,
  file_chooser_not_opened: FileChooserNotOpened,
  navigation_failed: NavigationFailed,
  timeout: TimeoutError,
  no_such_frame: NoSuchFrame,
  no_such_tab: NoSuchTab,
  sync_active: SyncActive,
  no_history: NoHistory,
  button_held: ButtonHeld,
  button_not_held: ButtonNotHeld,
  key_held: KeyHeld,
  key_not_held: KeyNotHeld,
  text_input_unavailable: TextInputUnavailable,
  touch_unavailable: TouchUnavailable,
  extension_automation_off: ExtensionAutomationOff,
  engine_without_extension_automation: EngineWithoutExtensionAutomation,
  extension_not_loaded: ExtensionNotLoaded,
  extension_not_in_library: ExtensionNotInLibrary,
  no_action: NoAction,
  action_disabled: ActionDisabled,
  no_toolbar_window: NoToolbarWindow,
  popup_failed: PopupFailed,
  no_options_page: NoOptionsPage,
  invalid_extension_path: InvalidExtensionPath,
  no_side_panel: NoSidePanel,
  no_worker: NoWorker,
  worker_start_timeout: WorkerStartTimeout,
  no_offscreen_document: NoOffscreenDocument,
  no_prompt: NoPrompt,
  no_host_permissions: NoHostPermissions,
  invalid_url: InvalidUrl,
  unknown_command: UnknownCommand,
  no_menu: NoMenu,
  unknown_menu_item: UnknownMenuItem,
  item_disabled: ItemDisabled,
  live_load_failed: LiveLoadFailed,
  unload_failed: UnloadFailed,
  invalid_automation_extensions: InvalidAutomationExtensions,
  profile_busy: ProfileBusy,
  profile_ephemeral: ProfileEphemeral,
  live_copy_torn: LiveCopyTorn,
  live_copy_locked: LiveCopyLocked,
  disk_full: DiskFull,
  passphrase_too_short: PassphraseTooShort,
  wrong_passphrase: WrongPassphrase,
  not_a_profile_file: NotAProfileFile,
  archive_damaged: ArchiveDamaged,
  engine_too_old: EngineTooOld,
  profile_exists: ProfileExists,
  export_file_missing: ExportFileMissing,
  proxy_unreachable: ProxyUnreachable,
  invalid_proxy: InvalidProxy,
  invalid_domain: InvalidDomain,
  domain_taken: DomainTaken,
  too_many_rules: TooManyRules,
  engine_lacks_proxy_rules: EngineLacksProxyRules,
};

export function errorFor(code: string, message: string, status: number | null, options?: ErrorOptions): AntidetectError {
  const ErrorType = Object.hasOwn(ERROR_CLASSES, code) ? ERROR_CLASSES[code] : undefined;
  return new (ErrorType ?? AntidetectError)(code, message, status, options);
}
