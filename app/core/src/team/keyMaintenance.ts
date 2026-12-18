// Group key upkeep on a core that holds the keys (team-sharing spec 2.6 flows
// 2 to 4). An owner or admin core runs runKeyMaintenance on each poll: it
// wraps the keys the server lists as missing, and it rotates each group marked
// rotation_due to version N+1, wrapped to every remaining machine and to
// recovery. approveMachine wraps every key the machine's user may read.

import {
  effectiveGroupLevel,
  type GroupLevel,
  type KeyWrap,
  type PendingKeysResponse,
  type RecoveryPublicKey,
  type TeamMachine,
  type TeamMember,
  type TeamRole,
  type TeamSubject,
} from "@antidetect/contracts";
import { notFound } from "../errors.ts";
import { generateGroupKey, wrapGroupKey } from "./teamCrypto.ts";
import type { TeamAccount } from "./teamAccount.ts";
import type { TeamHttp } from "./teamHttp.ts";
import type { TeamKeyring } from "./teamKeyring.ts";

export interface KeyMaintenanceDeps {
  http: Pick<TeamHttp, "request">;
  keyring: TeamKeyring;
  account: Pick<TeamAccount, "subject" | "userId">;
  log?: (line: string) => void;
}

export interface KeyMaintenanceResult {
  wrapped: number;
  rotated: string[];
}

interface Reader {
  role: TeamRole;
  grants: Record<string, GroupLevel>;
}

export async function runKeyMaintenance(deps: KeyMaintenanceDeps): Promise<KeyMaintenanceResult> {
  const subject = deps.account.subject();
  if (!subject || !isAdminRole(subject.role)) return { wrapped: 0, rotated: [] };
  const log = deps.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const pending = await deps.http.request<PendingKeysResponse>("GET", "/v1/keys/pending");
  const wraps: KeyWrap[] = [];
  for (const missing of pending.missing) {
    const key = deps.keyring.keyFor(missing.groupId, missing.version);
    if (!key) {
      log(`key maintenance: this core lacks group ${missing.groupId} v${missing.version}; another admin core wraps it`);
      continue;
    }
    wraps.push({
      groupId: missing.groupId,
      version: missing.version,
      machineId: missing.machineId,
      wrapped: wrapGroupKey(missing.machinePublicKey, missing.groupId, missing.version, missing.machineId, key),
    });
  }
  if (wraps.length > 0) await deps.http.request("POST", "/v1/keys/wraps", { wraps });
  const rotated: string[] = [];
  if (pending.rotations.length > 0) {
    const machines = await deps.http.request<TeamMachine[]>("GET", "/v1/machines");
    const readers = membersById(await deps.http.request<TeamMember[]>("GET", "/v1/members"));
    const recoveryKey = await recoveryPublicKey(deps.http);
    for (const rotation of pending.rotations) {
      await rotateGroup(deps, rotation.groupId, rotation.currentVersion + 1, machines, readers, recoveryKey);
      rotated.push(rotation.groupId);
    }
  }
  if (wraps.length > 0 || rotated.length > 0) await deps.keyring.refresh();
  return { wrapped: wraps.length, rotated };
}

// The recovery public key, which an admin core may read too: a wrap to
// recovery needs no recovery secret (spec 2.6).
export async function recoveryPublicKey(http: Pick<TeamHttp, "request">): Promise<string> {
  return (await http.request<RecoveryPublicKey>("GET", "/v1/recovery/public-key")).publicKey;
}

async function rotateGroup(
  deps: KeyMaintenanceDeps,
  groupId: string,
  version: number,
  machines: TeamMachine[],
  readers: Map<string, Reader>,
  recoveryPublicKey: string,
): Promise<void> {
  const key = generateGroupKey();
  const wraps: KeyWrap[] = machines
    .filter((machine) => machine.approvedAt !== null && machine.revokedAt === null)
    .filter((machine) => {
      const reader = readers.get(machine.userId);
      return reader !== undefined && mayRead(reader, groupId);
    })
    .map((machine) => ({
      groupId,
      version,
      machineId: machine.id,
      wrapped: wrapGroupKey(machine.publicKey, groupId, version, machine.id, key),
    }));
  wraps.push({ groupId, version, machineId: null, wrapped: wrapGroupKey(recoveryPublicKey, groupId, version, null, key) });
  await deps.http.request("POST", `/v1/groups/${groupId}/rotate`, { version, wraps });
  deps.keyring.install(groupId, version, key);
}

// Wraps every version of every group key that the machine's user may read,
// then approves the machine (spec 2.6 flow 2).
export async function approveMachine(deps: KeyMaintenanceDeps, machineId: string): Promise<TeamMachine> {
  const machines = await deps.http.request<TeamMachine[]>("GET", "/v1/machines");
  const machine = machines.find((entry) => entry.id === machineId);
  if (!machine) throw notFound(`team machine ${machineId} not found`);
  const reader = await readerOf(deps, machine.userId);
  const wraps: KeyWrap[] = [];
  for (const groupId of deps.keyring.heldGroupIds()) {
    if (!mayRead(reader, groupId)) continue;
    for (const { version, key } of deps.keyring.keysOf(groupId)) {
      wraps.push({ groupId, version, machineId, wrapped: wrapGroupKey(machine.publicKey, groupId, version, machineId, key) });
    }
  }
  return deps.http.request<TeamMachine>("POST", `/v1/machines/${machineId}/approve`, { wraps });
}

async function readerOf(deps: KeyMaintenanceDeps, userId: string): Promise<Reader> {
  const own: TeamSubject | null = userId === deps.account.userId() ? deps.account.subject() : null;
  if (own) return own;
  const reader = membersById(await deps.http.request<TeamMember[]>("GET", "/v1/members")).get(userId);
  if (!reader) throw notFound(`team user ${userId} not found or disabled`);
  return reader;
}

function membersById(members: TeamMember[]): Map<string, Reader> {
  const readers = new Map<string, Reader>();
  for (const member of members) {
    if (member.disabledAt !== null) continue;
    readers.set(member.id, {
      role: member.role,
      grants: Object.fromEntries(member.grants.map((grant) => [grant.groupId, grant.level])),
    });
  }
  return readers;
}

export function mayRead(reader: Reader, groupId: string): boolean {
  return effectiveGroupLevel(reader, groupId) !== null;
}

function isAdminRole(role: TeamRole): boolean {
  return role === "owner" || role === "admin";
}
