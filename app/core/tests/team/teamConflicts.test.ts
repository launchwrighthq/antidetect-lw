// Sync conflicts (team-sharing spec 2.9; R208, and the core half of R207): a
// force takeover of a stale lock, then the old holder's upload is refused as
// stale_parent and the profile turns to conflict.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEAM_LOCK_LEASE_SECONDS } from "@antidetect/contracts";
import { GROUP, startTeamTestCore, type TeamTestCore } from "./teamTestCore.ts";
import { StubTeamServer } from "./teamProfileStub.ts";

function sha(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

describe("sync conflicts", () => {
  let root: string;
  let server: StubTeamServer;
  let coreA: TeamTestCore;
  let coreB: TeamTestCore;
  let id: string;

  async function writeState(core: TeamTestCore, text: string): Promise<string> {
    const folder = (await core.profiles.get(id))!.userDataDir;
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "state.txt"), text);
    return folder;
  }

  // A runs; its lease runs out; B force-takes the stale lock, runs and uploads
  // revision 2; then A stops and its upload on revision 1 is refused.
  async function makeConflict(): Promise<void> {
    await coreA.sessions.launch(id);
    await writeState(coreA, "laptop session");
    server.advance((TEAM_LOCK_LEASE_SECONDS + 1) * 1000);
    await coreB.team.list.refresh();
    await expect(coreB.team.launch.takeover(id, false)).resolves.toBeUndefined();
    await coreB.team.launch.takeover(id, true);
    await coreB.sessions.launch(id);
    await writeState(coreB, "desktop session");
    await coreB.sessions.stop(id);
    await coreB.team.sync.idle(id);
    expect(server.profiles.get(id)?.headRev).toBe(2);
    await coreA.sessions.stop(id);
    await coreA.team.sync.idle(id);
  }

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "team-conflict-"));
    server = new StubTeamServer();
    await mkdir(join(root, "a"));
    await mkdir(join(root, "b"));
    coreA = await startTeamTestCore(join(root, "a"), server, { machine: "laptop" });
    coreB = await startTeamTestCore(join(root, "b"), server, { machine: "desktop" });
    coreB.identity.role = "admin";
    id = await coreA.createProfile("Contested");
    await writeState(coreA, "first");
    await coreA.team.sync.share(id, GROUP);
  });

  afterEach(async () => {
    await coreA.close();
    await coreB.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("R207: a force takeover works only on a stale lock", async () => {
    await coreA.sessions.launch(id);
    await coreB.team.list.refresh();
    await expect(coreB.team.launch.takeover(id, true)).rejects.toMatchObject({ statusCode: 409, code: "locked_elsewhere" });
    server.advance((TEAM_LOCK_LEASE_SECONDS + 1) * 1000);
    await coreB.team.list.refresh();
    expect((await coreB.api.profileSummaryOf(id)).team?.lock).toMatchObject({ state: "stale", machineName: "laptop" });
    await coreB.team.launch.takeover(id, true);
    expect(server.locks.get(id)?.machineName).toBe("desktop");
    expect(coreB.events.map((event) => event.action)).toContain("lock.taken_stale");
  });

  it("R207/R208: the old holder's upload is stale_parent, and a conflict blocks launch", async () => {
    await makeConflict();
    const row = coreA.team.store.get(id)!;
    expect(row.syncState).toBe("conflict");
    expect(row.conflict?.server).toMatchObject({ machineName: "desktop" });
    expect(row.conflict?.mine).toMatchObject({ machineName: "laptop" });
    // The local side carries the size of the folder this machine keeps.
    expect(row.conflict?.mine.sizeBytes).toBeGreaterThan(0);
    expect(coreA.events.map((event) => event.action)).toContain("sync.conflict");
    await expect(coreA.sessions.launch(id)).rejects.toMatchObject({ statusCode: 409, code: "sync_conflict" });
    expect(await readFile(join((await coreA.profiles.get(id))!.userDataDir, "state.txt"), "utf8")).toBe("laptop session");
  });

  it("R208: keep server moves the folder aside and restores the head", async () => {
    await makeConflict();
    await coreA.team.conflicts.resolve(id, "server");
    const folder = (await coreA.profiles.get(id))!.userDataDir;
    expect(sha(await readFile(join(folder, "state.txt"), "utf8"))).toBe(sha("desktop session"));
    const aside = join(coreA.dir, "conflicts", `${id}-1`);
    expect(await readFile(join(aside, "state.txt"), "utf8")).toBe("laptop session");
    expect(coreA.team.store.get(id)).toMatchObject({ syncState: "synced", localRev: 2, conflict: null });
    expect(coreA.events.find((event) => event.action === "sync.resolved")?.detail).toEqual({ kept: "server" });
    await coreA.sessions.launch(id);
    await coreA.sessions.stop(id);
  });

  it("R208: keep mine uploads a new head on top of the server head", async () => {
    await makeConflict();
    await coreA.team.conflicts.resolve(id, "mine");
    // The refused upload left pending revision numbers, so the new head is above 3.
    const head = server.profiles.get(id)!.headRev;
    expect(head).toBeGreaterThan(2);
    expect(server.revisions.get(id)?.find((item) => item.rev === head)).toMatchObject({ parentRev: 2, committed: true });
    expect(server.liveLock(id)).toBeNull();
    await coreB.team.list.refresh();
    await coreB.sessions.launch(id);
    expect(await readFile(join((await coreB.profiles.get(id))!.userDataDir, "state.txt"), "utf8")).toBe("laptop session");
  });

  it("a moved conflict folder goes after 30 days", async () => {
    await makeConflict();
    await coreA.team.conflicts.resolve(id, "server");
    const aside = join(coreA.dir, "conflicts", `${id}-1`);
    expect(await coreA.team.conflicts.sweep()).toBe(0);
    const old = new Date(Date.now() - 31 * 86_400_000);
    await utimes(aside, old, old);
    expect(await coreA.team.conflicts.sweep()).toBe(1);
    await expect(stat(aside)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
