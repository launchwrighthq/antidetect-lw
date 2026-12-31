// The private automation IPC contract between the core service and one engine
// process (spec section 2.7). The transport is line-delimited JSON over a local
// unix socket or named pipe. The page cannot reach it. engine-ipc.md documents
// the wire format. The fake engine of engine/fake-engine/ implements it.

import type { DeviceConfig } from "./deviceConfig.ts";
import type { SetExtensionPolicyParams } from "./extensionSettings.ts";
import type {
  ArmResponseWaitResult,
  CapturedBody,
  NetworkCaptureParams,
  ReadCapturedRequestsParams,
  ReadCapturedRequestsResult,
  ReadResponseBodyParams,
  ResponseWaitOutcome,
  ResponseWaitOutcomeParams,
  ResponseWaitParams,
  StartNetworkCaptureResult,
} from "./engineCapture.ts";
import type {
  DownloadBodyChunk,
  DownloadWaitParams,
  DownloadWaitResult,
  ReadDownloadBodyParams,
  ReadDownloadsParams,
  ReadDownloadsResult,
  SetDownloadPolicyParams,
  SetDownloadPolicyResult,
  StartDownloadParams,
  StartDownloadResult,
} from "./engineDownloads.ts";
import type {
  CursorParams,
  FrameId,
  ListFramesResult,
  LoadState,
  ReadFrameEventsResult,
  WaitForLoadStateParams,
} from "./engineFrames.ts";
import type {
  DesktopPresence,
  GetWindowBoundsParams,
  GetWindowBoundsResult,
  GoHistoryParams,
  GoHistoryResult,
  KeyModifier,
  ReadInputEventsParams,
  ReadInputEventsResult,
  SetWindowBoundsParams,
  SetWindowBoundsResult,
  StartInputCaptureResult,
} from "./engineInput.ts";
import type {
  SetOneWindowParams,
  SetOneWindowResult,
  ActivateWindowParams,
  ActivateWindowResult,
  ReadProfileBarKeysParams,
  ReadProfileBarKeysResult,
} from "./profileBar.ts";
import type {
  ProxyRuleErrorCode,
  ReadTabProxyRequestsParams,
  ReadTabProxyRequestsResult,
  SetProxyRoutesParams,
  SetTabProxyParams,
  SetTabProxyResult,
} from "./proxyRules.ts";
import type {
  ExtensionBackgroundContext,
  ExtensionSiteAccess,
  ExtensionToolErrorCode,
  TabKind,
} from "./extensionAutomation.ts";

export const IPC_LINE_DELIMITER = "\n";

export type ProxyType = "HTTP" | "HTTPS" | "SOCKS5" | "SSH" | "WIREGUARD";

