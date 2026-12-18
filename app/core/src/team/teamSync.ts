// Share, download and upload of team profiles (team-sharing spec 2.8, D9, D12,
// D17), and the encrypted profile record (2.6). The record carries every
// setting of the profile; the archive carries the user-data-dir. An upload
// packs under the key of the revision it will be, so a revision number the
// server assigns differently packs again under that number. A failed upload
// keeps upload_pending and the poller retries it every 60 s.

import { createReadStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { BrowserProfile, ProfileStore } from "@antidetect/profiles";
import type {
  ActivityAction,
  LockKind,
  ProfileOptions,
  ScopedTeamSubject,
  TeamProfileState,
} from "@antidetect/contracts";
import type { ProfileOptionsStore } from "../profileOptionsStore.ts";
import type { RuleRecords, SavedDomainRule } from "../proxyRules/ruleRecords.ts";
import type { ProxyStore, StoredProxyInput } from "../proxyStore.ts";
import { conflict, HttpError } from "../errors.ts";
import type { RestoreResult, TeamArchiver } from "./teamArchive.ts";
import { isUnreachable, teamErrorOf, type TeamProfileClient } from "./teamProfileClient.ts";
import type { TeamProfileRow, TeamProfileStore } from "./teamProfileStore.ts";
import type { RunLock } from "./runLock.ts";
import { firstStatusId, localStatusId, localTagIds, recordStatus, recordTags, type RecordLabel } from "./teamLabels.ts";
import type { TransferProgress } from "./teamTransferProgress.ts";

// Adapters over the T3 account, keyring and crypto, and the T5 activity log.
export interface TeamIdentity {
  isActive(): boolean;
  isOnline(): boolean;
  subject(): ScopedTeamSubject | null;
  machine(): { id: string; name: string } | null;
  user(): { id: string; email: string } | null;
}

export interface TeamKeys {
  currentKey(groupId: string): { key: Buffer; version: number } | null;
  keyFor(groupId: string, version: number): Buffer | null;
  groupName(groupId: string): string | null;
}

// The signatures of encryptRecord, decryptRecord and archiveKey of teamCrypto.ts.
export interface TeamCipher {
  encryptRecord(key: Buffer, profileId: string, recordVersion: number, value: unknown): string;
  decryptRecord<T>(key: Buffer, profileId: string, recordVersion: number, recordCt: string): T;
  archiveKey(groupKey: Buffer, profileId: string, rev: number): Buffer;
}

// The detail values the activity log takes; never a secret value (spec 2.11).
export type TeamDetail = Record<string, string | number | boolean | string[] | null>;

export interface TeamEventInput {
  action: ActivityAction;
  profileId: string;
  groupId: string;
  profileName: string | null;
  detail: TeamDetail;
}

// recordInTx joins the SQLite transaction that is open on app.db.
export interface TeamActivity {
  record(event: TeamEventInput): void;
  recordInTx(event: TeamEventInput): void;
}

type RecordProxy =
  | { kind: "static"; type: string; host: string; port: number; username: string | null; password: string | null; provider: string | null }
  | { kind: "source"; source: "provider" | "script"; config: unknown };

// tags and statusLabel are absent in a record from before they travelled: an
// absent tags leaves the local tags as they are, and status then applies by id.
export interface TeamRecord {
  name: string;
  notes: string | null;
  color: string | null;
  status: BrowserProfile["status"];
  statusLabel?: RecordLabel | null;
  tags?: RecordLabel[];
  deviceProfileId: string;
  seeds: BrowserProfile["seeds"];
  timezoneOverride: string | null;
  geoOverride: { lat: number; lon: number } | null;
  createdAt: string;
  options: ProfileOptions;
  proxy: RecordProxy | null;
  // The domain proxy rules with their logins (tab-and-domain-proxy spec 2.8). Absent in a
  // record of a core before them, which leaves the local rules as they are.
  domainRules?: SavedDomainRule[];
}

export interface TeamSyncDeps {
  store: TeamProfileStore;
  client: TeamProfileClient;
  runLock: RunLock;
  archiver: TeamArchiver;
  progress: TransferProgress;
  identity: TeamIdentity;
  keys: TeamKeys;
  cipher: TeamCipher;
  activity: TeamActivity;
  profiles: ProfileStore;
  profileOptions: ProfileOptionsStore;
  proxyStore: ProxyStore;
  // Absent in a core with no proxy rules: a record then carries none.
  ruleRecords?: () => Pick<RuleRecords, "domainRules" | "replaceDomainRules">;
  isRunning(profileId: string): boolean;
  dataRoot: string;
  onConflict(profileId: string, error: unknown): Promise<void>;
  log?: (line: string) => void;
}

export interface UploadOutcome {
  rev: number;
  sizeBytes: number;
}

export function teamCode(status: number, code: string, message: string, fields: Record<string, unknown> = {}): HttpError {
  return new HttpError(status, message, { code, fields });
}

// The core states that refuse a team action: signed_out, pending_approval and offline.
export function offlineError(profileId: string): HttpError {
  return teamCode(
    409,
    "team_offline",
    `profile ${profileId} is a team profile and this core is not online with the team server: it is signed out, waits for approval, or cannot reach the server`,
  );
}

export function createTeamSync(deps: TeamSyncDeps) {
  const log = deps.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const workDir = join(deps.dataRoot, "team-work");
  const inFlight = new Map<string, Promise<UploadOutcome | null>>();

  function requireKey(groupId: string): { key: Buffer; version: number } {
    const key = deps.keys.currentKey(groupId);
    if (!key) throw teamCode(409, "waiting_key", `this machine has no key of team group ${groupId} yet`);
    return key;
  }

  async function buildRecord(profileId: string): Promise<TeamRecord> {
    const profile = await requireProfile(profileId);
    return {
      name: profile.name,
      notes: profile.notes ?? null,
      color: profile.color ?? null,
      status: profile.status,
      statusLabel: await recordStatus(deps.profiles, profile.status),
      tags: recordTags(profile),
      deviceProfileId: profile.deviceProfileId,
      seeds: profile.seeds,
      timezoneOverride: profile.timezoneOverride ?? null,
      geoOverride: profile.geoOverride ?? null,
      createdAt: profile.createdAt,
      options: deps.profileOptions.get(profileId),
      proxy: await recordProxy(profile.proxyId),
      ...(deps.ruleRecords ? { domainRules: await deps.ruleRecords().domainRules(profileId) } : {}),
    };
  }

  async function recordProxy(proxyId: string | undefined): Promise<RecordProxy | null> {
    const record = proxyId ? deps.proxyStore.record(proxyId) : null;
    if (!proxyId || !record) return null;
    if (record.source !== "static") return { kind: "source", source: record.source, config: record.sourceConfig };
    const config = await deps.proxyStore.toProxyConfig(proxyId);
    return {
      kind: "static",
      type: record.type,
      host: record.host,
      port: record.port,
      username: record.username,
      password: config?.password ?? null,
      provider: record.provider,
    };
  }

  async function localGroupFor(teamGroupId: string): Promise<string | null> {
    const name = deps.keys.groupName(teamGroupId);
    if (name === null) return null;
    const existing = (await deps.profiles.listGroups()).find((group) => group.name === name);
    return existing ? existing.id : (await deps.profiles.createGroup({ name })).id;
  }

  // Writes a record into the local profile row, its options and its proxy.
  async function applyRecord(profileId: string, teamGroupId: string, record: TeamRecord): Promise<void> {
    const groupId = await localGroupFor(teamGroupId);
    const current = await deps.profiles.get(profileId);
    const status = await localStatusId(deps.profiles, record.statusLabel, record.status);
    const tagIds = record.tags === undefined ? undefined : await localTagIds(deps.profiles, record.tags);
    if (!current) {
      deps.store.insertProfileRow({
        id: profileId,
        name: record.name,
        groupId,
        color: record.color,
        notes: record.notes,
        status: status ?? (await firstStatusId(deps.profiles)),
        deviceProfileId: record.deviceProfileId,
        userDataDir: join(deps.dataRoot, "user-data", profileId),
        seeds: record.seeds,
        timezoneOverride: record.timezoneOverride,
        geoOverride: record.geoOverride,
        createdAt: record.createdAt,
      });
    }
    const proxyId = await applyProxy(current, record.proxy);
    await deps.profiles.update(profileId, {
      name: record.name,
      notes: record.notes,
      color: record.color,
      timezoneOverride: record.timezoneOverride,
      geoOverride: record.geoOverride,
      proxyId,
      ...(status === undefined ? {} : { status }),
      ...(tagIds === undefined ? {} : { tagIds }),
      ...(groupId === null ? {} : { groupId }),
    });
    deps.profileOptions.set(profileId, record.options);
    if (record.domainRules !== undefined) await deps.ruleRecords?.().replaceDomainRules(profileId, record.domainRules);
  }

  async function applyProxy(current: BrowserProfile | null, proxy: RecordProxy | null): Promise<string | null> {
    if (proxy === null) {
      if (current?.proxyId) await deps.proxyStore.removeUnshared(current.proxyId, current.id);
      return null;
    }
    const stored: StoredProxyInput =
      proxy.kind === "source"
        ? ({ source: proxy.source, config: proxy.config } as StoredProxyInput)
        : ({
            type: proxy.type,
            host: proxy.host,
            port: proxy.port,
            ...(proxy.username ? { username: proxy.username } : {}),
            ...(proxy.password ? { password: proxy.password } : {}),
            ...(proxy.provider ? { provider: proxy.provider } : {}),
          } as StoredProxyInput);
    if (current?.proxyId) {
      await deps.proxyStore.update(current.proxyId, stored);
      return current.proxyId;
    }
    return deps.proxyStore.create(stored);
  }

  async function requireProfile(profileId: string): Promise<BrowserProfile> {
    const profile = await deps.profiles.get(profileId);
    if (!profile) throw new HttpError(404, `no profile ${profileId}`);
    return profile;
  }

  function encryptRecord(profileId: string, groupId: string, recordVersion: number, record: TeamRecord) {
    const { key, version } = requireKey(groupId);
    return { recordCt: deps.cipher.encryptRecord(key, profileId, recordVersion, record), keyVersion: version };
  }

  function decryptState(state: TeamProfileState): TeamRecord | null {
    const key = deps.keys.keyFor(state.groupId, state.keyVersion);
    if (!key) return null;
    return deps.cipher.decryptRecord<TeamRecord>(key, state.id, state.recordVersion, state.recordCt);
  }

  async function share(profileId: string, teamGroupId: string): Promise<TeamProfileRow> {
    if (!deps.identity.isOnline()) throw offlineError(profileId);
    if (deps.store.get(profileId)) throw conflict(`profile ${profileId} is already a team profile`, { code: "already_shared" });
    if (deps.isRunning(profileId)) throw teamCode(409, "stop_first", `profile ${profileId} is running; stop it before you share it`);
    const profile = await requireProfile(profileId);
    if (profile.ephemeral) throw new HttpError(422, `profile ${profileId} is ephemeral and cannot be shared`);
    const record = await buildRecord(profileId);
    const { recordCt, keyVersion } = encryptRecord(profileId, teamGroupId, 1, record);
    const state = await deps.client.create({ id: profileId, groupId: teamGroupId, recordCt, keyVersion });
    deps.store.cacheState(state);
    const groupId = await localGroupFor(teamGroupId);
    deps.store.transaction(() => {
      deps.store.insert({
        profileId,
        teamGroupId,
        localRev: 0,
        recordVersion: state.recordVersion,
        keyVersion,
        highestHeadRev: 0,
        highestRecordVersion: state.recordVersion,
        syncState: "uploading",
        conflict: null,
        fence: null,
        lockKind: null,
        checkoutUntil: null,
        uploadPendingSince: null,
      });
      deps.activity.recordInTx({ action: "profile.shared", profileId, groupId: teamGroupId, profileName: profile.name, detail: { group: teamGroupId } });
    });
    if (groupId !== null) await deps.profiles.update(profileId, { groupId });
    await upload(profileId, { release: false });
    return deps.store.require(profileId);
  }

  // Packs, posts, puts and commits one revision on top of the local one.
  async function pushRevision(profileId: string): Promise<UploadOutcome> {
    const row = deps.store.require(profileId);
    const { key, version } = requireKey(row.teamGroupId);
    const fence = deps.runLock.held(profileId)?.fence ?? row.fence ?? 0;
    await mkdir(workDir, { recursive: true });
    let predicted = Math.max(row.localRev, row.highestHeadRev) + 1;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const file = join(workDir, `${profileId}-${predicted}-${randomUUID()}.adbackup`);
      try {
        const packed = await deps.archiver.pack(profileId, deps.cipher.archiveKey(key, profileId, predicted), file);
        const created = await deps.client.createRevision(profileId, {
          parentRev: row.localRev,
          fence,
          sizeBytes: packed.sizeBytes,
          sha256: packed.sha256,
          keyVersion: version,
        });
        if (created.rev !== predicted) {
          predicted = created.rev + 1;
          continue;
        }
        await deps.client.putArchive(created.uploadUrl, file, packed.sizeBytes, (done) =>
          deps.progress.report(profileId, done, packed.sizeBytes),
        );
        const committed = await deps.client.commitRevision(profileId, created.rev, fence);
        deps.store.update(profileId, {
          localRev: committed.headRev,
          highestHeadRev: Math.max(row.highestHeadRev, committed.headRev),
          keyVersion: version,
          syncState: "synced",
          uploadPendingSince: null,
        });
        return { rev: committed.headRev, sizeBytes: packed.sizeBytes };
      } finally {
        deps.progress.clear(profileId);
        await rm(file, { force: true });
      }
    }
    throw new Error(`the server assigned another revision number three times for profile ${profileId}`);
  }

  // Uploads the local folder; release ends the run lock after the commit.
  function upload(profileId: string, options: { release: boolean }): Promise<UploadOutcome | null> {
    const running = inFlight.get(profileId);
    if (running) return running;
    const work = runUpload(profileId, options).finally(() => inFlight.delete(profileId));
    inFlight.set(profileId, work);
    return work;
  }

  async function runUpload(profileId: string, options: { release: boolean }): Promise<UploadOutcome | null> {
    deps.store.update(profileId, { syncState: "uploading" });
    try {
      const outcome = await pushRevision(profileId);
      if (options.release) await releaseLock(profileId);
      return outcome;
    } catch (error) {
      const { code } = teamErrorOf(error);
      if (code === "stale_parent" || code === "stale_fence") {
        deps.runLock.drop(profileId);
        deps.store.update(profileId, { fence: null, lockKind: null, checkoutUntil: null });
        await deps.onConflict(profileId, error);
        return null;
      }
      deps.runLock.drop(profileId);
      const row = deps.store.require(profileId);
      deps.store.update(profileId, { syncState: "upload_pending", uploadPendingSince: row.uploadPendingSince ?? new Date().toISOString() });
      log(`team profile ${profileId}: upload failed, retrying every 60 s: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  // Writes a lock this core took or ended into the cached list, so the tile
  // shows it before the next poll.
  function cacheLock(profileId: string, lock: { kind: LockKind; expiresAt: string } | null): void {
    const state = deps.store.cachedState(profileId);
    if (!state) return;
    const machine = deps.identity.machine();
    const user = deps.identity.user();
    deps.store.cacheState({
      ...state,
      lock:
        lock && machine && user
          ? {
              kind: lock.kind,
              machineId: machine.id,
              machineName: machine.name,
              userId: user.id,
              userName: user.email,
              acquiredAt: new Date().toISOString(),
              expiresAt: lock.expiresAt,
              stale: false,
              stopRequested: false,
            }
          : null,
    });
  }

  async function releaseLock(profileId: string): Promise<void> {
    const row = deps.store.require(profileId);
    const fence = deps.runLock.held(profileId)?.fence ?? row.fence;
    deps.store.update(profileId, { fence: null, lockKind: null, checkoutUntil: null });
    cacheLock(profileId, null);
    if (fence === null) return;
    try {
      await deps.runLock.release(profileId, fence);
    } catch (error) {
      if (!isUnreachable(error)) throw error;
      log(`team profile ${profileId}: lock release did not reach the server; the lease runs out in 150 s`);
    }
  }

  // Restores one revision into a new folder and swaps it in after the restore.
  async function download(profileId: string, rev: number): Promise<RestoreResult> {
    const row = deps.store.require(profileId);
    const profile = await requireProfile(profileId);
    deps.store.update(profileId, { syncState: "downloading" });
    const info = await deps.client.downloadRevision(profileId, rev);
    const key = deps.keys.keyFor(row.teamGroupId, info.keyVersion);
    if (!key) throw teamCode(409, "waiting_key", `this machine has no key version ${info.keyVersion} of team group ${row.teamGroupId}`);
    await mkdir(workDir, { recursive: true });
    const file = join(workDir, `${profileId}-download-${randomUUID()}.adbackup`);
    const staging = `${profile.userDataDir}.team-restore-${randomUUID()}`;
    try {
      const sha256 = await deps.client.getArchive(info.url, file, (done) => deps.progress.report(profileId, done, info.sizeBytes));
      if (sha256 !== info.sha256) throw new HttpError(502, `revision ${rev} of profile ${profileId} fails its sha256 check`, { code: "archive_damaged" });
      const report = await deps.archiver.restore(createReadStream(file), deps.cipher.archiveKey(key, profileId, rev), {
        profileId,
        targetDir: staging,
      });
      await swapFolder(profile.userDataDir, staging);
      deps.store.update(profileId, { localRev: rev, highestHeadRev: Math.max(row.highestHeadRev, rev), syncState: "synced" });
      return report;
    } catch (error) {
      deps.store.update(profileId, { syncState: row.syncState === "downloading" ? "synced" : row.syncState });
      throw error;
    } finally {
      deps.progress.clear(profileId);
      await rm(file, { force: true });
      await rm(staging, { recursive: true, force: true });
    }
  }

  async function swapFolder(target: string, staging: string): Promise<void> {
    const aside = `${target}.team-old-${randomUUID()}`;
    await rename(target, aside).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    await rename(staging, target);
    await rm(aside, { recursive: true, force: true });
  }

  // Materializes a server profile on this machine, or applies a newer record.
  async function applyServerState(state: TeamProfileState): Promise<void> {
    const row = deps.store.get(state.id);
    if (row && state.recordVersion <= row.recordVersion) return;
    const record = decryptState(state);
    if (!record) {
      if (row) deps.store.update(state.id, { syncState: "waiting_key" });
      return;
    }
    await applyRecord(state.id, state.groupId, record);
    if (row) {
      deps.store.update(state.id, {
        recordVersion: state.recordVersion,
        highestRecordVersion: Math.max(row.highestRecordVersion, state.recordVersion),
        teamGroupId: state.groupId,
        ...(row.syncState === "waiting_key" ? { syncState: row.localRev === 0 ? "not_on_machine" : "synced" } : {}),
      });
      return;
    }
    deps.store.insert({
      profileId: state.id,
      teamGroupId: state.groupId,
      localRev: 0,
      recordVersion: state.recordVersion,
      keyVersion: state.keyVersion,
      highestHeadRev: state.headRev,
      highestRecordVersion: state.recordVersion,
      syncState: "not_on_machine",
      conflict: null,
      fence: null,
      lockKind: null,
      checkoutUntil: null,
      uploadPendingSince: null,
    });
  }

  // Sends an edited record. A refusal puts the local row back as it was.
  async function pushEdit(profileId: string, before: TeamRecord, fields: string[]): Promise<void> {
    const row = deps.store.require(profileId);
    const after = await buildRecord(profileId);
    try {
      const { recordCt, keyVersion } = encryptRecord(profileId, row.teamGroupId, row.recordVersion + 1, after);
      const answer = await deps.client.updateRecord(profileId, { recordCt, expectedRecordVersion: row.recordVersion, keyVersion });
      deps.store.transaction(() => {
        deps.store.update(profileId, {
          recordVersion: answer.recordVersion,
          highestRecordVersion: Math.max(row.highestRecordVersion, answer.recordVersion),
        });
        deps.activity.recordInTx({ action: "profile.edited", profileId, groupId: row.teamGroupId, profileName: after.name, detail: { fields } });
      });
    } catch (error) {
      await applyRecord(profileId, row.teamGroupId, before);
      const { code } = teamErrorOf(error);
      if (code === "record_changed") {
        throw teamCode(409, "record_changed", `profile ${profileId} changed on another machine; the new values are loaded`);
      }
      if (isUnreachable(error)) throw offlineError(profileId);
      throw error;
    }
  }

  // The committed head as the server reports it now, refused below the highest seen (R216).
  async function serverHead(profileId: string): Promise<number> {
    const row = deps.store.require(profileId);
    const revisions = await deps.client.listRevisions(profileId);
    const head = Math.max(0, ...revisions.map((item) => item.rev));
    if (head < row.highestHeadRev) {
      throw new HttpError(502, `the server offers head revision ${head} of profile ${profileId} below ${row.highestHeadRev} that this core saw`, {
        code: "rollback_refused",
      });
    }
    if (head > row.highestHeadRev) deps.store.update(profileId, { highestHeadRev: head });
    return head;
  }

  async function retryPending(): Promise<void> {
    if (!deps.identity.isOnline()) return;
    for (const row of deps.store.list()) {
      if (row.syncState !== "upload_pending" || deps.isRunning(row.profileId) || row.lockKind === "checkout") continue;
      await upload(row.profileId, { release: false });
    }
  }

  return {
    share,
    upload,
    download,
    releaseLock,
    cacheLock,
    retryPending,
    buildRecord,
    applyRecord,
    applyServerState,
    decryptState,
    pushEdit,
    serverHead,
    localGroupFor,
    idle: (profileId: string) => inFlight.get(profileId) ?? Promise.resolve(null),
  };
}

export type TeamSync = ReturnType<typeof createTeamSync>;
