// The team account of this core: the five states of team-sharing spec 2.3, the
// bootstrap, invite, login and recovery flows of 2.4 and 2.6. The state comes
// from the stored account, the keyring and the last server contact, so it
// survives a restart. A 401 from the server signs this core out (2.4 step 4).

import { randomUUID } from "node:crypto";
import {
  TEAM_ONLINE_WINDOW_SECONDS,
  type HealthResponse,
  type KeyWrap,
  type LoginResponse,
  type MeResponse,
  type RecoveryBundle,
  type TeamState,
  type TeamStatus,
  type TeamSubject,
} from "@antidetect/contracts";
import type { Db } from "@antidetect/profiles";
import type { KeychainStore } from "@antidetect/proxy";
import { HttpError, badRequest, conflict } from "../errors.ts";
import {
  encryptName,
  generateGroupKey,
  generateMachineKeyPair,
  generateRecoveryCode,
  keyFingerprint,
  openRecoveryKey,
  publicKeyOf,
  sealRecoveryKey,
  TeamDecryptError,
  unwrapGroupKey,
  wrapGroupKey,
} from "./teamCrypto.ts";
import { TeamAccountStore, type TeamAccountRecord } from "./teamAccountStore.ts";
import { createTeamHttp, TeamUnreachableError, type TeamHttp } from "./teamHttp.ts";
import { createTeamKeyring, type TeamKeyring } from "./teamKeyring.ts";

export const DEFAULT_GROUP_NAME = "Default";

export interface SetupInput {
  serverUrl: string;
  setupToken: string;
  email: string;
  password: string;
  machineName: string;
}

export interface JoinInput {
  serverUrl: string;
  inviteCode: string;
  email: string;
  password: string;
  machineName: string;
}

export interface SignInInput {
  email: string;
  password: string;
  machineName: string;
}

export interface TeamAccount {
  status(): TeamStatus;
  // Loads the cached group keys; the core calls it once before it serves /api.
  init(): Promise<void>;
  connect(serverUrl: string): Promise<TeamStatus>;
  setup(input: SetupInput): Promise<{ recoveryCode: string }>;
  join(input: JoinInput): Promise<TeamStatus>;
  signIn(input: SignInInput): Promise<TeamStatus>;
  signOut(): Promise<TeamStatus>;
  recover(recoveryCode: string): Promise<{ groups: number }>;
  // GET /v1/me and the keyring; a task of the team poller.
  refresh(): Promise<void>;
  subject(): TeamSubject | null;
  userId(): string | null;
  machineId(): string | null;
  requireOnline(): void;
  isTeamActive(): boolean;
}

export interface TeamAccountDeps {
  store: TeamAccountStore;
  http: TeamHttp;
  keyring: TeamKeyring;
  now?: () => Date;
}