export interface ProxyConfig {
  type: ProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export type ElementRef = string;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

// A field is absent where the state does not apply. A toggle button gives
// pressed and never checked.
export interface SnapshotState {
  checked?: boolean | "mixed";
  pressed?: boolean | "mixed";
  disabled?: true;
  expanded?: boolean;
  selected?: boolean;
}

export interface A11yNode extends SnapshotState {
  ref: ElementRef;
  role: string;
  name: string;
  value?: string;
  children: A11yNode[];
}

export interface SnapshotElement extends SnapshotState {
  ref: ElementRef;
  role: string;
  name: string;
  box: Box;
  focusable: boolean;
  editable: boolean;
}

export interface Snapshot {
  url: string;
  title: string;
  tree: A11yNode;
  elements: SnapshotElement[];
  // The element that holds keyboard focus. The engine host clicks a ref first
  // when type or press targets another element.
  focusedRef?: ElementRef;
}

export interface ScreenshotResult {
  format: "png";
  width: number;
  height: number;
  dataBase64: string;
}

export type ConsoleLevel = "log" | "info" | "warn" | "error" | "debug";

export interface ConsoleMessage {
  level: ConsoleLevel;
  text: string;
  timestamp: number;
}

export interface NetworkRequest {
  requestId: string;
  method: string;
  url: string;
  resourceType: string;
  startedAt: number;
  status?: number;
  endedAt?: number;
}

// "isolated" runs the script in a reserved isolated world that shares the DOM
// and none of the page globals. "main" runs it in the page world, where a page
// can observe the call.
export type EvaluateWorld = "isolated" | "main";

export interface EvaluateParams {
  script: string;
  world?: EvaluateWorld;
  // The main frame when absent.
  frameId?: FrameId;
}

// clip is in top-level viewport CSS pixels. frameId alone clips to the frame
// box; with clip, the shot is the intersection of both.
export interface ScreenshotParams {
  ref?: ElementRef;
  clip?: Box;
  frameId?: FrameId;
}

export interface EvaluateResult {
  // evaluate runs page script only when the agent asks. The engine marks the
  // call as script, not input, so a session recording separates the two.
  kind: "script";
  world: EvaluateWorld;
  ok: boolean;
  json?: unknown;
  error?: string;
}

// readFingerprint returns the surfaces as presented. The fake engine echoes the
// whole device config for deterministic tests. The real engine omits the noise
// seeds, which drive readback noise and are never themselves presented.
export type Fingerprint = DeviceConfig;

// Input actions carry humanInput. A true value means the engine replayed the
// planned gesture (dispatchGesture) with its human path and timing before this
// call (agent-control spec 2.5). A false value means a direct engine action at
// the element centre with no path and no delay.
export interface PointerAction {
  ref: ElementRef;
  humanInput: boolean;
}

export interface TypeAction {
  ref: ElementRef;
  text: string;
  humanInput: boolean;
}

export interface PressAction {
  ref: ElementRef;
  key: string;
  humanInput: boolean;
}

export interface ScrollAction {
  ref?: ElementRef;
  deltaX: number;
  deltaY: number;
  humanInput: boolean;
}

// A planned human gesture (agent-control spec 2.5). Coordinates are CSS pixels
// of the viewport. offsetMs is the time from the start of the gesture.
export type PointerButton = "left" | "right" | "middle";

export interface Point {
  x: number;
  y: number;
}

export interface MouseSample {
  x: number;
  y: number;
  offsetMs: number;
}

// drag presses the button at the first sample, moves with it held and
// releases it at the last sample. down moves along the path, presses at the
// last sample and keeps the button held across gestures; up moves with the
// button held and releases it at the last sample (agent-input-gaps spec 2.15).
// With touch true, a down is a touch start and an up a touch end.
export type PointerActionKind = "move" | "click" | "doubleClick" | "hover" | "drag" | "down" | "up";

// The engine releases a held button or key after this long with no gesture of
// the window (agent-input-gaps spec amendment A3).
export const HELD_INPUT_RELEASE_MS = 300_000;

// modifiers go down in list order after the path and before the press, and up
// in reverse order after the release, as for a KeyStroke. The mouse events
// between carry the modifier flags. Only a click, a doubleClick or a drag
// with touch false takes them.
export interface PointerGesture {
  kind: PointerActionKind;
  button: PointerButton;
  path: MouseSample[];
  modifiers?: KeyModifier[];
}

// press goes down and up in one stroke. down and up hold the key across
// gestures, and a held modifier adds its flag to every later event of the
// window (agent-input-gaps spec 2.15).
export type KeyStrokeType = "press" | "down" | "up";

// dwellMs is how long the key stays down. flightMs is the gap after the
// previous key release. A key is a key name (Enter, Tab) or one character; a
// character with no key on the profile layout goes in as inserted text. Each
// modifier goes down before the key and up after it, in reverse order. text
// commits as one IME text with no key event; key is then "". A down or up
// stroke takes no modifiers.
export interface KeyStroke {
  key: string;
  dwellMs: number;
  flightMs: number;
  modifiers?: KeyModifier[];
  type?: KeyStrokeType;
  text?: string;
}

export interface KeyGesture {
  strokes: KeyStroke[];
}

export interface ScrollStep {
  deltaX: number;
  deltaY: number;
  offsetMs: number;
}

export interface ScrollGesture {
  steps: ScrollStep[];
}

// One or two fingers, each with two samples or more. Each finger touches down
// at its first sample and lifts at its last (agent-input-gaps spec 2.15).
export interface TouchGesture {
  fingers: MouseSample[][];
}

// touch is true for a mobile device config: a click becomes a tap at the last
// path point and a scroll becomes a touch drag (spec D8).
export type Gesture =
  | { type: "pointer"; touch: boolean; pointer: PointerGesture }
  | { type: "keys"; keys: KeyGesture }
  | { type: "scroll"; touch: boolean; scroll: ScrollGesture }
  | { type: "touch"; touch: TouchGesture };

export interface DispatchGestureParams {
  gesture: Gesture;
}

export interface ArmFileChooserParams {
  paths: string[];
}

export interface UploadedFile {
  name: string;
  size: number;
}

// consumed: the page's chooser took the armed files. refused: the chooser took
// fewer files than armed, code multiple_not_allowed. expired: no chooser opened
// before waitMs, and the slot is clear.
export type FileChooserState = "consumed" | "refused" | "expired";

export interface FileChooserOutcome {
  state: FileChooserState;
  files?: UploadedFile[];
  code?: string;
}

// path runs from a point on the window edge to the drop zone, in viewport CSS
// pixels (spec 2.11).
export interface DropFilesParams {
  ref: ElementRef;
  paths: string[];
  path: MouseSample[];
}

export type CookieSameSite = "Strict" | "Lax" | "None" | "Unspecified";

// The CHIPS partition of a cookie. topLevelSite is a scheme and a site, such
// as https://example.com.
export interface CookiePartitionKey {
  topLevelSite: string;
  hasCrossSiteAncestor: boolean;
}

// expires is seconds since the Unix epoch, or -1 for a session cookie.
export interface Cookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: CookieSameSite;
  // Present only for a partitioned cookie.
  partitionKey?: CookiePartitionKey;
}

