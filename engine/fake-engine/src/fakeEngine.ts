// The reference engine. It implements the engineIpc contract with an in-memory
// page model and deterministic answers. It is the test double for the whole
// system: a package tests its own logic against this engine, with no real
// Chromium. Every value readFingerprint returns comes straight from the device
// config passed to launch. pageFixtures.ts lists the pages a URL gives.

import {
  UNKNOWN_METHOD_CODE,
  validateDeviceConfig,
  type ActivateWindowParams,
  type ActivateWindowResult,
  type ArmFileChooserParams,
  type ArmResponseWaitResult,
  type Box,
  type CapturedBody,
  type ClearCookiesParams,
  type ConsoleMessage,
  type Cookie,
  type CookieImportHandoff,
  type CookieInput,
  type CursorParams,
  type DesktopPresence,
  type DeviceConfig,
  type DialogPolicy,
  type DispatchGestureParams,
  type DownloadBodyChunk,
  type DownloadWaitParams,
  type DownloadWaitResult,
  type DropFilesParams,
  type ElementRef,
  type EngineHandlers,
  type EvaluateParams,
  type EvaluateResult,
  type FileChooserOutcome,
  type Fingerprint,
  type Gesture,
  type GetWindowBoundsParams,
  type GetWindowBoundsResult,
  type GoHistoryParams,
  type GoHistoryResult,
  type KeyModifier,
  type KeyStroke,
  type LaunchParams,
  type LaunchResult,
  type ListFramesResult,
  type LoadExtensionsParams,
  type LoadExtensionsResult,
  type LoadedExtension,
  type LoadState,
  type MoveTabParams,
  type NavigateResult,
  type NetworkCaptureParams,
  type NetworkRequest,
  type NewTabParams,
  type Ok,
  type PinTabParams,
  type PointerAction,
  type PointerGesture,
  type PressAction,
  type ReadCapturedRequestsParams,
  type ReadCapturedRequestsResult,
  type ReadDialogsResult,
  type ReadDownloadBodyParams,
  type ReadDownloadsParams,
  type ReadDownloadsResult,
  type ReadFrameEventsResult,
  type ReadInputEventsParams,
  type ReadInputEventsResult,
  type ReadProfileBarKeysParams,
  type ReadProfileBarKeysResult,
  type ReadResponseBodyParams,
  type ReadTabProxyRequestsParams,
  type ReadTabProxyRequestsResult,
  type ResponseWaitOutcome,
  type ResponseWaitOutcomeParams,
  type ResponseWaitParams,
  type ScreenshotParams,
  type ScreenshotResult,
  type ScrollAction,
  type SetCookieResult,
  type SetDownloadPolicyParams,
  type SetDownloadPolicyResult,
  type SetProxyRoutesParams,
  type SetTabProxyParams,
  type SetTabProxyResult,
  type SetWindowBoundsParams,
  type SetWindowBoundsResult,
  type SetOneWindowParams,
  type SetOneWindowResult,
  type Snapshot,
  type StartDownloadParams,
  type StartDownloadResult,
  type StartInputCaptureResult,
  type StartNetworkCaptureResult,
  type TabId,
  type TabInfo,
  type TabTarget,
  type TouchGesture,
  type TypeAction,
  type UploadedFile,
  type WaitForLoadStateParams,
  type WindowBounds,
  type WindowShowState,
} from "@antidetect/contracts";
import {
  ExtensionAutomation,
  FAKE_EXTENSION_PERMISSION_REQUEST_METHOD,
  FAKE_OPEN_EXTENSION_WINDOW_METHOD,
  type PermissionRequest,
} from "./extensionAutomation.ts";
import { FAKE_EXTENSION_POLICY_METHOD, ExtensionPolicyState } from "./extensionPolicy.ts";
import { FAKE_LOADED_EXTENSIONS_METHOD, LoadedExtensions } from "./loadedExtensions.ts";
import { PersistentCookieJar } from "./cookieFile.ts";
import { DesktopPresenceState, FAKE_DESKTOP_PRESENCE_METHOD, type DesktopPresenceRecord } from "./desktopPresence.ts";
import type { DocumentRoute } from "./documentRoutes.ts";
import { EngineRpcError } from "./errors.ts";
import { isDownloadFileUrl } from "./fixtureRequests.ts";
import { readUploadedFiles } from "./fileChooser.ts";
import { listFrames } from "./frameList.ts";
import { HeldInputSet, type HeldSnapshot } from "./heldInput.ts";
import { InputCapture, type PersonInput } from "./inputRing.ts";
import { FAKE_ONE_WINDOW_METHOD, OneWindowState, type OneWindowRecord } from "./oneWindow.ts";
import {
  FAKE_BAR_INPUT_METHOD,
  FAKE_EXITING_METHOD,
  FAKE_SHOW_MAIN_METHOD,
  FAKE_TAB_CLOSE_METHOD,
  FAKE_WINDOW_CLOSE_METHOD,
  ProfileBarKeys,
} from "./profileBarKeys.ts";
import { evaluateOnPage } from "./pageDom.ts";
import { focusedEditable, insertText, landClick, landDrag, pressKey, scrollMain, type Hit, type InputEffect } from "./pageInput.ts";
import { findDocument, hitTest, locateElement, snapshotPage, type ChildFrame, type DocumentModel, type PageElement } from "./pageModel.ts";
import {
  FAKE_PROXY_ROUTE_OF_METHOD,
  FAKE_PROXY_ROUTES_METHOD,
  ProxyRoutes,
  REROUTED_ERROR,
  type ProxyRoutesRecord,
  type TakenRoute,
} from "./proxyRoutes.ts";
import type { RestoredTab } from "./restoredTabs.ts";
import { FAKE_TAB_FETCH_METHOD, fetchOnRoute, type TabFetchResult } from "./routedFetch.ts";
import { screenshotRegion } from "./screenshotRegion.ts";
import { FAKE_SERVER_HOOKS, type FakeServerHooks } from "./server.ts";
import { FAKE_TAB_PROXY_MENU_METHOD, TabProxyRequests } from "./tabProxyRequests.ts";
import { TabSet, type FakeTab } from "./tabs.ts";
import { requireBounds, requireShowState, WindowBoundsSet } from "./windowBounds.ts";

// A recorded input event. humanInput says whether the engine host shaped it
// with a human path and timing. Tests read the log to confirm a click or a
// keystroke carried the flag the caller sent. A gesture event carries the whole
// planned gesture, ref names the element under its last pointer sample, and
// fromRef the element under the first sample of a drag. tab names the tab that
// took the event. held lists what the window held when the gesture started.
export interface InputEvent {
  seq: number;
  tab: TabId;
  type: "click" | "hover" | "type" | "press" | "scroll" | "gesture" | "drop";
  ref?: ElementRef;
  fromRef?: ElementRef;
  humanInput: boolean;
  text?: string;
  key?: string;
  deltaX?: number;
  deltaY?: number;
  gesture?: Gesture;
  files?: UploadedFile[];
  held?: HeldSnapshot;
}

type EventFields = Omit<InputEvent, "seq" | "tab">;

