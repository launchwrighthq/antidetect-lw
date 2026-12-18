// The team administration calls of the local core (team-sharing spec 2.3, 2.5,
// 2.6): members, grants, invites, machines, groups and agent tokens. Each one
// passes through to the server with the user's session. The core adds what
// only it can: key fingerprints, group names it decrypts, and the key wraps of
// a new group.

import { randomUUID } from "node:crypto";
import type {
  AgentTokenRecord,
  CreateInviteResponse,
  CreateTokenRequest,
  CreateTokenResponse,
  GroupGrant,
  KeyWrap,
  TeamGroup,
  TeamMachine,
  TeamMember,
  TeamRole,
  UpdateMemberRequest,
} from "@antidetect/contracts";
import { approveMachine, mayRead, recoveryPublicKey } from "./keyMaintenance.ts";
import { encryptName, generateGroupKey, keyFingerprint, wrapGroupKey } from "./teamCrypto.ts";
import type { TeamAccount } from "./teamAccount.ts";
import type { TeamHttp } from "./teamHttp.ts";
import type { TeamKeyring } from "./teamKeyring.ts";

export interface TeamMachineView extends TeamMachine {
  fingerprint: string;
}

export interface TeamGroupView {
  id: string;
  name: string | null;
  isDefault: boolean;
  keyVersion: number;
  rotationDue: boolean;
  hasKey: boolean;
}

export interface TeamAdmin {
  listMembers(): Promise<TeamMember[]>;
  updateMember(userId: string, patch: UpdateMemberRequest): Promise<TeamMember>;
  removeMember(userId: string): Promise<void>;
  setGrants(userId: string, grants: GroupGrant[]): Promise<TeamMember>;
  createInvite(role: TeamRole): Promise<CreateInviteResponse>;
  listMachines(): Promise<TeamMachineView[]>;
  approveMachine(machineId: string): Promise<TeamMachineView>;
  revokeMachine(machineId: string): Promise<TeamMachineView>;
  listGroups(): Promise<TeamGroupView[]>;
  createGroup(name: string): Promise<TeamGroupView>;
  listTokens(): Promise<AgentTokenRecord[]>;
  createToken(request: CreateTokenRequest): Promise<CreateTokenResponse>;
  revokeToken(tokenId: string): Promise<void>;
}

export interface TeamAdminDeps {
  http: Pick<TeamHttp, "request">;
  keyring: TeamKeyring;
  account: Pick<TeamAccount, "subject" | "userId">;
}

export function createTeamAdmin(deps: TeamAdminDeps): TeamAdmin {
  const { http, keyring } = deps;
  const id = (value: string) => encodeURIComponent(value);

  function groupView(group: TeamGroup): TeamGroupView {
    return {
      id: group.id,
      name: keyring.groupName(group.id),
      isDefault: group.isDefault,
      keyVersion: group.keyVersion,
      rotationDue: group.rotationDue,
      hasKey: keyring.currentKey(group.id) !== null,
    };
  }

  return {
    listMembers: () => http.request<TeamMember[]>("GET", "/v1/members"),
    updateMember: (userId, patch) => http.request<TeamMember>("PATCH", `/v1/members/${id(userId)}`, patch),
    removeMember: (userId) => http.request<void>("DELETE", `/v1/members/${id(userId)}`),
    setGrants: (userId, grants) => http.request<TeamMember>("PUT", `/v1/members/${id(userId)}/grants`, { grants }),
    createInvite: (role) => http.request<CreateInviteResponse>("POST", "/v1/invites", { role }),
    async listMachines() {
      return (await http.request<TeamMachine[]>("GET", "/v1/machines")).map(withFingerprint);
    },
    async approveMachine(machineId) {
      return withFingerprint(await approveMachine(deps, machineId));
    },
    async revokeMachine(machineId) {
      return withFingerprint(await http.request<TeamMachine>("POST", `/v1/machines/${id(machineId)}/revoke`));
    },
    async listGroups() {
      return (await http.request<TeamGroup[]>("GET", "/v1/groups")).map(groupView);
    },
    async createGroup(name) {
      const groupId = randomUUID();
      const key = generateGroupKey();
      const wraps = await newGroupWraps(deps, groupId, key);
      const group = await http.request<TeamGroup>("POST", "/v1/groups", {
        id: groupId,
        nameCt: encryptName(key, groupId, name),
        isDefault: false,
        wraps,
      });
      keyring.install(groupId, 1, key);
      await keyring.refresh();
      return groupView(group);
    },
    listTokens: () => http.request<AgentTokenRecord[]>("GET", "/v1/tokens"),
    createToken: (request) => http.request<CreateTokenResponse>("POST", "/v1/tokens", request),
    revokeToken: (tokenId) => http.request<void>("DELETE", `/v1/tokens/${id(tokenId)}`),
  };
}

// A new group is readable by owners and admins only until a grant adds a member.
async function newGroupWraps(deps: TeamAdminDeps, groupId: string, key: Buffer): Promise<KeyWrap[]> {
  const machines = await deps.http.request<TeamMachine[]>("GET", "/v1/machines");
  const members = await deps.http.request<TeamMember[]>("GET", "/v1/members");
  const recoveryKey = await recoveryPublicKey(deps.http);
  const readers = new Set(
    members.filter((member) => member.disabledAt === null && mayRead({ role: member.role, grants: {} }, groupId)).map((member) => member.id),
  );
  const wraps: KeyWrap[] = machines
    .filter((machine) => machine.approvedAt !== null && machine.revokedAt === null && readers.has(machine.userId))
    .map((machine) => ({ groupId, version: 1, machineId: machine.id, wrapped: wrapGroupKey(machine.publicKey, groupId, 1, machine.id, key) }));
  wraps.push({ groupId, version: 1, machineId: null, wrapped: wrapGroupKey(recoveryKey, groupId, 1, null, key) });
  return wraps;
}

function withFingerprint(machine: TeamMachine): TeamMachineView {
  return { ...machine, fingerprint: keyFingerprint(machine.publicKey) };
}
