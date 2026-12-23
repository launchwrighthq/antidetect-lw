// export_profile and import_profile on a core with the real transfer services
// and the fake engine. The dispatcher is the one buildCore wires, so the test
// also covers the backup port wiring and the agent guard of a replace.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BackupToolJob } from "@antidetect/contracts";
import { CoreApi, buildCoreParts, buildHttpApi, prepareCore, resolveConfig, type CoreServiceDeps, type ProfileSummary } from "../src/index.ts";

const PASSPHRASE = "moving day passphrase";
const AGENTS_ON = {
  automation: { allowAgents: true, connectors: { playwright: true, google: false, customHttp: false }, cdp: { enabled: false, humanInput: true }, extensions: false },
};

interface ImportAnswer {
  profileId: string;
  profileName: string;
  clash: { state: "free" | "taken" };
  restoredId?: string;
  restoredName?: string;
  onClash?: "replace" | "copy" | null;
}

function text(result: CallToolResult): string {
  const first = result.content[0];
  return first?.type === "text" ? first.text : "";
}

describe("transfer tools on the core", () => {
  let root: string;
  let parts: CoreServiceDeps;
  let app: FastifyInstance;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "antidetect-mcp-transfer-"));
    vi.stubEnv("XDG_DATA_HOME", join(root, "xdg"));
    parts = await buildCoreParts(resolveConfig({ dataDir: join(root, "core") }));
    await prepareCore(parts.context);
    app = buildHttpApi(new CoreApi(parts.context));
    const patched = await app.inject({ method: "PATCH", url: "/api/settings", payload: { exportFolder: join(root, "exports"), backupFolder: join(root, "backups") } });
    expect(patched.statusCode).toBe(200);
  });

  afterEach(async () => {
    await parts.sessions.stopAll();
    await app.close();
    await parts.dispose?.();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  async function createProfile(name: string, options?: object): Promise<ProfileSummary> {
    const res = await app.inject({ method: "POST", url: "/api/profiles", payload: { name, ...(options ? { options } : {}) } });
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

  async function exported(profile: string): Promise<string> {
    const { job } = await run<{ job: BackupToolJob }>("export_profile", { profile, passphrase: PASSPHRASE });
    expect(job).toMatchObject({ kind: "export", state: "running" });
    const done = await settled(job.id);
    expect(done).toMatchObject({ id: job.id, kind: "export", state: "done", error: null });
    expect(done.size).toBeGreaterThan(0);
    return done.path!;
  }

  it("exports a stopped profile by name, then previews and imports the file as a copy with no profile launched", async () => {
    const profile = await createProfile("Moving Day");
    const path = await exported("Moving Day");
    expect(path.startsWith(join(root, "exports"))).toBe(true);

    const preview = await run<ImportAnswer>("import_profile", { path, passphrase: PASSPHRASE, preview: true });
    expect(preview).toMatchObject({ profileId: profile.id, profileName: "Moving Day", clash: { state: "taken" } });
    expect(preview.restoredId).toBeUndefined();

    const copy = await run<ImportAnswer>("import_profile", { path, passphrase: PASSPHRASE, onClash: "copy" });
    expect(copy).toMatchObject({ onClash: "copy" });
    expect(copy.restoredId).toBeDefined();
    expect(copy.restoredId).not.toBe(profile.id);
    expect((await app.inject({ method: "GET", url: `/api/profiles/${copy.restoredId}` })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: `/api/profiles/${profile.id}` })).statusCode).toBe(200);

    await expect(parts.context.tools.run("import_profile", { path, passphrase: PASSPHRASE })).rejects.toMatchObject({ code: "profile_exists" });
    await expect(parts.context.tools.run("import_profile", { path, passphrase: "not the passphrase" })).rejects.toMatchObject({ code: "wrong_passphrase" });
  }, 120_000);

  it("replaces a profile that allows agents over MCP, and refuses one that does not", async () => {
    const open = await createProfile("Open Shop", AGENTS_ON);
    const openPath = await exported(open.id);
    const replaced = await parts.context.tools.call("import_profile", { path: openPath, passphrase: PASSPHRASE, onClash: "replace" });
    expect(replaced.isError, text(replaced)).toBeFalsy();
    expect(replaced.structuredContent).toMatchObject({ restoredId: open.id, onClash: "replace" });

    const locked = await createProfile("Locked Shop");
    const lockedPath = await exported(locked.id);
    const refused = await parts.context.tools.call("import_profile", { path: lockedPath, passphrase: PASSPHRASE, onClash: "replace" });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toMatch(/^agents_not_allowed: /);
    expect(text(refused)).not.toContain(PASSPHRASE);
    const refusedExport = await parts.context.tools.call("export_profile", { profile: locked.id, passphrase: PASSPHRASE });
    expect(text(refusedExport)).toMatch(/^agents_not_allowed: /);
  }, 120_000);

  it("passes on the export and path codes of the core", async () => {
    await createProfile("Short Key");
    await expect(parts.context.tools.run("export_profile", { profile: "Short Key", passphrase: "short" })).rejects.toMatchObject({ code: "passphrase_too_short" });
    await expect(parts.context.tools.run("export_profile", { profile: "Nobody", passphrase: PASSPHRASE })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(parts.context.tools.run("import_profile", { path: "relative.adprofile", passphrase: PASSPHRASE })).rejects.toMatchObject({ code: "invalid_paths" });
    await expect(parts.context.tools.run("import_profile", { path: join(root, "none.adprofile"), passphrase: PASSPHRASE })).rejects.toMatchObject({ code: "not_a_file" });
  });
});