export interface FakeEngineOptions {
  // Milliseconds since the Unix epoch, for capture, frame event and dialog times.
  now?: () => number;
  // Draws the dialog delay; a value in [0, 1).
  random?: () => number;
  // How long a dispatchGesture or dropFiles call plays. With it, the call
  // answers after that time and holds the input lane of its tab's window
  // meanwhile. Without it, a gesture plays at once, so no two overlap.
  gestureMs?: number;
  // The folders of --load-extension. The fake engine runs no extension and
  // only keeps the list.
  loadExtensions?: string[];
  // The ids of --antidetect-remove-extension-data. Present, launch echoes
  // them in removedExtensionData (profile-extensions spec 2.10).
  removeExtensionData?: string[];
  // --fake-engine-no-load-extensions: loadExtensions answers unknown_method,
  // as an engine build before the method (extensions-marketplace spec 2.7).
  withoutLoadExtensions?: boolean;
  // --fake-engine-fail-extension-load: every folder of a loadExtensions call
  // is in failed.
  failExtensionLoads?: boolean;
  // --fake-engine-fail-extension-unload: every id of an unloadExtensions call
  // is in failed.
  failExtensionUnloads?: boolean;
  // --fake-engine-no-extension-automation: the methods of extension-automation
  // spec answer unknown_method.
  withoutExtensionAutomation?: boolean;
  // The file of --antidetect-extension-policy (extension-settings spec 2.2).
  extensionPolicyPath?: string;
  // --fake-engine-no-extension-policy: setExtensionPolicy answers unknown_method.
  withoutExtensionPolicy?: boolean;
  // The file of --antidetect-proxy-routes (tab-and-domain-proxy spec 2.4). A
  // file that does not parse stops the start.
  proxyRoutesPath?: string;
  // --fake-engine-no-proxy-routes: the engine ignores the routes switch and
  // the proxy rule of a tab, and the three proxy methods answer unknown_method.
  withoutProxyRoutes?: boolean;
  // The tabs of --fake-engine-restore-tabs, open after each launch.
  restoreTabs?: RestoredTab[];
  // --antidetect-off-desktop: the process starts off the desktop (agent-display spec 2.3).
  offDesktop?: boolean;
  // --fake-engine-no-desktop-presence: setDesktopPresence answers
  // unknown_method and offDesktop has no effect.
  withoutDesktopPresence?: boolean;
  // --fake-engine-no-one-window: setOneWindow answers unknown_method.
  withoutOneWindow?: boolean;
  // What a person Exit does to the process after the exiting event. main.ts ends
  // the process with code 0. Absent, the engine stays, so a test in the process lives.
  exitProcess?: () => void;
  // The startup cookie import (cookie-import spec 2.5). The first launch
  // applies it after the jar reset and before any tab loads.
  cookieImport?: CookieImportHandoff;
}

// A 1x1 transparent PNG. The fake screenshot returns a stable image.
const BLANK_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const OK: Ok = { ok: true };

// The time between the exiting event and the end of the process of fakeExiting.
export const EXIT_DELAY_MS = 200;

const HISTORY_ACTIONS = new Set(["back", "forward", "reload"]);

function requireMs(value: unknown, name: string): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new EngineRpcError("invalid_argument", `${name} must be a number of ms at 0 or above, got ${String(value)}`);
  }
}

const POINTER_MODIFIERS: ReadonlySet<string> = new Set(["Control", "Alt", "Meta", "Shift"]);
const MODIFIER_KINDS: ReadonlySet<string> = new Set(["click", "doubleClick", "drag"]);

// Modifiers ride only on a mouse click, double click or drag, each name once,
// as the engine checks them (engine-ipc.md dispatchGesture).
function checkPointerModifiers(pointer: PointerGesture, touch: boolean): void {
  const modifiers = pointer.modifiers;
  if (modifiers === undefined || modifiers.length === 0) return;
  const known = modifiers.every((name) => POINTER_MODIFIERS.has(name)) && new Set(modifiers).size === modifiers.length;
  if (!known || touch || !MODIFIER_KINDS.has(pointer.kind)) {
    throw new EngineRpcError("invalid_params", `modifiers ${JSON.stringify(modifiers)} need a mouse click, doubleClick or drag, each name once`);
  }
}

const STROKE_TYPES: ReadonlySet<string> = new Set(["press", "down", "up"]);

// A stroke names a key or a text, never both. A text or a down or up stroke
// takes no modifiers, as the engine parses strokes.
function checkStroke(stroke: KeyStroke): void {
  const type = stroke.type ?? "press";
  const named = stroke.text === undefined ? stroke.key !== "" : stroke.key === "" && stroke.text !== "";
  const modified = stroke.modifiers !== undefined && stroke.modifiers.length > 0;
  if (!STROKE_TYPES.has(type) || !named || (modified && (type !== "press" || stroke.text !== undefined))) {
    throw new EngineRpcError("invalid_params", `stroke ${JSON.stringify(stroke)} needs a key or a text, and modifiers only on a key press`);
  }
}

function isSample(value: unknown): boolean {
  const sample = value as { x?: unknown; y?: unknown; offsetMs?: unknown } | null;
  return typeof sample === "object" && sample !== null && [sample.x, sample.y, sample.offsetMs].every((n) => typeof n === "number" && Number.isFinite(n));
}

// One or two fingers, each with two samples or more (agent-input-gaps spec 2.15).
function checkFingers(touch: TouchGesture): void {
  const fingers: unknown = touch?.fingers;
  const valid =
    Array.isArray(fingers) &&
    fingers.length >= 1 &&
    fingers.length <= 2 &&
    fingers.every((finger) => Array.isArray(finger) && finger.length >= 2 && finger.every(isSample));
  if (!valid) throw new EngineRpcError("invalid_argument", "a touch gesture takes one or two fingers, each with two samples or more");
}

// The gesture's own modifiers, then each held modifier key not among them.
function withHeld(own: readonly KeyModifier[] | undefined, held: readonly KeyModifier[]): KeyModifier[] {
  return [...new Set([...(own ?? []), ...held])];
}

function requireRule(value: unknown, name: string): string {
  if (typeof value !== "string" || value === "") {
    throw new EngineRpcError("invalid_argument", `${name} must be a rule id, got ${JSON.stringify(value)}`);
  }
  return value;
}

export class FakeEngine {
  private device: DeviceConfig | null = null;
  private launched = false;
  private sessionCount = 0;
  private formFill = true;
  private clock = 0;
  private readonly now: () => number;
  private readonly gestureMs: number | undefined;
  private readonly events: InputEvent[] = [];
  private readonly scripts: string[] = [];
  private readonly cookieJar = new PersistentCookieJar();
  private readonly tabs: TabSet;
  readonly loadExtensions: readonly string[];
  private readonly removeExtensionData: readonly string[] | undefined;
  private readonly extensions: LoadedExtensions;
  private readonly withoutLoadExtensions: boolean;
  readonly extensionAutomation: ExtensionAutomation;
  readonly extensionPolicy: ExtensionPolicyState;
  private pendingCookieImport: CookieImportHandoff | undefined;
  private readonly input = new InputCapture();
  private readonly windows = new WindowBoundsSet();
  private readonly presence: DesktopPresenceState;
  private readonly oneWindow: OneWindowState;
  private readonly exitProcess: () => void;
  private readonly held: HeldInputSet;
  private readonly barKeys: ProfileBarKeys;
  private readonly proxyRoutes: ProxyRoutes;
  private readonly tabProxyRequests: TabProxyRequests;
  private readonly restoreTabs: readonly RestoredTab[];
  // The window of the last activateWindow call, null before the first one.
  private activeWindow: string | null = null;
  // The token of the last activateWindow call that had one (one-window spec A7).
  private activationToken: string | null = null;
  // The server connection that started the input capture. Its disconnect
  // stops the capture (window-synchronizer spec 2.3).
  private inputOwner: number | undefined;