export function createTeamAccount(deps: TeamAccountDeps): TeamAccount {
  const { store, http, keyring } = deps;
  const now = deps.now ?? (() => new Date());

  http.onUnauthorized(() => {
    markSignedOut().catch((error: unknown) => {
      process.stderr.write(`team sign-out after 401 failed: ${error instanceof Error ? error.message : String(error)}\n`);
    });
  });

  async function markSignedOut(): Promise<void> {
    if (store.read()) store.update({ userId: null, role: null, grants: {} });
    await store.setSessionToken(null);
  }

  function state(record: TeamAccountRecord | null): TeamState {
    if (!record) return "off";
    if (!record.userId) return "signed_out";
    if (!record.approved || !keyring.hasAnyKey()) return "pending_approval";
    const contact = http.lastContactAt();
    const failure = http.lastFailureAt();
    if (!contact) return "offline";
    if (failure && failure.getTime() >= contact.getTime()) return "offline";
    return now().getTime() - contact.getTime() <= TEAM_ONLINE_WINDOW_SECONDS * 1000 ? "online" : "offline";
  }

  function status(): TeamStatus {
    const record = store.read();
    const contact = http.lastContactAt();
    return {
      state: state(record),
      serverUrl: record?.serverUrl ?? null,
      user: record?.userId ? { id: record.userId, email: record.email ?? "" } : null,
      role: record?.userId ? record.role : null,
      machine:
        record?.machineId && record.machinePublicKey
          ? {
              id: record.machineId,
              name: record.machineName ?? "",
              fingerprint: keyFingerprint(record.machinePublicKey),
              approved: record.approved,
            }
          : null,
      lastContactAt: contact ? contact.toISOString() : null,
    };
  }

  async function connect(serverUrl: string): Promise<TeamStatus> {
    const url = normalizeServerUrl(serverUrl);
    const current = store.read();
    if (current?.userId && current.serverUrl !== url) {
      throw conflict(`signed in to ${current.serverUrl}; sign out before you connect to ${url}`, { code: "stop_first" });
    }
    await http.request<HealthResponse>("GET", "/v1/health", undefined, { auth: false, serverUrl: url });
    if (current?.serverUrl === url) return status();
    if (current) keyring.clear();
    store.write({
      serverUrl: url,
      userId: null,
      email: null,
      role: null,
      grants: {},
      machineId: current?.machineId ?? null,
      machineName: current?.machineName ?? null,
      machinePublicKey: current?.machinePublicKey ?? null,
      approved: false,
    });
    return status();
  }

  async function machineEnrollment(machineName: string): Promise<{ name: string; publicKey: string; os: string }> {
    let privateKey = await store.machineKey();
    if (!privateKey) {
      privateKey = generateMachineKeyPair().privateKey;
      await store.setMachineKey(privateKey);
    }
    return { name: requireText(machineName, "machineName"), publicKey: publicKeyOf(privateKey), os: process.platform };
  }

  async function enroll(path: string, body: Record<string, unknown>, machineName: string): Promise<LoginResponse> {
    const machine = await machineEnrollment(machineName);
    const answer = await http.request<LoginResponse>("POST", path, { ...body, machine }, { auth: false });
    await store.setSessionToken(answer.sessionToken);
    store.update({
      userId: answer.user.id,
      email: answer.user.email,
      role: answer.user.role,
      grants: {},
      machineId: answer.machine.id,
      machineName: answer.machine.name,
      machinePublicKey: machine.publicKey,
      approved: answer.machine.approved,
    });
    return answer;
  }

  async function refresh(): Promise<void> {
    if (!store.read()?.userId) return;
    const me = await http.request<MeResponse>("GET", "/v1/me");
    if (me.machine.revoked) {
      await markSignedOut();
      return;
    }
    store.update({ role: me.role, grants: me.grants, approved: me.machine.approved, email: me.user.email });
    if (me.machine.approved) await keyring.refresh();
  }

  async function ownMachine(): Promise<{ id: string; publicKey: string; approved: boolean }> {
    const record = store.read();
    if (!record?.userId || !record.machineId || !record.machinePublicKey) {
      throw new HttpError(401, "not signed in to the team", { code: "unauthorized" });
    }
    return { id: record.machineId, publicKey: record.machinePublicKey, approved: record.approved };
  }

  // The owner's first machine: approve it, then make the default group and the
  // recovery key, each group key wrapped to this machine and to recovery.
  async function bootstrapOwner(): Promise<string> {
    const machine = await ownMachine();
    if (!machine.approved) {
      await http.request("POST", `/v1/machines/${machine.id}/approve`, { wraps: [] });
      store.update({ approved: true });
    }
    const recovery = generateMachineKeyPair();
    const recoveryCode = generateRecoveryCode();
    const sealed = await sealRecoveryKey(recoveryCode, recovery.privateKey);
    await http.request("POST", "/v1/recovery", { publicKey: recovery.publicKey, ...sealed } satisfies RecoveryBundle);
    const groupId = randomUUID();
    const key = generateGroupKey();
    const wraps: KeyWrap[] = [
      { groupId, version: 1, machineId: machine.id, wrapped: wrapGroupKey(machine.publicKey, groupId, 1, machine.id, key) },
      { groupId, version: 1, machineId: null, wrapped: wrapGroupKey(recovery.publicKey, groupId, 1, null, key) },
    ];
    await http.request("POST", "/v1/groups", {
      id: groupId,
      nameCt: encryptName(key, groupId, DEFAULT_GROUP_NAME),
      isDefault: true,
      wraps,
    });
    keyring.install(groupId, 1, key);
    return recoveryCode;
  }

  async function recover(recoveryCode: string): Promise<{ groups: number }> {
    const machine = await ownMachine();
    const bundle = await http.request<RecoveryBundle>("GET", "/v1/recovery");
    let recoveryKey: string;
    try {
      recoveryKey = await openRecoveryKey(recoveryCode, bundle);
    } catch (error) {
      if (!(error instanceof TeamDecryptError)) throw error;
      throw new HttpError(422, "the recovery code is wrong", { code: "invalid_credentials", cause: error });
    }
    if (publicKeyOf(recoveryKey) !== bundle.publicKey) {
      throw new HttpError(422, "the recovery code opens a key that is not the team recovery key", { code: "invalid_credentials" });
    }
    const recoveryWraps = await http.request<KeyWrap[]>("GET", "/v1/recovery/wraps");
    const wraps: KeyWrap[] = recoveryWraps.map((wrap) => {
      const key = unwrapGroupKey(recoveryKey, wrap, null);
      keyring.install(wrap.groupId, wrap.version, key);
      return {
        groupId: wrap.groupId,
        version: wrap.version,
        machineId: machine.id,
        wrapped: wrapGroupKey(machine.publicKey, wrap.groupId, wrap.version, machine.id, key),
      };
    });
    if (machine.approved) await http.request("POST", "/v1/keys/wraps", { wraps });
    else await http.request("POST", `/v1/machines/${machine.id}/approve`, { wraps });
    store.update({ approved: true });
    await refresh();
    return { groups: new Set(wraps.map((wrap) => wrap.groupId)).size };
  }

  return {
    status,
    init: () => keyring.load(),
    connect,
    async setup(input) {
      await connect(input.serverUrl);
      await http.request("POST", "/v1/setup", {
        setupToken: requireText(input.setupToken, "setupToken"),
        email: requireText(input.email, "email"),
        password: requireText(input.password, "password"),
      }, { auth: false });
      await enroll("/v1/auth/login", { email: input.email, password: input.password }, input.machineName);
      const recoveryCode = await bootstrapOwner();
      await refresh();
      return { recoveryCode };
    },
    async join(input) {
      await connect(input.serverUrl);
      await enroll("/v1/auth/register", {
        inviteCode: requireText(input.inviteCode, "inviteCode"),
        email: requireText(input.email, "email"),
        password: requireText(input.password, "password"),
      }, input.machineName);
      await refresh();
      return status();
    },
    async signIn(input) {
      if (!store.read()) throw conflict("connect to a team server before you sign in", { code: "team_offline" });
      await enroll("/v1/auth/login", {
        email: requireText(input.email, "email"),
        password: requireText(input.password, "password"),
      }, input.machineName);
      await refresh();
      return status();
    },
    async signOut() {
      try {
        await http.request("POST", "/v1/auth/logout");
      } catch (error) {
        if (!(error instanceof TeamUnreachableError) && !(error instanceof HttpError && error.statusCode === 401)) throw error;
        process.stderr.write(`team sign-out: the server did not end the session (${error.message}); it ends after 30 days unused\n`);
      }
      await markSignedOut();
      return status();
    },
    recover,
    refresh,
    subject() {
      const record = store.read();
      return record?.userId && record.role ? { role: record.role, grants: record.grants } : null;
    },
    userId: () => store.read()?.userId ?? null,
    machineId: () => store.read()?.machineId ?? null,
    requireOnline() {
      const current = state(store.read());
      if (current === "online") return;
      throw conflict(`the team is ${current.replace("_", " ")}; this action needs the team server`, {
        code: "team_offline",
        fields: { state: current },
      });
    },
    isTeamActive: () => store.read() !== null,
  };
}

