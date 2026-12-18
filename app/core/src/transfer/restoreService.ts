// The preview and the atomic restore of an archive (profile-backup-transfer spec
// 2.6 to 2.12, D5 to D8, D10, D11). The checks run on the manifest before a byte
// reaches the disk. Each later step records how to undo itself, so a failure at
// any step leaves no row, no folder, no secret and no queued import, and a failed
// Replace keeps the old profile.

import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, rm } from "node:fs/promises";
import type { Readable } from "node:stream";
import { extractProfileArchive, readArchiveManifest, type Db, type KeyResolver } from "@antidetect/profiles";
import type { KeychainStore } from "@antidetect/proxy";
import type { DeviceDb } from "../deviceDb.ts";
import { conflict, notFound } from "../errors.ts";
import { profileBusy } from "./exportService.ts";
import type { DeviceFitter } from "../hostCompatibility.ts";
import type { SessionManager } from "../sessionManager.ts";
import type { ArchiveManifest, ArchiveSecrets } from "./archiveManifest.ts";
import { loadBackupKey } from "./backupKey.ts";
import { refuseNewerEngine } from "./engineVersionCheck.ts";
import { buildPreview, carriedDevices, hostSignalFills, parseManifest, replayableSource, type PreviewContext } from "./importPreview.ts";
import { extensionLibraryDir } from "./extensionArchive.ts";
import { addedExtensions, placeExtensionFolders } from "./extensionRestore.ts";
import { dropInstallBoundFiles } from "./installDrop.ts";
import { cookieImportKey, queuePendingCookieImport } from "./pendingCookieImport.ts";
import { passwordKey, writeProxySecrets } from "./proxyRestore.ts";
import { writeRulePasswords } from "./ruleArchive.ts";
import { archiveHttpError, restoreKeyResolver } from "./restoreCredentials.ts";
import { writeRestoreRows, type RowsWritten } from "./restoreRows.ts";
import type { ClashChoice, ImportCredentials, ImportPreview, RestoreReport, RestoreStep } from "./restoreTypes.ts";
import { newStagingFolder, placeStaging, profileFolder, removeStaleStaging, requireFreeSpace } from "./stagingFolder.ts";
import type { TransferJobStore } from "./transferJobStore.ts";
import type { ProfileBackupRecord } from "./transferTypes.ts";
import type { TransferredDeviceStore } from "./transferredDeviceStore.ts";

export interface RestoreServiceDeps {
  db: Db;
  dataRoot: string;
  keychain: KeychainStore;
  // The resolver wrapped with withTransferredDevices.
  deviceDb: DeviceDb;
  transferredDevices: TransferredDeviceStore;
  settings: { installId(): string };
  sessions: Pick<SessionManager, "whileIdle" | "get">;
  jobs: Pick<TransferJobStore, "start" | "finish" | "progress" | "heartbeat" | "runningOperation">;
  backups: { backUpHeld(profileId: string, kind: "before-restore"): Promise<ProfileBackupRecord> };
  // Absent, or resolving null, the preview lists no shortfall.
  fitter?: () => Promise<DeviceFitter | null>;
  targetOs?: NodeJS.Platform;
  // The newest installed engine (engine-version-updates 2.7); null when none is usable.
  latestEngine: () => { version: string; major: number } | null;
  // A test fails the named step to check the rollback.
  failAt?: RestoreStep;
}

export type RestoreOrigin = "file" | "backup";

// Well inside STALE_AFTER_MS of the job store.
const HEARTBEAT_MS = 30_000;

export interface RestoreService {
  preview(source: Readable, credentials: ImportCredentials): Promise<ImportPreview>;
  restore(source: Readable, credentials: ImportCredentials, onClash: ClashChoice | undefined, origin: RestoreOrigin): Promise<RestoreReport>;
  previewManifest(manifest: ArchiveManifest): Promise<ImportPreview>;
  restoreBackup(record: ProfileBackupRecord, onClash: ClashChoice): Promise<RestoreReport>;
  removeStaleStaging(dataRoot: string): Promise<void>;
}

interface Target {
  id: string;
  name: string;
  replace: boolean;
  onClash: ClashChoice | null;
}

type Undo = () => Promise<void> | void;