  constructor(options: FakeEngineOptions = {}) {
    this.now = options.now ?? Date.now;
    this.gestureMs = options.gestureMs;
    this.held = new HeldInputSet(this.now);
    this.barKeys = new ProfileBarKeys(this.now);
    this.loadExtensions = options.loadExtensions ?? [];
    this.removeExtensionData = options.removeExtensionData;
    this.extensions = new LoadedExtensions(this.loadExtensions, {
      failLoads: options.failExtensionLoads ?? false,
      failUnloads: options.failExtensionUnloads ?? false,
    });
    this.withoutLoadExtensions = options.withoutLoadExtensions ?? false;
    this.extensionPolicy = new ExtensionPolicyState(options.extensionPolicyPath ?? null, !(options.withoutExtensionPolicy ?? false));
    this.presence = new DesktopPresenceState(options.offDesktop ?? false, !(options.withoutDesktopPresence ?? false));
    this.oneWindow = new OneWindowState(!(options.withoutOneWindow ?? false));
    this.exitProcess = options.exitProcess ?? (() => {});
    this.pendingCookieImport = options.cookieImport;
    this.proxyRoutes = new ProxyRoutes(options.proxyRoutesPath ?? null, !(options.withoutProxyRoutes ?? false));
    this.tabProxyRequests = new TabProxyRequests(this.now);
    this.restoreTabs = options.restoreTabs ?? [];
    const deps = { cookieJar: this.cookieJar, now: this.now, device: () => this.requireDevice(), proxyRoutes: this.proxyRoutes };
    this.tabs = new TabSet(options.random === undefined ? deps : { ...deps, random: options.random });
    this.extensionAutomation = new ExtensionAutomation({
      tabs: this.tabs,
      extensions: this.extensions,
      now: this.now,
      available: !(options.withoutExtensionAutomation ?? false),
      requireLaunched: () => this.requireLaunched(),
      tab: (id) => this.tab(id),
      load: (tab, url) => {
        this.load(tab, url);
      },
    });
  }

  launch(params: LaunchParams): LaunchResult {
    const result = validateDeviceConfig(params.deviceConfig);
    if (!result.valid) {
      throw new EngineRpcError("invalid_config", result.errors.join("; "));
    }
    this.resetSession();
    this.extensions.loadLaunchSet();
    this.cookieJar.open(params.userDataDir, Math.floor(this.now() / 1000));
    const cookieImport = this.applyCookieImport();
    this.device = structuredClone(params.deviceConfig);
    this.formFill = params.formFill ?? true;
    this.launched = true;
    this.restoreSession(this.tabs.reset());
    this.sessionCount += 1;
    const sessionId = `fake-session-${this.sessionCount}`;
    return {
      sessionId,
      ...(this.removeExtensionData === undefined ? {} : { removedExtensionData: [...this.removeExtensionData] }),
      ...(cookieImport === undefined ? {} : { cookieImport }),
    };
  }

  // The formFill field of the last launch message; an absent field reads on.
  launchedFormFill(): boolean {
    return this.formFill;
  }

  navigate(params: { url: string } & TabTarget): NavigateResult {
    const route = this.load(this.tab(params.tab), params.url);
    if (route.netError !== undefined) {
      throw new EngineRpcError("navigation_failed", `navigation to ${params.url} failed: ${route.netError}`);
    }
    return route.status === undefined ? { url: route.url } : { url: route.url, status: route.status };
  }

  // As the toolbar button: the history entry loads and the call answers after
  // its commit. No entry to go to fails with no_history.
  goHistory(params: GoHistoryParams): GoHistoryResult {
    const tab = this.tab(params.tab);
    if (!HISTORY_ACTIONS.has(params.action)) {
      throw new EngineRpcError("invalid_argument", `action must be back, forward or reload, got ${String(params.action)}`);
    }
    const url = tab.history.step(params.action);
    const route = this.loadEntry(tab, url);
    if (route.netError !== undefined) {
      throw new EngineRpcError("navigation_failed", `${params.action} to ${url} failed: ${route.netError}`);
    }
    return { url: tab.page.url };
  }

  snapshot(params: TabTarget = {}): Snapshot {
    return snapshotPage(this.tab(params.tab).page);
  }

  // A read does not activate a tab, and a hidden tab gives no picture.
  screenshot(params: ScreenshotParams & TabTarget): ScreenshotResult {
    const tab = this.tab(params.tab);
    if (!this.tabs.isActive(tab)) {
      throw new EngineRpcError("tab_hidden", `${tab.id} is not the active tab of its window`);
    }
    const { page } = tab;
    const device = this.requireDevice();
    if (params.ref === undefined && params.clip === undefined && params.frameId === undefined) {
      return { format: "png", width: device.screen.width, height: device.screen.height, dataBase64: BLANK_PNG_BASE64 };
    }
    const region: Box = screenshotRegion(page, params);
    return { format: "png", width: Math.round(region.width), height: Math.round(region.height), dataBase64: BLANK_PNG_BASE64 };
  }

  click(params: PointerAction & TabTarget): Ok {
    const tab = this.inputTab(params.tab);
    const hit = this.recordPointer(tab, "click", params);
    this.runEffects(tab, landClick(tab.page, hit));
    return OK;
  }

  hover(params: PointerAction & TabTarget): Ok {
    const tab = this.inputTab(params.tab);
    this.refuseOnTouch("hover");
    this.requireElement(tab, params.ref);
    this.record(tab, { type: "hover", ref: params.ref, humanInput: params.humanInput });
    return OK;
  }

  type(params: TypeAction & TabTarget): Ok {
    const tab = this.inputTab(params.tab);
    const { element, doc } = this.requireElement(tab, params.ref);
    this.focusIfEditable(tab, element.editable, element.ref, doc);
    if (element.editable) element.value += params.text;
    this.record(tab, { type: "type", ref: params.ref, humanInput: params.humanInput, text: params.text });
    return OK;
  }

  press(params: PressAction & TabTarget): Ok {
    const tab = this.inputTab(params.tab);
    const { element, doc } = this.requireElement(tab, params.ref);
    this.focusIfEditable(tab, element.editable, element.ref, doc);
    this.record(tab, { type: "press", ref: params.ref, humanInput: params.humanInput, key: params.key });
    if (element.editable) this.runEffects(tab, pressKey(tab.page, params.key));
    return OK;
  }

  // A human scroll already moved the page through dispatchGesture, so the call
  // only records it, as the engine does.
  scroll(params: ScrollAction & TabTarget): Ok {
    const tab = this.inputTab(params.tab);
    if (params.ref !== undefined) this.requireElement(tab, params.ref);
    if (!params.humanInput) scrollMain(tab.page, params.deltaY);
    this.record(tab, {
      type: "scroll",
      ref: params.ref,
      humanInput: params.humanInput,
      deltaX: params.deltaX,
      deltaY: params.deltaY,
    });
    return OK;
  }

  readConsole(params: TabTarget = {}): { messages: ConsoleMessage[] } {
    return { messages: [...this.tab(params.tab).consoleLog] };
  }

  readNetwork(params: TabTarget = {}): { requests: NetworkRequest[] } {
    return { requests: this.tab(params.tab).traffic.networkLog };
  }

  evaluate(params: EvaluateParams & TabTarget): Promise<EvaluateResult> {
    const tab = this.tab(params.tab);
    const { page } = tab;
    const doc = params.frameId === undefined ? page : this.requireDocument(tab, params.frameId);
    this.scripts.push(params.script);
    const world = params.world ?? "isolated";
    const globals = world === "main" ? this.extensionAutomation.pageGlobals(tab) : {};
    return evaluateOnPage(page, doc, params.script, world, { open: (url?: string) => this.openFromPage(tab, doc, url), ...globals });
  }

