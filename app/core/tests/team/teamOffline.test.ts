// A core away from the team server (team-sharing spec 2.10, D13; R209).

import { mkdtempSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { planProfileAction } from "../../src/batchActions.ts";
import { organisationPort } from "../../src/organisationPort.ts";
import { GROUP, startTeamTestCore, type TeamTestCore } from "./teamTestCore.ts";
import { StubTeamServer } from "./teamProfileStub.ts";

describe("R209: offline team profiles", () => {
  let root: string;
  let core: TeamTestCore;
  let teamId: string;
  let localId: string;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "team-offline-"));
    await mkdir(join(root, "a"));
    core = await startTeamTestCore(join(root, "a"), new StubTeamServer(), { machine: "laptop" });
    teamId = await core.createProfile("Team one");
    localId = await core.createProfile("Local one");
    await core.team.sync.share(teamId, GROUP);
    core.identity.online = false;
    core.control.offline = true;
  });

  afterEach(async () => {
    await core.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("refuses a team launch with team_offline and launches a local profile", async () => {
    await expect(core.api.launchProfile(teamId)).rejects.toMatchObject({ statusCode: 409, code: "team_offline" });
    // The refusal also covers a signed-out core, so the text names every state.
    await expect(core.api.launchProfile(teamId)).rejects.toThrow(/signed out, waits for approval, or cannot reach the server/);
    await expect(core.api.showProfile(teamId)).rejects.toMatchObject({ statusCode: 409, code: "team_offline" });
    const ack = await core.api.launchProfile(localId);
    expect(ack.display).toBe("visible");
    await core.api.stopProfile(localId);
  });

  it("refuses a team edit and delete with team_offline and edits a local profile", async () => {
    await expect(core.api.updateProfile(teamId, { notes: "x" })).rejects.toMatchObject({ statusCode: 409, code: "team_offline" });
    await expect(core.api.deleteProfile(teamId)).rejects.toMatchObject({ statusCode: 409, code: "team_offline" });
    expect((await core.profiles.get(teamId))!.notes).toBeUndefined();
    const local = await core.api.updateProfile(localId, { notes: "fine" });
    expect(local.team).toBeNull();
  });

  it("lists the team profile from the cache with the offline sync state", async () => {
    const list = await core.api.listProfiles();
    expect(list.find((profile) => profile.id === teamId)?.team?.sync.state).toBe("offline");
    expect(list.find((profile) => profile.id === localId)?.team).toBeNull();
  });

  it("an online edit reaches the server, and a viewer gets forbidden_role", async () => {
    core.identity.online = true;
    core.control.offline = false;
    await core.api.updateProfile(teamId, { notes: "online" });
    expect(core.team.store.get(teamId)?.recordVersion).toBe(2);
    core.identity.role = "viewer";
    core.identity.grants = { [GROUP]: "viewer" };
    await expect(core.api.updateProfile(teamId, { notes: "no" })).rejects.toMatchObject({ statusCode: 403, code: "forbidden_role" });
    await expect(core.api.launchProfile(teamId)).rejects.toMatchObject({ statusCode: 403, code: "forbidden_role" });
    await expect(core.api.deleteProfile(teamId)).rejects.toMatchObject({ statusCode: 403, code: "forbidden_role" });
  });
  it("refuses the bulk tags action on a team profile with team_offline and tags a local profile", async () => {
    const deps = {
      api: core.api,
      ctx: core.context,
      organisation: organisationPort(core.profiles, core.context.profileOptions),
      availableMemoryBytes: () => Promise.resolve(8 * 1024 ** 3),
    };
    const plan = await planProfileAction(deps, "tags", [teamId, localId], { add: ["Shop"] });
    const [team, local] = plan.items;
    await expect(team!.run()).rejects.toMatchObject({ statusCode: 409, code: "team_offline" });
    await local!.run();
    expect((await core.profiles.get(teamId))!.tags).toEqual([]);
    expect((await core.profiles.get(localId))!.tags!.map((tag) => tag.name)).toEqual(["Shop"]);

    core.identity.online = true;
    core.control.offline = false;
    core.identity.role = "viewer";
    core.identity.grants = { [GROUP]: "viewer" };
    await expect(team!.run()).rejects.toMatchObject({ statusCode: 403, code: "forbidden_role" });
    const shop = (await core.profiles.listTags()).find((tag) => tag.name === "Shop")!;
    await expect(core.api.removeTag(shop.id)).resolves.toBeUndefined();
  });

  it("refuses a rename or delete of a tag or status that a team profile holds with team_offline", async () => {
    const tag = await core.profiles.createTag({ name: "Held" });
    const status = await core.profiles.createStatus({ name: "Held", color: "#123456" });
    await core.profiles.update(teamId, { tagIds: [tag.id], status: status.id });
    await expect(core.api.updateTag(tag.id, { name: "Renamed" })).rejects.toMatchObject({ statusCode: 409, code: "team_offline" });
    await expect(core.api.removeTag(tag.id)).rejects.toMatchObject({ statusCode: 409, code: "team_offline" });
    await expect(core.api.updateStatus(status.id, { name: "Renamed" })).rejects.toMatchObject({ statusCode: 409, code: "team_offline" });
    await expect(core.api.removeStatus(status.id, "new")).rejects.toMatchObject({ statusCode: 409, code: "team_offline" });
    expect((await core.profiles.get(teamId))!.tags!.map((item) => item.name)).toEqual(["Held"]);
    await core.api.updateTag(tag.id, { color: "#654321" });
    const unheld = await core.profiles.createTag({ name: "Free" });
    await core.api.removeTag(unheld.id);
  });
});
