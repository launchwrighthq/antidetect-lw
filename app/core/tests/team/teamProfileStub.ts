// An in-process stand-in for the /v1/profiles routes of the team server, with
// the lock, fence and revision rules of team-sharing spec 2.7 to 2.9. Each
// core gets its own TeamProfileClient over one shared state, so two cores in
// one test see one server. Every request body and stored object stays in
// sent, so a test can scan what left a core (R215).

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import {
  TEAM_LOCK_LEASE_SECONDS,
  type AcquireLockResponse,
  type LockKind,
  type RevisionInfo,
  type TeamProfileState,
} from "@antidetect/contracts";
import { HttpError } from "../../src/errors.ts";
import type { ByteCounter, TeamProfileClient } from "../../src/team/teamProfileClient.ts";

interface StubProfile {
  id: string;
  groupId: string;
  recordCt: string;
  recordVersion: number;
  keyVersion: number;
  headRev: number;
  fenceSeq: number;
  deletedAt: string | null;
}

interface StubRevision {
  rev: number;
  parentRev: number;
  sizeBytes: number;
  sha256: string;
  keyVersion: number;
  machineId: string;
  machineName: string;
  userId: string;
  userEmail: string;
  committed: boolean;
  createdAt: string;
  object: Buffer | null;
}

interface StubLock {
  kind: LockKind;
  machineId: string;
  machineName: string;
  userId: string;
  userName: string;
  fence: number;
  acquiredAt: number;
  expiresAt: number;
  stopRequested: boolean;
}

export interface StubCaller {
  machineId: string;
  machineName: string;
  userId: string;
  userEmail: string;
}

export class StubTeamServer {
  readonly profiles = new Map<string, StubProfile>();
  readonly revisions = new Map<string, StubRevision[]>();
  readonly locks = new Map<string, StubLock>();
  readonly sent: string[] = [];
  nowMs = Date.now();

  now(): number {
    return this.nowMs;
  }

  advance(ms: number): void {
    this.nowMs += ms;
  }

  liveLock(profileId: string): StubLock | null {
    const lock = this.locks.get(profileId);
    return lock && lock.expiresAt > this.now() ? lock : null;
  }

  state(profileId: string): TeamProfileState {
    const profile = this.requireProfile(profileId);
    const lock = this.locks.get(profileId) ?? null;
    const head = (this.revisions.get(profileId) ?? []).find((item) => item.rev === profile.headRev);
    return {
      id: profile.id,
      groupId: profile.groupId,
      recordCt: profile.recordCt,
      recordVersion: profile.recordVersion,
      keyVersion: profile.keyVersion,
      headRev: profile.headRev,
      headSizeBytes: head?.sizeBytes ?? null,
      deletedAt: profile.deletedAt,
      lock: lock
        ? {
            kind: lock.kind,
            machineId: lock.machineId,
            machineName: lock.machineName,
            userId: lock.userId,
            userName: lock.userName,
            acquiredAt: new Date(lock.acquiredAt).toISOString(),
            expiresAt: new Date(lock.expiresAt).toISOString(),
            stale: lock.expiresAt <= this.now(),
            stopRequested: lock.stopRequested,
          }
        : null,
    };
  }

  requireProfile(profileId: string): StubProfile {
    const profile = this.profiles.get(profileId);
    if (!profile) throw new HttpError(404, `no team profile ${profileId}`, { code: "not_found" });
    return profile;
  }

  client(caller: StubCaller, control: StubControl = new StubControl()): StubClient {
    return new StubClient(this, caller, control);
  }
}

// Per core: offline makes every call fail as TeamHttp does; hangHeartbeat makes
// heartbeats never answer, as a server that stopped answering.
export class StubControl {
  offline = false;
  hangHeartbeat = false;
  // Runs when an archive put or get has moved half of its bytes.
  midTransfer: (() => Promise<void>) | null = null;
}

function refused(status: number, code: string, fields: Record<string, unknown> = {}): HttpError {
  return new HttpError(status, `stub server: ${code}`, { code, fields });
}

