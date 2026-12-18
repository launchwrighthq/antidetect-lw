// A core refuses a head revision or a record version below the highest it saw
// (team-sharing spec 2.6; R216).

import { mkdtempSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GROUP, startTeamTestCore, type TeamTestCore } from "./teamTestCore.ts";
import { StubTeamServer } from "./teamProfileStub.ts";

describe("R216: rollback refusal", () => {
  let root: string;
  let server: StubTeamServer;
  let core: TeamTestCore;
  let id: string;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "team-rollback-"));
    await mkdir(join(root, "a"));
    server = new StubTeamServer();
    core = await startTeamTestCore(join(root, "a"), server, { machine: "laptop" });
    id = await core.createProfile("Watched");
    await core.team.sync.share(id, GROUP);
    await core.api.updateProfile(id, { notes: "v2" });
    await core.team.list.refresh();
  });

  afterEach(async () => {
    await core.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("keeps the highest head and record version it saw", () => {
    expect(core.team.store.get(id)).toMatchObject({ highestHeadRev: 1, highestRecordVersion: 2 });
  });

  it("refuses a lower head revision and keeps the cached state", async () => {
    server.profiles.get(id)!.headRev = 0;
    const result = await core.team.list.refresh();
    expect(result.refused).toEqual([id]);
    expect(core.team.store.cachedState(id)?.headRev).toBe(1);
    expect(core.team.store.get(id)?.highestHeadRev).toBe(1);
  });

  it("refuses a lower record version and keeps the local record", async () => {
    const profile = server.profiles.get(id)!;
    profile.recordVersion = 1;
    const result = await core.team.list.refresh();
    expect(result.refused).toEqual([id]);
    expect((await core.profiles.get(id))!.notes).toBe("v2");
    expect(core.team.store.cachedState(id)?.recordVersion).toBe(2);
  });

  it("accepts a higher head and raises the highest seen", async () => {
    server.profiles.get(id)!.headRev = 4;
    const result = await core.team.list.refresh();
    expect(result.applied).toEqual([id]);
    expect(core.team.store.get(id)?.highestHeadRev).toBe(4);
  });
});
