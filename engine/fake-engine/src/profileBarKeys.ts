// The reserved keys and the window events of the profile bar in the fake engine
// (engine-ipc.md "Profile bar keys"). While the flag is on, a person key with
// Control and Alt only, on "1" to "9", "PageDown" or "PageUp", goes to this ring
// and to no other ring. A window event goes to the ring whatever the flag.

import type {
  DistributiveOmit,
  ProfileBarKeyEvent,
  ReadProfileBarKeysParams,
  ReadProfileBarKeysResult,
} from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import type { PersonInput } from "./inputRing.ts";
import { SeqFeed } from "./seqFeed.ts";

export const PROFILE_BAR_KEY_RING_ENTRIES = 64;

// The test-only requests that put the window events of one-window-in-engine spec 2.4 and 2.6 in
// the ring. They are not in ENGINE_METHODS.
export const FAKE_WINDOW_CLOSE_METHOD = "fakeWindowClose";
export const FAKE_TAB_CLOSE_METHOD = "fakeTabClose";
export const FAKE_BAR_INPUT_METHOD = "fakeBarInput";
export const FAKE_SHOW_MAIN_METHOD = "fakeShowMain";
export const FAKE_EXITING_METHOD = "fakeExiting";

type BarAction = DistributiveOmit<ProfileBarKeyEvent, "seq" | "at">;
type PersonKey = Extract<PersonInput, { kind: "key" }>;

function actionOf(key: string): BarAction | null {
  if (key === "PageDown") return { action: "next" };
  if (key === "PageUp") return { action: "previous" };
  if (/^[1-9]$/.test(key)) return { action: "index", index: Number(key) };
  return null;
}

function reservedAction(event: PersonKey): BarAction | null {
  const modifiers = new Set(event.modifiers);
  const onlyControlAlt = modifiers.has("Control") && modifiers.has("Alt") && !modifiers.has("Shift") && !modifiers.has("Meta");
  return onlyControlAlt ? actionOf(event.key) : null;
}

export class ProfileBarKeys {
  private enabled = false;
  private readonly feed: SeqFeed<ProfileBarKeyEvent>;
  // The reserved keys that are down, so a repeated "down" gives no event.
  private readonly held = new Set<string>();

  constructor(now: () => number) {
    this.feed = new SeqFeed<ProfileBarKeyEvent>(PROFILE_BAR_KEY_RING_ENTRIES, now);
  }

  set(enabled: unknown): { enabled: boolean } {
    if (typeof enabled !== "boolean") throw new EngineRpcError("invalid_argument", `enabled must be true or false, got ${String(enabled)}`);
    this.enabled = enabled;
    return { enabled };
  }

  // True when the event goes to no page and to no input ring.
  reserves(event: PersonInput): boolean {
    return this.enabled && event.kind === "key" && reservedAction(event) !== null;
  }

  // Runs for each person event in order. A reserved "down" adds an event, and
  // any key "up" ends the hold of its key.
  observe(event: PersonInput): void {
    if (event.kind !== "key") return;
    if (event.type === "up") {
      this.held.delete(event.key);
      return;
    }
    const action = this.enabled ? reservedAction(event) : null;
    if (action === null) return;
    const repeat = (event as { repeat?: unknown }).repeat === true;
    if (repeat || this.held.has(event.key)) return;
    this.held.add(event.key);
    this.feed.append(action);
  }

  // A window event of the engine. It reaches the ring with the keys off too.
  report(action: BarAction): void {
    this.feed.append(action);
  }

  read(params: ReadProfileBarKeysParams): Promise<ReadProfileBarKeysResult> {
    return this.feed.read(params);
  }

  // A new session: the flag off, an empty ring and seq from 1.
  reset(): void {
    this.enabled = false;
    this.held.clear();
    this.feed.reset();
  }
}
