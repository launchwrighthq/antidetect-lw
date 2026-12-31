// The manual export, and the archive job that export and backup share. A job
// holds a stopped profile, or copies a running one, reads its cookies, builds
// the manifest, writes <final>.partial with byte progress and renames it when complete.

import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Cookie, DeviceConfig } from "@antidetect/contracts";
import { listKeptFiles, MIN_PASSPHRASE_LENGTH, type ArchiveKey, type BrowserProfile, type Db, type ProfileStore } from "@antidetect/profiles";
import type { EngineHost } from "@antidetect/engine-host";
import type { KeychainStore } from "@antidetect/proxy";
import type { DeviceDb } from "../deviceDb.ts";
import { conflict, HttpError, notFound, unprocessable } from "../errors.ts";
import { boundDeviceConfig } from "../launchDevice.ts";
import { resolveLaunchEngine } from "../engineResolve.ts";
import type { EngineStore, InstalledEngine } from "../engineStore.ts";
import type { ProfileOptionsStore } from "../profileOptionsStore.ts";
import type { SessionManager } from "../sessionManager.ts";
import type { SettingsStore } from "../settingsStore.ts";
import type { SocketHost } from "../socketFolder.ts";
import type { ArchiveManifest } from "./archiveManifest.ts";
import { readStoppedProfileCookies, type CookieReads } from "./cookieRead.ts";
import { toCookieJson } from "./cookieJson.ts";
import { extensionParts } from "./extensionArchive.ts";
import { exportFileName, PARTIAL_SUFFIX } from "./exportFolder.ts";
import { writeLiveArchive } from "./liveBackup.ts";
import { buildManifest } from "./manifestBuild.ts";
import { buildProxyArchive } from "./proxyArchive.ts";
import { withRuleArchive } from "./ruleArchive.ts";
import type { TransferJobStore } from "./transferJobStore.ts";
import type { TransferJob, TransferKind } from "./transferTypes.ts";

export interface ArchiveJobDeps {
  db: Db;
  profiles: ProfileStore;
  profileOptions: Pick<ProfileOptionsStore, "get">;
  deviceDb: Pick<DeviceDb, "getConfig" | "getRow">;
  sessions: Pick<SessionManager, "whileIdle" | "heldOperation" | "get">;
  jobs: TransferJobStore;
  settings: Pick<SettingsStore, "installId" | "get" | "backupSettings">;
  keychain: KeychainStore;
  engineHost: EngineHost;
  // The cookie read runs the Latest engine: it reads a copy, and a newer engine
  // opens older data (engine-version-updates D13).
  engines: EngineStore;
  socketHost?: SocketHost;
  // The core's cookie reads, which its stop ends. Absent, a read is not tracked.
  cookieReads?: CookieReads;
  clock?: () => Date;
}

// The source of a live backup (live-backup spec 2.2): a checked copy of the
// profile folder, and the cookies of the running session, or null when the
// session ended and the cookies come from the copy.
export interface ArchiveSource {
  folder: string;
  liveCookies(): Promise<Cookie[] | null>;
}

export interface ArchiveWrite {
  profile: BrowserProfile;
  jobId: string | null;
  key: ArchiveKey;
  includeSecrets: boolean;
  // Carries the passwords of the tab proxies when includeSecrets is off, for a team archive.
  tabProxyPasswords?: true;
  finalPath: string;
  // Absent archives the profile folder in place, with the headless cookie read.
  source?: ArchiveSource;
}

export interface ArchiveWritten {
  manifest: ArchiveManifest;
  size: number;
}

const PROGRESS_INTERVAL_MS = 250;
// A job refreshes its heartbeat at least this often, well inside STALE_AFTER_MS.
const HEARTBEAT_MS = 30_000;

export function jobError(error: unknown): string {
  if ((error as NodeJS.ErrnoException | null)?.code === "ENOSPC") return "disk_full";
  return error instanceof Error ? error.message : String(error);
}

export function profileBusy(profileId: string, operation: string): HttpError {
  return conflict(`profile ${profileId} is busy with a running ${operation}`, { code: "profile_busy", fields: { operation } });
}

// 404 for an unknown id and 422 for an ephemeral profile (spec 2.9).
export async function exportableProfile(profiles: Pick<ProfileStore, "get">, profileId: string): Promise<BrowserProfile> {
  const profile = await profiles.get(profileId);
  if (!profile) throw notFound(`no profile ${profileId}`);
  if (profile.ephemeral) {
    throw unprocessable(`profile ${profileId} is ephemeral; an ephemeral profile cannot be exported or backed up`, {
      code: "profile_ephemeral",
    });
  }
  return profile;
}

export interface HeldJob {
  job: TransferJob;
  // Settles when the job has ended and the hold is gone.
  released: Promise<void>;
}

