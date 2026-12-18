// The two-core team stack of spec 3.3: a fresh database and bucket on the
// PostgreSQL 16 and MinIO containers, two in-process server replicas on one
// shifted clock, and two real cores (A on replica 1, B on replica 2), each
// behind a net gate. The owner sets the team up through core A; core B joins
// by invite and waits for approval. close() stops every core, gate and server.
import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import type { CreateInviteResponse, TeamMachine, TeamRole, TeamStatus } from "@antidetect/contracts";
import type { ServerConfig } from "../../../src/config.ts";
import { buildTestServer, freshTeamConfig, type TestServer } from "../../support/testStack.ts";
import { keyFingerprint } from "../../../../core/src/team/teamCrypto.ts";
import { removeDataDir, startCoreNode, type CoreNode } from "./coreNode.ts";
import { waitFor } from "./http.ts";
import { openNetGate, type NetGate } from "./netGate.ts";
import { loginDirect, type ServerClient } from "./serverClient.ts";

// A core polls every 10 s (spec 2.3); three polls plus the outside load.
export const POLL_WAIT_MS = 45_000;

export interface Account {
  email: string;
  password: string;
}

// The server clock of both replicas: real time plus offsetMs, so a test makes
// a lock lease expire without waiting 150 s (R207).
export interface ShiftedClock {
  offsetMs: number;
  now(): Date;
}

export interface CoreSide {
  core: CoreNode;
  gate: NetGate;
  replica: TestServer;
  machineName: string;
}

export interface TeamHarness {
  readonly config: ServerConfig;
  readonly clock: ShiftedClock;
  readonly db: pg.Pool;
  readonly a: CoreSide;
  readonly b: CoreSide;
  readonly owner: Account;
  readonly admin: Account;
  // Set by setupOwner: the answer of POST /api/team/setup.
  setupAnswer: Record<string, unknown> | null;
  setupOwner(): Promise<void>;
  invite(role: TeamRole): Promise<string>;
  joinB(role?: TeamRole): Promise<void>;
  approve(approver: CoreNode, machineName: string): Promise<ApprovalView>;
  defaultGroupId(): Promise<string>;
  status(core: CoreNode): Promise<TeamStatus>;
  waitState(core: CoreNode, state: TeamStatus["state"], timeoutMs?: number): Promise<TeamStatus>;
  // The owner on a third, harness-only machine, approved through core A.
  ownerClient(): Promise<ServerClient>;
  close(): Promise<void>;
}

// What the approver saw for the new machine, and what the new machine shows.
export interface ApprovalView {
  machine: TeamMachine & { fingerprint?: string };
  approverFingerprint: string;
  newMachineFingerprint: string;
}

function account(prefix: string): Account {
  return { email: `${prefix}-${randomBytes(3).toString("hex")}@team.example`, password: `pw-${randomBytes(12).toString("hex")}` };
}

async function side(name: string, dataDir: string, replica: TestServer): Promise<CoreSide> {
  const gate = await openNetGate(replica.url);
  const core = await startCoreNode(name, dataDir);
  return { core, gate, replica, machineName: name };
}