  readFingerprint(): Fingerprint {
    return structuredClone(this.requireDevice());
  }

  close(): Ok {
    this.resetSession();
    this.launched = false;
    this.device = null;
    return OK;
  }

  // With gestureMs the gesture holds its window's input lane while it plays
  // (spec 2.13); without it, it plays at once.
  dispatchGesture(params: DispatchGestureParams & TabTarget): Ok | Promise<Ok> {
    const tab = this.inputTab(params.tab);
    const play = (): Ok => this.playGesture(tab, params.gesture);
    return this.gestureMs === undefined ? play() : this.tabs.playInLane(tab, this.gestureMs, play);
  }

  armFileChooser(params: ArmFileChooserParams & TabTarget): Ok {
    this.tab(params.tab).fileSlot.arm(params.paths);
    return OK;
  }

  fileChooserOutcome(params: { waitMs: number } & TabTarget): FileChooserOutcome {
    return this.tab(params.tab).fileSlot.outcome();
  }

  dropFiles(params: DropFilesParams & TabTarget): Ok | Promise<Ok> {
    const tab = this.inputTab(params.tab);
    const play = (): Ok => this.playDrop(tab, params);
    return this.gestureMs === undefined ? play() : this.tabs.playInLane(tab, this.gestureMs, play);
  }

  getCookies(params: { urls?: string[] }): { cookies: Cookie[] } {
    this.requireLaunched();
    return { cookies: this.cookieJar.list(params.urls) };
  }

  listTabs(): { tabs: TabInfo[] } {
    this.requireLaunched();
    return { tabs: this.tabs.list() };
  }

  newTab(params: NewTabParams): { tab: TabInfo } {
    this.requireLaunched();
    if (params.foreground !== undefined && typeof params.foreground !== "boolean") {
      throw new EngineRpcError("invalid_params", "foreground is a boolean");
    }
    const proxyRule = params.proxyRule === undefined ? null : requireRule(params.proxyRule, "proxyRule");
    const tab = this.tabs.open(params.window ?? true, undefined, params.foreground ?? false);
    if (this.proxyRoutes.available) tab.proxyRule = proxyRule;
    if (params.url !== undefined) this.load(tab, params.url);
    return { tab: this.tabInfo(tab.id) };
  }

  closeTab(params: { tab: TabId }): Ok {
    this.requireLaunched();
    this.tabs.close(params.tab);
    this.held.releaseTab(params.tab);
    return OK;
  }

  pinTab(params: PinTabParams): { tab: TabInfo } {
    this.requireLaunched();
    if (typeof params.pinned !== "boolean") throw new EngineRpcError("invalid_argument", "pinned must be a boolean");
    return { tab: this.tabInfo(this.tabs.setPinned(params.tab, params.pinned).id) };
  }

  // A tab that holds a button or a key cannot leave its window (tab pin spec D9).
  moveTab(params: MoveTabParams): { tab: TabInfo } {
    this.requireLaunched();
    const { index, window } = params;
    if (index === undefined && window === undefined) throw new EngineRpcError("invalid_argument", "moveTab needs index or window");
    if (index !== undefined && !(Number.isInteger(index) && index >= 0)) {
      throw new EngineRpcError("invalid_argument", `index must be an integer of 0 or more, got ${String(index)}`);
    }
    if (window !== undefined && typeof window !== "string") throw new EngineRpcError("invalid_argument", "window must be a string");
    const tab = this.tabs.move(params.tab, params, (leaving) => this.held.refuseMove(leaving.id));
    return { tab: this.tabInfo(tab.id) };
  }

  setProxyRoutes(params: SetProxyRoutesParams): Ok {
    this.proxyRoutes.requireMethod("setProxyRoutes");
    this.requireLaunched();
    this.proxyRoutes.set(params);
    this.tabs.abortRerouted();
    return OK;
  }

  // A rule that the table does not list is taken: the requests of the tab then
  // fail. A tab that already has the rule stays as it is, with no reload.
  setTabProxy(params: SetTabProxyParams): SetTabProxyResult {
    this.proxyRoutes.requireMethod("setTabProxy");
    this.requireLaunched();
    const rule = params.rule === null ? null : requireRule(params.rule, "rule");
    const reload: unknown = params.reload ?? true;
    if (typeof reload !== "boolean") throw new EngineRpcError("invalid_argument", "reload must be a boolean");
    const tab = this.tabs.normalTab(params.tab);
    if (tab.proxyRule !== rule) {
      tab.proxyRule = rule;
      tab.traffic.abortAll(REROUTED_ERROR);
      if (reload) this.loadEntry(tab, tab.page.url);
    }
    return { tab: this.tabInfo(tab.id) };
  }

  readTabProxyRequests(params: ReadTabProxyRequestsParams = {}): Promise<ReadTabProxyRequestsResult> {
    this.proxyRoutes.requireMethod("readTabProxyRequests");
    this.requireLaunched();
    return this.tabProxyRequests.read(params);
  }

  // Test-only: a person clicks "Proxy for this tab" in the tab menu.
  clickTabProxyMenu(tab: TabId, activationToken?: string): void {
    this.proxyRoutes.requireMethod(FAKE_TAB_PROXY_MENU_METHOD);
    this.requireLaunched();
    this.tabProxyRequests.click(this.tabs.normalTab(tab).id, activationToken);
  }

  // Test-only: the tables, the rule of each tab and the route of each request.
  proxyRoutesRecord(): ProxyRoutesRecord {
    return this.proxyRoutes.record(this.tabs.proxyRules());
  }

  // Test-only: the route that a request of the tab to the URL takes. It sends nothing.
  proxyRouteOf(tab: TabId, url: string): TakenRoute {
    return this.proxyRoutes.take(url, this.tab(tab).proxyRule);
  }

  // Test-only: a real GET of an http URL through the relay port of its route.
  fetchInTab(tab: TabId, url: string): Promise<TabFetchResult> {
    if (!url.startsWith("http://")) throw new EngineRpcError("invalid_argument", `${url} is not an http URL`);
    const route = this.proxyRouteOf(tab, url);
    this.proxyRoutes.log({ tab, url, resourceType: "fetch", ...route });
    return fetchOnRoute(url, route);
  }

  private tabInfo(id: TabId): TabInfo {
    const info = this.tabs.list().find((candidate) => candidate.id === id);
    if (!info) throw new Error(`the tab list lost ${id}`);
    return info;
  }

  // The loaded set belongs to the process, as --load-extension does, so a
  // second launch keeps it.
  loadExtensionFolders(params: LoadExtensionsParams): LoadExtensionsResult {
    if (this.withoutLoadExtensions) throw new EngineRpcError(UNKNOWN_METHOD_CODE, "unknown method loadExtensions");
    this.requireLaunched();
    if (!Array.isArray(params?.folders) || !params.folders.every((folder) => typeof folder === "string" && folder !== "")) {
      throw new EngineRpcError("invalid_params", "folders must be a list of folder paths");
    }
    return this.extensions.load(params.folders);
  }

  // Test-only: each extension of a launch folder with a manifest and of a
  // loadExtensions answer.
  loadedExtensions(): LoadedExtension[] {
    return this.extensions.list();
  }

  // Test-only: an extension opens a window, as chrome.windows.create with type
  // popup does. While extension automation is off, listTabs leaves it out and
  // its id fails with extension_automation_off.
  openExtensionWindow(url: string): TabId {
    this.requireLaunched();
    const tab = this.tabs.openExtensionWindow(url);
    this.load(tab, url);
    return tab.id;
  }