// Takes the hold before it returns, then runs body inside it. body calls ready
// with the job once its row exists, and handles the errors of the job itself.
// A running session answers profile_running, another hold profile_busy (2.10).
// An export or a backup of a running profile runs live and takes no hold.
export function holdForJob(
  deps: Pick<ArchiveJobDeps, "sessions" | "jobs">,
  profileId: string,
  kind: TransferKind,
  body: (ready: (job: TransferJob) => void) => Promise<void>,
): Promise<HeldJob> {
  let started = false;
  let resolveReady!: (job: TransferJob) => void;
  let rejectReady!: (error: unknown) => void;
  const ready = new Promise<TransferJob>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const hold = deps.sessions.whileIdle(
    profileId,
    async () => {
      started = true;
      await body(resolveReady);
    },
    kind,
  );
  if (!started) {
    const operation = deps.sessions.heldOperation?.(profileId) ?? deps.jobs.runningOperation(profileId);
    if (operation) return Promise.reject(profileBusy(profileId, operation));
    return Promise.reject(
      conflict(`profile ${profileId} is running; stop it first, then ${kind === "export" ? "export" : "back up"} it`, {
        code: "profile_running",
      }),
    );
  }
  const released = hold.then(
    () => rejectReady(new Error(`the ${kind} of profile ${profileId} ended before its job started`)),
    (error: unknown) => rejectReady(error),
  );
  return ready.then((job) => ({ job, released }));
}

// Refreshes the heartbeat of a job of this process until the returned stop runs.
// Other cores read the row.
export function startHeartbeat(jobs: TransferJobStore, jobId: string | null): () => void {
  if (jobId === null) return () => {};
  const timer = setInterval(() => jobs.heartbeat(jobId), HEARTBEAT_MS);
  timer.unref();
  return () => clearInterval(timer);
}

async function readFolderCookies(
  deps: ArchiveJobDeps,
  profile: BrowserProfile,
  deviceConfig: DeviceConfig,
  engine: InstalledEngine,
): Promise<Cookie[]> {
  const cookieRead = {
    engineHost: deps.engineHost,
    socketHost: deps.socketHost,
    ...(engine.path ? { enginePath: engine.path } : {}),
    ...(engine.automationEndpoint === undefined ? {} : { automationEndpoint: engine.automationEndpoint }),
  };
  return deps.cookieReads
    ? deps.cookieReads.read(cookieRead, profile, deviceConfig)
    : readStoppedProfileCookies(cookieRead, profile, deviceConfig);
}

function progressWriter(jobs: TransferJobStore, jobId: string | null): (bytesDone: number) => void {
  let last = 0;
  return (bytesDone) => {
    const now = Date.now();
    if (jobId === null || now - last < PROGRESS_INTERVAL_MS) return;
    last = now;
    jobs.progress(jobId, bytesDone);
  };
}

// Reads the cookies, builds the manifest and writes the archive to finalPath
// through a .partial file. A failure deletes the .partial and goes up.
export async function writeArchiveFile(deps: ArchiveJobDeps, input: ArchiveWrite): Promise<ArchiveWritten> {
  const { profile, jobId } = input;
  const partial = `${input.finalPath}${PARTIAL_SUFFIX}`;
  // The folder the archive reads: the profile folder, or the copy of a live backup.
  const folder = input.source?.folder ?? profile.userDataDir;
  const read = { ...profile, userDataDir: folder };
  const stopHeartbeat = startHeartbeat(deps.jobs, jobId);
  try {
    const kept = await listKeptFiles(folder);
    const extensions = await extensionParts(deps.db, deps.settings.get().dataDir, profile);
    const totalFileSize = kept.totalFileSize + extensions.treeSize;
    if (jobId !== null) deps.jobs.setTotal(jobId, totalFileSize);
    const options = deps.profileOptions.get(profile.id);
    const engine = resolveLaunchEngine(deps.engines, null);
    const deviceConfig = boundDeviceConfig(profile, options, deps.deviceDb, engine);
    const cookies = (await input.source?.liveCookies()) ?? (await readFolderCookies(deps, read, deviceConfig, engine));
    const { proxy, rules } = await withRuleArchive(
      deps.db,
      deps.keychain,
      profile.id,
      await buildProxyArchive(deps.db, deps.keychain, profile.proxyId, input.includeSecrets),
      { includeSecrets: input.includeSecrets, tabPasswords: input.tabProxyPasswords === true },
    );
    const manifest = await buildManifest(deps, {
      profile: read,
      options,
      keyKind: input.key.kind,
      cookieCount: cookies.length,
      totalFileSize,
      excludedRules: kept.appliedRules,
      proxy,
      proxyRules: rules,
      extensions: extensions.extensions,
      createdAt: (deps.clock ?? (() => new Date()))(),
      live: input.source !== undefined,
    });
    const { proxyPassword, rulePasswords, named } = proxy.secrets ?? { named: {} };
    const holdsSecrets = proxyPassword !== undefined || rulePasswords !== undefined || Object.keys(named).length > 0;
    const secrets = holdsSecrets ? proxy.secrets : null;
    await mkdir(dirname(input.finalPath), { recursive: true });
    await deps.profiles.exportProfile(profile.id, partial, {
      key: input.key,
      manifest,
      secrets,
      cookies: toCookieJson(cookies),
      extensions: extensions.trees,
      ...(input.source ? { sourceDir: folder } : {}),
      onProgress: progressWriter(deps.jobs, jobId),
    });
    await rename(partial, input.finalPath);
    return { manifest, size: (await stat(input.finalPath)).size };
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  } finally {
    stopHeartbeat();
  }
}

