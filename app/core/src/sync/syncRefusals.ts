// The refusals of a sync start, an add and a control (window-synchronizer spec 2.12, D4, D13,
// D21). Each throws an HttpError whose code the Sync screen and an agent branch on. The checks
// read only the session map and each profile's device form factor, so they run before any
// engine call.

import { HttpError, conflict, unprocessable } from "../errors.ts";
import type { LaunchedSession } from "../sessionManager.ts";
import { MAX_FOLLOWERS } from "./syncTypes.ts";

export interface RefusalDeps {
  session(profileId: string): LaunchedSession | undefined;
  // navigator.userAgentData.mobile of the profile's device config (D4).
  isMobile(profileId: string): Promise<boolean>;
  nameOf(profileId: string): Promise<string>;
}

export function syncActive(leaderName: string): HttpError {
  return conflict(`a sync led by ${leaderName} is running; stop it first`, { code: "sync_active" });
}

export function noSync(): HttpError {
  return conflict("no sync is running; start one on the Sync screen", { code: "no_sync" });
}

export function engineUnsupported(name: string): HttpError {
  return unprocessable(`the engine of ${name} does not support the window synchronizer; update the engine`, {
    code: "engine_unsupported",
  });
}

export function notAFollower(profileId: string): HttpError {
  return new HttpError(404, `profile ${profileId} is not a follower of the running sync`, { code: "no_such_follower" });
}

export function invalidSyncArgument(message: string): HttpError {
  return new HttpError(400, message, { code: "invalid_argument" });
}

export async function checkLeader(deps: RefusalDeps, leaderId: string): Promise<LaunchedSession> {
  const session = deps.session(leaderId);
  const name = await deps.nameOf(leaderId);
  if (!session) throw unprocessable(`the leader ${name} is not running; launch it visible first`, { code: "leader_not_running" });
  if (session.display === "hidden") {
    throw unprocessable(`the leader ${name} runs hidden; a person needs its window, so show it first`, { code: "leader_hidden" });
  }
  return session;
}

export function checkFollowerCount(count: number): void {
  if (count > MAX_FOLLOWERS) {
    throw unprocessable(`a sync holds at most ${MAX_FOLLOWERS} followers; ${count} were picked`, { code: "too_many_followers" });
  }
}

export async function checkFollower(deps: RefusalDeps, leaderId: string, followerId: string): Promise<void> {
  if (followerId === leaderId) {
    throw unprocessable(`${await deps.nameOf(leaderId)} is the leader and cannot also follow`, { code: "follower_is_leader" });
  }
  const [leaderMobile, followerMobile] = await Promise.all([deps.isMobile(leaderId), deps.isMobile(followerId)]);
  if (leaderMobile === followerMobile) return;
  const [leaderName, followerName] = await Promise.all([deps.nameOf(leaderId), deps.nameOf(followerId)]);
  const form = (mobile: boolean) => (mobile ? "a mobile" : "a desktop");
  throw unprocessable(
    `${followerName} has ${form(followerMobile)} device and the leader ${leaderName} has ${form(leaderMobile)} device; a sync keeps one form factor`,
    { code: "form_factor_mismatch" },
  );
}

// Every rule of a start that needs no engine call, in the order of spec 2.12.
export async function checkStart(deps: RefusalDeps, leaderId: string, followerIds: readonly string[]): Promise<void> {
  if (followerIds.length === 0) throw invalidSyncArgument("a sync needs at least one follower");
  if (new Set(followerIds).size !== followerIds.length) throw invalidSyncArgument("a follower is listed twice");
  checkFollowerCount(followerIds.length);
  if (followerIds.includes(leaderId)) {
    throw unprocessable(`${await deps.nameOf(leaderId)} is the leader and cannot also follow`, { code: "follower_is_leader" });
  }
  await checkLeader(deps, leaderId);
  for (const followerId of followerIds) await checkFollower(deps, leaderId, followerId);
}
