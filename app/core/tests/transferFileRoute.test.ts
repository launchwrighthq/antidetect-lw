// File route: GET /api/transfer-jobs/:id/file streams the file of a done export,
// and answers 404 export_file_missing for a running export, a backup job and a
// file that is gone. buildCoreParts wires the real stores and the fake engine.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { FastifyInstance } from "fastify";
import { CoreApi, buildCoreParts, buildHttpApi, prepareCore, resolveConfig, type CoreServiceDeps, type ProfileSummary, type TransferJob } from "../src/index.ts";

const PASSPHRASE = "violet tractor 4411 harbour";

describe("File route", () => {
  let dir: string;
  let parts: CoreServiceDeps;
  let app: FastifyInstance;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-transfer-file-"));
    vi.stubEnv("XDG_DATA_HOME", join(dir, "xdg"));
    parts = await buildCoreParts(resolveConfig({ dataDir: dir }));
    await prepareCore(parts.context);
    app = buildHttpApi(new CoreApi(parts.context));
    const patched = await app.inject({ method: "PATCH", url: "/api/settings", payload: { exportFolder: join(dir, "exports") } });
    expect(patched.statusCode).toBe(200);
  });

  afterEach(async () => {
    await parts.sessions.stopAll();
    await app.close();
    await parts.dispose?.();
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  async function createProfile(name: string): Promise<ProfileSummary> {
    const res = await app.inject({ method: "POST", url: "/api/profiles", payload: { name } });
    expect(res.statusCode).toBe(200);
    return res.json() as ProfileSummary;
  }

  async function settle(id: string): Promise<TransferJob> {
    const deadline = Date.now() + 120_000;
    for (;;) {
      const job = (await app.inject({ method: "GET", url: `/api/transfer-jobs/${id}` })).json() as TransferJob;
      if (job.state !== "running") return job;
      if (Date.now() > deadline) throw new Error(`job ${id} still running after 120 s`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async function exportJob(profileId: string): Promise<TransferJob> {
    const res = await app.inject({ method: "POST", url: `/api/profiles/${profileId}/export`, payload: { passphrase: PASSPHRASE } });
    expect(res.statusCode).toBe(202);
    return (res.json() as { job: TransferJob }).job;
  }

  function fileOf(jobId: string) {
    return app.inject({ method: "GET", url: `/api/transfer-jobs/${jobId}/file` });
  }

  it("streams a done export as an attachment with its file name", async () => {
    const profile = await createProfile("Café Shop");
    const job = await settle((await exportJob(profile.id)).id);
    expect(job.state).toBe("done");

    const res = await fileOf(job.id);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/octet-stream");
    const name = basename(job.path!);
    expect(name).toMatch(/^café-shop-.*\.adprofile$/);
    expect(res.headers["content-disposition"]).toBe(
      `attachment; filename="${name.replace("é", "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    );
    expect(res.rawPayload.equals(await readFile(job.path!))).toBe(true);
    expect(Number(res.headers["content-length"])).toBe(job.size);
  }, 120_000);

  it("answers 404 export_file_missing for a running export, a backup job and a removed file", async () => {
    const slow = await createProfile("Slow");
    const folder = join((await parts.context.profiles.get(slow.id))!.userDataDir, "Default", "IndexedDB");
    await mkdir(folder, { recursive: true });
    for (let index = 0; index < 16; index += 1) await writeFile(join(folder, `blob-${index}`), randomBytes(1024 * 1024));
    const running = await exportJob(slow.id);
    const early = await fileOf(running.id);
    expect(early.statusCode).toBe(404);
    expect(early.json()).toMatchObject({ code: "export_file_missing" });
    const done = await settle(running.id);
    expect(done.state).toBe("done");

    const backedUp = await createProfile("Backed Up");
    const backup = await app.inject({ method: "POST", url: `/api/profiles/${backedUp.id}/backups` });
    expect(backup.statusCode).toBe(202);
    const backupJob = await settle((backup.json() as { job: TransferJob }).job.id);
    expect(backupJob.state).toBe("done");
    const notExport = await fileOf(backupJob.id);
    expect(notExport.statusCode).toBe(404);
    expect(notExport.json()).toMatchObject({ code: "export_file_missing" });

    await rm(done.path!);
    const gone = await fileOf(done.id);
    expect(gone.statusCode).toBe(404);
    expect(gone.json()).toMatchObject({ code: "export_file_missing" });

    expect((await fileOf("job-none")).statusCode).toBe(404);
  }, 180_000);
});