export interface ExportRequest {
  passphrase: unknown;
  includeSecrets?: unknown;
}

export class ExportService {
  // The jobs this process runs, so a caller can wait for one. A job of another
  // core reads from transfer_jobs.
  private readonly running = new Map<string, Promise<TransferJob>>();

  constructor(private readonly deps: ArchiveJobDeps) {}

  async start(profileId: string, request: ExportRequest): Promise<TransferJob> {
    const profile = await exportableProfile(this.deps.profiles, profileId);
    const passphrase = request.passphrase;
    if (typeof passphrase !== "string" || [...passphrase].length < MIN_PASSPHRASE_LENGTH) {
      throw unprocessable(`the passphrase needs ${MIN_PASSPHRASE_LENGTH} characters or more`, { code: "passphrase_too_short" });
    }
    const includeSecrets = request.includeSecrets !== false;
    const key: ArchiveKey = { kind: "passphrase", passphrase };
    if (this.deps.sessions.get(profileId)) return this.startLive(profile, key, includeSecrets);
    const { job, released } = await holdForJob(this.deps, profileId, "export", async (ready) => {
      const finalPath = await this.newExportPath(profile);
      const started = this.deps.jobs.start("export", profileId, 0, finalPath);
      ready(started);
      await this.run(profile, started, finalPath, () =>
        writeArchiveFile(this.deps, { profile, jobId: started.id, key, includeSecrets, finalPath }),
      );
    });
    this.running.set(
      job.id,
      released.then(() => this.deps.jobs.getOrThrow(job.id)).finally(() => this.running.delete(job.id)),
    );
    return job;
  }

  // A running profile exports from a checked copy, and keeps running. The live
  // job row holds the profile against the other transfers, and not a launch.
  private async startLive(profile: BrowserProfile, key: ArchiveKey, includeSecrets: boolean): Promise<TransferJob> {
    const finalPath = await this.newExportPath(profile);
    const job = this.deps.jobs.start("export", profile.id, 0, finalPath, true);
    const archive = { profile, jobId: job.id, key, includeSecrets, finalPath };
    this.running.set(
      job.id,
      this.run(profile, job, finalPath, () => writeLiveArchive(this.deps, { ...archive, stagingRoot: dirname(finalPath) })).finally(() =>
        this.running.delete(job.id),
      ),
    );
    return job;
  }

  private async newExportPath(profile: BrowserProfile): Promise<string> {
    const folder = this.deps.settings.backupSettings().exportFolder;
    await mkdir(folder, { recursive: true });
    return join(folder, exportFileName(profile.name, (this.deps.clock ?? (() => new Date()))(), folder));
  }

  // The export dialog estimate (spec 2.5): the kept files and the launch-set
  // extension folders before compression, the same total the job reports.
  async estimate(profileId: string): Promise<{ totalFileSize: number }> {
    const profile = await exportableProfile(this.deps.profiles, profileId);
    const kept = await listKeptFiles(profile.userDataDir);
    const extensions = await extensionParts(this.deps.db, this.deps.settings.get().dataDir, profile);
    return { totalFileSize: kept.totalFileSize + extensions.treeSize };
  }

  // The file of a done export, for the download route.
  async finishedFile(jobId: string): Promise<{ path: string; size: number }> {
    const job = this.deps.jobs.getOrThrow(jobId);
    const missing = (reason: string) => new HttpError(404, `transfer job ${jobId} ${reason}`, { code: "export_file_missing" });
    if (job.kind !== "export") throw missing(`is a ${job.kind}, not an export`);
    if (job.state !== "done" || job.path === null) throw missing(`has no finished file; its state is ${job.state}`);
    const info = await stat(job.path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info?.isFile()) throw missing(`wrote ${job.path}, which is no longer there`);
    return { path: job.path, size: info.size };
  }

  // Resolves with the finished job of this process once its hold is gone, or the stored row.
  async settled(jobId: string): Promise<TransferJob> {
    return (await this.running.get(jobId)) ?? this.deps.jobs.getOrThrow(jobId);
  }

  private async run(
    profile: BrowserProfile,
    job: TransferJob,
    finalPath: string,
    write: () => Promise<ArchiveWritten>,
  ): Promise<TransferJob> {
    try {
      const { size } = await write();
      return this.deps.jobs.finish(job.id, { state: "done", path: finalPath, size });
    } catch (error) {
      process.stderr.write(`export of profile ${profile.id} (job ${job.id}) failed: ${jobError(error)}\n`);
      return this.deps.jobs.finish(job.id, { state: "failed", error: jobError(error) });
    }
  }
}