export class StubClient implements TeamProfileClient {
  constructor(
    readonly server: StubTeamServer,
    readonly caller: StubCaller,
    readonly control: StubControl,
  ) {}

  private call(body?: unknown): void {
    if (this.control.offline) throw new HttpError(409, "stub server did not answer", { code: "team_offline" });
    if (body !== undefined) this.server.sent.push(JSON.stringify(body));
  }

  private grant(profileId: string, kind: LockKind, days?: number): AcquireLockResponse {
    const profile = this.server.requireProfile(profileId);
    const live = this.server.liveLock(profileId);
    if (live && live.machineId !== this.caller.machineId) {
      throw refused(409, "locked_elsewhere", {
        machineName: live.machineName,
        userName: live.userName,
        since: new Date(live.acquiredAt).toISOString(),
      });
    }
    profile.fenceSeq += 1;
    const now = this.server.now();
    const expiresAt = kind === "checkout" ? now + (days ?? 1) * 86_400_000 : now + TEAM_LOCK_LEASE_SECONDS * 1000;
    this.server.locks.set(profileId, {
      kind,
      machineId: this.caller.machineId,
      machineName: this.caller.machineName,
      userId: this.caller.userId,
      userName: this.caller.userEmail,
      fence: profile.fenceSeq,
      acquiredAt: now,
      expiresAt,
      stopRequested: false,
    });
    return { fence: profile.fenceSeq, expiresAt: new Date(expiresAt).toISOString(), kind };
  }

  async list() {
    this.call();
    return { cursor: String(this.server.now()), profiles: [...this.server.profiles.keys()].map((id) => this.server.state(id)) };
  }

  async create(request: { id: string; groupId: string; recordCt: string; keyVersion: number }) {
    this.call(request);
    this.server.profiles.set(request.id, { ...request, recordVersion: 1, headRev: 0, fenceSeq: 0, deletedAt: null });
    return this.server.state(request.id);
  }

  async updateRecord(profileId: string, request: { recordCt: string; expectedRecordVersion: number; keyVersion: number }) {
    this.call(request);
    const profile = this.server.requireProfile(profileId);
    if (request.expectedRecordVersion !== profile.recordVersion) throw refused(409, "record_changed");
    profile.recordVersion += 1;
    profile.recordCt = request.recordCt;
    profile.keyVersion = request.keyVersion;
    return { recordVersion: profile.recordVersion };
  }

  async remove(profileId: string) {
    this.call();
    this.server.requireProfile(profileId).deletedAt = new Date(this.server.now()).toISOString();
  }

  async acquire(profileId: string, request: { kind: LockKind; days?: number }) {
    this.call(request);
    return this.grant(profileId, request.kind, request.days);
  }

  async heartbeat(profileId: string, fence: number) {
    this.call({ fence });
    if (this.control.hangHeartbeat) return new Promise<never>(() => {});
    const lock = this.server.locks.get(profileId);
    if (!lock || lock.fence !== fence || lock.machineId !== this.caller.machineId) throw refused(409, "stale_fence");
    lock.expiresAt = this.server.now() + TEAM_LOCK_LEASE_SECONDS * 1000;
    return { expiresAt: new Date(lock.expiresAt).toISOString(), stopRequested: lock.stopRequested };
  }

  async release(profileId: string, fence: number) {
    this.call({ fence });
    const lock = this.server.locks.get(profileId);
    if (lock && lock.fence === fence && lock.machineId === this.caller.machineId) this.server.locks.delete(profileId);
  }

  async takeover(profileId: string, force: boolean) {
    this.call({ force });
    const lock = this.server.locks.get(profileId);
    if (!force) {
      if (lock && lock.expiresAt > this.server.now()) lock.stopRequested = true;
      return null;
    }
    if (this.server.liveLock(profileId)) throw refused(409, "locked_elsewhere", { machineName: lock!.machineName, userName: lock!.userName, since: new Date(lock!.acquiredAt).toISOString() });
    this.server.locks.delete(profileId);
    return this.grant(profileId, "run");
  }

