// The team profile routes over HTTP, two cores on one stub server
// (team-sharing spec 2.3, 2.7, 2.9; R202, R206, and route checks of R207, R403).

import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildHttpApi } from "../../src/httpApi.ts";
import { registerTeamProfileRoutes } from "../../src/team/teamProfileRoutes.ts";
import { fakeClock, GROUP, startTeamTestCore, waitFor, type FakeClock, type TeamTestCore } from "./teamTestCore.ts";
import { StubTeamServer } from "./teamProfileStub.ts";

function httpFor(core: TeamTestCore): FastifyInstance {
  return buildHttpApi(core.api, {
    team: {
      authHook: async () => {},
      routes: [
        (app) =>
          registerTeamProfileRoutes(app, {
            store: core.team.store,
            sync: core.team.sync,
            gate: core.team.launch,
            conflicts: core.team.conflicts,
            revisions: core.team.revisions,
            checkout: core.team.checkout,
            launch: (profileId, display) => core.api.launchProfile(profileId, display),
            summary: (profileId) => core.api.profileSummaryOf(profileId),
          }),
      ],
    },
  });
}

describe("team profile routes", () => {
  let root: string;
  let server: StubTeamServer;
  let clockA: FakeClock;
  let coreA: TeamTestCore;
  let coreB: TeamTestCore;
  let httpA: FastifyInstance;
  let httpB: FastifyInstance;
  let id: string;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "team-routes-"));
    server = new StubTeamServer();
    clockA = fakeClock();
    await mkdir(join(root, "a"));
    await mkdir(join(root, "b"));
    coreA = await startTeamTestCore(join(root, "a"), server, { machine: "laptop", user: "ann", clock: clockA });
    coreB = await startTeamTestCore(join(root, "b"), server, { machine: "desktop", user: "ben" });
    httpA = httpFor(coreA);
    httpB = httpFor(coreB);
    id = await coreA.createProfile("Shared");
    const shared = await httpA.inject({ method: "POST", url: `/api/profiles/${id}/share`, payload: { groupId: GROUP } });
    expect(shared.statusCode).toBe(201);
    expect(shared.json()).toMatchObject({ id, team: { groupId: GROUP, sync: { state: "synced", localRev: 1 } } });
    await coreB.team.list.refresh();
  });

  afterEach(async () => {
    await httpA.close();
    await httpB.close();
    await coreA.close();
    await coreB.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("R202: a second machine gets 409 locked_elsewhere with machine, user and since", async () => {
    expect((await httpA.inject({ method: "POST", url: `/api/profiles/${id}/launch` })).statusCode).toBe(200);
    const refused = await httpB.inject({ method: "POST", url: `/api/profiles/${id}/launch` });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ code: "locked_elsewhere", machineName: "laptop", userName: "ann@example.com" });
    expect(Date.parse(refused.json().since)).not.toBeNaN();
    await coreB.team.list.refresh();
    const tile = (await httpB.inject({ method: "GET", url: "/api/profiles" })).json().find((p: { id: string }) => p.id === id);
    expect(tile.team.lock).toMatchObject({ state: "other", machineName: "laptop", userName: "ann@example.com" });
  });

  it("R206: a takeover of a live lock stops the holder, which uploads, then the requester launches", async () => {
    await httpA.inject({ method: "POST", url: `/api/profiles/${id}/launch` });
    await writeFile(join((await coreA.profiles.get(id))!.userDataDir, "holder.txt"), "laptop data");
    coreB.identity.role = "admin";
    const takeover = httpB.inject({ method: "POST", url: `/api/profiles/${id}/takeover`, payload: {} });
    await waitFor(() => server.locks.get(id)?.stopRequested === true);
    await clockA.advance(30_000);
    await waitFor(() => coreA.sessions.get(id) === undefined);
    const answer = await takeover;
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toMatchObject({ display: "visible" });
    expect(coreA.events.find((event) => event.action === "profile.stopped")?.detail).toMatchObject({ reason: "takeover", revisionUploaded: 2 });
    expect(coreB.events.map((event) => event.action)).toContain("lock.takeover_requested");
    expect(server.locks.get(id)?.machineName).toBe("desktop");
    expect(await readFile(join((await coreB.profiles.get(id))!.userDataDir, "holder.txt"), "utf8")).toBe("laptop data");
  });

  it("a member cannot take over another user's lock", async () => {
    await httpA.inject({ method: "POST", url: `/api/profiles/${id}/launch` });
    const refused = await httpB.inject({ method: "POST", url: `/api/profiles/${id}/takeover`, payload: { force: true } });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ code: "forbidden_role", action: "lock.take_stale" });
  });

  it("R207: force on a live lock is refused", async () => {
    await httpA.inject({ method: "POST", url: `/api/profiles/${id}/launch` });
    coreB.identity.role = "admin";
    const refused = await httpB.inject({ method: "POST", url: `/api/profiles/${id}/takeover`, payload: { force: true } });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ code: "locked_elsewhere" });
  });

  it("checks the bodies of resolve and checkout, and refuses a local profile", async () => {
    const resolve = await httpA.inject({ method: "POST", url: `/api/profiles/${id}/sync/resolve`, payload: { keep: "both" } });
    expect(resolve.statusCode).toBe(422);
    const noConflict = await httpA.inject({ method: "POST", url: `/api/profiles/${id}/sync/resolve`, payload: { keep: "server" } });
    expect(noConflict.json()).toMatchObject({ code: "no_conflict" });
    const tooLong = await httpA.inject({ method: "POST", url: `/api/profiles/${id}/checkout`, payload: { days: 8 } });
    expect(tooLong.statusCode).toBe(422);
    expect(tooLong.json()).toMatchObject({ code: "checkout_too_long" });
    const local = await coreA.createProfile("Local");
    const notTeam = await httpA.inject({ method: "GET", url: `/api/profiles/${local}/revisions` });
    expect(notTeam.json()).toMatchObject({ code: "not_team_profile" });
  });

  it("lists revisions and restores an older one as a new head", async () => {
    const folder = (await coreA.profiles.get(id))!.userDataDir;
    await httpA.inject({ method: "POST", url: `/api/profiles/${id}/launch` });
    await writeFile(join(folder, "v.txt"), "second");
    await httpA.inject({ method: "POST", url: `/api/profiles/${id}/stop` });
    await coreA.team.sync.idle(id);
    const revisions = (await httpA.inject({ method: "GET", url: `/api/profiles/${id}/revisions` })).json();
    expect(revisions.map((item: { rev: number }) => item.rev)).toEqual([2, 1]);
    expect(revisions[0]).toMatchObject({ isHead: true, isLocal: true, machineName: "laptop" });

    const restored = await httpA.inject({ method: "POST", url: `/api/profiles/${id}/revisions/1/restore` });
    expect(restored.statusCode).toBe(200);
    expect(server.revisions.get(id)?.find((item) => item.rev === server.profiles.get(id)!.headRev)?.parentRev).toBe(2);
    await expect(readFile(join(folder, "v.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(coreA.events.find((event) => event.action === "profile.restored")?.detail).toMatchObject({ revision: 1 });
  });

  it("deletes a team profile on the server for an admin only", async () => {
    const refused = await httpA.inject({ method: "DELETE", url: `/api/profiles/${id}` });
    expect(refused.statusCode).toBe(403);
    coreA.identity.role = "admin";
    expect((await httpA.inject({ method: "DELETE", url: `/api/profiles/${id}` })).statusCode).toBe(204);
    expect(server.profiles.get(id)?.deletedAt).not.toBeNull();
    expect(coreA.events.map((event) => event.action)).toContain("profile.deleted");
    // A team profile skips the local trash of the organisation spec.
    expect(await coreA.profiles.get(id)).toBeNull();
    await coreB.team.list.refresh();
    expect(await coreB.profiles.get(id)).toBeNull();
  });
});
