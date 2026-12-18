// The buttons and keys that down gestures hold in one window across calls, as
// the engine keeps them (agent-input-gaps spec 2.8, 2.9, 2.15). A primary
// main-frame commit or a close of the tab of the last held press releases them,
// so does a closed connection, and so does HELD_INPUT_RELEASE_MS with no
// gesture of the window. The fake checks that limit at the next gesture.

import {
  HELD_INPUT_RELEASE_MS,
  type KeyModifier,
  type KeyStroke,
  type PointerButton,
  type TabId,
} from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";

const MODIFIER_KEYS: ReadonlySet<string> = new Set(["Control", "Alt", "Meta", "Shift"]);

interface WindowHold {
  buttons: Set<PointerButton>;
  // In press order.
  keys: string[];
  owner: TabId;
  lastGestureAt: number;
}

export interface HeldSnapshot {
  buttons: PointerButton[];
  keys: string[];
}

export class HeldInputSet {
  private readonly windows = new Map<string, WindowHold>();

  constructor(private readonly now: () => number) {}

  // A gesture of the window starts. A hold idle for the limit is gone first.
  beginGesture(windowId: string): void {
    const hold = this.windows.get(windowId);
    if (hold === undefined) return;
    const now = this.now();
    if (now - hold.lastGestureAt >= HELD_INPUT_RELEASE_MS) this.windows.delete(windowId);
    else hold.lastGestureAt = now;
  }

  snapshot(windowId: string): HeldSnapshot | undefined {
    const hold = this.windows.get(windowId);
    return hold === undefined ? undefined : { buttons: [...hold.buttons], keys: [...hold.keys] };
  }

  // The held modifier keys, which every later event of the window carries.
  modifiers(windowId: string): KeyModifier[] {
    return (this.windows.get(windowId)?.keys ?? []).filter((key): key is KeyModifier => MODIFIER_KEYS.has(key));
  }

  pressButton(windowId: string, tab: TabId, button: PointerButton): void {
    const hold = this.holdFor(windowId, tab);
    if (hold.buttons.has(button)) throw new EngineRpcError("button_held", `the ${button} button is held already in ${windowId}`);
    hold.buttons.add(button);
  }

  releaseButton(windowId: string, button: PointerButton): void {
    const hold = this.windows.get(windowId);
    if (!hold?.buttons.has(button)) throw new EngineRpcError("button_not_held", `the ${button} button is not held in ${windowId}`);
    hold.buttons.delete(button);
    this.dropEmpty(windowId, hold);
  }

  // Checks every down and up stroke against the held keys before any of them
  // plays, as the engine plans a whole gesture before its first event.
  checkStrokes(windowId: string, strokes: readonly KeyStroke[]): void {
    const keys = new Set(this.windows.get(windowId)?.keys ?? []);
    for (const stroke of strokes) {
      if (stroke.type === "down") {
        if (keys.has(stroke.key)) throw new EngineRpcError("key_held", `the key ${stroke.key} is held already in ${windowId}`);
        keys.add(stroke.key);
      } else if (stroke.type === "up") {
        if (!keys.has(stroke.key)) throw new EngineRpcError("key_not_held", `the key ${stroke.key} is not held in ${windowId}`);
        keys.delete(stroke.key);
      }
    }
  }

  pressKey(windowId: string, tab: TabId, key: string): void {
    this.holdFor(windowId, tab).keys.push(key);
  }

  releaseKey(windowId: string, key: string): void {
    const hold = this.windows.get(windowId);
    if (hold === undefined) return;
    hold.keys = hold.keys.filter((held) => held !== key);
    this.dropEmpty(windowId, hold);
  }

  // A primary main-frame commit or a close of the tab of the last held press.
  releaseTab(tab: TabId): void {
    for (const [windowId, hold] of this.windows) if (hold.owner === tab) this.windows.delete(windowId);
  }

  // A tab that holds a button or a key cannot leave its window (tab pin spec D9).
  refuseMove(tab: TabId): void {
    for (const [windowId, hold] of this.windows) {
      if (hold.owner !== tab) continue;
      const [button] = hold.buttons;
      if (button !== undefined) throw new EngineRpcError("button_held", `the ${button} button is held on ${tab} in ${windowId}`);
      throw new EngineRpcError("key_held", `the key ${hold.keys[0] ?? ""} is held on ${tab} in ${windowId}`);
    }
  }

  releaseAll(): void {
    this.windows.clear();
  }

  private holdFor(windowId: string, tab: TabId): WindowHold {
    let hold = this.windows.get(windowId);
    if (hold === undefined) {
      hold = { buttons: new Set(), keys: [], owner: tab, lastGestureAt: this.now() };
      this.windows.set(windowId, hold);
    }
    hold.owner = tab;
    return hold;
  }

  private dropEmpty(windowId: string, hold: WindowHold): void {
    if (hold.buttons.size === 0 && hold.keys.length === 0) this.windows.delete(windowId);
  }
}
