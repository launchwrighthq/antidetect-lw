// Profile export and import over the transfer routes of the core. The export writes its file to the
// export folder of the core machine. downloadTo fetches that file over
// GET /api/transfer-jobs/:id/file, so a client on another machine gets it too. The import streams a
// local file as multipart, with the key fields before the file part.

import { openAsBlob } from "node:fs";
import { open, rm } from "node:fs/promises";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKUP_TIMEOUT_MS, readJob, startedJob, waitForJob } from "./backups.ts";
import { checkChoice } from "./cookie_files.ts";
import { AntidetectError } from "./errors.ts";
import type { Transport } from "./transport.ts";
import type { BackupJob, ImportPreview, RestoreReport } from "./types/results.ts";
import { isRecord } from "./values.ts";

export type TransferPath = string | URL;
export type OnClash = "replace" | "copy";

export interface ExportOptions {
  /** 12 characters or more. The import needs it. */
  passphrase: string;
  /** Default true: the proxy password and the secrets the proxy reads. */
  includeSecrets?: boolean;
  /** Default true: wait until the job ends. */
  wait?: boolean;
  /** The longest wait, and the longest download, in milliseconds. Default 600000. */
  timeout?: number;
  /** A local path. After a done job the client fetches the file there. Needs wait. */
  downloadTo?: TransferPath;
}

export interface ImportProfileOptions {
  /** The export passphrase. Send this or recoveryKey. */
  passphrase?: string;
  /** The backup recovery key, for a backup file of another install. */
  recoveryKey?: string;
  /** Needed when a profile with the archived id exists. */
  onClash?: OnClash;
  /** true answers the preview and writes nothing. */
  preview?: boolean;
}

const ON_CLASH: readonly OnClash[] = ["replace", "copy"];
const PRIVATE_FILE_MODE = 0o600;
// The core answers an import after the restore ends.
const IMPORT_TIMEOUT_MS = 600_000;

export async function exportProfile(transport: Transport, profileId: string, options: ExportOptions): Promise<BackupJob> {
  const { passphrase, includeSecrets = true, wait = true, timeout = BACKUP_TIMEOUT_MS, downloadTo } = options;
  if (downloadTo !== undefined && !wait) throw new TypeError("downloadTo needs wait: the file exists once the job is done");
  const answer = await transport.request("POST", `/api/profiles/${encodeURIComponent(profileId)}/export`, { passphrase, includeSecrets });
  const started = startedJob(answer, "export");
  if (!wait) return started;
  const job = await waitForJob(() => readJob(transport, started.id), started, timeout);
  if (downloadTo !== undefined) await downloadExport(transport, job.id, downloadTo, timeout);
  return job;
}

/** Write the file of a done export job to path, mode 0600 on Linux and macOS. A failed download deletes the part it wrote. */
export async function downloadExport(transport: Transport, jobId: string, path: TransferPath, timeoutMs: number): Promise<number> {
  const handle = await open(path, "w", PRIVATE_FILE_MODE);
  try {
    if (process.platform !== "win32") await handle.chmod(PRIVATE_FILE_MODE);
    const written = await transport.download(`/api/transfer-jobs/${encodeURIComponent(jobId)}/file`, (chunk) => handle.write(chunk), timeoutMs);
    await handle.close();
    return written;
  } catch (error) {
    await handle.close();
    await rm(path, { force: true });
    throw error;
  }
}

export async function importProfile(transport: Transport, path: TransferPath, options: ImportProfileOptions): Promise<ImportPreview | RestoreReport> {
  const form = importForm(options);
  const localPath = path instanceof URL ? fileURLToPath(path) : path;
  form.append("file", await openAsBlob(localPath, { type: "application/octet-stream" }), basename(localPath));
  const raw = await transport.requestRaw("POST", "/api/profiles/import", { form, timeoutMs: IMPORT_TIMEOUT_MS });
  const report = raw.json();
  if (!isRecord(report)) throw new AntidetectError("bad_response", `the import answer is ${JSON.stringify(report).slice(0, 200)}`, raw.status);
  return report as unknown as ImportPreview | RestoreReport;
}

/** The key, preview and onClash fields, in the order the core reads them. */
export function importForm(options: ImportProfileOptions): FormData {
  const { passphrase, recoveryKey, onClash, preview = false } = options;
  if ((passphrase === undefined) === (recoveryKey === undefined)) throw new TypeError("importProfile needs passphrase or recoveryKey, not both");
  const form = new FormData();
  if (passphrase !== undefined) form.append("passphrase", passphrase);
  else form.append("recoveryKey", recoveryKey as string);
  form.append("preview", preview ? "true" : "false");
  if (onClash !== undefined) form.append("onClash", checkChoice("onClash", onClash, ON_CLASH));
  return form;
}
