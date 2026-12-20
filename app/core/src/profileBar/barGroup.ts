// The facts of the one-window group that the core owns (one-window spec 2.16, D16): the tabs, the
// shown or hidden flag, the member that was last on the desktop, and the desktop presence of each
// member as its engine last answered it. The desktop owns the bounds and the minimize state.
// These facts describe this core's own engines on this desktop, so they stay in process memory.

import type { WindowBounds, WindowShowState } from "@antidetect/contracts";
import type { LaunchedSession, SessionManager } from "../sessionManager.ts";
import { BarTabs } from "./barTabs.ts";

// The place of the last active window of an engine that quit by Exit (spec 2.6).
export interface ExitPlace {
  bounds: WindowBounds;
  state: WindowShowState;
}

export class BarGroup {
  readonly tabs = new BarTabs();
  // Every member is off the desktop, for example after a close while the profile has two or more
  // normal windows.
  hidden = false;
  // The member whose window the next shown member takes the place of.
  lastShownId: string | null = null;
  // Profiles whose engine answered unknown_method to setOneWindow (D15).
  readonly needsEngine = new Set<string>();
  private readonly presence = new Map<string, boolean>();
  private readonly exits = new Map<string, ExitPlace>();

  constructor(
    private readonly sessions: Pick<SessionManager, "get">,
    private readonly inSync: (profileId: string) => boolean,
  ) {}

  session(id: string): LaunchedSession | undefined {
    return this.sessions.get(id);
  }

  // A running, visible tab outside a window sync, with an engine that has setOneWindow.
  member(id: string): LaunchedSession | undefined {
    const session = this.sessions.get(id);
    if (session?.display !== "visible" || this.tabs.find(id)?.state !== "running") return undefined;
    return this.inSync(id) || this.needsEngine.has(id) ? undefined : session;
  }

  // The members in tab order.
  members(): LaunchedSession[] {
    return this.tabs.list().flatMap((tab) => {
      const session = this.member(tab.id);
      return session ? [session] : [];
    });
  }

  // undefined when no engine answer is known.
  onDesktop(id: string): boolean | undefined {
    return this.presence.get(id);
  }

  setOnDesktop(id: string, onDesktop: boolean): void {
    this.presence.set(id, onDesktop);
  }

  putExit(id: string, place: ExitPlace): void {
    this.exits.set(id, place);
  }

  // The exit place once.
  takeExit(id: string): ExitPlace | undefined {
    const place = this.exits.get(id);
    this.exits.delete(id);
    return place;
  }

  // The end of a session: no engine fact of it holds. The exit place stays for the switch that
  // follows the exit, and a new session of the profile takes it away.
  forget(id: string): void {
    this.presence.delete(id);
    this.needsEngine.delete(id);
  }

  reset(): void {
    this.tabs.clear();
    this.hidden = false;
    this.lastShownId = null;
    this.needsEngine.clear();
    this.presence.clear();
    this.exits.clear();
  }
}