// A Cookie from getCookies is a valid CookieInput. Give url or domain. A
// domain with a leading dot sets a domain cookie, without one a host cookie.
export interface CookieInput {
  name: string;
  value: string;
  url?: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: CookieSameSite;
  partitionKey?: CookiePartitionKey;
}

// reason is the Chromium exclusion name, such as EXCLUDE_INVALID_DOMAIN.
export interface SetCookieResult {
  name: string;
  domain: string;
  path: string;
  ok: boolean;
  reason?: string;
}

export interface ClearCookiesParams {
  domain?: string;
  name?: string;
}

export type DialogType = "alert" | "confirm" | "prompt" | "beforeunload";

// show gives the dialog to the stock dialog manager, as with no policy.
export type DialogAction = "accept" | "dismiss" | "show";

export interface DialogPolicy {
  action: DialogAction;
  promptText?: string;
  minDelayMs?: number;
  maxDelayMs?: number;
}

export type DialogOutcome = "accepted" | "dismissed" | "pending";

export const DIALOG_HISTORY_ENTRIES = 200;

export const DIALOG_DELAY_MS = { min: 800, max: 2500, limit: 60000 } as const;

export interface DialogRecord {
  seq: number;
  type: DialogType;
  message: string;
  defaultPrompt?: string;
  frameId?: FrameId;
  url: string;
  action: DialogAction;
  promptText?: string;
  outcome: DialogOutcome;
  // Milliseconds since the Unix epoch.
  openedAt: number;
  closedAt?: number;
}

export interface ReadDialogsResult {
  dialogs: DialogRecord[];
  cursor: number;
  truncated: boolean;
}

export interface NavigateResult {
  url: string;
  // The HTTP status of the main document. Absent for a non-HTTP URL.
  status?: number;
}

export interface LaunchParams {
  deviceConfig: DeviceConfig;
  proxy: ProxyConfig | null;
  userDataDir: string;
  // false turns off the save offer and the fill of passwords, addresses and
  // cards (agent-windows-without-frames D5). Absent means on.
  formFill?: boolean;
}

// cookieImport answers the startup cookie import, on the launch that applied
// the --antidetect-cookie-import file only.
export interface LaunchResult {
  sessionId: string;
  // The extension ids whose data the engine cleared before it loaded any
  // extension (profile-extensions spec 2.10). Set only when the process started
  // with --antidetect-remove-extension-data.
  removedExtensionData?: string[];
  cookieImport?: SetCookieResult[];
}

// The JSON of the file that --antidetect-cookie-import=<path> names. The core
// writes it with mode 0600. The engine reads it, deletes it and applies it
// before the first tab sends a request.
export interface CookieImportHandoff {
  mode: "merge" | "replace";
  cookies: CookieInput[];
}

export interface Ok {
  ok: true;
}

// folders are absolute version folders, as in --load-extension
// (extensions-marketplace spec 2.7).
export interface LoadExtensionsParams {
  folders: string[];
}

