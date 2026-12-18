// Leader input events to sync actions (window-synchronizer spec 2.5, D5, D11,
// D15). A click waits 500 ms for a second click, a text run 1 s for the next
// key and a scroll 300 ms for the next wheel, so push and tick both emit.
// Every action leaves in leader order.

import type {
  HistoryAction,
  InputEvent,
  KeyInputEvent,
  KeyModifier,
  NavigationInputEvent,
  NavigationTransition,
  PointerButton,
  PointerInputEvent,
  RestInputEvent,
  TabId,
  TabInputEvent,
  TargetDescriptor,
  WheelInputEvent,
} from "@antidetect/contracts";
import type { ClickAction, SyncAction, TextAction, TextFocus } from "./syncTypes.ts";

const CLICK_SLOP_PX = 5;
const DOUBLE_CLICK_MS = 500;
const HOVER_REST_MS = 600;
// A rest event comes after this much stillness.
const REST_PROBE_MS = 100;
const TEXT_IDLE_MS = 1000;
const WHEEL_GAP_MS = 300;

const KEY_ACTION_KEYS = new Set([
  "Enter", "Tab", "Escape", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
  "Home", "End", "PageUp", "PageDown",
]);
const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "Fn"]);
const CHORD_MODIFIERS: readonly KeyModifier[] = ["Control", "Alt", "Meta"];

interface Press {
  x: number;
  y: number;
  at: number;
  tab: TabId;
  button: PointerButton;
  modifiers: KeyModifier[];
  target: TargetDescriptor | null;
  travel: number;
  second: boolean;
}

interface PendingClick {
  action: ClickAction;
  upAt: number;
  x: number;
  y: number;
}

interface PendingText {
  action: TextAction;
  lastAt: number;
}

interface PendingScroll {
  at: number;
  lastAt: number;
  tab: TabId;
  deltaX: number;
  deltaY: number;
  target: TargetDescriptor | null;
}

interface RestCandidate {
  since: number;
  at: number;
  tab: TabId;
  target: TargetDescriptor;
}

function historyAction(transition: NavigationTransition): HistoryAction | undefined {
  return transition === "back" || transition === "forward" || transition === "reload" ? transition : undefined;
}

export class ActionBuilder {
  private press: Press | null = null;
  private click: PendingClick | null = null;
  private text: PendingText | null = null;
  private scroll: PendingScroll | null = null;
  private rest: RestCandidate | null = null;
  // The focus a text run needs: the editable element of the last click, or
  // what the follower checks with no such element.
  private focusTarget: TargetDescriptor | null = null;
  private focus: TextFocus = "unknown";
  private currentTab: TabId | null = null;
  private lastRedacted = false;

  push(event: InputEvent): SyncAction[] {
    const out = this.tick(event.at);
    this.handle(event, out);
    return out;
  }

  // Closes each pending action whose wait ran out by now.
  tick(now: number): SyncAction[] {
    const out: SyncAction[] = [];
    if (this.click && now - this.click.upAt >= DOUBLE_CLICK_MS) this.flushClick(out);
    if (this.text && now - this.text.lastAt >= TEXT_IDLE_MS) this.flushText(out);
    if (this.scroll && now - this.scroll.lastAt >= WHEEL_GAP_MS) this.flushScroll(out);
    if (this.rest && !this.press && now - this.rest.since >= HOVER_REST_MS) {
      const { at, tab, target } = this.rest;
      this.rest = null;
      this.flushAll(out);
      this.emit(out, { kind: "hover", at, leaderTab: tab, target });
    }
    return out;
  }

  // The leader tab that the person last activated.
  get leaderTab(): TabId | null {
    return this.currentTab;
  }

  private handle(event: InputEvent, out: SyncAction[]): void {
    switch (event.kind) {
      case "pointer":
        return this.onPointer(event, out);
      case "rest":
        return this.onRest(event);
      case "wheel":
        return this.onWheel(event, out);
      case "key":
        return this.onKey(event, out);
      case "text":
        return this.appendText(event.at, event.tab, event.text, out);
      case "redacted":
        this.flushAll(out);
        if (!this.lastRedacted) this.emit(out, { kind: "redacted", at: event.at, leaderTab: event.tab });
        this.lastRedacted = true;
        return;
      case "navigation":
        return this.onNavigation(event, out);
      case "tab":
        return this.onTab(event, out);
      case "fileChooser":
      case "drop":
        this.flushAll(out);
        return this.emit(out, { kind: "unsupported", at: event.at, leaderTab: event.tab, what: event.kind });
    }
  }

  private onPointer(event: PointerInputEvent, out: SyncAction[]): void {
    if (event.type === "down") return this.onDown(event, out);
    const press = this.press;
    if (!press) return;
    press.travel = Math.max(press.travel, Math.hypot(event.x - press.x, event.y - press.y));
    if (event.type === "move") return;
    this.press = null;
    if (press.travel >= CLICK_SLOP_PX) {
      this.flushClick(out);
      const { at, tab, button, target } = press;
      return this.emit(out, { kind: "drag", at, leaderTab: tab, button, target, deltaX: event.x - press.x, deltaY: event.y - press.y });
    }
    if (press.second && this.click) {
      const first = this.click.action;
      this.click = null;
      return this.emitClick(out, { ...first, kind: "doubleClick" });
    }
    const action: ClickAction = {
      kind: "click", at: press.at, leaderTab: press.tab, button: press.button, modifiers: press.modifiers, target: press.target,
    };
    this.click = { action, upAt: event.at, x: event.x, y: event.y };
  }

