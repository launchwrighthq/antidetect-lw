// The multipart import route of profile-backup-transfer spec 2.13 (D2, D12).
// One core exports a profile through the API; a second core on another temp
// data folder previews and restores the file. app.inject sends each body.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import {
  CoreApi,
  buildCoreParts,
  buildHttpApi,
  prepareCore,
  resolveConfig,
  type CoreServiceDeps,
  type ImportPreview,
  type ProfileSummary,
  type RestoredProfile,
  type TransferJob,
} from "../src/index.ts";

const PASSPHRASE = "lantern quarry 9062 meadow";
const PREVIEW_BYTES = 8 * 1024 * 1024;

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

// The parts go in the order given, as the UI sends them.
function formOf(parts: Array<[string, string | Buffer]>): FormData {
  const form = new FormData();
  for (const [name, value] of parts) {
    if (typeof value === "string") form.append(name, value);
    else form.append(name, new Blob([new Uint8Array(value)]), "profile.adprofile");
  }
  return form;
}

async function multipart(parts: Array<[string, string | Buffer]>): Promise<{ payload: Buffer; headers: Record<string, string> }> {
  const request = new Request("http://core.test/", { method: "POST", body: formOf(parts) });
  return { payload: Buffer.from(await request.arrayBuffer()), headers: { "content-type": request.headers.get("content-type")! } };
}

