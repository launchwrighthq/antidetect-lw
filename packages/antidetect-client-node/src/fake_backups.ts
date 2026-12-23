// The backups and exports of a FakeSession. Each backup ends at once as a done job and a manual
// backup, live while the session is open. Each export ends at once as a done job.
// FakeClient.backupJob reads the jobs.

import type { BackupEntry, BackupJob } from "./types/results.ts";

const FAKE_BACKUP_SIZE = 4096;

export class FakeBackups {
  readonly jobs = new Map<string, BackupJob>();
  readonly entries: BackupEntry[] = [];

  backUp(profileId: string, live: boolean): BackupJob {
    const number = this.jobs.size + 1;
    const path = `/fake-backups/${profileId}/${number}.adbackup`;
    const job = this.#doneJob(profileId, "backup", path);
    this.entries.unshift({ id: `${profileId}-backup-${number}`, profileId, profileName: profileId, path, size: FAKE_BACKUP_SIZE, kind: "manual", live, createdAt: job.startedAt });
    return job;
  }

  export(profileId: string): BackupJob {
    return this.#doneJob(profileId, "export", `/fake-exports/${profileId}/${this.jobs.size + 1}.adprofile`);
  }

  #doneJob(profileId: string, kind: "backup" | "export", path: string): BackupJob {
    const number = this.jobs.size + 1;
    const at = new Date().toISOString();
    const job: BackupJob = {
      id: `${profileId}-${kind}-job-${number}`,
      kind,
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
    return { ...job };
  }
}
