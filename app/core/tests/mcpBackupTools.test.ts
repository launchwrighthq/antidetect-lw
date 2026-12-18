// backup_profile, list_backups and backup_job (live-backup spec 2.6, D6) on a
// core with the real backup service and the fake engine. The dispatcher is the
// one buildCore wires, so the test also covers the backup port wiring.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BackupToolEntry, BackupToolJob } from "@antidetect/contracts";
import { CoreApi, buildCoreParts, buildHttpApi, prepareCore, resolveConfig, type CoreServiceDeps, type ProfileSummary } from "../src/index.ts";

function text(result: CallToolResult): string {
  const first = result.content[0];
  return first?.type === "text" ? first.text : "";
}

describe("backup tools on the core", () => {
  let root: string;
  let parts: CoreServiceDeps;
  let app: FastifyInstance;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "antidetect-mcp-backup-"));
    vi.stubEnv("XDG_DATA_HOME", join(root, "xdg"));
    parts = await buildCoreParts(resolveConfig({ dataDir: join(root, "core") }));
    await prepareCore(parts.context);
    app = buildHttpApi(new CoreApi(parts.context));
  });

  afterEach(async () => {
    await parts.sessions.stopAll();
    await app.close();
    await parts.dispose?.();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  async function createProfile(name: string): Promise<ProfileSummary> {
    const res = await app.inject({ method: "POST", url: "/api/profiles", payload: { name } });
    expect(res.statusCode).toBe(200);
    return res.json() as ProfileSummary;
  }

  async function run<T>(name: string, args: Record<string, unknown>): Promise<T> {
    return (await parts.context.tools.run(name, args)).structuredContent as T;
  }

  async function settled(jobId: string): Promise<BackupToolJob> {
    let job = await run<BackupToolJob>("backup_job", { job: jobId });
    while (job.state === "running") {
      await new Promise((resolve) => setTimeout(resolve, 20));
      job = await run<BackupToolJob>("backup_job", { job: jobId });
    }
    return job;
  }

  it("backs up a stopped profile by name, reads the job and lists the backup with no path", async () => {
    const profile = await createProfile("Agent Kept");
    const { job } = await run<{ job: BackupToolJob }>("backup_profile", { profile: "Agent Kept" });
    expect(job).toMatchObject({ kind: "backup", profileId: profile.id, state: "running" });

    const done = await settled(job.id);
    expect(done).toMatchObject({ id: job.id, state: "done", error: null });
    expect(done.size).toBeGreaterThan(0);

    const { backups } = await run<{ backups: BackupToolEntry[] }>("list_backups", { profile: profile.id });
    expect(backups).toHaveLength(1);
    expect(Object.keys(backups[0]!).sort()).toEqual(["createdAt", "id", "kind", "live", "profileId", "profileName", "size"]);
    expect(backups[0]).toMatchObject({ profileId: profile.id, profileName: "Agent Kept", kind: "manual", live: false, size: done.size });

    expect((await app.inject({ method: "POST", url: `/api/profiles/${profile.id}/launch` })).statusCode).toBe(200);
    expect(await run<{ backups: BackupToolEntry[] }>("list_backups", {})).toEqual({ backups });
  }, 120_000);

  it("backs up the running profile of a call with no profile argument as a live backup", async () => {
    const profile = await createProfile("Agent Live");
    expect((await app.inject({ method: "POST", url: `/api/profiles/${profile.id}/launch` })).statusCode).toBe(200);
    const { job } = await run<{ job: BackupToolJob }>("backup_profile", {});
    expect(job).toMatchObject({ profileId: profile.id, state: "running" });
    expect(await settled(job.id)).toMatchObject({ id: job.id, state: "done", error: null });
    const { backups } = await run<{ backups: BackupToolEntry[] }>("list_backups", {});
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatchObject({ profileId: profile.id, live: true });
  }, 120_000);

  it("runs the backup tools on a stopped profile over the HTTP tool route", async () => {
    const profile = await createProfile("Route Kept");
    const tool = (name: string, payload: Record<string, unknown> = {}) =>
      app.inject({ method: "POST", url: `/api/profiles/${profile.id}/tools/${name}`, payload });
    const started = await tool("backup_profile");
    expect(started.statusCode).toBe(200);
    const { job } = started.json() as { job: BackupToolJob };
    expect(job).toMatchObject({ profileId: profile.id, state: "running" });
    await settled(job.id);
    const read = await tool("backup_job", { job: job.id });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({ id: job.id, state: "done" });
    const listed = await tool("list_backups");
    expect(listed.statusCode).toBe(200);
    expect((listed.json() as { backups: BackupToolEntry[] }).backups).toMatchObject([{ profileId: profile.id, live: false }]);
  }, 120_000);

  it("passes on the codes of the core and refuses a profile that does not allow agents", async () => {
    const profile = await createProfile("Locked");
    await expect(parts.context.tools.run("backup_job", { job: "job-none" })).rejects.toMatchObject({ code: "not_found" });
    await expect(parts.context.tools.run("backup_profile", { profile: "Nobody" })).rejects.toMatchObject({ code: "invalid_argument" });
    const refused = await parts.context.tools.call("backup_profile", { profile: profile.id });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toMatch(/^agents_not_allowed: /);
    expect(await run<{ backups: BackupToolEntry[] }>("list_backups", { profile: profile.id })).toEqual({ backups: [] });
  });
});
