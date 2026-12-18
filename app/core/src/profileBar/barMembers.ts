// The setOneWindow calls of the group (one-window spec 2.2, 2.12, 2.14, 2.15). A member that joins
// gets the bar view, the dock side and the app id, and its event loop. A member that leaves gets
// enabled false, then comes back on the desktop. An engine that answers unknown_method stays a
// separate window and is listed in needsEngine. The app id can follow the number of members,
// so identify sends it again to each member whose app id changed.

import { PROFILE_BAR_PAGE, type ProfileBarDock } from "@antidetect/contracts";
import { lacksEngineMethod } from "../extensionEngineGate.ts";
import type { LaunchedSession } from "../sessionManager.ts";
import type { BarGroup } from "./barGroup.ts";
import type { BarKeys } from "./barKeys.ts";
import type { BarSwitch } from "./barSwitch.ts";

export interface BarMembersDeps {
  group: BarGroup;
  keys: BarKeys;
  moves: BarSwitch;
  dock: () => ProfileBarDock;
  // The core's HTTP port, null before the listener is bound.
  corePort: () => number | null;
  // The app id of the members, from the profile ids of the group in tab order.
  appIdFor: (profileIds: readonly string[]) => Promise<string>;
  log: (line: string) => void;
}

export interface BarMembers {
  // False when the engine has no setOneWindow.
  join(session: LaunchedSession): Promise<boolean>;
  leave(session: LaunchedSession, toDesktop: boolean): Promise<void>;
  // Sends setOneWindow again to each member whose app id no longer fits the group.
  identify(): Promise<void>;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createBarMembers(deps: BarMembersDeps): BarMembers {
  const { group, log } = deps;
  // The app id that each member's engine last took.
  const appIds = new Map<string, string>();

  function barUrl(profileId: string): string {
    const port = deps.corePort();
    if (port === null) throw new Error("the core has no listen port yet, so the bar view has no URL");
    return `http://127.0.0.1:${port}${PROFILE_BAR_PAGE}?host=${encodeURIComponent(profileId)}`;
  }

  // The profile stays a separate window. A person's launch that started off the desktop shows.
  async function needsEngine(session: LaunchedSession): Promise<void> {
    const id = session.profileId;
    log(`profile bar: the engine of profile ${id} has no setOneWindow; it stays a separate window`);
    group.needsEngine.add(id);
    group.tabs.remove(id);
    if (group.onDesktop(id) === false && session.agentSession !== true) await deps.moves.presence(session, true);
  }

  async function groupAppId(joining: string): Promise<string> {
    const ids = group.members().map((member) => member.profileId);
    return deps.appIdFor(ids.includes(joining) ? ids : [...ids, joining]);
  }

  async function enable(session: LaunchedSession, appId: string): Promise<void> {
    const id = session.profileId;
    const answer = await session.controller.call("setOneWindow", { enabled: true, barUrl: barUrl(id), dock: deps.dock(), appId });
    appIds.set(id, appId);
    group.setOnDesktop(id, answer.onDesktop);
  }

  return {
    async join(session) {
      const id = session.profileId;
      try {
        await enable(session, await groupAppId(id));
      } catch (error) {
        if (!lacksEngineMethod(error)) throw error;
        await needsEngine(session);
        return false;
      }
      try {
        await deps.keys.enable(session);
      } catch (error) {
        log(`profile bar: the keys of profile ${id} failed: ${errorText(error)}`);
      }
      return true;
    },
    async leave(session, toDesktop) {
      const id = session.profileId;
      appIds.delete(id);
      if (!group.needsEngine.has(id)) {
        try {
          await session.controller.call("setOneWindow", { enabled: false });
        } catch (error) {
          log(`profile bar: setOneWindow off for profile ${id} failed: ${errorText(error)}`);
        }
      }
      if (toDesktop) await deps.moves.presence(session, true);
      try {
        await deps.keys.disable(session);
      } catch (error) {
        log(`profile bar: the keys off of profile ${id} failed: ${errorText(error)}`);
      }
    },
    async identify() {
      const members = group.members();
      if (members.length === 0) return;
      const appId = await deps.appIdFor(members.map((member) => member.profileId));
      for (const session of members) {
        if (appIds.get(session.profileId) === appId) continue;
        try {
          await enable(session, appId);
        } catch (error) {
          log(`profile bar: the app id ${appId} of profile ${session.profileId} failed: ${errorText(error)}`);
        }
      }
    },
  };
}
