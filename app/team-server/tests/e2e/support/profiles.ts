// Profile steps through a core's local API: create, share, launch, stop, and
// read the team field of ProfileSummary (spec 2.3).
import { existsSync } from "node:fs";
import type { ProfileTeamView } from "@antidetect/contracts";
import type { CoreNode } from "./coreNode.ts";
import { TEST_DEVICE_ID } from "./coreNode.ts";
import { HttpCallError, waitFor, type JsonAnswer } from "./http.ts";
import { POLL_WAIT_MS } from "./teamHarness.ts";

export interface ProfileRow {
  id: string;
  name: string;
  tileStatus: string;
  team?: ProfileTeamView | null;
}

export interface NewProfile {
  name: string;
  notes?: string;
  proxy?: { type: "HTTP" | "SOCKS5"; host: string; port: number; username: string; password: string };
}

export async function createProfile(core: CoreNode, input: NewProfile): Promise<string> {
  const created = await core.api.post<{ id: string }>("/api/profiles", { deviceProfileId: TEST_DEVICE_ID, ...input });
  // The tests write session files there; a moved folder must fail here.
  if (!existsSync(core.userDataDir(created.id))) {
    throw new Error(`${core.name} made profile ${created.id} without ${core.userDataDir(created.id)}`);
  }
  return created.id;
}

export async function listProfiles(core: CoreNode): Promise<ProfileRow[]> {
  return core.api.get<ProfileRow[]>("/api/profiles");
}

export async function profileRow(core: CoreNode, id: string): Promise<ProfileRow | undefined> {
  return (await listProfiles(core)).find((row) => row.id === id);
}

export async function teamView(core: CoreNode, id: string): Promise<ProfileTeamView> {
  const row = await profileRow(core, id);
  if (!row) throw new Error(`${core.name} lists no profile ${id}`);
  if (!row.team) throw new Error(`${core.name} shows profile ${id} with no team field`);
  return row.team;
}

export function waitTeam(
  core: CoreNode,
  id: string,
  what: string,
  match: (view: ProfileTeamView, row: ProfileRow) => boolean,
  timeoutMs = POLL_WAIT_MS,
): Promise<ProfileTeamView> {
  return waitFor(`${core.name} profile ${id}: ${what}`, timeoutMs, async () => {
    const row = await profileRow(core, id);
    return row?.team && match(row.team, row) ? row.team : undefined;
  });
}

// The core may still fetch the group key after the poll that brought the
// group; share retries while it answers waiting_key.
export async function shareProfile(core: CoreNode, id: string, groupId: string): Promise<unknown> {
  return waitFor(`${core.name} shares ${id} into ${groupId}`, POLL_WAIT_MS, async () => {
    const answer = await core.api.call("POST", `/api/profiles/${id}/share`, { groupId });
    if (answer.status >= 200 && answer.status < 300) return answer.body ?? {};
    if (codeOf(answer) === "waiting_key") return undefined;
    throw new HttpCallError("POST", `/api/profiles/${id}/share`, answer.status, answer.body);
  });
}

export function launch(core: CoreNode, id: string): Promise<JsonAnswer> {
  return core.api.call("POST", `/api/profiles/${id}/launch`, { display: "hidden" });
}

export async function launchOk(core: CoreNode, id: string): Promise<unknown> {
  const answer = await launch(core, id);
  if (answer.status !== 200) throw new HttpCallError("POST", `/api/profiles/${id}/launch`, answer.status, answer.body);
  return answer.body;
}

export async function stopOk(core: CoreNode, id: string): Promise<void> {
  await core.api.post(`/api/profiles/${id}/stop`);
}

export function waitRunning(core: CoreNode, id: string, running: boolean, timeoutMs = POLL_WAIT_MS): Promise<ProfileRow> {
  return waitFor(`${core.name} profile ${id} running=${running}`, timeoutMs, async () => {
    const row = await profileRow(core, id);
    return row && (row.tileStatus === "running") === running ? row : undefined;
  });
}

// After a stop: the upload committed and the run lock is free.
export function waitSynced(core: CoreNode, id: string, timeoutMs = POLL_WAIT_MS): Promise<ProfileTeamView> {
  return waitTeam(core, id, "synced with the lock free", (view) => view.sync.state === "synced" && view.lock.state === "free", timeoutMs);
}

export function codeOf(answer: JsonAnswer): string | undefined {
  const body = answer.body as { code?: unknown } | null;
  return typeof body?.code === "string" ? body.code : undefined;
}
