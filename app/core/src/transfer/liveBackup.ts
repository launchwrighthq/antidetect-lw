// The archive of a running profile (live-backup spec 2.2, D1, D3). The kept
// files go to <backupFolder>/.staging/<job id>/ as a checked copy, the cookies
// come from the running session, and the archive reads the copy. The staging
// folder goes after a success and after a failure.

import { rm } from "node:fs/promises";
import type { Cookie } from "@antidetect/contracts";
import { startHeartbeat, writeArchiveFile, type ArchiveJobDeps, type ArchiveWrite, type ArchiveWritten } from "./exportService.ts";
import { copyLiveProfile, liveStagingFolder, type LiveCopyOptions } from "./liveCopy.ts";

export interface LiveArchiveWrite extends ArchiveWrite {
  jobId: string;
}

// A stop during the copy ends the session (2.4). The cookies then come from
// the copy, as the cookie read of a stopped profile does.
async function sessionCookies(deps: Pick<ArchiveJobDeps, "sessions">, profileId: string): Promise<Cookie[] | null> {
  const session = deps.sessions.get(profileId);
  return session ? session.automation.getCookies() : null;
}

export async function writeLiveArchive(
  deps: ArchiveJobDeps,
  input: LiveArchiveWrite,
  options: LiveCopyOptions = {},
): Promise<ArchiveWritten> {
  const staging = liveStagingFolder(deps.settings.backupSettings().backupFolder, input.jobId);
  const stopHeartbeat = startHeartbeat(deps.jobs, input.jobId);
  try {
    await copyLiveProfile(input.profile.userDataDir, staging, options);
    return await writeArchiveFile(deps, {
      ...input,
      source: { folder: staging, liveCookies: () => sessionCookies(deps, input.profile.id) },
    });
  } finally {
    stopHeartbeat();
    await rm(staging, { recursive: true, force: true });
  }
}