async function mapped<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw archiveHttpError(error);
  }
}

function chooseTarget(preview: ImportPreview, onClash: ClashChoice | undefined, origin: RestoreOrigin): Target {
  if (preview.clash.state === "free") return { id: preview.profileId, name: preview.profileName, replace: false, onClash: null };
  if (!onClash) {
    throw conflict(`profile ${preview.profileId} already exists as "${preview.clash.existingName}"; choose Replace or Keep both`, {
      code: "profile_exists",
      fields: { preview, suggested: origin === "backup" ? "replace" : "copy" },
    });
  }
  if (onClash === "copy") return { id: randomUUID(), name: `${preview.profileName} (restored)`, replace: false, onClash };
  return { id: preview.profileId, name: preview.profileName, replace: true, onClash };
}

function profileRunning(profileId: string): Error {
  return conflict(`profile ${profileId} is running; stop it first, then restore over it`, { code: "profile_running" });
}

async function rollBack(undo: Undo[], cause: unknown): Promise<never> {
  for (const step of undo.reverse()) {
    try {
      await step();
    } catch (error) {
      process.stderr.write(`restore rollback step failed: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  }
  throw cause;
}

export function createRestoreService(deps: RestoreServiceDeps): RestoreService {
  const ownBackupKey = () => loadBackupKey(deps.keychain);

  function failAt(step: RestoreStep): void {
    if (deps.failAt === step) throw new Error(`fault injected at restore step ${step}`);
  }

  async function previewContext(): Promise<PreviewContext> {
    return {
      db: deps.db,
      deviceDb: deps.deviceDb,
      installId: deps.settings.installId(),
      running: (id) => deps.sessions.get(id) !== undefined,
      fitter: deps.fitter ? await deps.fitter() : null,
      ...(deps.targetOs ? { targetOs: deps.targetOs } : {}),
      engine: deps.latestEngine(),
    };
  }

  // Replace removes the old profile's own keychain entries only once the restore stands.
  async function commitReplace(target: Target, rows: RowsWritten, otherInstall: boolean): Promise<void> {
    if (!target.replace) return;
    for (const key of rows.replacedSecrets) await deps.keychain.remove(key);
    await deps.keychain.remove(`proxy-lease/${target.id}/password`);
    if (!otherInstall) await deps.keychain.remove(cookieImportKey(target.id));
  }

  async function runSteps(
    manifest: ArchiveManifest,
    preview: ImportPreview,
    target: Target,
    whole: () => Readable,
    resolveKey: KeyResolver,
    jobId: string,
  ): Promise<RestoreReport> {
    const undo: Undo[] = [];
    try {
      const staging = await newStagingFolder(deps.dataRoot);
      // The .restore- prefix lets the start-up sweep remove it too.
      const extensionStaging = `${staging}-extensions`;
      undo.push(() => rm(staging, { recursive: true, force: true }));
      undo.push(() => rm(extensionStaging, { recursive: true, force: true }));
      failAt("extract");
      const extracted = await extractProfileArchive(whole(), resolveKey, staging, {
        onProgress: (done) => deps.jobs.progress(jobId, done),
        extensionDir: extensionStaging,
      });
      const added = await addedExtensions(deps.db, manifest.extensions, extensionStaging);
      const secrets = extracted.secrets as ArchiveSecrets | null;
      failAt("installDrop");
      if (preview.otherInstall) await dropInstallBoundFiles(staging);
      failAt("safetyBackup");
      const safety = target.replace ? await deps.backups.backUpHeld(target.id, "before-restore") : null;
      failAt("rows");
      const rows = writeRestoreRows(deps.db, deps.transferredDevices, {
        manifest,
        secrets,
        restoredId: target.id,
        restoredName: target.name,
        userDataDir: profileFolder(deps.dataRoot, target.id),
        otherInstall: preview.otherInstall,
        replace: target.replace,
        carried: carriedDevices(manifest, deps.deviceDb),
        hostSignalFills: hostSignalFills(manifest, deps.deviceDb),
        addedExtensions: added,
      });
      undo.push(() => rows.undo());
      failAt("secrets");
      const written = await writeProxySecrets(deps.keychain, rows.proxyId, secrets);
      undo.push(() => written.undo());
      undo.push(async () => {
        for (const { proxyId } of rows.ruleProxies) await deps.keychain.remove(passwordKey(proxyId));
      });
      await writeRulePasswords(deps.keychain, rows.ruleProxies, secrets);
      failAt("cookies");
      if (preview.otherInstall) {
        const pending = await queuePendingCookieImport(deps.db, deps.keychain, target.id, extracted.cookies);
        undo.push(() => pending.undo());
      }
      failAt("rename");
      const library = await placeExtensionFolders(extensionStaging, extensionLibraryDir(deps.dataRoot), added);
      undo.push(() => library.rollback());
      const placed = await placeStaging(staging, deps.dataRoot, target.id);
      undo.push(() => placed.rollback());
      failAt("commit");
      await placed.commit();
      await rm(extensionStaging, { recursive: true, force: true });
      await commitReplace(target, rows, preview.otherInstall);
      return {
        ...preview,
        restoredId: target.id,
        restoredName: target.name,
        onClash: target.onClash,
        safetyBackupId: safety?.id ?? null,
        cookiesQueued: preview.otherInstall ? extracted.cookies.length : 0,
        secretsWritten: written.written,
        secretsKept: written.kept,
        passwordsLeftBehind: preview.otherInstall ? manifest.savedPasswordCount : 0,
      };
    } catch (error) {
      return rollBack(undo, error);
    }
  }

  async function restoreManifest(
    manifest: ArchiveManifest,
    whole: () => Readable,
    resolveKey: KeyResolver,
    onClash: ClashChoice | undefined,
    origin: RestoreOrigin,
  ): Promise<RestoreReport> {
    const preview = buildPreview(manifest, await previewContext());
    refuseNewerEngine(preview.engine);
    const target = chooseTarget(preview, onClash, origin);
    // A live backup of a running profile answers profile_busy before profile_running (live-backup spec 2.4).
    const busy = deps.jobs.runningOperation(target.id);
    if (busy) throw profileBusy(target.id, busy);
    if (target.replace && preview.clash.running) throw profileRunning(target.id);
    await requireFreeSpace(deps.dataRoot, manifest.totalFileSize);
    let report: RestoreReport | null = null;
    const held = await deps.sessions.whileIdle(
      target.id,
      async () => {
        const job = deps.jobs.start("restore", target.id, manifest.totalFileSize);
        // The before-restore backup reports no progress, so the row needs its own beat.
        const heartbeat = setInterval(() => deps.jobs.heartbeat(job.id), HEARTBEAT_MS);
        heartbeat.unref();
        try {
          report = await runSteps(manifest, preview, target, whole, resolveKey, job.id);
          deps.jobs.finish(job.id, { state: "done" });
        } catch (error) {
          deps.jobs.finish(job.id, { state: "failed", error: error instanceof Error ? error.message : String(error) });
          throw error;
        } finally {
          clearInterval(heartbeat);
        }
      },
      "restore",
    );
    if (!held || report === null) throw profileRunning(target.id);
    return report;
  }

  async function restore(
    source: Readable,
    credentials: ImportCredentials,
    onClash: ClashChoice | undefined,
    origin: RestoreOrigin,
  ): Promise<RestoreReport> {
    const replay = replayableSource(source);
    try {
      const resolveKey = restoreKeyResolver(credentials, ownBackupKey);
      const { manifest } = await mapped(() => readArchiveManifest(replay.head(), resolveKey));
      return await mapped(() => restoreManifest(parseManifest(manifest), replay.whole, resolveKey, onClash, origin));
    } finally {
      source.destroy();
    }
  }

  return {
    async preview(source, credentials) {
      const resolveKey = restoreKeyResolver(credentials, ownBackupKey);
      const { manifest } = await mapped(() => readArchiveManifest(source, resolveKey));
      return buildPreview(parseManifest(manifest), await previewContext());
    },
    restore,
    async previewManifest(manifest) {
      return buildPreview(parseManifest(manifest), await previewContext());
    },
    async restoreBackup(record, onClash) {
      try {
        await access(record.path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") throw notFound(`the file of backup ${record.id} is gone from ${record.path}`);
        throw error;
      }
      return restore(createReadStream(record.path), {}, onClash, "backup");
    },
    removeStaleStaging,
  };
}