  // As a person who clicks the tab strip: the tab becomes the active tab of
  // its window, and a gesture that plays on the tab it hid fails with
  // tab_hidden.
  switchTab(id: TabId): void {
    this.tabs.activate(this.tab(id));
  }

  startNetworkCapture(params: NetworkCaptureParams & TabTarget): StartNetworkCaptureResult {
    const { tab, ...capture } = params;
    return this.tab(tab).capture.start(capture, this.now());
  }

  stopNetworkCapture(params: TabTarget = {}): Ok {
    this.tab(params.tab).capture.stop();
    return OK;
  }

  readCapturedRequests(params: ReadCapturedRequestsParams & TabTarget): ReadCapturedRequestsResult {
    return this.tab(params.tab).capture.read(params);
  }

  readResponseBody(params: ReadResponseBodyParams & TabTarget): CapturedBody {
    return this.tab(params.tab).capture.body(params);
  }

  armResponseWait(params: ResponseWaitParams & TabTarget): ArmResponseWaitResult {
    const { tab: id, ...wait } = params;
    const tab = this.tab(id);
    return tab.waits.arm(wait, tab.traffic.lastOrder);
  }

  responseWaitOutcome(params: ResponseWaitOutcomeParams & TabTarget): Promise<ResponseWaitOutcome> {
    const tab = this.tab(params.tab);
    requireMs(params.waitMs, "waitMs");
    return tab.waits.outcome(params);
  }

  setDownloadPolicy(params: SetDownloadPolicyParams & TabTarget): SetDownloadPolicyResult {
    const { tab, ...policy } = params;
    return this.tab(tab).downloads.setPolicy(policy);
  }

  clearDownloadPolicy(params: TabTarget = {}): Ok {
    this.tab(params.tab).downloads.clearPolicy();
    return OK;
  }

  // The explicit download of a URL with no page link. With no policy armed it
  // holds the bytes in memory.
  startDownload(params: StartDownloadParams & TabTarget): StartDownloadResult {
    const { tab: id, url, ...policy } = params;
    const tab = this.tab(id);
    return this.startTabDownload(tab, this.downloadUrl(url), policy, "memory");
  }

  readDownloads(params: ReadDownloadsParams & TabTarget): ReadDownloadsResult {
    return this.tab(params.tab).downloads.read(params);
  }

  readDownloadBody(params: ReadDownloadBodyParams & TabTarget): DownloadBodyChunk {
    return this.tab(params.tab).downloads.body(params);
  }

  waitForDownload(params: DownloadWaitParams & TabTarget): Promise<DownloadWaitResult> {
    const { tab: id, ...wait } = params;
    const tab = this.tab(id);
    requireMs(params.waitMs, "waitMs");
    return tab.downloads.waitFor(wait);
  }

  cancelDownload(params: { downloadId: string } & TabTarget): Ok {
    this.tab(params.tab).downloads.cancel(params.downloadId);
    return OK;
  }

  listFrames(params: TabTarget = {}): ListFramesResult {
    const tab = this.tab(params.tab);
    return listFrames(tab.page, tab.tracker.state().phase);
  }

  readFrameEvents(params: CursorParams & TabTarget): ReadFrameEventsResult {
    return this.tab(params.tab).tracker.readEvents(params);
  }

  readLoadState(params: TabTarget = {}): LoadState {
    return this.tab(params.tab).tracker.state();
  }

  waitForLoadState(params: WaitForLoadStateParams & TabTarget): Promise<LoadState> {
    const tab = this.tab(params.tab);
    requireMs(params.timeoutMs, "timeoutMs");
    return tab.tracker.wait(params);
  }

  setCookies(params: { cookies: CookieInput[] }): { results: SetCookieResult[] } {
    this.requireLaunched();
    const nowSeconds = Math.floor(this.now() / 1000);
    return { results: params.cookies.map((cookie) => this.cookieJar.set(cookie, nowSeconds)) };
  }

  clearCookies(params: ClearCookiesParams): { removed: number } {
    this.requireLaunched();
    return { removed: this.cookieJar.remove(params) };
  }

  setDialogPolicy(params: DialogPolicy & TabTarget): Ok {
    const { tab, ...policy } = params;
    this.tab(tab).dialogs.setPolicy(policy);
    return OK;
  }

  readDialogs(params: CursorParams & TabTarget): ReadDialogsResult {
    return this.tab(params.tab).dialogs.read(params);
  }

  // The capture is profile-wide. A restart clears the ring. owner is the
  // server connection that asked; an in-process caller has none.
  startInputCapture(owner?: number): StartInputCaptureResult {
    this.requireLaunched();
    this.inputOwner = owner;
    return this.input.start(this.now());
  }

  readInputEvents(params: ReadInputEventsParams = {}): Promise<ReadInputEventsResult> {
    this.requireLaunched();
    return this.input.read(params);
  }

  stopInputCapture(): Ok {
    this.requireLaunched();
    this.input.stop();
    this.inputOwner = undefined;
    return OK;
  }

  // The test-only fakePersonInput request: what a person did in the window. A
  // reserved key of the profile bar needs no input capture. The input ring
  // takes the rest, or the call fails before any event lands.
  appendPersonInput(events: PersonInput[]): { cursor: number } {
    this.requireLaunched();
    if (!Array.isArray(events)) throw new EngineRpcError("invalid_argument", "events must be a list of input events");
    const rest = events.filter((event) => !this.barKeys.reserves(event));
    if (rest.length > 0 || events.length === 0) this.input.append(rest);
    for (const event of events) this.barKeys.observe(event);
    return { cursor: this.input.cursor };
  }

  // A disconnect of the connection that started the capture stops it. Any
  // disconnect releases the held buttons and keys.
  connectionClosed(connection: number): void {
    this.held.releaseAll();
    if (this.inputOwner !== connection) return;
    this.inputOwner = undefined;
    if (this.input.capturing) this.input.stop();
  }

  getWindowBounds(params: GetWindowBoundsParams = {}): GetWindowBoundsResult {
    return this.windows.get(this.windowOf(params.window));
  }

  setWindowBounds(params: SetWindowBoundsParams): SetWindowBoundsResult {
    return this.windows.set(this.windowOf(params.window), params.bounds, params.state);
  }

  setDesktopPresence(params: DesktopPresence): DesktopPresence {
    this.presence.requireAvailable();
    this.requireLaunched();
    return this.presence.set(params?.onDesktop);
  }

  // The test-only fakeDesktopPresence request: the state and each call.
  desktopPresence(): DesktopPresenceRecord {
    return this.presence.record();
  }

  // The fake has no compositor to refuse the request.
  activateWindow(params: ActivateWindowParams = {}): ActivateWindowResult {
    const token: unknown = params.token;
    if (token !== undefined && typeof token !== "string") {
      throw new EngineRpcError("invalid_argument", `token must be a string, got ${String(token)}`);
    }
    this.activeWindow = this.windowOf(params.window);
    if (token !== undefined) this.activationToken = token;
    return { activated: true };
  }

  setOneWindow(params: SetOneWindowParams): SetOneWindowResult {
    this.oneWindow.requireAvailable();
    this.requireLaunched();
    return this.oneWindow.set(params, this.presence.record().onDesktop);
  }

  // The test-only fakeOneWindow request: the state and each call.
  oneWindowRecord(): OneWindowRecord {
    return this.oneWindow.record();
  }