export interface LoadedExtension {
  id: string;
  folder: string;
}

export interface FailedExtensionLoad {
  folder: string;
  message: string;
}

// Every folder of the call is in loaded or in failed. A folder that the engine
// holds already, from the launch or an earlier call, is in loaded.
export interface LoadExtensionsResult {
  loaded: LoadedExtension[];
  failed: FailedExtensionLoad[];
}


// A tab id the engine assigns, stable for the life of the tab (agent-control
// spec 2.13). A tab-scoped method with no tab drives the active tab of the last
// active window. A toolbar popup is popup-<n> and a side panel panel-<n>
// (extension-automation spec 2.3).
export type TabId = string;

export interface TabTarget {
  tab?: TabId;
}

export interface TabInfo {
  id: TabId;
  url: string;
  title: string;
  windowId: string;
  // The active tab of its window.
  active: boolean;
  // The tab a call with no tab drives: the active tab of the last active window.
  // Exactly one tab of a profile has it.
  default: boolean;
  // The DevTools target id of the tab's page, only on a launch with
  // --remote-debugging-pipe (automation-port 2.6). The fake engine omits it.
  targetId?: string;
  // Absent from an engine before extension automation, which means "tab".
  kind?: TabKind;
  // The 32-letter extension id of an extension surface. Absent on a tab.
  extensionId?: string;
  // Both absent from an engine before the tab pin spec. A toolbar popup and a
  // side panel carry pinned false and no index: they sit in no tab strip.
  pinned?: boolean;
  // The zero-based place of the tab in its window's tab strip.
  index?: number;
  // The id of the tab's proxy rule (tab-and-domain-proxy spec 2.4). Absent with no rule.
  proxyRule?: string;
  // The label of the tab proxy, such as "HTTP host:port". The core adds it, no engine does.
  proxy?: string;
}

// window true (the default) opens the tab in a new browser window, so its page
// is visible and takes input; false opens it in the background of the last
// active window. foreground (default false) counts only with window false: it
// makes the tab the active tab of that window, so it becomes the default tab.
export interface NewTabParams {
  url?: string;
  window?: boolean;
  foreground?: boolean;
  // The proxy rule of the tab, set before its first request.
  proxyRule?: string;
}

// pinned true pins the tab at the end of the pinned tabs of its window, false
// unpins it to the first place after them (tab pin spec 2.3).
export interface PinTabParams {
  tab: TabId;
  pinned: boolean;
}

// At least one of index and window. index clamps to the zone of the tab's
// pinned state. window is a windowId from listTabs, or "new" for a new window,
// which ignores index (tab pin spec 2.4).
export interface MoveTabParams {
  tab: TabId;
  index?: number;
  window?: string;
}

export const NEW_WINDOW = "new";

export interface ExtensionActionInfo {
  title: string;
  popup: boolean;
}

// shortcut is the active key chord, "" when none is set.
export interface ExtensionCommandInfo {
  name: string;
  description: string;
  shortcut: string;
}

// One extension that the running engine holds (extension-automation spec 2.8).
// optionsPage is true for options_ui or options_page in the manifest.
// siteAccess is null for an extension with no host permissions.
export interface EngineExtensionInfo {
  id: string;
  name: string;
  version: string;
  manifestVersion: number;
  action: ExtensionActionInfo | null;
  sidePanel: boolean;
  worker: boolean;
  optionsPage: boolean;
  commands: ExtensionCommandInfo[];
  siteAccess: ExtensionSiteAccess | null;
}

// window is a windowId from listTabs. Absent: the last active normal window
// that shows a toolbar.
export interface RunExtensionActionParams {
  extension: string;
  window?: string;
}

export type RunExtensionActionResult = { outcome: "popup"; tab: TabId } | { outcome: "clicked" };

// path is relative to the extension root; absent opens the options page.
// window true (the default) opens a new normal window, false a background tab
// of the last active normal window.
export interface OpenExtensionPageParams {
  extension: string;
  path?: string;
  window?: boolean;
}

export interface OpenExtensionSidePanelParams {
  extension: string;
  window?: string;
}

export interface EvaluateExtensionBackgroundParams {
  extension: string;
  script: string;
  context: ExtensionBackgroundContext;
}

