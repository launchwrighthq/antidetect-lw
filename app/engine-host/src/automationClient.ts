// The automation client (spec section 2.7). Each method maps to a human-like
// action on a launched profile. A pointer or key action shapes the input through
// the injector, then sends the IPC call with humanInput true, so the engine
// records a human-shaped event. A direct action (humanInput false) skips the
// injector. evaluate is the one method that runs page script. The read, wait,
// capture, cookie and dialog methods take no input, so direct() sends them on
// unchanged.

import type {
  Box,
  ConsoleMessage,
  Cookie,
  ElementRef,
  EngineParams,
  EngineResult,
  EvaluateParams,
  EvaluateResult,
  EvaluateWorld,
  EngineExtensionInfo,
  EvaluateExtensionBackgroundParams,
  ExtensionMenuItem,
  ExtensionMenuPoint,
  ExtensionPrompt,
  ExtensionSiteAccess,
  FileChooserOutcome,
  Fingerprint,
  KeyModifier,
  MoveTabParams,
  NavigateResult,
  NetworkRequest,
  Ok,
  OpenExtensionPageParams,
  OpenExtensionSidePanelParams,
  PointerButton,
  ReadTabProxyRequestsParams,
  ReadTabProxyRequestsResult,
  RunExtensionActionParams,
  RunExtensionActionResult,
  RunExtensionCommandParams,
  RunExtensionMenuItemParams,
  ScreenshotParams,
  ScreenshotResult,
  SetExtensionSiteAccessParams,
  SetProxyRoutesParams,
  SetTabProxyParams,
  Snapshot,
  TabId,
  TabInfo,
  UnloadExtensionsResult,
} from "@antidetect/contracts";
import type { EngineClient } from "./ipcClient.ts";
import { EngineCallError } from "./errors.ts";
import type { InputInjector, MouseSample, Point, PointerGesture } from "./input/types.ts";
import { planHoldPath, planMousePath, planPathThrough } from "./input/humanMousePath.ts";
import { planKeyPress, planKeyTiming } from "./input/humanKeyTiming.ts";
import { planScroll } from "./input/humanScroll.ts";
import { aimPoint, sameBox, wheelDelta, type Aim } from "./input/viewportTarget.ts";
import { planPinch, planRotate } from "./input/humanTouch.ts";
import { FOCUSED_EDITABLE_SCRIPT, focusOf } from "./focusedEditable.ts";

// With no tab, a call drives the active tab of the last active window
// (agent-control spec D3, 2.13).
export interface TabOptions {
  tab?: TabId;
}

// The engine methods with no input to shape (browser-client spec 2.2 to 2.7,
// window-synchronizer spec 2.3 and 2.6, extensions-marketplace spec 2.7). A tab-scoped one takes the tab in
// its params.
export type DirectMethod =
  | "startNetworkCapture"
  | "stopNetworkCapture"
  | "readCapturedRequests"
  | "readResponseBody"
  | "armResponseWait"
  | "responseWaitOutcome"
  | "listFrames"
  | "readFrameEvents"
  | "readLoadState"
  | "waitForLoadState"
  | "setCookies"
  | "clearCookies"
  | "setDialogPolicy"
  | "readDialogs"
  | "startInputCapture"
  | "readInputEvents"
  | "stopInputCapture"
  | "goHistory"
  | "getWindowBounds"
  | "setWindowBounds"
  | "setDesktopPresence"
  | "activateWindow"
  | "setOneWindow"
  | "setProfileBarKeys"
  | "readProfileBarKeys"
  | "loadExtensions"
  | "setDownloadPolicy"
  | "clearDownloadPolicy"
  | "startDownload"
  | "readDownloads"
  | "readDownloadBody"
  | "waitForDownload"
  | "cancelDownload";

export interface KeyPressOptions extends TabOptions {
  modifiers?: KeyModifier[];
}

// A click holds each modifier around the button press, as for a key chord.
export type ClickOptions = KeyPressOptions;

// A drag passes through each via point in order with the button held.
export interface DragOptions extends ClickOptions {
  via?: Point[];
}