  // Test-only: the person presses the close button of the window, by default the window of the
  // default tab. The only normal window stays and reports windowClose with lastWindow. Any other
  // window closes and reports nothing. olderEngine keeps any normal window and reports
  // windowClose without lastWindow, as an engine before the last-window rule does.
  fakeWindowClose(params: { window?: string; olderEngine?: boolean } = {}): Ok {
    const windowId = this.windowOf(params?.window);
    if (params?.olderEngine === true && this.tabs.isNormalWindow(windowId)) {
      this.barKeys.report({ action: "windowClose" });
      return OK;
    }
    if (this.tabs.isNormalWindow(windowId) && this.tabs.normalWindowCount() === 1) {
      this.barKeys.report({ action: "windowClose", lastWindow: true });
      return OK;
    }
    for (const tab of this.tabs.closeWindow(windowId)) this.held.releaseTab(tab);
    return OK;
  }

  // Test-only: the person closes a tab of a normal window by its cross. The last tab of the only
  // normal window leaves a new tab page and reports windowClose. The last tab of any other window
  // closes that window.
  fakeTabClose(params: { tab: TabId }): Ok {
    this.requireLaunched();
    if (typeof params?.tab !== "string") throw new EngineRpcError("invalid_argument", "tab must be a tab id");
    const tab = this.tabs.normalTab(params.tab);
    const keepsWindow = this.tabs.stripSize(tab.windowId) === 1 && this.tabs.normalWindowCount() === 1;
    if (keepsWindow) this.tabs.open(false, undefined, true);
    this.tabs.closeByPerson(tab.id);
    this.held.releaseTab(tab.id);
    if (keepsWindow) this.barKeys.report({ action: "windowClose", lastWindow: true });
    return OK;
  }

  // Test-only: a mouse press in the bar view, or the bar page asked for the home screen.
  fakeBarEvent(action: "barInput" | "showMain", activationToken: unknown): Ok {
    this.requireLaunched();
    if (activationToken !== undefined && typeof activationToken !== "string") {
      throw new EngineRpcError("invalid_argument", `activationToken must be a string, got ${JSON.stringify(activationToken)}`);
    }
    this.barKeys.report(activationToken === undefined ? { action } : { action, activationToken });
    return OK;
  }

  // Test-only: the person chose Exit of the browser menu. The event goes to the ring, then the
  // process ends after EXIT_DELAY_MS, so a pending readProfileBarKeys gets the event first.
  fakeExiting(params: { restoredBounds: WindowBounds; state: WindowShowState }): Ok {
    this.requireLaunched();
    const restoredBounds = requireBounds(params?.restoredBounds, "restoredBounds");
    const state = requireShowState(params?.state);
    this.barKeys.report({ action: "exiting", restoredBounds, state });
    setTimeout(this.exitProcess, EXIT_DELAY_MS);
    return OK;
  }

  setProfileBarKeys(params: { enabled: boolean }): { enabled: boolean } {
    this.requireLaunched();
    return this.barKeys.set(params.enabled);
  }

  readProfileBarKeys(params: ReadProfileBarKeysParams = {}): Promise<ReadProfileBarKeysResult> {
    this.requireLaunched();
    return this.barKeys.read(params);
  }

  get activeWindowId(): string | null {
    return this.activeWindow;
  }

  get lastActivationToken(): string | null {
    return this.activationToken;
  }

  // Test accessors. A package test reads these to confirm engine behavior.
  get inputEvents(): readonly InputEvent[] {
    return this.events;
  }

  get evaluatedScripts(): readonly string[] {
    return this.scripts;
  }

  // A main-frame navigation of the tab. The console notes it; a net error
  // shows in the route and the tab's load state.
  private load(tab: FakeTab, url: string): DocumentRoute {
    const { page, route } = tab.loader.navigateMain(tab.page, url);
    tab.page = page;
    tab.history.push(page.url);
    this.held.releaseTab(tab.id);
    tab.consoleLog.push({ level: "info", text: `navigated to ${url}`, timestamp: this.tick() });
    return route;
  }

  // Loads a history entry again and adds no entry.
  private loadEntry(tab: FakeTab, url: string): DocumentRoute {
    const { page, route } = tab.loader.navigateMain(tab.page, url);
    tab.page = page;
    this.held.releaseTab(tab.id);
    return route;
  }

  // The first restored tab takes the place of the blank launch tab. Each tab
  // has its rule before its first request (tab-and-domain-proxy spec D9).
  private restoreSession(launchTab: FakeTab): void {
    for (const [index, { url, proxyRule }] of this.restoreTabs.entries()) {
      const tab = index === 0 ? launchTab : this.tabs.open(false);
      if (this.proxyRoutes.available) tab.proxyRule = proxyRule ?? null;
      this.load(tab, url);
    }
  }

  // window.open of page script. The fake returns no window object.
  private openFromPage(opener: FakeTab, doc: DocumentModel, url = "about:blank"): null {
    this.load(this.tabs.openPopup(opener), new URL(url, doc.url).toString());
    return null;
  }

  // Input to a tab that is not the active tab of its window activates it
  // first, as a person who clicks the tab strip (spec D17).
  private record(tab: FakeTab, event: EventFields): void {
    this.tabs.activate(tab);
    this.events.push({ seq: this.nextSeq(), tab: tab.id, ...event });
  }

  private applyCookieImport(): SetCookieResult[] | undefined {
    const handoff = this.pendingCookieImport;
    if (handoff === undefined) return undefined;
    this.pendingCookieImport = undefined;
    // remove, not clear: clear closes the profile's cookie file.
    if (handoff.mode === "replace") this.cookieJar.remove({});
    const nowSeconds = Math.floor(this.now() / 1000);
    return handoff.cookies.map((cookie) => this.cookieJar.set(cookie, nowSeconds));
  }

  private resetSession(): void {
    this.tabs.clear();
    this.extensionAutomation.reset();
    this.cookieJar.clear();
    this.input.reset();
    this.windows.clear();
    this.held.releaseAll();
    this.barKeys.reset();
    this.tabProxyRequests.reset();
    this.proxyRoutes.clearLog();
    this.activeWindow = null;
    this.activationToken = null;
    this.inputOwner = undefined;
  }

  // The named window, or the window of the default tab.
  private windowOf(windowId: string | undefined): string {
    this.requireLaunched();
    const id = windowId ?? this.tabs.defaultWindowId();
    if (!this.tabs.hasWindow(id)) throw new EngineRpcError("invalid_argument", `no open window ${id}`);
    return id;
  }

  private playGesture(tab: FakeTab, gesture: Gesture): Ok {
    this.held.beginGesture(tab.windowId);
    const event: EventFields = { type: "gesture", humanInput: true, gesture: structuredClone(gesture) };
    const held = this.held.snapshot(tab.windowId);
    if (held) event.held = held;
    switch (gesture.type) {
      case "pointer":
        checkPointerModifiers(gesture.pointer, gesture.touch);
        return this.playPointer(tab, gesture.pointer, event);
      case "keys":
        return this.playKeys(tab, gesture.keys.strokes, event);
      case "touch":
        return this.playTouch(tab, gesture.touch, event);
      case "scroll":
        this.record(tab, event);
        scrollMain(tab.page, gesture.scroll.steps.reduce((sum, step) => sum + step.deltaY, 0));
        return OK;
    }
  }