// One open chrome.permissions.request prompt. since is an ISO 8601 time.
export interface ExtensionPrompt {
  id: string;
  extensionId: string;
  kind: "permissions";
  permissions: string[];
  origins: string[];
  since: string;
}

// url names the site and is required with access on_site.
export interface SetExtensionSiteAccessParams {
  extension: string;
  access: ExtensionSiteAccess;
  url?: string;
}

export interface RunExtensionCommandParams {
  extension: string;
  command: string;
}

// x and y are CSS pixels of the top-level viewport, as for a click_at.
export interface ExtensionMenuPoint {
  x: number;
  y: number;
  frameId?: FrameId;
}

export type ExtensionMenuItemType = "normal" | "checkbox" | "radio" | "separator";

// id is the chrome.contextMenus item id. parentId is null for a top item.
export interface ExtensionMenuItem {
  extensionId: string;
  id: string;
  parentId: string | null;
  title: string;
  type: ExtensionMenuItemType;
  checked: boolean;
  enabled: boolean;
}

export interface RunExtensionMenuItemParams extends ExtensionMenuPoint {
  extension: string;
  item: string;
}

export interface UnloadExtensionsParams {
  ids: string[];
}

export interface FailedExtensionUnload {
  id: string;
  reason: string;
}

// Every id of the call is in unloaded or in failed.
export interface UnloadExtensionsResult {
  unloaded: string[];
  failed: FailedExtensionUnload[];
}

