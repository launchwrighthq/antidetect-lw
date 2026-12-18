// The backup routes of profile-backup-transfer spec 2.13 and 2.14 (D3). A core on
// a temp data folder backs a profile up, lists, previews, restores and deletes
// the backups; a second core restores a backup file with the recovery key.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import {
  CoreApi,
  buildCoreParts,
  buildHttpApi,
  prepareCore,
  resolveConfig,
  type AppSettings,
  type CoreServiceDeps,
  type ImportPreview,
  type ProfileBackup,
  type ProfileSummary,
  type RestoredProfile,
  type TransferJob,
} from "../src/index.ts";

interface Core {
  parts: CoreServiceDeps;
  app: FastifyInstance;
  close(): Promise<void>;
}

async function openCore(dir: string): Promise<Core> {
  const parts = await buildCoreParts(resolveConfig({ dataDir: dir }));
  await prepareCore(parts.context);
  const app = buildHttpApi(new CoreApi(parts.context));
  return {
    parts,
    app,
    async close() {
      await parts.sessions.stopAll();
      await app.close();
      await parts.dispose?.();
    },
  };
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

describe("backup routes", () => {
  let root: string;
  let core: Core;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "antidetect-backup-api-"));
    vi.stubEnv("XDG_DATA_HOME", join(root, "xdg"));
    core = await openCore(join(root, "core"));
  });

  afterEach(async () => {
    await core.close();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  async function createProfile(name: string): Promise<ProfileSummary> {
    const res = await core.app.inject({ method: "POST", url: "/api/profiles", payload: { name } });
    expect(res.statusCode).toBe(200);
    return res.json() as ProfileSummary;
  }

  async function writeSiteFile(profileId: string, text: string): Promise<string> {
    const profile = await core.parts.context.profiles.get(profileId);
    const path = join(profile!.userDataDir, "Default", "Local Storage", "leveldb", "000003.log");
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, text);
    return path;
  }

  async function backUp(profileId: string): Promise<TransferJob> {
    const res = await core.app.inject({ method: "POST", url: `/api/profiles/${profileId}/backups` });
    expect(res.statusCode).toBe(202);
    let job = (res.json() as { job: TransferJob }).job;
    expect(job.kind).toBe("backup");
    while (job.state === "running") {
      await new Promise((resolve) => setTimeout(resolve, 20));
      job = (await core.app.inject({ method: "GET", url: `/api/transfer-jobs/${job.id}` })).json() as TransferJob;
    }
    expect(job.state).toBe("done");
    return job;
  }

  async function listBackups(profileId: string): Promise<ProfileBackup[]> {
    const res = await core.app.inject({ method: "GET", url: `/api/backups?profileId=${profileId}` });
    expect(res.statusCode).toBe(200);
    return res.json() as ProfileBackup[];
  }

  it("backs up now, lists, previews, restores with Replace and deletes", async () => {
    const profile = await createProfile("Daily Driver");
    const site = await writeSiteFile(profile.id, "the state at the backup");
    const job = await backUp(profile.id);

    const [backup, ...rest] = await listBackups(profile.id);
    expect(rest).toEqual([]);
    expect(Object.keys(backup!).sort()).toEqual(["createdAt", "id", "kind", "live", "path", "profileId", "profileName", "size"]);
    expect(backup).toMatchObject({ profileId: profile.id, profileName: "Daily Driver", kind: "manual", live: false, path: job.path });
    expect(backup!.path.endsWith(".adbackup")).toBe(true);
    expect(backup!.size).toBeGreaterThan(0);

    const preview = await core.app.inject({ method: "GET", url: `/api/backups/${backup!.id}` });
    expect(preview.statusCode).toBe(200);
    expect(preview.json() as ImportPreview).toMatchObject({
      profileId: profile.id,
      keyKind: "backup",
      otherInstall: false,
      clash: { state: "taken", existingName: "Daily Driver" },
    });

    await writeSiteFile(profile.id, "a bad session after the backup");
    const restored = await core.app.inject({ method: "POST", url: `/api/backups/${backup!.id}/restore`, payload: {} });
    expect(restored.statusCode).toBe(201);
    const report = restored.json() as RestoredProfile;
    expect(report).toMatchObject({ restoredId: profile.id, onClash: "replace" });
    expect(report.safetyBackupId).toBeTruthy();
    expect(report.profile.id).toBe(profile.id);
    expect(await readFile(site, "utf8")).toBe("the state at the backup");

    const after = await listBackups(profile.id);
    expect(after.map((item) => item.kind).sort()).toEqual(["before-restore", "manual"]);
    expect(after[0]!.kind).toBe("before-restore");

    const deleted = await core.app.inject({ method: "DELETE", url: `/api/backups/${backup!.id}` });
    expect(deleted.statusCode).toBe(204);
    expect(await exists(backup!.path)).toBe(false);
    expect((await listBackups(profile.id)).map((item) => item.kind)).toEqual(["before-restore"]);
    expect((await core.app.inject({ method: "GET", url: `/api/backups/${backup!.id}` })).statusCode).toBe(404);
    expect((await core.app.inject({ method: "DELETE", url: `/api/backups/${backup!.id}` })).statusCode).toBe(404);
  }, 120_000);

  it("refuses a bad onClash, backs up a running profile live and refuses Replace over it", async () => {
    const profile = await createProfile("Busy Bee");
    await backUp(profile.id);
    const [backup] = await listBackups(profile.id);
    const bad = await core.app.inject({ method: "POST", url: `/api/backups/${backup!.id}/restore`, payload: { onClash: "merge" } });
    expect(bad.statusCode).toBe(422);

    expect((await core.app.inject({ method: "POST", url: `/api/profiles/${profile.id}/launch` })).statusCode).toBe(200);
    await backUp(profile.id);
    expect((await listBackups(profile.id)).map((item) => item.live)).toEqual([true, false]);
    const replace = await core.app.inject({ method: "POST", url: `/api/backups/${backup!.id}/restore`, payload: { onClash: "replace" } });
    expect(replace.statusCode).toBe(409);
    expect(replace.json()).toMatchObject({ code: "profile_running" });
  }, 120_000);

  it("stores the backup settings and refuses a bad value", async () => {
    const patch = { backupsEnabled: true, backupIntervalHours: 6, backupKeep: 3, backupFolder: join(root, "kept") };
    const res = await core.app.inject({ method: "PATCH", url: "/api/settings", payload: patch });
    expect(res.statusCode).toBe(200);
    expect(res.json() as AppSettings).toMatchObject(patch);
    const bad = await core.app.inject({ method: "PATCH", url: "/api/settings", payload: { backupIntervalHours: 5 } });
    expect(bad.statusCode).toBe(422);
    const relative = await core.app.inject({ method: "PATCH", url: "/api/settings", payload: { exportFolder: "Downloads" } });
    expect(relative.statusCode).toBe(422);
  });

  it("restores a backup in a second data folder with the recovery key only (D3)", async () => {
    const profile = await createProfile("Lost Laptop");
    await writeSiteFile(profile.id, "state worth keeping");
    const job = await backUp(profile.id);

    const keyRes = await core.app.inject({ method: "POST", url: "/api/backups/recovery-key" });
    expect(keyRes.statusCode).toBe(200);
    const { recoveryKey } = keyRes.json() as { recoveryKey: string };
    expect(recoveryKey).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{1,4})+$/);
    const again = (await core.app.inject({ method: "POST", url: "/api/backups/recovery-key" })).json() as { recoveryKey: string };
    expect(again.recoveryKey).toBe(recoveryKey);

    const otherDir = join(root, "other");
    const other = await openCore(otherDir);
    try {
      const send = async (fields: Array<[string, string]>) => {
        const form = new FormData();
        for (const [name, value] of fields) form.append(name, value);
        form.append("file", new Blob([await readFile(job.path!)]), "backup.adbackup");
        const request = new Request("http://core.test/", { method: "POST", body: form });
        return other.app.inject({
          method: "POST",
          url: "/api/profiles/import",
          payload: Buffer.from(await request.arrayBuffer()),
          headers: { "content-type": request.headers.get("content-type")! },
        });
      };
      const noKey = await send([["passphrase", "a passphrase of no use here"]]);
      expect(noKey.statusCode).toBe(422);
      expect(noKey.json()).toMatchObject({ code: "wrong_passphrase" });

      const res = await send([["recoveryKey", recoveryKey.toLowerCase()]]);
      expect(res.statusCode).toBe(201);
      const report = res.json() as RestoredProfile;
      expect(report).toMatchObject({ restoredId: profile.id, keyKind: "backup", otherInstall: true });
      const restored = await other.parts.context.profiles.get(profile.id);
      const site = join(restored!.userDataDir, "Default", "Local Storage", "leveldb", "000003.log");
      expect(await readFile(site, "utf8")).toBe("state worth keeping");
    } finally {
      await other.close();
    }
  }, 120_000);
});
