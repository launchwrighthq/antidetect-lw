// Human input for script clicks and typing (automation-port spec 2.6, D6). With
// humanInput on, the core answers the Input.* calls of the 2.6 table itself and
// replays them as planned gestures through the private endpoint, on the tab's
// lane of the tool dispatcher, so a CDP click and an MCP click on one tab queue.
// A CDP session maps to a tab through its DevTools target id (listTabs targetId).
// An extension page, popup or panel maps the same way while the extension
// switch is on; with it off, human input there is refused (extension-automation D16).
// A key with Alt, Control or Meta, a mouse event with one, a button other than
// left, right or middle, and every other Input.* method pass to Chrome unchanged.

import type { PointerButton, TabId } from "@antidetect/contracts";
import type { AutomationClient } from "@antidetect/engine-host";
import type { ToolDispatcher } from "@antidetect/mcp";
import type { CdpAnswer, CdpInterceptor, CdpRequest } from "./cdpBridge.ts";

type RoutedAutomation = Pick<
  AutomationClient,
  "listTabs" | "mouseMove" | "clickAt" | "doubleClickAt" | "dragBetween" | "scroll" | "keyboardPress" | "keyboardType"
>;

export interface CdpInputRouterDeps {
  profileId: string;
  automation: RoutedAutomation;
  lanes: Pick<ToolDispatcher, "runOnTab">;
  // The device config's navigator.userAgentData.mobile flag.
  touch: boolean;
  targetOf(sessionId: string): string | undefined;
  // The target URL at the attach, absent when the bridge did not read one.
  urlOf?(sessionId: string): string | undefined;
  // The extension switch of the running profile. Absent reads as off.
  extensionAutomation?: () => boolean;
}

// The extension pages of Chromium. A service worker target never sends Input.*.
const EXTENSION_URL_PREFIX = "chrome-extension://";

export const EXTENSION_AUTOMATION_OFF = "extension_automation_off";

interface Point {
  x: number;
  y: number;
}

// A press, or a touch, waiting for its release. forwarded holds pass whole.
interface Hold {
  forwarded: boolean;
  button: PointerButton;
  clickCount: number;
  from: Point;
  moves: Point[];
}

interface SessionInput {
  hold?: Hold;
  touch?: Hold;
  pendingKey?: string;
  forwardedKeys: Set<string>;
}

const ANSWERED: CdpAnswer = { result: {} };
// CDP modifier bits: Alt 1, Control 2, Meta 4, Shift 8.
const NON_SHIFT_MODIFIERS = 1 | 2 | 4;
const NON_SHIFT_MODIFIER_KEYS: ReadonlySet<string> = new Set(["Alt", "AltGraph", "Control", "Meta"]);
const BUTTONS: ReadonlySet<string> = new Set(["left", "right", "middle"]);