export interface EvaluateOptions extends TabOptions {
  frameId?: string;
}

export interface ActionOptions extends TabOptions {
  humanInput?: boolean;
}

export interface NewTabOptions {
  url?: string;
  window?: boolean;
  foreground?: boolean;
  // The proxy rule of the tab, set before its first request.
  proxyRule?: string;
}

export interface ScrollActionOptions extends ActionOptions {
  ref?: ElementRef;
}

export interface Viewport {
  width: number;
  height: number;
}

// Runs in the isolated world, so the page sees no call (spec 2.4).
const VIEWPORT_SCRIPT = "[innerWidth, innerHeight]";
// The visible area in CSS pixels and the screen pixels per CSS pixel, which a
// pinch changes (agent-input-gaps spec 2.14).
const TOUCH_AREA_SCRIPT = "[visualViewport.width, visualViewport.height, visualViewport.scale]";

const OK: Ok = { ok: true };

// A ref out of view gets this many turns of the wheel to come into view.
const MAX_WHEEL_TURNS = 6;
// A scroll animates after the wheel stops. The box counts as settled when two
// reads this far apart agree, or after SETTLE_READS reads.
const SETTLE_MS = 150;
const SETTLE_READS = 8;

// The pointer position of one tab (spec 2.13). fingerDown is true between a
// mouseDown and a mouseUp on a touch profile, so a mouseMove then moves the
// finger. The engine stays the authority on held input.
interface TabState {
  pointer: Point;
  fingerDown: boolean;
}

export interface AutomationClientOptions {
  // A seeded source makes the human path and timing repeatable in a test.
  random?: () => number;
  pointerStart?: Point;
  // The device config's navigator.userAgentData.mobile flag. A touch profile
  // has no hover and no file drag (spec D8, 2.11).
  touch?: boolean;
  // An estimate of the viewport size in CSS pixels. dropFiles reads the real
  // viewport from the page first and uses this box only when that read fails.
  viewport?: Viewport;
  // Waits while a scroll settles. A test passes one that returns at once.
  sleep?: (ms: number) => Promise<void>;
}

export class AutomationClient {
  private readonly engine: EngineClient;
  private readonly injector: InputInjector;
  private readonly random?: () => number;
  private readonly touch: boolean;
  private readonly viewport?: Viewport;
  private readonly pointerStart: Point;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly tabs = new Map<TabId, TabState>();
  // The state of calls that send no tab. The MCP server always names a tab, so
  // only a caller that sends none reads it. A named id never maps here.
  private untargeted: TabState | undefined;

