// The backups of a FakeSession (live-backup spec 2.7). Each backup ends at once as a done job and a
// manual backup, live while the session is open. FakeClient.backupJob reads the jobs.

import type { BackupEntry, BackupJob } from "./types/results.ts";

const FAKE_BACKUP_SIZE = 4096;

export class FakeBackups {
  readonly jobs = new Map<string, BackupJob>();
  readonly entries: BackupEntry[] = [];

  backUp(profileId: string, live: boolean): BackupJob {
    const number = this.jobs.size + 1;
    const at = new Date().toISOString();
    const path = `/fake-backups/${profileId}/${number}.adbackup`;
    const job: BackupJob = {
      id: `${profileId}-backup-job-${number}`,
      kind: "backup",
      profileId,
      state: "done",
      bytesDone: FAKE_BACKUP_SIZE,
      bytesTotal: FAKE_BACKUP_SIZE,
      path,
      size: FAKE_BACKUP_SIZE,
      error: null,
      startedAt: at,
      finishedAt: at,
    };
    this.jobs.set(job.id, job);
    this.entries.unshift({ id: `${profileId}-backup-${number}`, profileId, profileName: profileId, path, size: FAKE_BACKUP_SIZE, kind: "manual", live, createdAt: at });
    return { ...job };
  }
}
