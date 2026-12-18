// backup_profile, list_backups and backup_job (live-backup spec 2.6, D6). They
// take a profile that need not run, so they run on no lane. The core implements
// the port over the functions of the backup routes, and its error codes go to
// the agent as they are.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BackupToolEntry, BackupToolJob, BackupToolName } from "@antidetect/contracts";
import { requireString, type ToolArgs } from "./toolArgs.ts";
import { jsonResult } from "./toolResults.ts";

export interface BackupPort {
  // Starts the job and answers it in state running.
  backUp(profileId: string): Promise<BackupToolJob>;
  // Newest first.
  list(profileId: string): Promise<BackupToolEntry[]>;
  job(jobId: string): Promise<BackupToolJob>;
}

// profileId resolves the profile argument, or the profile of the call without
// one. allow applies the agent guard to the profile that a job names.
export interface BackupCallScope {
  profileId(): string;
  allow(profileId: string): void;
}

export type BackupToolHandler = (port: BackupPort, scope: BackupCallScope, args: ToolArgs) => Promise<CallToolResult>;

export const backupToolHandlers: Readonly<Record<BackupToolName, BackupToolHandler>> = {
  backup_profile: async (port, scope) => jsonResult({ job: await port.backUp(scope.profileId()) }),
  list_backups: async (port, scope) => jsonResult({ backups: await port.list(scope.profileId()) }),
  backup_job: async (port, scope, args) => {
    const job = await port.job(requireString(args, "job"));
    scope.allow(job.profileId);
    return jsonResult(job);
  },
};
