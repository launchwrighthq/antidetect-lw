// The export routes of profile-backup-transfer spec 2.13 (D3, D9, D12, D14, R2).
// buildCoreParts wires the real stores, the fake engine and the transfer services
// on a temp data folder; app.inject drives the HTTP API with no port.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import Database from "better-sqlite3";
import {
  CoreApi,
  TransferJobStore,
  STALE_AFTER_MS,
  buildCoreParts,
  buildHttpApi,
  prepareCore,
  resolveConfig,
  type CoreServiceDeps,
  type ProfileSummary,
  type TransferJob,
} from "../src/index.ts";

const PASSPHRASE = "violet tractor 4411 harbour";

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

function localDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

describe("export routes", () => {
  let dir: string;
  let exportFolder: string;
  let core: Core;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-transfer-api-"));
    exportFolder = join(dir, "exports");
    // A launch writes a desktop entry under XDG_DATA_HOME (spec D37).
    vi.stubEnv("XDG_DATA_HOME", join(dir, "xdg"));
    core = await openCore(dir);
    const patched = await core.app.inject({ method: "PATCH", url: "/api/settings", payload: { exportFolder } });
    expect(patched.statusCode).toBe(200);
  });

  afterEach(async () => {
    await core.close();
    vi.unstubAllEnvs();
    await chmod(exportFolder, 0o700).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  });

  async function createProfile(name: string, extra: Record<string, unknown> = {}): Promise<ProfileSummary> {
    const res = await core.app.inject({ method: "POST", url: "/api/profiles", payload: { name, ...extra } });
    expect(res.statusCode).toBe(200);
    return res.json() as ProfileSummary;
  }

  // Random bytes do not compress, so the export runs long enough to read its progress.
  async function seedFiles(profileId: string, mebibytes: number): Promise<void> {
    const profile = await core.parts.context.profiles.get(profileId);
    const folder = join(profile!.userDataDir, "Default", "IndexedDB");
    await mkdir(folder, { recursive: true });
    for (let index = 0; index < mebibytes; index += 1) {
      await writeFile(join(folder, `blob-${index}`), randomBytes(1024 * 1024));
    }
  }

  async function startExport(profileId: string, passphrase = PASSPHRASE) {
    return core.app.inject({ method: "POST", url: `/api/profiles/${profileId}/export`, payload: { passphrase, includeSecrets: true } });
  }

  async function readJob(id: string): Promise<TransferJob> {
    const res = await core.app.inject({ method: "GET", url: `/api/transfer-jobs/${id}` });
    expect(res.statusCode).toBe(200);
    return res.json() as TransferJob;
  }

  async function settle(id: string): Promise<{ job: TransferJob; seen: TransferJob[] }> {
    const seen: TransferJob[] = [];
    const deadline = Date.now() + 120_000;
    for (;;) {
      const job = await readJob(id);
      seen.push(job);
      if (job.state !== "running") return { job, seen };
      if (Date.now() > deadline) throw new Error(`job ${id} still runs after 120 s`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  it("estimates the size, reports byte progress up to the total, shows the busy chip, and lands under the name and date (D12, D14, R2)", async () => {
    const profile = await createProfile("Travel Shop");
    await seedFiles(profile.id, 32);
    const estimate = await core.app.inject({ method: "GET", url: `/api/profiles/${profile.id}/export-size` });
    expect(estimate.statusCode).toBe(200);
    const { totalFileSize } = estimate.json() as { totalFileSize: number };
    expect(totalFileSize).toBeGreaterThanOrEqual(32 * 1024 * 1024);
    const started = await startExport(profile.id);
    expect(started.statusCode).toBe(202);
    const { job: first } = started.json() as { job: TransferJob };
    expect(first).toMatchObject({ kind: "export", profileId: profile.id, state: "running" });

    const busy = (await core.app.inject({ method: "GET", url: "/api/profiles" })).json() as ProfileSummary[];
    const busyTile = busy.find((item) => item.id === profile.id);
    expect(busyTile?.busyOperation).toBe("export");
    expect(busyTile?.busyProgress === null || (busyTile!.busyProgress >= 0 && busyTile!.busyProgress <= 100)).toBe(true);

    const { job, seen } = await settle(first.id);
    expect(job.state).toBe("done");
    expect(job.bytesTotal).toBeGreaterThanOrEqual(32 * 1024 * 1024);
    expect(job.bytesDone).toBe(job.bytesTotal);
    expect(job.bytesTotal).toBe(totalFileSize);
    const done = seen.map((item) => item.bytesDone);
    expect(done).toEqual([...done].sort((a, b) => a - b));
    expect(seen.some((item) => item.state === "running" && item.bytesDone > 0 && item.bytesDone < job.bytesTotal)).toBe(true);

    expect(job.path).toBe(join(exportFolder, `travel-shop-${localDate(new Date())}.adprofile`));
    expect(await listFiles(exportFolder)).toEqual([job.path]);
    expect(job.size).toBe((await stat(job.path!)).size);
    const idle = (await core.app.inject({ method: "GET", url: "/api/profiles" })).json() as ProfileSummary[];
    expect(idle.find((item) => item.id === profile.id)?.busyOperation).toBeNull();
  }, 180_000);

  it("refuses a short passphrase, an ephemeral profile and an unknown id", async () => {
    const profile = await createProfile("Short Key");
    const short = await startExport(profile.id, "eleven char");
    expect(short.statusCode).toBe(422);
    expect(short.json()).toMatchObject({ code: "passphrase_too_short" });

    const ephemeral = await createProfile("", { ephemeral: true });
    const refused = await startExport(ephemeral.id);
    expect(refused.statusCode).toBe(422);
    expect(refused.json()).toMatchObject({ code: "profile_ephemeral" });

    expect((await startExport("no-such-profile")).statusCode).toBe(404);
    expect((await core.app.inject({ method: "GET", url: "/api/transfer-jobs/job-none" })).statusCode).toBe(404);
  });

  it("exports a running profile live, and refuses a launch during the export of a stopped one", async () => {
    const running = await createProfile("Runs Now");
    expect((await core.app.inject({ method: "POST", url: `/api/profiles/${running.id}/launch` })).statusCode).toBe(200);
    const live = await startExport(running.id);
    expect(live.statusCode).toBe(202);
    expect((await settle((live.json() as { job: TransferJob }).job.id)).job.state).toBe("done");
    expect(core.parts.sessions.get(running.id)).toBeDefined();

    const held = await createProfile("Held");
    await seedFiles(held.id, 16);
    const started = await startExport(held.id);
    expect(started.statusCode).toBe(202);
    const launch = await core.app.inject({ method: "POST", url: `/api/profiles/${held.id}/launch` });
    expect(launch.statusCode).toBe(409);
    expect(launch.json()).toMatchObject({ code: "profile_busy", operation: "export" });
    const { job } = await settle((started.json() as { job: TransferJob }).job.id);
    expect(job.state).toBe("done");
    expect((await core.app.inject({ method: "POST", url: `/api/profiles/${held.id}/launch` })).statusCode).toBe(200);
  }, 180_000);

  it("leaves no .partial file after a write that fails (D14)", async () => {
    const profile = await createProfile("No Space");
    await mkdir(exportFolder, { recursive: true });
    await chmod(exportFolder, 0o500);
    const started = await startExport(profile.id);
    expect(started.statusCode).toBe(202);
    const { job } = await settle((started.json() as { job: TransferJob }).job.id);
    expect(job.state).toBe("failed");
    expect(job.error).toBeTruthy();
    expect(await readdir(exportFolder)).toEqual([]);
  }, 120_000);

  it("keeps the passphrase out of every file and every job row (D3)", async () => {
    const profile = await createProfile("Secret Keeper");
    await seedFiles(profile.id, 1);
    const started = await startExport(profile.id);
    const { job } = await settle((started.json() as { job: TransferJob }).job.id);
    expect(job.state).toBe("done");
    await core.close();

    const needle = Buffer.from(PASSPHRASE, "utf8");
    const hits: string[] = [];
    for (const path of await listFiles(dir)) {
      if ((await readFile(path)).includes(needle)) hits.push(path);
    }
    expect(hits).toEqual([]);
    const db = new Database(join(dir, "app.db"), { readonly: true });
    const rows = JSON.stringify(db.prepare("SELECT * FROM transfer_jobs").all());
    db.close();
    expect(rows).toContain(job.id);
    expect(rows).not.toContain(PASSPHRASE);
    core = await openCore(dir);
  }, 120_000);

  it("marks a running job of a stopped core failed with error interrupted at the next start (D12)", async () => {
    const profile = await createProfile("Cut Short");
    await core.close();
    const db = new Database(join(dir, "app.db"));
    const past = new Date(Date.now() - STALE_AFTER_MS - 60_000);
    const stale = new TransferJobStore(db, "core-gone", () => past).start("export", profile.id, 100, join(exportFolder, "cut.adprofile"));
    await mkdir(exportFolder, { recursive: true });
    await writeFile(join(exportFolder, "cut.adprofile.partial"), "half");
    db.close();

    core = await openCore(dir);
    const job = await readJob(stale.id);
    expect(job).toMatchObject({ state: "failed", error: "interrupted" });
    expect(await readdir(exportFolder)).toEqual([]);
    const list = (await core.app.inject({ method: "GET", url: "/api/profiles" })).json() as ProfileSummary[];
    expect(list.find((item) => item.id === profile.id)?.busyOperation).toBeNull();
  });
});
