// The export row of the role table (team-sharing spec 2.5, Q2) and the
// profile.exported event of 2.11, over the export job of profile-backup-transfer.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createEngineHost } from "@antidetect/engine-host";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TransferContext } from "../../src/coreApi.ts";
import { fakeEngineList, staticEngineStore } from "../../src/engineStore.ts";
import { releaseMajors } from "../../src/engineRelease.ts";
import { ExportService } from "../../src/transfer/exportService.ts";
import { TransferJobStore } from "../../src/transfer/transferJobStore.ts";
import { GROUP, startTeamTestCore, type TeamTestCore } from "./teamTestCore.ts";
import { StubTeamServer } from "./teamProfileStub.ts";

// The gitignored dist folder of app/core, so an export stays inside the checkout.
const WORK_FOLDER = join(import.meta.dirname, "../../dist");

describe("team profile export", () => {
  let root: string;
  let core: TeamTestCore;
  let teamId: string;
  let localId: string;
  let exports: ExportService;
  const jobIds: string[] = [];

  beforeEach(async () => {
    mkdirSync(WORK_FOLDER, { recursive: true });
    root = mkdtempSync(join(WORK_FOLDER, "team-export-"));
    await mkdir(join(root, "a"));
    core = await startTeamTestCore(join(root, "a"), new StubTeamServer(), { machine: "laptop" });
    core.context.settings.update({ exportFolder: join(root, "exports") });
    const jobs = new TransferJobStore(core.db, "core-export-test");
    exports = new ExportService({
      db: core.db,
      profiles: core.profiles,
      profileOptions: core.context.profileOptions,
      deviceDb: core.deviceDb,
      sessions: core.sessions,
      jobs,
      settings: core.context.settings,
      keychain: core.context.keychain,
      engineHost: createEngineHost({}),
      engines: staticEngineStore(fakeEngineList(releaseMajors())),
    });
    core.context.transfer = { jobs, exports } as unknown as TransferContext;
    teamId = await core.createProfile("Team one");
    localId = await core.createProfile("Local one");
    await core.team.sync.share(teamId, GROUP);
  });

  afterEach(async () => {
    for (const jobId of jobIds.splice(0)) await exports.settled(jobId);
    await core.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("refuses a member's export and backup of a team profile with forbidden_role", async () => {
    core.identity.role = "member";
    await expect(core.api.exportProfile(teamId, { passphrase: "correct horse battery" })).rejects.toMatchObject({
      statusCode: 403,
      code: "forbidden_role",
      fields: { action: "profile.export", role: "member" },
    });
    await expect(core.api.backUpNow(teamId)).rejects.toMatchObject({ statusCode: 403, code: "forbidden_role" });
    expect(core.events.some((event) => event.action === "profile.exported")).toBe(false);
  });

  it("exports a team profile for an admin, also offline, and records profile.exported", async () => {
    core.identity.role = "admin";
    core.identity.online = false;
    const { job } = await core.api.exportProfile(teamId, { passphrase: "correct horse battery" });
    jobIds.push(job.id);
    expect(job.kind).toBe("export");
    const event = core.events.find((recorded) => recorded.action === "profile.exported");
    expect(event).toMatchObject({ profileId: teamId, groupId: GROUP, detail: { kind: "backup" } });
  });

  it("exports a local profile for a member and records nothing", async () => {
    core.identity.role = "member";
    const { job } = await core.api.exportProfile(localId, { passphrase: "correct horse battery" });
    jobIds.push(job.id);
    expect(job.kind).toBe("export");
    expect(core.events.some((event) => event.action === "profile.exported")).toBe(false);
  });
});
