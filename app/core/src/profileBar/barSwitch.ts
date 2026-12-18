// The desktop presence of the group members (one-window spec 2.3, 2.4, 2.16). One promise chain
// runs every switch, hide and settle in order, so no two of them interleave their engine calls.
// A switch takes the place of the last shown member, shows the new member with the activation
// token, then takes every other member off the desktop.

import type { ProfileBarNotice } from "@antidetect/contracts";
import { lacksEngineMethod } from "../extensionEngineGate.ts";
import type { LaunchedSession } from "../sessionManager.ts";
import type { BarGroup, ExitPlace } from "./barGroup.ts";

export interface BarSwitchDeps {
  group: BarGroup;
  notice: (code: ProfileBarNotice) => void;
  log: (line: string) => void;
}

export interface BarSwitch {
  // Runs work after every earlier one. Its result or error goes to the caller only.
  serial<T>(work: () => Promise<T>): Promise<T>;
  // Makes target the active member on the desktop. False when the desktop did not activate it,
  // which also raises the notice activation_failed.
  show(target: LaunchedSession, token: string | undefined): Promise<boolean>;
  presence(session: LaunchedSession, onDesktop: boolean): Promise<void>;
  activate(session: LaunchedSession, token: string | undefined): Promise<boolean>;
  // Every member off the desktop (D6).
  hideAll(): Promise<void>;
  // At most one member on the desktop: the active one, else the first in tab order (D16).
  settle(): Promise<void>;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createBarSwitch(deps: BarSwitchDeps): BarSwitch {
  const { group, log } = deps;
  let chain: Promise<unknown> = Promise.resolve();

  function serial<T>(work: () => Promise<T>): Promise<T> {
    const result = chain.then(work);
    chain = result.catch(() => undefined);
    return result;
  }

  async function presence(session: LaunchedSession, onDesktop: boolean): Promise<void> {
    const id = session.profileId;
    try {
      group.setOnDesktop(id, (await session.controller.call("setDesktopPresence", { onDesktop })).onDesktop);
    } catch (error) {
      if (lacksEngineMethod(error)) group.setOnDesktop(id, true);
      log(`profile bar: onDesktop ${String(onDesktop)} for profile ${id} failed: ${errorText(error)}`);
    }
  }

  // An engine before activateWindow answers unknown_method (A5).
  async function activate(session: LaunchedSession, token: string | undefined): Promise<boolean> {
    let activated = false;
    try {
      activated = (await session.controller.call("activateWindow", token === undefined ? {} : { token })).activated;
    } catch (error) {
      log(`profile bar: the activation of profile ${session.profileId} failed: ${errorText(error)}`);
    }
    return activated;
  }

  // The exit place of an engine that quit, else the bounds and state of a running one.
  async function placeOf(sourceId: string): Promise<ExitPlace | undefined> {
    const exit = group.takeExit(sourceId);
    if (exit) return exit;
    const source = group.session(sourceId);
    if (!source) return undefined;
    try {
      const read = await source.controller.call("getWindowBounds", {});
      return { bounds: read.restoredBounds, state: read.state };
    } catch (error) {
      log(`profile bar: reading the window of profile ${sourceId} failed: ${errorText(error)}`);
      return undefined;
    }
  }

  async function takePlace(target: LaunchedSession, sourceId: string): Promise<void> {
    const place = await placeOf(sourceId);
    if (!place) return;
    try {
      const placed = await target.controller.call("setWindowBounds", { bounds: place.bounds, state: place.state });
      if (!placed.positioned) deps.notice("placement_unsupported");
    } catch (error) {
      log(`profile bar: placing the window of profile ${target.profileId} failed: ${errorText(error)}`);
    }
  }

  async function offExcept(keep: LaunchedSession | null): Promise<void> {
    for (const member of group.members()) {
      if (member !== keep && group.onDesktop(member.profileId) !== false) await presence(member, false);
    }
  }

  return {
    serial,
    presence,
    activate,
    async show(target, token) {
      const id = target.profileId;
      const sourceId = group.lastShownId;
      group.tabs.activeId = id;
      group.hidden = false;
      if (sourceId !== null && sourceId !== id) await takePlace(target, sourceId);
      if (group.onDesktop(id) !== true) await presence(target, true);
      const activated = await activate(target, token);
      if (!activated) deps.notice("activation_failed");
      group.lastShownId = id;
      await offExcept(target);
      return activated;
    },
    async hideAll() {
      group.hidden = true;
      await offExcept(null);
    },
    async settle() {
      const members = group.members();
      if (members.length === 0) {
        group.hidden = false;
        return;
      }
      const shown = members.filter((member) => group.onDesktop(member.profileId) !== false);
      if (group.hidden) return offExcept(null);
      const keep = shown.find((member) => member.profileId === group.tabs.activeId) ?? shown[0];
      // No member on the desktop: only a person's show or switch brings one back (D11).
      if (!keep) {
        group.hidden = true;
        return;
      }
      group.tabs.activeId = keep.profileId;
      group.lastShownId = keep.profileId;
      await offExcept(keep);
    },
  };
}