export interface TeamStack {
  store: TeamAccountStore;
  http: TeamHttp;
  keyring: TeamKeyring;
  account: TeamAccount;
}

// One wiring of the store, the HTTP client, the keyring and the account, so
// buildCore and the tests build them the same way.
export function createTeamStack(deps: {
  db: Db;
  keychain: KeychainStore;
  now?: () => Date;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): TeamStack {
  const store = new TeamAccountStore(deps.db, deps.keychain, deps.now);
  const http = createTeamHttp({
    serverUrl: () => store.read()?.serverUrl ?? null,
    sessionToken: () => store.sessionToken(),
    now: deps.now,
    fetchImpl: deps.fetchImpl,
    timeoutMs: deps.timeoutMs,
  });
  const keyring = createTeamKeyring({
    http,
    db: deps.db,
    machineKey: () => store.machineKey(),
    machineId: () => store.read()?.machineId ?? null,
    now: deps.now,
  });
  const account = createTeamAccount({ store, http, keyring, now: deps.now });
  return { store, http, keyring, account };
}

function normalizeServerUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(requireText(value, "serverUrl"));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw badRequest(`serverUrl ${JSON.stringify(value)} is not a URL; send https://host`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw badRequest(`serverUrl must be https:// or http://, got ${url.protocol}`);
  return url.toString().replace(/\/+$/, "");
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") throw badRequest(`${field} is required`);
  return value;
}
