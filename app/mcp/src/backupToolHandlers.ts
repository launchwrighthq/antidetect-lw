// backup_profile, list_backups, backup_job, export_profile and import_profile.
// They take a profile that need not run, so they run on no lane. The core
// implements the port over the functions of the backup and transfer routes, and
// its error codes go to the agent as they are.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BackupToolEntry, BackupToolJob, BackupToolName } from "@antidetect/contracts";
import { checkFilePath } from "./pathCheck.ts";
import { optionalBoolean, requireString, type ToolArgs } from "./toolArgs.ts";
import { jsonResult, ToolError } from "./toolResults.ts";

export type ImportClashChoice = "replace" | "copy";

export interface ImportFileRequest {
  key: { passphrase: string } | { recoveryKey: string };
  preview: boolean;
  onClash: ImportClashChoice | null;
}

// The fields of the import preview that import_profile reads. The port answers
// the whole preview or restore report of the import route, and the tool passes
// it on as it is.
export interface ImportFileAnswer {
  profileId: string;
  clash: { state: "free" | "taken" };
}

export interface BackupPort {
  // Starts the job and answers it in state running.
  backUp(profileId: string): Promise<BackupToolJob>;
  // Newest first.
  list(profileId: string): Promise<BackupToolEntry[]>;
  job(jobId: string): Promise<BackupToolJob>;
  // Starts the export job and answers it in state running.
  exportProfile(profileId: string, request: { passphrase: string; includeSecrets: boolean }): Promise<BackupToolJob>;
  // path is the real path of a regular file.
  importFile(path: string, request: ImportFileRequest): Promise<ImportFileAnswer>;
}

// profileId resolves the profile argument, or the profile of the call without
// one. allow applies the agent guard to the profile that a job names.
export interface BackupCallScope {
  profileId(): string;
  allow(profileId: string): void;
}

export type BackupToolHandler = (port: BackupPort, scope: BackupCallScope, args: ToolArgs) => Promise<CallToolResult>;

function invalidArgument(message: string): ToolError {
  return new ToolError("invalid_argument", message);
}

// The messages name the argument, never its value: a key must not reach a log line.
function importKey(args: ToolArgs): ImportFileRequest["key"] {
  const passphrase = args["passphrase"];
  const recoveryKey = args["recoveryKey"];
  if (passphrase !== undefined && typeof passphrase !== "string") throw invalidArgument("passphrase must be a string");
  if (recoveryKey !== undefined && typeof recoveryKey !== "string") throw invalidArgument("recoveryKey must be a string");
  if (passphrase !== undefined && recoveryKey !== undefined) throw invalidArgument("send passphrase or recoveryKey, not both");
  if (passphrase !== undefined) return { passphrase };
  if (recoveryKey !== undefined) return { recoveryKey };
  throw invalidArgument("send passphrase or recoveryKey");
}

function clashChoice(args: ToolArgs): ImportClashChoice | null {
  const value = args["onClash"];
  if (value === undefined) return null;
  if (value !== "replace" && value !== "copy") throw invalidArgument(`onClash ${JSON.stringify(value)} is not "replace" or "copy"`);
  return value;
}

async function importProfile(port: BackupPort, scope: BackupCallScope, args: ToolArgs): Promise<CallToolResult> {
  const path = requireString(args, "path");
  const key = importKey(args);
  const onClash = clashChoice(args);
  const preview = optionalBoolean(args, "preview") ?? false;
  const file = await checkFilePath(path);
  // A replace overwrites the profile of the archived id, so the guard applies
  // to that profile. A preview names it before any write.
  if (onClash === "replace" && !preview) {
    const found = await port.importFile(file, { key, preview: true, onClash: null });
    if (found.clash.state === "taken") scope.allow(found.profileId);
  }
  return jsonResult(await port.importFile(file, { key, preview, onClash }));
}

export const backupToolHandlers: Readonly<Record<BackupToolName, BackupToolHandler>> = {
  backup_profile: async (port, scope) => jsonResult({ job: await port.backUp(scope.profileId()) }),
  list_backups: async (port, scope) => jsonResult({ backups: await port.list(scope.profileId()) }),
  backup_job: async (port, scope, args) => {
    const job = await port.job(requireString(args, "job"));
    scope.allow(job.profileId);
    return jsonResult(job);
  },
  export_profile: async (port, scope, args) => {
    const passphrase = requireString(args, "passphrase");
    const includeSecrets = optionalBoolean(args, "includeSecrets") ?? true;
    return jsonResult({ job: await port.exportProfile(scope.profileId(), { passphrase, includeSecrets }) });
  },
  import_profile: importProfile,
};