  // Every stroke is checked before the first one plays. A held modifier key
  // rides on every later press of the window.
  private playKeys(tab: FakeTab, strokes: readonly KeyStroke[], event: EventFields): Ok {
    for (const stroke of strokes) checkStroke(stroke);
    this.held.checkStrokes(tab.windowId, strokes);
    if (strokes.some((stroke) => stroke.text !== undefined)) this.requireEditable(tab);
    this.record(tab, event);
    for (const stroke of strokes) {
      if (stroke.text !== undefined) {
        insertText(this.requireEditable(tab), stroke.text);
        continue;
      }
      if (stroke.type === "up") {
        this.held.releaseKey(tab.windowId, stroke.key);
        continue;
      }
      const modifiers = withHeld(stroke.modifiers, this.held.modifiers(tab.windowId));
      if (stroke.type === "down") this.held.pressKey(tab.windowId, tab.id, stroke.key);
      this.runEffects(tab, pressKey(tab.page, stroke.key, modifiers));
    }
    return OK;
  }

  private requireEditable(tab: FakeTab): PageElement {
    const editable = focusedEditable(tab.page);
    if (!editable) throw new EngineRpcError("text_input_unavailable", `no editable element holds focus in ${tab.id}`);
    return editable;
  }

  private playTouch(tab: FakeTab, touch: TouchGesture, event: EventFields): Ok {
    checkFingers(touch);
    if (!this.requireDevice().navigator.userAgentData.mobile) {
      throw new EngineRpcError("touch_unavailable", "a desktop profile has no touch screen");
    }
    const last = touch.fingers[0]?.at(-1);
    const hit = last === undefined ? undefined : hitTest(tab.page, last);
    if (hit) event.ref = hit.element.ref;
    this.record(tab, event);
    return OK;
  }

  private playDrop(tab: FakeTab, params: DropFilesParams): Ok {
    this.refuseOnTouch("file drag");
    const { element } = this.requireElement(tab, params.ref);
    const files = readUploadedFiles(params.paths);
    if (!element.dropZone?.accepts) {
      throw new EngineRpcError("drop_rejected", `${params.ref} did not accept the drop`);
    }
    element.dropZone.files = files;
    this.record(tab, { type: "drop", ref: params.ref, humanInput: true, files });
    return OK;
  }

  private playPointer(tab: FakeTab, pointer: PointerGesture, event: EventFields): Ok {
    const { page } = tab;
    if (pointer.kind === "hover") this.refuseOnTouch("hover gesture");
    const first = pointer.path[0];
    const last = pointer.path.at(-1);
    const start = pointer.kind === "drag" && first !== undefined && last !== undefined ? landDrag(page, first, last) : undefined;
    const hit = last === undefined ? undefined : hitTest(page, last);
    if (hit) event.ref = hit.element.ref;
    if (start) event.fromRef = start.element.ref;
    if (pointer.kind === "down") this.held.pressButton(tab.windowId, tab.id, pointer.button);
    if (pointer.kind === "up") this.held.releaseButton(tab.windowId, pointer.button);
    this.record(tab, event);
    const clicks = pointer.kind === "click" ? 1 : pointer.kind === "doubleClick" ? 2 : 0;
    const modifiers = withHeld(pointer.modifiers, this.held.modifiers(tab.windowId));
    for (let index = 0; index < clicks; index += 1) this.runEffects(tab, landClick(page, hit, modifiers));
    return OK;
  }

  // Only the tab's own armed slot answers its chooser, and only its own
  // traffic and dialog log see what its page starts.
  private runEffects(tab: FakeTab, effects: InputEffect[]): void {
    for (const effect of effects) {
      if (effect.kind === "chooser") tab.fileSlot.answer(effect.chooser);
      else if (effect.kind === "request") tab.traffic.send(effect.spec, tab.loader.contextFor(effect.doc, effect.spec.source));
      else if (effect.kind === "dialog") this.openDialog(tab, effect);
      else if (effect.kind === "popup") this.load(this.tabs.openPopup(tab, effect.foreground), effect.url);
      else this.followLink(tab, effect.url, effect.doc);
    }
  }

  private openDialog(tab: FakeTab, effect: Extract<InputEffect, { kind: "dialog" }>): void {
    const opening = { type: effect.type, message: effect.message, frameId: effect.doc.frameId, url: effect.doc.url };
    tab.dialogs.open(effect.defaultPrompt === undefined ? opening : { ...opening, defaultPrompt: effect.defaultPrompt });
  }

  // The route and the bytes of a download, then the tab store applies the
  // policy. A download keeps the tab's proxy route and cookies.
  private startTabDownload(tab: FakeTab, url: string, policy: Partial<SetDownloadPolicyParams>, fallback: "memory" | "default"): StartDownloadResult {
    const content = tab.loader.downloadFor(url);
    const route = this.proxyRoutes.take(url, tab.proxyRule);
    return tab.downloads.start(content, policy, route.rule, fallback);
  }

  // startDownload takes an absolute http or https URL.
  private downloadUrl(rawUrl: string): string {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new EngineRpcError("invalid_argument", `${rawUrl} is not an absolute URL`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new EngineRpcError("invalid_argument", `${rawUrl} is not an http or https URL`);
    }
    return parsed.toString();
  }

  // A link navigates its own frame. A link to a download file starts a download
  // with the tab's policy instead. A failed main-frame navigation shows in the
  // load state and the frame events; the click itself succeeds.
  private followLink(tab: FakeTab, url: string, doc: DocumentModel): void {
    if (isDownloadFileUrl(url)) {
      this.startTabDownload(tab, url, {}, "default");
      return;
    }
    const { page } = tab;
    if (doc === page) {
      tab.page = tab.loader.navigateMain(page, url, page.url).page;
      tab.history.push(tab.page.url);
      this.held.releaseTab(tab.id);
      return;
    }
    tab.loader.navigateChild(page, doc as ChildFrame, url);
  }

  // A mobile profile has no hover and no file drag, as on the real engine (spec 2.5, D8).
  private refuseOnTouch(what: string): void {
    if (this.requireDevice().navigator.userAgentData.mobile) {
      throw new EngineRpcError("hover_not_supported_on_touch", `a mobile profile has no ${what}`);
    }
  }

  private recordPointer(tab: FakeTab, type: "click" | "hover", params: PointerAction): Hit {
    const hit = this.requireElement(tab, params.ref);
    this.record(tab, { type, ref: params.ref, humanInput: params.humanInput });
    return hit;
  }

  private focusIfEditable(tab: FakeTab, editable: boolean, ref: string, doc: DocumentModel): void {
    if (!editable) return;
    doc.focusedRef = ref;
    tab.page.activeFrameId = doc.frameId;
  }

  private requireElement(tab: FakeTab, ref: ElementRef): Hit {
    const located = locateElement(tab.page, ref);
    if (!located) throw new EngineRpcError("no_such_ref", `no element ${ref} in ${tab.id}`);
    return located;
  }

  private requireDocument(tab: FakeTab, frameId: string): DocumentModel {
    const doc = findDocument(tab.page, frameId);
    if (!doc) throw new EngineRpcError("no_such_frame", `no frame ${frameId} in ${tab.id}`);
    return doc;
  }

  // The named tab, or the default tab. An unknown id fails with no_such_tab.
  private tab(id: TabId | undefined): FakeTab {
    this.requireLaunched();
    return this.tabs.resolve(id);
  }

  // The tab of an input call, while its window's input lane is free.
  private inputTab(id: TabId | undefined): FakeTab {
    const tab = this.tab(id);
    this.tabs.requireLane(tab);
    return tab;
  }

  private requireDevice(): DeviceConfig {
    this.requireLaunched();
    if (!this.device) throw new EngineRpcError("not_launched", "launch first");
    return this.device;
  }

  private requireLaunched(): void {
    if (!this.launched) throw new EngineRpcError("not_launched", "launch first");
  }

  private nextSeq(): number {
    this.clock += 1;
    return this.clock;
  }

  private tick(): number {
    this.clock += 1;
    return this.clock;
  }
}