  async cancelCheckout(profileId: string) {
    this.call();
    const lock = this.server.locks.get(profileId);
    if (lock?.kind !== "checkout") return;
    this.server.locks.delete(profileId);
    // A cancel ends the fence, so the holder's later upload is refused.
    this.server.requireProfile(profileId).fenceSeq += 1;
  }

  async createRevision(profileId: string, request: { parentRev: number; fence: number; sizeBytes: number; sha256: string; keyVersion: number }) {
    this.call(request);
    this.server.requireProfile(profileId);
    const list = this.server.revisions.get(profileId) ?? [];
    const rev = Math.max(0, ...list.map((item) => item.rev)) + 1;
    list.push({
      rev,
      parentRev: request.parentRev,
      sizeBytes: request.sizeBytes,
      sha256: request.sha256,
      keyVersion: request.keyVersion,
      machineId: this.caller.machineId,
      machineName: this.caller.machineName,
      userId: this.caller.userId,
      userEmail: this.caller.userEmail,
      committed: false,
      createdAt: new Date(this.server.now()).toISOString(),
      object: null,
    });
    this.server.revisions.set(profileId, list);
    return { rev, uploadUrl: `stub://${profileId}/${rev}` };
  }

  async commitRevision(profileId: string, rev: number, fence: number) {
    this.call({ fence });
    const profile = this.server.requireProfile(profileId);
    const revision = (this.server.revisions.get(profileId) ?? []).find((item) => item.rev === rev);
    if (!revision?.object) throw refused(409, "not_found");
    if (revision.parentRev !== profile.headRev) throw refused(409, "stale_parent");
    const live = this.server.liveLock(profileId);
    if (live && (live.machineId !== this.caller.machineId || live.fence !== fence)) throw refused(409, "stale_fence");
    if (fence !== profile.fenceSeq) throw refused(409, "stale_fence");
    revision.committed = true;
    profile.headRev = rev;
    return { headRev: rev };
  }

  async listRevisions(profileId: string): Promise<RevisionInfo[]> {
    this.call();
    return (this.server.revisions.get(profileId) ?? [])
      .filter((item) => item.committed)
      .sort((a, b) => b.rev - a.rev)
      .map((item) => ({
        rev: item.rev,
        parentRev: item.parentRev,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        keyVersion: item.keyVersion,
        machineId: item.machineId,
        machineName: item.machineName,
        userId: item.userId,
        userEmail: item.userEmail,
        createdAt: item.createdAt,
      }));
  }

  async downloadRevision(profileId: string, rev: number) {
    this.call();
    const revision = (this.server.revisions.get(profileId) ?? []).find((item) => item.rev === rev && item.committed);
    if (!revision) throw refused(404, "not_found");
    return { url: `stub://${profileId}/${rev}`, sha256: revision.sha256, sizeBytes: revision.sizeBytes, keyVersion: revision.keyVersion };
  }

  private revisionAt(url: string): StubRevision {
    const [, profileId, rev] = /^stub:\/\/(.+)\/(\d+)$/.exec(url) ?? [];
    const revision = (this.server.revisions.get(profileId ?? "") ?? []).find((item) => item.rev === Number(rev));
    if (!revision) throw new Error(`stub server has no object at ${url}`);
    return revision;
  }

  async putArchive(url: string, file: string, sizeBytes: number, onBytes: ByteCounter) {
    this.call();
    const object = await readFile(file);
    if (object.length !== sizeBytes) throw new Error(`stub put: ${object.length} bytes, not ${sizeBytes}`);
    await this.transfer(object.length, onBytes);
    this.revisionAt(url).object = object;
  }

  async getArchive(url: string, file: string, onBytes: ByteCounter) {
    this.call();
    const object = this.revisionAt(url).object;
    if (!object) throw new Error(`stub server holds no bytes at ${url}`);
    await this.transfer(object.length, onBytes);
    await writeFile(file, object);
    return createHash("sha256").update(object).digest("hex");
  }

  private async transfer(size: number, onBytes: ByteCounter): Promise<void> {
    onBytes(Math.floor(size / 2));
    await this.control.midTransfer?.();
    onBytes(size);
  }
}
