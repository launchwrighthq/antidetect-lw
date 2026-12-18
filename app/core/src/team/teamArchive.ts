// The one adapter between team sync and the archive of the profile-backup-transfer
// spec (team-sharing spec 2.8, D12). pack writes format 2 with the backup key
// kind through the sibling's archive job, so cookies.json, the manifest and the
// left-out list are the sibling's own. restore extracts with the same key and
// applies the sibling's cross-install rule: on another install the cookie and
// password files go, the cookies queue as a pending import, and the saved
// passwords left behind are counted. The key is archiveKey(groupKey, profileId, rev).

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { extractProfileArchive } from "@antidetect/profiles";
import { conflict } from "../errors.ts";
import { exportableProfile, writeArchiveFile, type ArchiveJobDeps } from "../transfer/exportService.ts";
import { carriedDevices, hostSignalFills, parseManifest } from "../transfer/importPreview.ts";
import type { ArchiveSecrets } from "../transfer/archiveManifest.ts";
import { dropInstallBoundFiles } from "../transfer/installDrop.ts";
import { queuePendingCookieImport } from "../transfer/pendingCookieImport.ts";
import { replaceTabRules } from "../transfer/ruleArchive.ts";
import { TransferredDeviceStore } from "../transfer/transferredDeviceStore.ts";

export interface PackResult {
  sizeBytes: number;
  sha256: string;
}

export interface RestoreOptions {
  profileId: string;
  targetDir: string;
}

export interface RestoreResult {
  passwordsLeftBehind: number;
  cookiesQueued: number;
}

export type LaunchRestoreReport = RestoreResult & { revision: number };

export interface TeamArchiver {
  pack(profileId: string, key: Buffer, destPath: string): Promise<PackResult>;
  restore(input: Readable, key: Buffer, options: RestoreOptions): Promise<RestoreResult>;
}

// deps resolves at each call, because the session manager and the engine host
// exist only after the team services are built.
export function createTeamArchiver(deps: () => ArchiveJobDeps): TeamArchiver {
  return {
    async pack(profileId, key, destPath) {
      const job = deps();
      const profile = await exportableProfile(job.profiles, profileId);
      // The hold keeps a launch and a backup out while the pack reads the folder.
      const held = await job.sessions.whileIdle(
        profileId,
        // The proxy secrets travel in the encrypted team record, not in the archive. The tab
        // proxies are no part of the record, so their passwords travel here (tab-and-domain-proxy
        // spec 2.8), under the same group key.
        () =>
          writeArchiveFile(job, {
            profile,
            jobId: null,
            key: { kind: "backup", key },
            includeSecrets: false,
            tabProxyPasswords: true,
            finalPath: destPath,
          }).then(() => undefined),
        "upload",
      );
      if (!held) {
        const operation = job.sessions.heldOperation?.(profileId) ?? "launch";
        throw conflict(`profile ${profileId} is busy with a ${operation}; the team upload retries`, { code: "profile_busy", fields: { operation } });
      }
      return fileDigest(destPath);
    },
    async restore(input, key, options) {
      const job = deps();
      // An archive of an empty folder writes no entry, so the folder is made first.
      await mkdir(options.targetDir, { recursive: true });
      const extracted = await extractProfileArchive(input, () => ({ kind: "backup", key }), options.targetDir);
      const manifest = parseManifest(extracted.manifest);
      if (manifest.profile.id !== options.profileId) {
        throw conflict(`the archive holds profile ${manifest.profile.id}, not ${options.profileId}`, { code: "archive_damaged" });
      }
      const devices = new TransferredDeviceStore(job.db);
      const createdAt = new Date().toISOString();
      for (const device of carriedDevices(manifest, job.deviceDb)) devices.insert({ ...device, createdAt });
      for (const device of hostSignalFills(manifest, job.deviceDb)) devices.fillHostSignals({ ...device, createdAt });
      await replaceTabRules(job.db, job.keychain, options.profileId, manifest, extracted.secrets as ArchiveSecrets | null);
      if (manifest.sourceInstallId === job.settings.installId()) return { passwordsLeftBehind: 0, cookiesQueued: 0 };
      await dropInstallBoundFiles(options.targetDir);
      await queuePendingCookieImport(job.db, job.keychain, options.profileId, extracted.cookies);
      return { passwordsLeftBehind: manifest.savedPasswordCount, cookiesQueued: extracted.cookies.length };
    },
  };
}

async function fileDigest(path: string): Promise<PackResult> {
  const hash = createHash("sha256");
  let sizeBytes = 0;
  await pipeline(createReadStream(path), async function* (source: AsyncIterable<Buffer>) {
    for await (const chunk of source) {
      sizeBytes += chunk.length;
      hash.update(chunk);
    }
  });
  return { sizeBytes, sha256: hash.digest("hex") };
}