// Bind a FakeEngine to the EngineHandlers shape the server dispatches to. The
// server passes the connection id as a second argument. The hooks carry the
// test-only fakePersonInput request and the disconnect of the capture owner.
export function makeHandlers(engine: FakeEngine): EngineHandlers & { [FAKE_SERVER_HOOKS]: FakeServerHooks } {
  const automation = engine.extensionAutomation;
  const hooks: FakeServerHooks = {
    extraMethods: {
      fakePersonInput: (params) => engine.appendPersonInput((params as { events: PersonInput[] }).events),
      [FAKE_LOADED_EXTENSIONS_METHOD]: () => ({ extensions: engine.loadedExtensions() }),
      [FAKE_EXTENSION_POLICY_METHOD]: () => engine.extensionPolicy.record(),
      [FAKE_PROXY_ROUTES_METHOD]: () => engine.proxyRoutesRecord(),
      [FAKE_PROXY_ROUTE_OF_METHOD]: (params) => {
        const { tab, url } = params as { tab: TabId; url: string };
        return engine.proxyRouteOf(tab, url);
      },
      [FAKE_TAB_FETCH_METHOD]: (params) => {
        const { tab, url } = params as { tab: TabId; url: string };
        return engine.fetchInTab(tab, url);
      },
      [FAKE_TAB_PROXY_MENU_METHOD]: (params) => {
        const { tab, activationToken } = params as { tab: TabId; activationToken?: string };
        engine.clickTabProxyMenu(tab, activationToken);
        return OK;
      },
      [FAKE_DESKTOP_PRESENCE_METHOD]: () => engine.desktopPresence(),
      [FAKE_ONE_WINDOW_METHOD]: () => engine.oneWindowRecord(),
      [FAKE_WINDOW_CLOSE_METHOD]: (params) => engine.fakeWindowClose(params as { window?: string; olderEngine?: boolean } | undefined),
      [FAKE_TAB_CLOSE_METHOD]: (params) => engine.fakeTabClose(params as { tab: TabId }),
      [FAKE_BAR_INPUT_METHOD]: (params) => engine.fakeBarEvent("barInput", (params as { activationToken?: unknown } | undefined)?.activationToken),
      [FAKE_SHOW_MAIN_METHOD]: (params) => engine.fakeBarEvent("showMain", (params as { activationToken?: unknown } | undefined)?.activationToken),
      [FAKE_EXITING_METHOD]: (params) => engine.fakeExiting(params as { restoredBounds: WindowBounds; state: WindowShowState }),
      [FAKE_EXTENSION_PERMISSION_REQUEST_METHOD]: (params) => {
        const { extension, ...request } = params as { extension: string } & PermissionRequest;
        return engine.extensionAutomation.requestPermissions(extension, request);
      },
      [FAKE_OPEN_EXTENSION_WINDOW_METHOD]: (params) => ({ tab: engine.openExtensionWindow((params as { url: string }).url) }),
    },
    connectionClosed: (connection) => engine.connectionClosed(connection),
  };
  return {
    [FAKE_SERVER_HOOKS]: hooks,
    launch: (params) => engine.launch(params),
    navigate: (params) => engine.navigate(params),
    snapshot: (params) => engine.snapshot(params),
    screenshot: (params) => engine.screenshot(params),
    click: (params) => engine.click(params),
    hover: (params) => engine.hover(params),
    type: (params) => engine.type(params),
    press: (params) => engine.press(params),
    scroll: (params) => engine.scroll(params),
    readConsole: (params) => engine.readConsole(params),
    readNetwork: (params) => engine.readNetwork(params),
    evaluate: (params) => engine.evaluate(params),
    readFingerprint: () => engine.readFingerprint(),
    close: () => engine.close(),
    dispatchGesture: (params) => engine.dispatchGesture(params),
    armFileChooser: (params) => engine.armFileChooser(params),
    fileChooserOutcome: (params) => engine.fileChooserOutcome(params),
    dropFiles: (params) => engine.dropFiles(params),
    getCookies: (params) => engine.getCookies(params),
    listTabs: () => engine.listTabs(),
    newTab: (params) => engine.newTab(params),
    closeTab: (params) => engine.closeTab(params),
    pinTab: (params) => engine.pinTab(params),
    moveTab: (params) => engine.moveTab(params),
    startNetworkCapture: (params) => engine.startNetworkCapture(params),
    stopNetworkCapture: (params) => engine.stopNetworkCapture(params),
    readCapturedRequests: (params) => engine.readCapturedRequests(params),
    readResponseBody: (params) => engine.readResponseBody(params),
    armResponseWait: (params) => engine.armResponseWait(params),
    responseWaitOutcome: (params) => engine.responseWaitOutcome(params),
    setDownloadPolicy: (params) => engine.setDownloadPolicy(params),
    clearDownloadPolicy: (params) => engine.clearDownloadPolicy(params),
    startDownload: (params) => engine.startDownload(params),
    readDownloads: (params) => engine.readDownloads(params),
    readDownloadBody: (params) => engine.readDownloadBody(params),
    waitForDownload: (params) => engine.waitForDownload(params),
    cancelDownload: (params) => engine.cancelDownload(params),
    listFrames: (params) => engine.listFrames(params),
    readFrameEvents: (params) => engine.readFrameEvents(params),
    readLoadState: (params) => engine.readLoadState(params),
    waitForLoadState: (params) => engine.waitForLoadState(params),
    setCookies: (params) => engine.setCookies(params),
    clearCookies: (params) => engine.clearCookies(params),
    setDialogPolicy: (params) => engine.setDialogPolicy(params),
    readDialogs: (params) => engine.readDialogs(params),
    startInputCapture: (_params, connection?: number) => engine.startInputCapture(connection),
    readInputEvents: (params) => engine.readInputEvents(params),
    stopInputCapture: () => engine.stopInputCapture(),
    goHistory: (params) => engine.goHistory(params),
    getWindowBounds: (params) => engine.getWindowBounds(params),
    setWindowBounds: (params) => engine.setWindowBounds(params),
    setDesktopPresence: (params) => engine.setDesktopPresence(params),
    activateWindow: (params) => engine.activateWindow(params),
    setOneWindow: (params) => engine.setOneWindow(params),
    setProfileBarKeys: (params) => engine.setProfileBarKeys(params),
    readProfileBarKeys: (params) => engine.readProfileBarKeys(params),
    loadExtensions: (params) => engine.loadExtensionFolders(params),
    setExtensionAutomation: (params) => automation.setEnabled(params),
    listExtensions: () => automation.list(),
    runExtensionAction: (params) => automation.runAction(params),
    openExtensionPage: (params) => automation.openPage(params),
    openExtensionSidePanel: (params) => automation.openSidePanel(params),
    evaluateExtensionBackground: (params) => automation.evaluateBackground(params),
    readExtensionPrompts: () => automation.readPrompts(),
    answerExtensionPrompt: (params) => automation.answerPrompt(params),
    setExtensionSiteAccess: (params) => automation.setSiteAccess(params),
    runExtensionCommand: (params) => automation.runCommand(params),
    listExtensionMenuItems: (params) => automation.listMenuItems(params),
    runExtensionMenuItem: (params) => automation.runMenuItem(params),
    unloadExtensions: (params) => automation.unload(params),
    setExtensionPolicy: (params) => engine.extensionPolicy.set(params),
    setProxyRoutes: (params) => engine.setProxyRoutes(params),
    setTabProxy: (params) => engine.setTabProxy(params),
    readTabProxyRequests: (params) => engine.readTabProxyRequests(params),
  };
}