// Every method with its params and result. The server and every client read one
// map, so they cannot disagree on a method shape.
export interface EngineRequestMap {
  launch: { params: LaunchParams; result: LaunchResult };
  navigate: { params: { url: string } & TabTarget; result: NavigateResult };
  snapshot: { params: TabTarget; result: Snapshot };
  screenshot: { params: ScreenshotParams & TabTarget; result: ScreenshotResult };
  click: { params: PointerAction & TabTarget; result: Ok };
  hover: { params: PointerAction & TabTarget; result: Ok };
  type: { params: TypeAction & TabTarget; result: Ok };
  press: { params: PressAction & TabTarget; result: Ok };
  scroll: { params: ScrollAction & TabTarget; result: Ok };
  readConsole: { params: TabTarget; result: { messages: ConsoleMessage[] } };
  readNetwork: { params: TabTarget; result: { requests: NetworkRequest[] } };
  evaluate: { params: EvaluateParams & TabTarget; result: EvaluateResult };
  readFingerprint: { params: Record<string, never>; result: Fingerprint };
  close: { params: Record<string, never>; result: Ok };
  dispatchGesture: { params: DispatchGestureParams & TabTarget; result: Ok };
  armFileChooser: { params: ArmFileChooserParams & TabTarget; result: Ok };
  fileChooserOutcome: { params: { waitMs: number } & TabTarget; result: FileChooserOutcome };
  dropFiles: { params: DropFilesParams & TabTarget; result: Ok };
  getCookies: { params: { urls?: string[] }; result: { cookies: Cookie[] } };
  listTabs: { params: Record<string, never>; result: { tabs: TabInfo[] } };
  newTab: { params: NewTabParams; result: { tab: TabInfo } };
  closeTab: { params: { tab: TabId }; result: Ok };
  pinTab: { params: PinTabParams; result: { tab: TabInfo } };
  moveTab: { params: MoveTabParams; result: { tab: TabInfo } };
  startNetworkCapture: {
    params: NetworkCaptureParams & TabTarget;
    result: StartNetworkCaptureResult;
  };
  stopNetworkCapture: { params: TabTarget; result: Ok };
  readCapturedRequests: {
    params: ReadCapturedRequestsParams & TabTarget;
    result: ReadCapturedRequestsResult;
  };
  readResponseBody: { params: ReadResponseBodyParams & TabTarget; result: CapturedBody };
  armResponseWait: { params: ResponseWaitParams & TabTarget; result: ArmResponseWaitResult };
  responseWaitOutcome: {
    params: ResponseWaitOutcomeParams & TabTarget;
    result: ResponseWaitOutcome;
  };
  setDownloadPolicy: { params: SetDownloadPolicyParams & TabTarget; result: SetDownloadPolicyResult };
  clearDownloadPolicy: { params: TabTarget; result: Ok };
  startDownload: { params: StartDownloadParams & TabTarget; result: StartDownloadResult };
  readDownloads: { params: ReadDownloadsParams & TabTarget; result: ReadDownloadsResult };
  readDownloadBody: { params: ReadDownloadBodyParams & TabTarget; result: DownloadBodyChunk };
  waitForDownload: { params: DownloadWaitParams & TabTarget; result: DownloadWaitResult };
  cancelDownload: { params: { downloadId: string } & TabTarget; result: Ok };
  listFrames: { params: TabTarget; result: ListFramesResult };
  readFrameEvents: { params: CursorParams & TabTarget; result: ReadFrameEventsResult };
  readLoadState: { params: TabTarget; result: LoadState };
  waitForLoadState: { params: WaitForLoadStateParams & TabTarget; result: LoadState };
  setCookies: { params: { cookies: CookieInput[] }; result: { results: SetCookieResult[] } };
  clearCookies: { params: ClearCookiesParams; result: { removed: number } };
  setDialogPolicy: { params: DialogPolicy & TabTarget; result: Ok };
  readDialogs: { params: CursorParams & TabTarget; result: ReadDialogsResult };
  startInputCapture: { params: Record<string, never>; result: StartInputCaptureResult };
  readInputEvents: { params: ReadInputEventsParams; result: ReadInputEventsResult };
  stopInputCapture: { params: Record<string, never>; result: Ok };
  goHistory: { params: GoHistoryParams; result: GoHistoryResult };
  getWindowBounds: { params: GetWindowBoundsParams; result: GetWindowBoundsResult };
  setWindowBounds: { params: SetWindowBoundsParams; result: SetWindowBoundsResult };
  setDesktopPresence: { params: DesktopPresence; result: DesktopPresence };
  activateWindow: { params: ActivateWindowParams; result: ActivateWindowResult };
  setOneWindow: { params: SetOneWindowParams; result: SetOneWindowResult };
  setProfileBarKeys: { params: { enabled: boolean }; result: { enabled: boolean } };
  readProfileBarKeys: { params: ReadProfileBarKeysParams; result: ReadProfileBarKeysResult };
  loadExtensions: { params: LoadExtensionsParams; result: LoadExtensionsResult };
  setExtensionAutomation: { params: { enabled: boolean }; result: { enabled: boolean } };
  listExtensions: { params: Record<string, never>; result: { extensions: EngineExtensionInfo[] } };
  runExtensionAction: { params: RunExtensionActionParams; result: RunExtensionActionResult };
  openExtensionPage: { params: OpenExtensionPageParams; result: { tab: TabId } };
  openExtensionSidePanel: { params: OpenExtensionSidePanelParams; result: { tab: TabId } };
  evaluateExtensionBackground: { params: EvaluateExtensionBackgroundParams; result: EvaluateResult };
  readExtensionPrompts: { params: Record<string, never>; result: { prompts: ExtensionPrompt[] } };
  answerExtensionPrompt: { params: { id: string; accept: boolean }; result: { accepted: boolean } };
  setExtensionSiteAccess: { params: SetExtensionSiteAccessParams; result: { access: ExtensionSiteAccess } };
  runExtensionCommand: { params: RunExtensionCommandParams & TabTarget; result: { ran: true } };
  listExtensionMenuItems: { params: ExtensionMenuPoint & TabTarget; result: { items: ExtensionMenuItem[] } };
  runExtensionMenuItem: { params: RunExtensionMenuItemParams & TabTarget; result: { ran: true } };
  unloadExtensions: { params: UnloadExtensionsParams; result: UnloadExtensionsResult };
  setExtensionPolicy: { params: SetExtensionPolicyParams; result: Ok };
  setProxyRoutes: { params: SetProxyRoutesParams; result: Ok };
  setTabProxy: { params: SetTabProxyParams; result: SetTabProxyResult };
  readTabProxyRequests: { params: ReadTabProxyRequestsParams; result: ReadTabProxyRequestsResult };
}

export type EngineMethod = keyof EngineRequestMap;

export type EngineParams<M extends EngineMethod> = EngineRequestMap[M]["params"];
export type EngineResult<M extends EngineMethod> = EngineRequestMap[M]["result"];

export interface EngineRequest<M extends EngineMethod = EngineMethod> {
  id: number;
  method: M;
  params: EngineParams<M>;
}