describe("import route", () => {
  let root: string;
  let source: Core;
  let target: Core;
  let profile: ProfileSummary;
  let archive: Buffer;

  async function importFile(core: Core, parts: Array<[string, string | Buffer]>) {
    return core.app.inject({ method: "POST", url: "/api/profiles/import", ...(await multipart(parts)) });
  }

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "antidetect-import-api-"));
    vi.stubEnv("XDG_DATA_HOME", join(root, "xdg"));
    source = await openCore(join(root, "source"));
    target = await openCore(join(root, "target"));
    const exportFolder = join(root, "exports");
    await source.app.inject({ method: "PATCH", url: "/api/settings", payload: { exportFolder } });

    profile = (await source.app.inject({ method: "POST", url: "/api/profiles", payload: { name: "Moving Day" } })).json() as ProfileSummary;
    const stored = await source.parts.context.profiles.get(profile.id);
    const folder = join(stored!.userDataDir, "Default", "IndexedDB");
    await mkdir(folder, { recursive: true });
    // 12 MiB that gzip cannot shrink, so the file is longer than the preview slice.
    for (let index = 0; index < 12; index += 1) await writeFile(join(folder, `blob-${index}`), randomBytes(1024 * 1024));

    const started = await source.app.inject({ method: "POST", url: `/api/profiles/${profile.id}/export`, payload: { passphrase: PASSPHRASE } });
    let job = (started.json() as { job: TransferJob }).job;
    while (job.state === "running") {
      await new Promise((resolve) => setTimeout(resolve, 20));
      job = (await source.app.inject({ method: "GET", url: `/api/transfer-jobs/${job.id}` })).json() as TransferJob;
    }
    expect(job.state).toBe("done");
    archive = await readFile(job.path!);
    expect(archive.length).toBeGreaterThan(PREVIEW_BYTES);
  }, 180_000);

  afterAll(async () => {
    await source.close();
    await target.close();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  async function targetProfiles(): Promise<ProfileSummary[]> {
    return (await target.app.inject({ method: "GET", url: "/api/profiles" })).json() as ProfileSummary[];
  }

  async function stagingFolders(core: Core): Promise<string[]> {
    const names = await readdir(join(core.parts.context.settings.get().dataDir, "user-data")).catch(() => [] as string[]);
    return names.filter((name) => name.startsWith(".restore"));
  }

  it("previews the manifest from the first 8 MiB of the file (D12)", async () => {
    const res = await importFile(target, [
      ["passphrase", PASSPHRASE],
      ["preview", "true"],
      ["file", archive.subarray(0, PREVIEW_BYTES)],
    ]);
    expect(res.statusCode).toBe(200);
    const preview = res.json() as ImportPreview;
    expect(preview).toMatchObject({ profileId: profile.id, profileName: "Moving Day", keyKind: "passphrase", otherInstall: true });
    expect(preview.clash.state).toBe("free");
    expect(preview.totalFileSize).toBeGreaterThanOrEqual(12 * 1024 * 1024);
    expect(await targetProfiles()).toEqual([]);
  });

  // Over a socket, a body the reader stops early must still be read to its end,
  // or the client sees a reset in place of the answer.
  it("answers a preview and a wrong passphrase over a socket while the file part still uploads", async () => {
    // afterAll closes the listener with the app.
    const address = await target.app.listen({ host: "127.0.0.1", port: 0 });
    const preview = await fetch(`${address}/api/profiles/import`, {
      method: "POST",
      body: formOf([["passphrase", PASSPHRASE], ["preview", "true"], ["file", archive]]),
    });
    expect(preview.status).toBe(200);
    expect(((await preview.json()) as ImportPreview).profileId).toBe(profile.id);

    const wrong = await fetch(`${address}/api/profiles/import`, {
      method: "POST",
      body: formOf([["passphrase", "not the right passphrase"], ["file", archive]]),
    });
    expect(wrong.status).toBe(422);
    expect(await wrong.json()).toMatchObject({ code: "wrong_passphrase" });
  });

  it("answers 422 wrong_passphrase for a wrong passphrase and writes nothing (D2)", async () => {
    const res = await importFile(target, [["passphrase", "not the right passphrase"], ["file", archive]]);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ code: "wrong_passphrase" });
    expect(await targetProfiles()).toEqual([]);
    expect(await stagingFolders(target)).toEqual([]);
  });

  it("answers 422 archive_damaged for one changed byte in the middle (D2)", async () => {
    const changed = Buffer.from(archive);
    const middle = Math.floor(changed.length / 2);
    changed[middle] = changed[middle]! ^ 0xff;
    const res = await importFile(target, [["passphrase", PASSPHRASE], ["file", changed]]);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ code: "archive_damaged" });
    expect(await targetProfiles()).toEqual([]);
    expect(await stagingFolders(target)).toEqual([]);
  });

  it("answers 422 not_a_profile_file for a file of another kind", async () => {
    const res = await importFile(target, [["passphrase", PASSPHRASE], ["file", Buffer.from("PK\u0003\u0004 a zip, not a profile")]]);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ code: "not_a_profile_file" });
  });

  it("answers 400 for a file part before the key, for both keys, and for no file", async () => {
    const early = await importFile(target, [["file", archive.subarray(0, 1024)], ["passphrase", PASSPHRASE]]);
    expect(early.statusCode).toBe(400);
    expect(early.json()).toMatchObject({ code: "invalid_upload" });
    const both = await importFile(target, [["passphrase", PASSPHRASE], ["recoveryKey", "AAAA"], ["file", archive.subarray(0, 1024)]]);
    expect(both.statusCode).toBe(400);
    const none = await importFile(target, [["passphrase", PASSPHRASE]]);
    expect(none.statusCode).toBe(400);
    const json = await target.app.inject({ method: "POST", url: "/api/profiles/import", payload: { passphrase: PASSPHRASE } });
    expect(json.statusCode).toBe(400);
  });

  it("restores the whole file with its id and answers 201 with the profile summary", async () => {
    const res = await importFile(target, [["passphrase", PASSPHRASE], ["file", archive]]);
    expect(res.statusCode).toBe(201);
    const report = res.json() as RestoredProfile;
    expect(report).toMatchObject({ restoredId: profile.id, restoredName: "Moving Day", onClash: null });
    expect(report.profile).toMatchObject({ id: profile.id, name: "Moving Day", busyOperation: null });
    expect((await targetProfiles()).map((item) => item.id)).toEqual([profile.id]);
    const restored = await target.parts.context.profiles.get(profile.id);
    const blob = await readFile(join(restored!.userDataDir, "Default", "IndexedDB", "blob-3"));
    const original = await readFile(join((await source.parts.context.profiles.get(profile.id))!.userDataDir, "Default", "IndexedDB", "blob-3"));
    expect(blob.equals(original)).toBe(true);
  }, 120_000);

  it("answers 409 profile_exists with the preview for a taken id, and Keep both adds a copy", async () => {
    const taken = await importFile(source, [["passphrase", PASSPHRASE], ["file", archive]]);
    expect(taken.statusCode).toBe(409);
    const body = taken.json() as { code: string; preview: ImportPreview };
    expect(body.code).toBe("profile_exists");
    expect(body.preview.clash).toMatchObject({ state: "taken", existingName: "Moving Day" });

    const copy = await importFile(source, [["passphrase", PASSPHRASE], ["onClash", "copy"], ["file", archive]]);
    expect(copy.statusCode).toBe(201);
    const report = copy.json() as RestoredProfile;
    expect(report.restoredId).not.toBe(profile.id);
    expect(report.profile.name).toBe("Moving Day (restored)");
  }, 120_000);
});