export function cdpInputRouter(deps: CdpInputRouterDeps): CdpInterceptor {
  const sessions = new Map<string, SessionInput>();
  const tabs = new Map<string, TabId>();
  // Gestures enter their lanes in the order the client sent them.
  let order: Promise<unknown> = Promise.resolve();

  async function tabOf(targetId: string): Promise<TabId> {
    const cached = tabs.get(targetId);
    if (cached !== undefined) return cached;
    for (const tab of await deps.automation.listTabs()) if (tab.targetId) tabs.set(tab.targetId, tab.id);
    const tab = tabs.get(targetId);
    if (tab === undefined) {
      throw new Error(`human input finds no tab of DevTools target ${targetId}; turn human input off for this profile to send raw input`);
    }
    return tab;
  }

  function gesture(targetId: string, run: (tab: TabId) => Promise<unknown>): Promise<CdpAnswer> {
    const queued = order.then(async () => {
      const tab = await tabOf(targetId);
      return { done: deps.lanes.runOnTab(deps.profileId, tab, () => run(tab)) };
    });
    order = queued.catch(() => undefined);
    return queued.then(async ({ done }) => {
      await done;
      return ANSWERED;
    });
  }

  function stateOf(sessionId: string): SessionInput {
    let state = sessions.get(sessionId);
    if (!state) {
      state = { forwardedKeys: new Set() };
      sessions.set(sessionId, state);
    }
    return state;
  }

  function mouse(state: SessionInput, targetId: string, params: Record<string, unknown>): CdpAnswer | Promise<CdpAnswer> | null {
    const point = pointOf(params);
    const { automation } = deps;
    switch (params.type) {
      case "mouseMoved":
        if (state.hold) return holdMove(state.hold, point);
        // A touch screen has no pointer that rests without a touch.
        if (deps.touch) return ANSWERED;
        return gesture(targetId, (tab) => automation.mouseMove(point, { tab }));
      case "mousePressed":
        state.hold = holdOf(params, point, hasNonShiftModifier(params) || !BUTTONS.has(String(params.button)));
        return state.hold.forwarded ? null : ANSWERED;
      case "mouseReleased": {
        const hold = state.hold;
        state.hold = undefined;
        if (!hold || hold.forwarded) return null;
        return gesture(targetId, (tab) => release(hold, point, tab));
      }
      case "mouseWheel":
        if (hasNonShiftModifier(params)) return null;
        return gesture(targetId, (tab) => automation.scroll(numberOf(params.deltaX), numberOf(params.deltaY), { tab }));
      default:
        return null;
    }
  }

  function release(hold: Hold, point: Point, tab: TabId): Promise<unknown> {
    const { automation } = deps;
    if (hold.moves.length > 0) return automation.dragBetween(hold.from, point, hold.button, { tab });
    if (hold.clickCount >= 2) return automation.doubleClickAt(hold.from, hold.button, { tab });
    return automation.clickAt(hold.from, hold.button, { tab });
  }

  function key(state: SessionInput, targetId: string, params: Record<string, unknown>): CdpAnswer | Promise<CdpAnswer> | null {
    const name = typeof params.key === "string" ? params.key : "";
    const type = params.type;
    if (type === "char") return null;
    if (type === "keyUp" && state.forwardedKeys.delete(name)) return null;
    if (NON_SHIFT_MODIFIER_KEYS.has(name) || hasNonShiftModifier(params)) {
      if (type !== "keyUp") state.forwardedKeys.add(name);
      return null;
    }
    // Shift alone reaches the page through the shifted key and its modifiers.
    if (name === "Shift") return ANSWERED;
    if (type === "keyDown" || type === "rawKeyDown") {
      if (params.autoRepeat !== true) state.pendingKey = name;
      return ANSWERED;
    }
    if (type !== "keyUp" || state.pendingKey !== name) return ANSWERED;
    state.pendingKey = undefined;
    return gesture(targetId, (tab) => deps.automation.keyboardPress(name, { tab }));
  }

  // A tap, or a drag on a touch screen (agent-control spec D8).
  function touch(state: SessionInput, targetId: string, params: Record<string, unknown>): CdpAnswer | Promise<CdpAnswer> | null {
    if (!deps.touch) return null;
    const points = Array.isArray(params.touchPoints) ? (params.touchPoints as Array<Record<string, unknown>>) : [];
    switch (params.type) {
      case "touchStart":
        state.touch = holdOf({ button: "left", clickCount: 1 }, pointOf(points[0] ?? {}), points.length !== 1);
        return state.touch.forwarded ? null : ANSWERED;
      case "touchMove":
        if (!state.touch) return null;
        return holdMove(state.touch, pointOf(points[0] ?? {}));
      case "touchEnd": {
        const hold = state.touch;
        state.touch = undefined;
        if (!hold || hold.forwarded) return null;
        const end = hold.moves[hold.moves.length - 1] ?? hold.from;
        return gesture(targetId, (tab) => release(hold, end, tab));
      }
      case "touchCancel": {
        const hold = state.touch;
        state.touch = undefined;
        return !hold || hold.forwarded ? null : ANSWERED;
      }
      default:
        return null;
    }
  }

  return (request: CdpRequest) => {
    if (!request.method.startsWith("Input.") || request.sessionId === undefined) return null;
    const targetId = deps.targetOf(request.sessionId);
    if (!targetId) return null;
    const url = deps.urlOf?.(request.sessionId);
    if (url?.startsWith(EXTENSION_URL_PREFIX) && !(deps.extensionAutomation?.() ?? false)) return extensionAutomationOff();
    const state = stateOf(request.sessionId);
    const params = request.params ?? {};
    switch (request.method) {
      case "Input.dispatchMouseEvent":
        return mouse(state, targetId, params);
      case "Input.dispatchKeyEvent":
        return key(state, targetId, params);
      case "Input.insertText":
        return gesture(targetId, (tab) => deps.automation.keyboardType(String(params.text ?? ""), { tab }));
      case "Input.dispatchTouchEvent":
        return touch(state, targetId, params);
      default:
        return null;
    }
  };
}

// The CDP error of a human input call on an extension target with the switch off.
function extensionAutomationOff(): CdpAnswer {
  return {
    error: {
      code: -32000,
      message: `${EXTENSION_AUTOMATION_OFF}: human input on an extension page is refused; turn on "Let agents drive extensions" in the Automation group of the profile editor`,
    },
  };
}

// The page sees nothing of a held press until its release.
function holdMove(hold: Hold, point: Point): CdpAnswer | null {
  if (hold.forwarded) return null;
  hold.moves.push(point);
  return ANSWERED;
}

function holdOf(params: Record<string, unknown>, from: Point, forwarded: boolean): Hold {
  const button = BUTTONS.has(String(params.button)) ? (params.button as PointerButton) : "left";
  const clickCount = typeof params.clickCount === "number" ? params.clickCount : 1;
  return { forwarded, button, clickCount, from, moves: [] };
}

function hasNonShiftModifier(params: Record<string, unknown>): boolean {
  return (numberOf(params.modifiers) & NON_SHIFT_MODIFIERS) !== 0;
}

function pointOf(params: Record<string, unknown>): Point {
  return { x: numberOf(params.x), y: numberOf(params.y) };
}

function numberOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