// The stable error codes of agent-control spec 2.8 and browser-client spec 2.2
// to 2.7. invalid_paths, not_a_file, no_such_profile and invalid_profile come
// from the core, out_of_viewport from the engine host (python-client spec
// 2.4), the rest from an engine. timeout also comes from the core and the
// engine host for the waits they run (browser-client spec D11). The codes of
// extension-automation spec 2.13 come from the engine and the core.
export type EngineErrorCode =
  | "not_launched"
  | "busy"
  | "config_mismatch"
  | "no_such_ref"
  | "navigation_failed"
  | "gesture_in_progress"
  | "text_input_unavailable"
  | "hover_not_supported_on_touch"
  | "multiple_not_allowed"
  | "file_chooser_not_opened"
  | "drop_rejected"
  | "out_of_viewport"
  | "invalid_paths"
  | "not_a_file"
  | "no_such_profile"
  | "invalid_profile"
  | "no_such_tab"
  | "no_tab"
  | "tab_hidden"
  | "no_frame"
  | "last_tab"
  | "capture_not_started"
  | "no_such_request"
  | "no_such_wait"
  | "body_evicted"
  | "no_such_frame"
  | "no_history"
  | "button_held"
  | "button_not_held"
  | "key_held"
  | "key_not_held"
  | "touch_unavailable"
  | "not_normal_window"
  | "no_such_window"
  | "timeout"
  | "download_too_large"
  | "path_refused"
  | "save_failed"
  | "download_dangerous"
  | "no_such_download"
  | ProxyRuleErrorCode
  | ExtensionToolErrorCode;

// An engine build older than a method answers this code for it. It is not an
// EngineErrorCode, because no tool route passes it to an agent.
export const UNKNOWN_METHOD_CODE = "unknown_method";

export interface EngineError {
  code: string;
  message: string;
}

export type EngineResponse<M extends EngineMethod = EngineMethod> =
  | { id: number; ok: true; result: EngineResult<M> }
  | { id: number; ok: false; error: EngineError };

// A handler per method. An implementation (the fake engine, or the real engine
// adapter) provides this object, and the server wires it to the socket.
export type EngineHandlers = {
  [M in EngineMethod]: (params: EngineParams<M>) => Promise<EngineResult<M>> | EngineResult<M>;
};

export const ENGINE_METHODS: readonly EngineMethod[] = [
  "launch",
  "navigate",
  "snapshot",
  "screenshot",
  "click",
  "hover",
  "type",
  "press",
  "scroll",
  "readConsole",
  "readNetwork",
  "evaluate",
  "readFingerprint",
  "close",
  "dispatchGesture",
  "armFileChooser",
  "fileChooserOutcome",
  "dropFiles",
  "getCookies",
  "listTabs",
  "newTab",
  "closeTab",
  "pinTab",
  "moveTab",
  "startNetworkCapture",
  "stopNetworkCapture",
  "readCapturedRequests",
  "readResponseBody",
  "armResponseWait",
  "responseWaitOutcome",
  "setDownloadPolicy",
  "clearDownloadPolicy",
  "startDownload",
  "readDownloads",
  "readDownloadBody",
  "waitForDownload",
  "cancelDownload",
  "listFrames",
  "readFrameEvents",
  "readLoadState",
  "waitForLoadState",
  "setCookies",
  "clearCookies",
  "setDialogPolicy",
  "readDialogs",
  "startInputCapture",
  "readInputEvents",
  "stopInputCapture",
  "goHistory",
  "getWindowBounds",
  "setWindowBounds",
  "setDesktopPresence",
  "activateWindow",
  "setOneWindow",
  "setProfileBarKeys",
  "readProfileBarKeys",
  "loadExtensions",
  "setExtensionAutomation",
  "listExtensions",
  "runExtensionAction",
  "openExtensionPage",
  "openExtensionSidePanel",
  "evaluateExtensionBackground",
  "readExtensionPrompts",
  "answerExtensionPrompt",
  "setExtensionSiteAccess",
  "runExtensionCommand",
  "listExtensionMenuItems",
  "runExtensionMenuItem",
  "unloadExtensions",
  "setExtensionPolicy",
  "setProxyRoutes",
  "setTabProxy",
  "readTabProxyRequests",
];