  constructor(engine: EngineClient, injector: InputInjector, options: AutomationClientOptions = {}) {
    this.engine = engine;
    this.injector = injector;
    this.random = options.random;
    this.touch = options.touch ?? false;
    this.viewport = options.viewport;
    this.pointerStart = options.pointerStart ?? { x: 0, y: 0 };
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  navigate(url: string, options: TabOptions = {}): Promise<NavigateResult> {
    return this.engine.call("navigate", withTab({ url }, options.tab));
  }

  snapshot(options: TabOptions = {}): Promise<Snapshot> {
    return this.engine.call("snapshot", withTab({}, options.tab));
  }

  screenshot(params: ScreenshotParams & TabOptions = {}): Promise<ScreenshotResult> {
    return this.engine.call("screenshot", params);
  }

  click(ref: ElementRef, options: ActionOptions = {}): Promise<Ok> {
    return this.pointerAction("click", ref, options);
  }

  async hover(ref: ElementRef, options: ActionOptions = {}): Promise<Ok> {
    this.refuseOnTouch("hover");
    return this.pointerAction("hover", ref, options);
  }

  // Keys go to the focused element, so a human type first clicks the ref when
  // another element holds focus (spec 2.5).
  async type(ref: ElementRef, text: string, options: ActionOptions = {}): Promise<Ok> {
    const humanInput = options.humanInput ?? true;
    if (humanInput) {
      await this.focus(ref, options.tab);
      await this.injector.keys({ strokes: planKeyTiming(text, { random: this.random }) }, options.tab);
    } else {
      await this.aimAt(ref, options.tab, "center", "type");
    }
    return this.engine.call("type", withTab({ ref, text, humanInput }, options.tab));
  }

  async press(ref: ElementRef, key: string, options: ActionOptions = {}): Promise<Ok> {
    const humanInput = options.humanInput ?? true;
    if (humanInput) {
      await this.focus(ref, options.tab);
      await this.injector.keys({ strokes: [planKeyPress(key, { random: this.random })] }, options.tab);
    } else {
      await this.aimAt(ref, options.tab, "center", "press");
    }
    return this.engine.call("press", withTab({ ref, key, humanInput }, options.tab));
  }

  // With a ref, the wheel turns over that element, so a scroll box on the page
  // scrolls in place of the page. A finger drags the visible page instead.
  async scroll(deltaX: number, deltaY: number, options: ScrollActionOptions = {}): Promise<Ok> {
    const humanInput = options.humanInput ?? true;
    const { ref, tab } = options;
    if (humanInput) {
      if (ref !== undefined && !this.touch) await this.movePointer("move", await this.aimAt(ref, tab, "visible", "scroll"), tab);
      await this.injector.scroll({ steps: planScroll(deltaX, deltaY, { random: this.random }) }, tab);
    } else if (ref !== undefined) {
      await this.aimAt(ref, tab, "center", "scroll");
    }
    return this.engine.call("scroll", withTab({ ref, deltaX, deltaY, humanInput }, tab));
  }

  async readConsole(options: TabOptions = {}): Promise<ConsoleMessage[]> {
    return (await this.engine.call("readConsole", withTab({}, options.tab))).messages;
  }

  async readNetwork(options: TabOptions = {}): Promise<NetworkRequest[]> {
    return (await this.engine.call("readNetwork", withTab({}, options.tab))).requests;
  }

  evaluate(script: string, world?: EvaluateWorld, options: EvaluateOptions = {}): Promise<EvaluateResult> {
    const params: EvaluateParams = { script };
    if (world !== undefined) params.world = world;
    if (options.frameId !== undefined) params.frameId = options.frameId;
    return this.engine.call("evaluate", withTab(params, options.tab));
  }

  direct<M extends DirectMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>> {
    return this.engine.call(method, params);
  }

  armFileChooser(paths: string[], options: TabOptions = {}): Promise<Ok> {
    return this.engine.call("armFileChooser", withTab({ paths }, options.tab));
  }

  fileChooserOutcome(waitMs: number, options: TabOptions = {}): Promise<FileChooserOutcome> {
    return this.engine.call("fileChooserOutcome", withTab({ waitMs }, options.tab));
  }

  // The pointer enters from the viewport edge nearest the drop zone and travels
  // a human path to its centre; the engine replays it as a drag (spec 2.11).
  async dropFiles(ref: ElementRef, paths: string[], options: TabOptions = {}): Promise<Ok> {
    this.refuseOnTouch("dropFiles");
    const target = await this.aimAt(ref, options.tab, "visible", "dropFiles");
    const viewport = await this.readViewport("dropFiles", options.tab);
    const start = nearestEdgePoint(target, viewport);
    const path = planMousePath(start, target, { random: this.random });
    const result = await this.engine.call("dropFiles", withTab({ ref, paths, path }, options.tab));
    this.tabState(options.tab).pointer = target;
    return result;
  }

  // x and y are viewport CSS pixels of the top-level page (python-client spec
  // 2.4). A touch screen has no pointer that rests without a touch, but a
  // finger that mouseDown put down moves.
  async mouseMove(target: Point, options: TabOptions = {}): Promise<Ok> {
    if (!this.tabState(options.tab).fingerDown) this.refuseOnTouch("mouseMove");
    return this.pointAt("move", "left", target, { tab: options.tab });
  }

  // On a touch profile the injector marks the gesture touch, and the engine
  // taps at the last path point.
  clickAt(target: Point, button: PointerButton = "left", options: ClickOptions = {}): Promise<Ok> {
    return this.pointAt("click", button, target, options);
  }

  async listTabs(): Promise<TabInfo[]> {
    return (await this.engine.call("listTabs", {})).tabs;
  }

  async newTab(options: NewTabOptions = {}): Promise<TabInfo> {
    const params = {
      ...(options.url === undefined ? {} : { url: options.url }),
      ...(options.window === undefined ? {} : { window: options.window }),
      ...(options.foreground === undefined ? {} : { foreground: options.foreground }),
      ...(options.proxyRule === undefined ? {} : { proxyRule: options.proxyRule }),
    };
    return (await this.engine.call("newTab", params)).tab;
  }

  // The pointer of a closed tab goes with it, so a reused id starts fresh.
  async closeTab(tab: TabId): Promise<Ok> {
    const result = await this.engine.call("closeTab", { tab });
    this.tabs.delete(tab);
    return result;
  }

  async pinTab(tab: TabId, pinned: boolean): Promise<TabInfo> {
    return (await this.engine.call("pinTab", { tab, pinned })).tab;
  }

  // The tab keeps its id and its pointer across windows (tab pin spec D5).
  async moveTab(params: MoveTabParams): Promise<TabInfo> {
    return (await this.engine.call("moveTab", params)).tab;
  }

  // The proxy rule methods (tab-and-domain-proxy spec 2.4). An engine before
  // that spec answers unknown_method.
  setProxyRoutes(table: SetProxyRoutesParams): Promise<Ok> {
    return this.engine.call("setProxyRoutes", table);
  }

  async setTabProxy(params: SetTabProxyParams): Promise<TabInfo> {
    return (await this.engine.call("setTabProxy", params)).tab;
  }

  readTabProxyRequests(params: ReadTabProxyRequestsParams): Promise<ReadTabProxyRequestsResult> {
    return this.engine.call("readTabProxyRequests", params);
  }

  // The extension automation methods (extension-automation spec 2.2 to 2.8).
  // They take no input to shape: the engine runs each action itself.
  async setExtensionAutomation(enabled: boolean): Promise<boolean> {
    return (await this.engine.call("setExtensionAutomation", { enabled })).enabled;
  }

  async listExtensions(): Promise<EngineExtensionInfo[]> {
    return (await this.engine.call("listExtensions", {})).extensions;
  }

  runExtensionAction(params: RunExtensionActionParams): Promise<RunExtensionActionResult> {
    return this.engine.call("runExtensionAction", params);
  }

  async openExtensionPage(params: OpenExtensionPageParams): Promise<TabId> {
    return (await this.engine.call("openExtensionPage", params)).tab;
  }

  async openExtensionSidePanel(params: OpenExtensionSidePanelParams): Promise<TabId> {
    return (await this.engine.call("openExtensionSidePanel", params)).tab;
  }

  evaluateExtensionBackground(params: EvaluateExtensionBackgroundParams): Promise<EvaluateResult> {
    return this.engine.call("evaluateExtensionBackground", params);
  }

  async readExtensionPrompts(): Promise<ExtensionPrompt[]> {
    return (await this.engine.call("readExtensionPrompts", {})).prompts;
  }

  async answerExtensionPrompt(id: string, accept: boolean): Promise<boolean> {
    return (await this.engine.call("answerExtensionPrompt", { id, accept })).accepted;
  }

  async setExtensionSiteAccess(params: SetExtensionSiteAccessParams): Promise<ExtensionSiteAccess> {
    return (await this.engine.call("setExtensionSiteAccess", params)).access;
  }

  runExtensionCommand(params: RunExtensionCommandParams, options: TabOptions = {}): Promise<{ ran: true }> {
    return this.engine.call("runExtensionCommand", withTab(params, options.tab));
  }

  async listExtensionMenuItems(point: ExtensionMenuPoint, options: TabOptions = {}): Promise<ExtensionMenuItem[]> {
    return (await this.engine.call("listExtensionMenuItems", withTab(point, options.tab))).items;
  }

  runExtensionMenuItem(params: RunExtensionMenuItemParams, options: TabOptions = {}): Promise<{ ran: true }> {
    return this.engine.call("runExtensionMenuItem", withTab(params, options.tab));
  }

  unloadExtensions(ids: readonly string[]): Promise<UnloadExtensionsResult> {
    return this.engine.call("unloadExtensions", { ids: [...ids] });
  }

  doubleClickAt(target: Point, button: PointerButton = "left", options: ClickOptions = {}): Promise<Ok> {
    return this.pointAt("doubleClick", button, target, options);
  }

  // A mouse first travels to the press point; a finger lands there. The drag
  // itself is one gesture with the button held (browser-client spec 2.4),
  // through each via point in order (agent-input-gaps spec 2.7).
  async dragBetween(from: Point, to: Point, button: PointerButton = "left", options: DragOptions = {}): Promise<Ok> {
    const { tab, modifiers } = options;
    this.refuseModifiersOnTouch("dragBetween", modifiers);
    const points = [from, ...(options.via ?? []), to];
    const viewport = await this.readViewport("dragBetween", tab);
    for (const point of points) assertInside(point, viewport);
    const state = this.tabState(tab);
    if (!this.touch) {
      await this.injector.pointer({ kind: "move", button, path: planMousePath(state.pointer, from, { random: this.random }) }, tab);
    }
    const path = planPathThrough(points, { random: this.random });
    await this.injector.pointer(withModifiers({ kind: "drag", button, path }, modifiers), tab);
    state.pointer = { x: to.x, y: to.y };
    return OK;
  }

  // Press the button at the point and release it durationMs later, the button
  // held still the whole time (a captcha press-and-hold). The mouse travels to
  // the point first; the hold is one drag gesture whose path stays on the point,
  // so the engine replays a down, a hold and an up (browser-client spec 2.4).
  async pressAndHold(point: Point, durationMs: number, button: PointerButton = "left", options: TabOptions = {}): Promise<Ok> {
    const { tab } = options;
    const viewport = await this.readViewport("pressAndHold", tab);
    assertInside(point, viewport);
    const state = this.tabState(tab);
    if (!this.touch) {
      await this.injector.pointer({ kind: "move", button, path: planMousePath(state.pointer, point, { random: this.random }) }, tab);
    }
    await this.injector.pointer({ kind: "drag", button, path: planHoldPath(point, durationMs, { random: this.random }) }, tab);
    state.pointer = { x: point.x, y: point.y };
    return OK;
  }

  // The button goes down at the point, or at the last pointer point, and stays
  // held across calls (agent-input-gaps spec 2.8). A mouse travels to the point
  // first; a finger lands there.
  async mouseDown(point?: Point, button: PointerButton = "left", options: TabOptions = {}): Promise<Ok> {
    const state = this.tabState(options.tab);
    const target = await this.heldButtonTarget("mouseDown", point, options.tab);
    const path = this.touch ? [{ x: target.x, y: target.y, offsetMs: 0 }] : planMousePath(state.pointer, target, { random: this.random });
    await this.injector.pointer({ kind: "down", button, path }, options.tab);
    state.pointer = target;
    if (this.touch) state.fingerDown = true;
    return OK;
  }

  // The pointer moves to the point with the button held, then releases it. The
  // engine fails with button_not_held when nothing holds the button.
  async mouseUp(point?: Point, button: PointerButton = "left", options: TabOptions = {}): Promise<Ok> {
    const state = this.tabState(options.tab);
    const target = await this.heldButtonTarget("mouseUp", point, options.tab);
    try {
      await this.injector.pointer({ kind: "up", button, path: planMousePath(state.pointer, target, { random: this.random }) }, options.tab);
    } finally {
      state.fingerDown = false;
    }
    state.pointer = target;
    return OK;
  }

  // The key stays down until keyUp (spec 2.9). The engine fails with key_held.
  async keyDown(key: string, options: TabOptions = {}): Promise<Ok> {
    await this.injector.keys({ strokes: [{ ...planKeyPress(key, { random: this.random }), type: "down" }] }, options.tab);
    return OK;
  }

  async keyUp(key: string, options: TabOptions = {}): Promise<Ok> {
    await this.injector.keys({ strokes: [{ ...planKeyPress(key, { random: this.random }), type: "up" }] }, options.tab);
    return OK;
  }

  // One IME commit with no key event (spec 2.10). A focus inside a frame that
  // the isolated world cannot read goes to the engine, which checks it there.
  async insertText(text: string, options: TabOptions = {}): Promise<Ok> {
    const focus = focusOf(await this.evaluate(FOCUSED_EDITABLE_SCRIPT, "isolated", { tab: options.tab }));
    if (focus === "none") throw new EngineCallError("text_input_unavailable", "insertText found no focused editable element");
    await this.injector.keys({ strokes: [{ key: "", text, dwellMs: 0, flightMs: 0 }] }, options.tab);
    return OK;
  }

  // Two fingers on a line through the centre (spec 2.14).
  pinch(center: Point, scale: number, durationMs: number, options: TabOptions = {}): Promise<Ok> {
    return this.twoFingers("pinch", (pageScale) => planPinch(center, scale, durationMs, pageScale, { random: this.random }), options.tab);
  }

  // Two fingers turn around the centre, clockwise for a positive angle.
  rotate(center: Point, degrees: number, durationMs: number, options: TabOptions = {}): Promise<Ok> {
    return this.twoFingers("rotate", (pageScale) => planRotate(center, degrees, durationMs, pageScale, { random: this.random }), options.tab);
  }

  // Keys go to the element that holds focus now, with no click first.
  async keyboardType(text: string, options: TabOptions = {}): Promise<Ok> {
    await this.injector.keys({ strokes: planKeyTiming(text, { random: this.random }) }, options.tab);
    return OK;
  }

  // Each modifier is held around the key, as a chord such as Control+a.
  async keyboardPress(key: string, options: KeyPressOptions = {}): Promise<Ok> {
    const plan = options.modifiers === undefined ? { random: this.random } : { random: this.random, modifiers: options.modifiers };
    await this.injector.keys({ strokes: [planKeyPress(key, plan)] }, options.tab);
    return OK;
  }

  async getCookies(urls?: string[]): Promise<Cookie[]> {
    return (await this.engine.call("getCookies", urls === undefined ? {} : { urls })).cookies;
  }

  readFingerprint(): Promise<Fingerprint> {
    return this.engine.call("readFingerprint", {});
  }

  close(): Promise<Ok> {
    return this.engine.call("close", {});
  }

  private tabState(tab: TabId | undefined): TabState {
    if (tab === undefined) {
      this.untargeted ??= this.freshTabState();
      return this.untargeted;
    }
    let state = this.tabs.get(tab);
    if (!state) {
      state = this.freshTabState();
      this.tabs.set(tab, state);
    }
    return state;
  }

  private freshTabState(): TabState {
    return { pointer: { ...this.pointerStart }, fingerDown: false };
  }

  // A given point must lie inside the viewport; with none, the last pointer point.
  private async heldButtonTarget(method: string, point: Point | undefined, tab: TabId | undefined): Promise<Point> {
    if (point === undefined) return { ...this.tabState(tab).pointer };
    assertInside(point, await this.readViewport(method, tab));
    return { x: point.x, y: point.y };
  }

  private async twoFingers(method: string, plan: (pageScale: number) => MouseSample[][], tab: TabId | undefined): Promise<Ok> {
    if (!this.touch) throw new EngineCallError("touch_unavailable", `${method} needs a profile with a touch screen`);
    const result = await this.evaluate(TOUCH_AREA_SCRIPT, "isolated", { tab });
    const area = touchAreaOf(result);
    if (!area) {
      const reason = result.ok ? `the page returned ${JSON.stringify(result.json)}` : `evaluate failed: ${result.error}`;
      throw new Error(`${method} cannot read the visual viewport (${reason})`);
    }
    const fingers = plan(area.pageScale);
    for (const sample of fingers.flat()) assertInside(sample, area);
    await this.injector.touch({ fingers }, tab);
    return OK;
  }

  private async pointerAction(kind: "click" | "hover", ref: ElementRef, options: ActionOptions): Promise<Ok> {
    const humanInput = options.humanInput ?? true;
    if (humanInput) {
      await this.movePointer(kind, await this.aimAt(ref, options.tab, "visible", kind), options.tab);
    } else {
      await this.aimAt(ref, options.tab, "center", kind);
    }
    return this.engine.call(kind, withTab({ ref, humanInput }, options.tab));
  }

  private async movePointer(kind: "click" | "hover" | "move", target: Point, tab: TabId | undefined): Promise<void> {
    const state = this.tabState(tab);
    const path = planMousePath(state.pointer, target, { random: this.random });
    await this.injector.pointer({ kind, button: "left", path }, tab);
    state.pointer = target;
  }

  private async pointAt(
    kind: "move" | "click" | "doubleClick",
    button: PointerButton,
    target: Point,
    options: ClickOptions,
  ): Promise<Ok> {
    const { tab, modifiers } = options;
    this.refuseModifiersOnTouch(POINT_METHODS[kind], modifiers);
    const viewport = await this.readViewport(POINT_METHODS[kind], tab);
    assertInside(target, viewport);
    const state = this.tabState(tab);
    const path = planMousePath(state.pointer, target, { random: this.random });
    await this.injector.pointer(withModifiers({ kind, button, path }, modifiers), tab);
    state.pointer = { x: target.x, y: target.y };
    return OK;
  }

  // An engine fault (a thrown call) goes up. Only a page that answers with no
  // usable size falls back to the viewport option.
  private async readViewport(method: string, tab: TabId | undefined): Promise<Viewport> {
    const result = await this.evaluate(VIEWPORT_SCRIPT, "isolated", { tab });
    const size = viewportOf(result);
    if (size) return size;
    const reason = result.ok ? `the page returned ${JSON.stringify(result.json)}` : `evaluate failed: ${result.error}`;
    if (this.viewport) return this.viewport;
    throw new Error(`${method} cannot read the viewport size (${reason}) and has no viewport option to fall back on`);
  }

  private refuseOnTouch(method: "hover" | "dropFiles" | "mouseMove"): void {
    if (this.touch) {
      throw new EngineCallError("hover_not_supported_on_touch", `${method} is not available on a touch profile`);
    }
  }

  // A tap carries no modifier key (agent-input-gaps spec 2.2).
  private refuseModifiersOnTouch(method: string, modifiers: KeyModifier[] | undefined): void {
    if (this.touch && modifiers !== undefined && modifiers.length > 0) {
      throw new EngineCallError("invalid_argument", `${method} takes no modifiers on a touch profile; got ${modifiers.join(", ")}`);
    }
  }

  private async focus(ref: ElementRef, tab: TabId | undefined): Promise<void> {
    const snapshot = await this.snapshot({ tab });
    if (snapshot.focusedRef !== ref) await this.pointerAction("click", ref, { humanInput: true, tab });
  }

  // The point an action on the ref aims at, read from a fresh snapshot. When
  // the viewport does not show the element, the wheel turns toward it, as a
  // person scrolls to a button, and the box is read again after each turn.
  // An element that stays out of view fails with out_of_viewport, so no
  // action reports ok for a point off the page.
  private async aimAt(ref: ElementRef, tab: TabId | undefined, aim: Aim, method: string): Promise<Point> {
    const viewport = await this.readViewport(method, tab);
    let box = await this.boxOf(ref, tab);
    for (let turn = 0; ; turn += 1) {
      const point = aimPoint(box, viewport, aim);
      if (point) return point;
      if (turn === MAX_WHEEL_TURNS) throw outOfView(ref, box, viewport, `after ${turn} turns of the wheel`);
      const { deltaX, deltaY } = wheelDelta(box, viewport, aim);
      await this.turnWheel(deltaX, deltaY, tab, aim === "visible");
      const moved = await this.settledBox(ref, tab);
      if (sameBox(moved, box)) {
        throw outOfView(ref, box, viewport, "and the wheel does not move it. A scroll box may hold it: scroll that box by its ref first");
      }
      box = moved;
    }
  }

  private async turnWheel(deltaX: number, deltaY: number, tab: TabId | undefined, humanInput: boolean): Promise<void> {
    if (humanInput) {
      await this.injector.scroll({ steps: planScroll(deltaX, deltaY, { random: this.random }) }, tab);
      return;
    }
    await this.engine.call("scroll", withTab({ deltaX, deltaY, humanInput: false }, tab));
  }

  private async settledBox(ref: ElementRef, tab: TabId | undefined): Promise<Box> {
    await this.sleep(SETTLE_MS);
    let box = await this.boxOf(ref, tab);
    for (let read = 1; read < SETTLE_READS; read += 1) {
      await this.sleep(SETTLE_MS);
      const next = await this.boxOf(ref, tab);
      if (sameBox(next, box)) return next;
      box = next;
    }
    return box;
  }

  private async boxOf(ref: ElementRef, tab: TabId | undefined): Promise<Box> {
    const snapshot = await this.snapshot({ tab });
    const element = snapshot.elements.find((candidate) => candidate.ref === ref);
    if (!element) throw new EngineCallError("no_such_ref", `no element ${ref} to point at`);
    return element.box;
  }

}

// The engine reads a missing tab param as the default tab, so an undefined tab
// leaves the param out.
function withTab<P extends object>(params: P, tab: TabId | undefined): P & { tab?: TabId } {
  return tab === undefined ? params : { ...params, tab };
}

// An empty list leaves the field out, so the engine reads no modifier.
function withModifiers(gesture: PointerGesture, modifiers: KeyModifier[] | undefined): PointerGesture {
  return modifiers !== undefined && modifiers.length > 0 ? { ...gesture, modifiers: [...modifiers] } : gesture;
}

function viewportOf(result: EvaluateResult): Viewport | null {
  if (!result.ok || !Array.isArray(result.json) || result.json.length !== 2) return null;
  const [width, height] = result.json as unknown[];
  if (typeof width !== "number" || typeof height !== "number" || !(width > 0) || !(height > 0)) return null;
  return { width, height };
}

function touchAreaOf(result: EvaluateResult): (Viewport & { pageScale: number }) | null {
  if (!result.ok || !Array.isArray(result.json) || result.json.length !== 3) return null;
  const [width, height, pageScale] = result.json as unknown[];
  for (const value of [width, height, pageScale]) if (typeof value !== "number" || !(value > 0)) return null;
  return { width: width as number, height: height as number, pageScale: pageScale as number };
}

const POINT_METHODS = { move: "mouseMove", click: "clickAt", doubleClick: "doubleClickAt" } as const;

function outOfView(ref: ElementRef, box: Box, viewport: Viewport, why: string): EngineCallError {
  return new EngineCallError(
    "out_of_viewport",
    `element ${ref} at (${box.x}, ${box.y}), ${box.width} x ${box.height}, stays outside the ${viewport.width} x ${viewport.height} viewport ${why}`,
  );
}

function assertInside(point: Point, viewport: Viewport): void {
  if (point.x >= 0 && point.x <= viewport.width && point.y >= 0 && point.y <= viewport.height) return;
  throw new EngineCallError(
    "out_of_viewport",
    `point (${point.x}, ${point.y}) is outside the ${viewport.width} x ${viewport.height} viewport`,
  );
}

export function nearestEdgePoint(target: Point, viewport: Viewport): Point {
  const x = Math.min(Math.max(target.x, 0), viewport.width);
  const y = Math.min(Math.max(target.y, 0), viewport.height);
  const edges: Array<[number, Point]> = [
    [x, { x: 0, y }],
    [viewport.width - x, { x: viewport.width, y }],
    [y, { x, y: 0 }],
    [viewport.height - y, { x, y: viewport.height }],
  ];
  edges.sort((a, b) => a[0] - b[0]);
  return edges[0]![1];
}