  private onDown(event: PointerInputEvent, out: SyncAction[]): void {
    this.flushText(out);
    this.flushScroll(out);
    this.rest = null;
    const click = this.click;
    const second = click !== null
      && click.action.button === event.button
      && event.at - click.upAt < DOUBLE_CLICK_MS
      && Math.hypot(event.x - click.x, event.y - click.y) < CLICK_SLOP_PX;
    if (!second) this.flushClick(out);
    this.press = {
      x: event.x, y: event.y, at: event.at, tab: event.tab, button: event.button, modifiers: [...event.modifiers],
      target: event.target ?? null, travel: 0, second,
    };
  }

  private onRest(event: RestInputEvent): void {
    if (this.press) return;
    this.rest = event.target ? { since: event.at - REST_PROBE_MS, at: event.at, tab: event.tab, target: event.target } : null;
  }

  private onWheel(event: WheelInputEvent, out: SyncAction[]): void {
    if (this.scroll && this.scroll.tab === event.tab) {
      this.scroll.deltaX += event.deltaX;
      this.scroll.deltaY += event.deltaY;
      this.scroll.lastAt = event.at;
      return;
    }
    this.flushAll(out);
    this.scroll = {
      at: event.at, lastAt: event.at, tab: event.tab, deltaX: event.deltaX, deltaY: event.deltaY, target: event.target ?? null,
    };
  }

  private onKey(event: KeyInputEvent, out: SyncAction[]): void {
    if (event.type !== "down" || MODIFIER_KEYS.has(event.key)) return;
    const chord = event.modifiers.some((modifier) => CHORD_MODIFIERS.includes(modifier));
    if (chord || KEY_ACTION_KEYS.has(event.key)) {
      this.flushAll(out);
      if (event.key === "Tab") this.setFocus("unknown", null);
      return this.emit(out, { kind: "key", at: event.at, leaderTab: event.tab, key: event.key, modifiers: [...event.modifiers] });
    }
    if (event.text === "") return this.flushAll(out);
    this.appendText(event.at, event.tab, event.text, out);
  }

  private appendText(at: number, tab: TabId, text: string, out: SyncAction[]): void {
    if (this.text && this.text.action.leaderTab === tab) {
      this.text.action.text += text;
      this.text.lastAt = at;
      return;
    }
    this.flushAll(out);
    this.text = { action: { kind: "text", at, leaderTab: tab, text, focus: this.focus, target: this.focusTarget }, lastAt: at };
  }

  private onNavigation(event: NavigationInputEvent, out: SyncAction[]): void {
    this.flushAll(out);
    this.setFocus("unknown", null);
    const base = { at: event.at, leaderTab: event.tab, url: event.url };
    if (event.transition === "typed" && event.initiator === "browser") return this.emit(out, { kind: "navigate", ...base });
    const action = historyAction(event.transition);
    if (action && event.initiator === "browser") return this.emit(out, { kind: "history", action, ...base });
    this.emit(out, { kind: "pageNavigation", ...base });
  }

  private onTab(event: TabInputEvent, out: SyncAction[]): void {
    this.flushAll(out);
    const base = { at: event.at, leaderTab: event.tab };
    if (event.type === "activated") {
      this.currentTab = event.tab;
      return;
    }
    if (event.type === "closed") return this.emit(out, { kind: "closeTab", ...base });
    this.currentTab = event.tab;
    if (event.cause === "user") return this.emit(out, { kind: "newTab", ...base, url: null });
    this.emit(out, { kind: "pageTab", ...base, openerTab: event.openerTab });
  }

  private flushAll(out: SyncAction[]): void {
    this.flushClick(out);
    this.flushText(out);
    this.flushScroll(out);
  }

  private flushClick(out: SyncAction[]): void {
    if (!this.click) return;
    const { action } = this.click;
    this.click = null;
    this.emitClick(out, action);
  }

  // A click on a label moves the focus to its field, which the probe does not name.
  private emitClick(out: SyncAction[], action: ClickAction): void {
    const target = action.target;
    if (target?.editable) this.setFocus("click", target);
    else if (target === null || target.tag === "label") this.setFocus("unknown", null);
    else this.setFocus("none", null);
    this.emit(out, action);
  }

  private setFocus(focus: TextFocus, target: TargetDescriptor | null): void {
    this.focus = focus;
    this.focusTarget = target;
  }

  private flushText(out: SyncAction[]): void {
    if (!this.text) return;
    const { action } = this.text;
    this.text = null;
    this.emit(out, action);
  }

  private flushScroll(out: SyncAction[]): void {
    if (!this.scroll) return;
    const { at, tab, deltaX, deltaY, target } = this.scroll;
    this.scroll = null;
    this.emit(out, { kind: "scroll", at, leaderTab: tab, deltaX, deltaY, target });
  }

  private emit(out: SyncAction[], action: SyncAction): void {
    if (action.kind !== "redacted") this.lastRedacted = false;
    if (action.kind !== "unsupported" && action.kind !== "redacted") this.currentTab ??= action.leaderTab;
    out.push(action);
  }
}
