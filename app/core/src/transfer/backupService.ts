// Backups of profile-backup-transfer spec 2.4, 2.10 and 2.14 (D3, D9, D13).
// A backup is an archive under the backup key, written to
// <backupFolder>/<profile id>/<UTC time>.adbackup. After each success the
// oldest backups past Keep per profile go, every kind counted. A running
// profile backs up live from a checked copy (live-backup spec D1, D4): its job
// row, marked live, holds the profile against the other transfers only.

import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { backupKeyId, encodeRecoveryKey, type BrowserProfile } from "@antidetect/profiles";
import { notFound } from "../errors.ts";
import { ensureBackupKey } from "./backupKey.ts";
import type { BackupStore } from "./backupStore.ts";
import { exportableProfile, holdForJob, jobError, writeArchiveFile, type ArchiveJobDeps } from "./exportService.ts";
import { writeLiveArchive } from "./liveBackup.ts";
import type { BackupKind, ProfileBackupRecord, TransferJob } from "./transferTypes.ts";

export const BACKUP_EXTENSION = ".adbackup";

export interface BackupServiceDeps extends ArchiveJobDeps {
  store: BackupStore;
}

// 2026-11-23T10:15:30.123Z gives 2026-11-23T10-15-30-123Z: no colon, which
// Windows refuses in a file name.
function backupFileName(at: Date): string {
  return `${at.toISOString().replace(/[:.]/g, "-")}${BACKUP_EXTENSION}`;
}

export class BackupService {
  private readonly running = new Map<string, Promise<TransferJob>>();

  constructor(private readonly deps: BackupServiceDeps) {}

  private now(): Date {
    return (this.deps.clock ?? (() => new Date()))();
  }

  // Back up now (spec 2.13): the same 404 and 422 answers as an export, and
  // 409 profile_busy during another transfer.
  async startManual(profileId: string): Promise<TransferJob> {
    await exportableProfile(this.deps.profiles, profileId);
    if (this.deps.sessions.get(profileId)) return this.startLive(profileId);
    const { job, released } = await holdForJob(this.deps, profileId, "backup", async (ready) => {
      const started = this.deps.jobs.start("backup", profileId, 0, null);
      ready(started);
      await this.runJob(profileId, started, "manual", false);
    });
    this.running.set(
      job.id,
      released.then(() => this.deps.jobs.getOrThrow(job.id)).finally(() => this.running.delete(job.id)),
    );
    return job;
  }

  // The job row exists before this returns, so a second call answers profile_busy.
  private startLive(profileId: string): TransferJob {
    const job = this.deps.jobs.start("backup", profileId, 0, null, true);
    this.running.set(
      job.id,
      this.runJob(profileId, job, "manual", true).finally(() => this.running.delete(job.id)),
    );
    return job;
  }

  async settled(jobId: string): Promise<TransferJob> {
    return (await this.running.get(jobId)) ?? this.deps.jobs.getOrThrow(jobId);
  }

  // The caller holds the profile. A scheduled backup gets a job row, the hold
  // mark other cores read. A before-restore backup runs inside the restore,
  // whose own job row is the mark, so it adds none.
  async backUpHeld(profileId: string, kind: BackupKind): Promise<ProfileBackupRecord> {
    if (kind === "before-restore") return this.write(await exportableProfile(this.deps.profiles, profileId), kind, null, false);
    return this.runRecorded(profileId, this.deps.jobs.start("backup", profileId, 0, null), kind, false);
  }

  // The scheduled backup of a running profile (live-backup spec D5). Its live
  // job row is the hold, so the caller takes none.
  async backUpLive(profileId: string, kind: "scheduled"): Promise<ProfileBackupRecord> {
    return this.runRecorded(profileId, this.deps.jobs.start("backup", profileId, 0, null, true), kind, true);
  }

  private async runRecorded(profileId: string, job: TransferJob, kind: BackupKind, live: boolean): Promise<ProfileBackupRecord> {
    let record: ProfileBackupRecord | null = null;
    await this.runJob(profileId, job, kind, live, (written) => {
      record = written;
    });
    if (record === null) throw new Error(this.deps.jobs.getOrThrow(job.id).error ?? `the backup of profile ${profileId} failed`);
    return record;
  }

  private async runJob(
    profileId: string,
    job: TransferJob,
    kind: BackupKind,
    live: boolean,
    onWritten?: (record: ProfileBackupRecord) => void,
  ): Promise<TransferJob> {
    try {
      const record = await this.write(await exportableProfile(this.deps.profiles, profileId), kind, job.id, live);
      onWritten?.(record);
      return this.deps.jobs.finish(job.id, { state: "done", path: record.path, size: record.size });
    } catch (error) {
      process.stderr.write(`backup of profile ${profileId} (job ${job.id}) failed: ${jobError(error)}\n`);
      return this.deps.jobs.finish(job.id, { state: "failed", error: jobError(error) });
    }
  }

  private async write(profile: BrowserProfile, kind: BackupKind, jobId: string | null, live: boolean): Promise<ProfileBackupRecord> {
    const settings = this.deps.settings.backupSettings();
    const key = await ensureBackupKey(this.deps.keychain);
    const createdAt = this.now();
    const finalPath = join(settings.backupFolder, profile.id, backupFileName(createdAt));
    if (jobId !== null) this.deps.jobs.setPath(jobId, finalPath);
    const archive = { profile, jobId, key: { kind: "backup", key } as const, includeSecrets: true, finalPath };
    const written =
      live && jobId !== null ? await writeLiveArchive(this.deps, { ...archive, jobId }) : await writeArchiveFile(this.deps, archive);
    const record: ProfileBackupRecord = {
      id: `backup-${randomUUID()}`,
      profileId: profile.id,
      profileName: profile.name,
      path: finalPath,
      size: written.size,
      kind,
      live,
      keyId: backupKeyId(key).toString("hex"),
      createdAt: createdAt.toISOString(),
      manifest: written.manifest,
    };
    this.deps.store.insert(record);
    await this.applyRetention(profile.id, settings.backupKeep);
    return record;
  }

  private async applyRetention(profileId: string, keep: number): Promise<void> {
    for (const old of this.deps.store.pastKeep(profileId, keep)) await this.removeRecord(old);
  }

  private async removeRecord(record: ProfileBackupRecord): Promise<void> {
    await rm(record.path, { force: true });
    this.deps.store.remove(record.id);
  }

  list(profileId?: string): ProfileBackupRecord[] {
    return this.deps.store.list(profileId);
  }

  newestAt(profileId: string): string | null {
    return this.deps.store.newestAt(profileId);
  }

  get(id: string): ProfileBackupRecord {
    const record = this.deps.store.get(id);
    if (!record) throw notFound(`no backup ${id}`);
    return record;
  }

  async delete(id: string): Promise<void> {
    await this.removeRecord(this.get(id));
  }

  // Makes the backup key when none exists (spec 2.13).
  async recoveryKey(): Promise<string> {
    return encodeRecoveryKey(await ensureBackupKey(this.deps.keychain));
  }
}