export async function openTeamHarness(): Promise<TeamHarness> {
  const config = await freshTeamConfig();
  const clock: ShiftedClock = { offsetMs: 0, now: () => new Date(Date.now() + clock.offsetMs) };
  const closers: Array<() => Promise<void>> = [];
  const close = async (): Promise<void> => {
    const errors: unknown[] = [];
    for (const closer of closers.reverse()) {
      try {
        await closer();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, "team harness teardown failed");
  };

  try {
    const replica1 = await buildTestServer(config, { now: clock.now });
    closers.push(() => replica1.close());
    const replica2 = await buildTestServer(config, { now: clock.now });
    closers.push(() => replica2.close());
    const db = new pg.Pool({ connectionString: config.databaseUrl, max: 4 });
    closers.push(() => db.end());
    const root = await mkdtemp(join(tmpdir(), "team-e2e-"));
    closers.push(() => removeDataDir(root));
    const a = await side("core-a", join(root, "a"), replica1);
    closers.push(() => a.gate.close());
    closers.push(() => a.core.stop());
    const b = await side("core-b", join(root, "b"), replica2);
    closers.push(() => b.gate.close());
    closers.push(() => b.core.stop());
    return buildHarness({ config, clock, db, a, b, close });
  } catch (error) {
    await close();
    throw error;
  }
}

interface HarnessParts {
  config: ServerConfig;
  clock: ShiftedClock;
  db: pg.Pool;
  a: CoreSide;
  b: CoreSide;
  close(): Promise<void>;
}

function buildHarness(parts: HarnessParts): TeamHarness {
  const { config, db, a, b } = parts;
  const owner = account("owner");
  const admin = account("admin");
  let ownerClient: ServerClient | null = null;

  const status = (core: CoreNode): Promise<TeamStatus> => core.api.get<TeamStatus>("/api/team");

  const waitState = (core: CoreNode, state: TeamStatus["state"], timeoutMs = POLL_WAIT_MS): Promise<TeamStatus> =>
    waitFor(`${core.name} team state ${state}`, timeoutMs, async () => {
      const current = await status(core);
      return current.state === state ? current : undefined;
    });

  const harness: TeamHarness = {
    config,
    clock: parts.clock,
    db,
    a,
    b,
    owner,
    admin,
    setupAnswer: null,
    async setupOwner() {
      harness.setupAnswer = await a.core.api.post<Record<string, unknown>>("/api/team/setup", {
        serverUrl: a.gate.url,
        setupToken: config.setupToken,
        email: owner.email,
        password: owner.password,
        machineName: a.machineName,
      });
      await waitState(a.core, "online");
    },
    async invite(role) {
      const answer = await a.core.api.post<CreateInviteResponse>("/api/team/invites", { role });
      return answer.code;
    },
    async joinB(role = "admin") {
      const inviteCode = await harness.invite(role);
      await b.core.api.post("/api/team/join", {
        serverUrl: b.gate.url,
        inviteCode,
        email: admin.email,
        password: admin.password,
        machineName: b.machineName,
      });
    },
    async approve(approver, machineName) {
      const machines = await approver.api.get<Array<TeamMachine & { fingerprint?: string }>>("/api/team/machines");
      const machine = machines.find((item) => item.name === machineName && item.revokedAt === null);
      if (!machine) throw new Error(`${approver.name} lists no machine named ${machineName}: ${JSON.stringify(machines)}`);
      await approver.api.post(`/api/team/machines/${machine.id}/approve`);
      const newMachine = machineName === b.machineName ? (await status(b.core)).machine : null;
      return {
        machine,
        approverFingerprint: machine.fingerprint ?? keyFingerprint(machine.publicKey),
        newMachineFingerprint: newMachine?.fingerprint ?? "",
      };
    },
    async defaultGroupId() {
      const rows = await db.query<{ id: string }>("SELECT id FROM groups WHERE is_default");
      if (rows.rows.length !== 1) throw new Error(`expected one default group, found ${rows.rows.length}`);
      return rows.rows[0]!.id;
    },
    status,
    waitState,
    async ownerClient() {
      if (ownerClient) return ownerClient;
      const client = await loginDirect(a.replica.url, owner.email, owner.password, "harness-owner");
      await harness.approve(a.core, "harness-owner");
      const groupId = await harness.defaultGroupId();
      await waitFor("the harness owner machine gets the default group key", POLL_WAIT_MS, async () =>
        (await client.groupKey(groupId)) ? true : undefined,
      );
      ownerClient = client;
      return client;
    },
    close: parts.close,
  };
  return harness;
}

// The common start of the cross-machine tests: owner on A, B joined as an
// admin and approved, both online.
export async function openJoinedTeam(): Promise<TeamHarness> {
  const harness = await openTeamHarness();
  try {
    await harness.setupOwner();
    await harness.joinB("admin");
    await harness.waitState(harness.b.core, "pending_approval");
    await harness.approve(harness.a.core, harness.b.machineName);
    await harness.waitState(harness.b.core, "online");
    return harness;
  } catch (error) {
    await harness.close();
    throw error;
  }
}
