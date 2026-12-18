// The event ring of the profile bar (one-window spec 2.4, 2.6): the reserved keys, a press in the
// bar view, a request for the home screen, a close of the window and an Exit. Each member gets
// setProfileBarKeys on and one long-poll loop over readProfileBarKeys. A loop ends with its
// session or with the mode change. An engine before the methods answers unknown_method.

import type { ProfileBarKeyEvent } from "@antidetect/contracts";
import { lacksEngineMethod } from "../extensionEngineGate.ts";
import type { LaunchedSession } from "../sessionManager.ts";

export const PROFILE_BAR_KEY_WAIT_MS = 25_000;

export interface BarKeysDeps {
  // True while the session runs and the mode is one-window.
  isLive: (session: LaunchedSession) => boolean;
  onKey: (event: ProfileBarKeyEvent, session: LaunchedSession) => void;
  log: (line: string) => void;
  waitMs?: number;
}

export interface BarKeys {
  enable(session: LaunchedSession): Promise<void>;
  disable(session: LaunchedSession): Promise<void>;
  // Resolves when the loops of the profile's sessions ended, or at once with no loop.
  whenEnded(profileId: string): Promise<void>;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createBarKeys(deps: BarKeysDeps): BarKeys {
  const waitMs = deps.waitMs ?? PROFILE_BAR_KEY_WAIT_MS;
  // The cursor stays with the session, so a mode change back reads no old event again.
  const cursors = new WeakMap<LaunchedSession, number>();
  // One token per loop: a loop that a mode change ended stops at its next answer, even when a
  // new loop of the same session started meanwhile.
  const loops = new Map<LaunchedSession, symbol>();
  const ended = new Map<LaunchedSession, Promise<void>>();

  // The events of the last answer go out also when the engine has just exited, as the exiting
  // event comes right before the exit.
  async function readLoop(session: LaunchedSession, token: symbol): Promise<void> {
    const current = () => loops.get(session) === token;
    try {
      while (current() && deps.isLive(session)) {
        const result = await session.controller.call("readProfileBarKeys", { since: cursors.get(session) ?? 0, waitMs });
        if (!current()) return;
        cursors.set(session, result.cursor);
        for (const event of result.events) deps.onKey(event, session);
      }
    } catch (error) {
      // A read in flight fails when its engine stops. That ends the loop with no log line.
      if (!deps.isLive(session)) return;
      const reason = lacksEngineMethod(error) ? "the engine has no readProfileBarKeys" : errorText(error);
      deps.log(`profile bar: the key loop of profile ${session.profileId} ended: ${reason}`);
    } finally {
      if (loops.get(session) === token) loops.delete(session);
    }
  }

  async function send(session: LaunchedSession, enabled: boolean): Promise<boolean> {
    try {
      await session.controller.call("setProfileBarKeys", { enabled });
      return true;
    } catch (error) {
      if (!lacksEngineMethod(error)) throw error;
      deps.log(`profile bar: the engine of profile ${session.profileId} has no setProfileBarKeys; the bar keys stay off`);
      return false;
    }
  }

  return {
    async enable(session) {
      if (!(await send(session, true)) || loops.has(session)) return;
      const token = Symbol(session.profileId);
      loops.set(session, token);
      const loop = readLoop(session, token).finally(() => {
        if (ended.get(session) === loop) ended.delete(session);
      });
      ended.set(session, loop);
    },
    async whenEnded(profileId) {
      await Promise.all([...ended].filter(([session]) => session.profileId === profileId).map(([, loop]) => loop));
    },
    async disable(session) {
      loops.delete(session);
      await send(session, false);
    },
  };
}
