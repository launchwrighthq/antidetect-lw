// Offline checkout (team-sharing spec 2.12; R401, R402, R403).

import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GROUP, startTeamTestCore, type TeamTestCore } from "./teamTestCore.ts";
import { StubTeamServer } from "./teamProfileStub.ts";

describe("offline checkout", () => {
  let root: string;
  let server: StubTeamServer;
  let coreA: TeamTestCore;
  let coreB: TeamTestCore;
  let id: string;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "team-checkout-"));
    server = new StubTeamServer();
    await mkdir(join(root, "a"));
    await mkdir(join(root, "b"));
    coreA = await startTeamTestCore(join(root, "a"), server, { machine: "laptop" });
    coreB = await startTeamTestCore(join(root, "b"), server, { machine: "desktop" });
    id = await coreA.createProfile("Travel");
    await coreA.team.sync.share(id, GROUP);
  });

  afterEach(async () => {
    await coreA.close();
    await coreB.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("R403: a checkout outside 1 to 7 days is refused with checkout_too_long", async () => {
    for (const days of [8, 0, 2.5, "3"]) {
      await expect(coreA.team.checkout.checkout(id, days)).rejects.toMatchObject({ statusCode: 422, code: "checkout_too_long" });
    }
    expect(server.locks.get(id)).toBeUndefined();
  });

  it("R401: a checked-out profile launches offline here and shows locked with an end date elsewhere", async () => {
    await coreB.team.list.refresh();
    await coreB.team.checkout.checkout(id, 3);
    expect(coreB.team.store.get(id)).toMatchObject({ lockKind: "checkout", localRev: 1 });
    coreB.identity.online = false;
    coreB.control.offline = true;
    await coreB.sessions.launch(id);
    expect((await coreB.api.profileSummaryOf(id)).team?.lock).toMatchObject({ state: "mine", kind: "checkout" });
    await coreB.sessions.stop(id);

    await coreA.team.list.refresh();
    const seen = (await coreA.api.profileSummaryOf(id)).team!.lock;
    expect(seen).toMatchObject({ state: "other", kind: "checkout", machineName: "desktop" });
    expect(Date.parse(seen.until!)).toBeGreaterThan(Date.now() + 2 * 86_400_000);
    await expect(coreA.sessions.launch(id)).rejects.toMatchObject({ statusCode: 409, code: "locked_elsewhere", fields: { machineName: "desktop" } });
  });

  it("R402: check-in uploads and releases", async () => {
    await coreB.team.list.refresh();
    await coreB.team.checkout.checkout(id, 2);
    coreB.identity.online = false;
    coreB.control.offline = true;
    await coreB.sessions.launch(id);
    await writeFile(join((await coreB.profiles.get(id))!.userDataDir, "trip.txt"), "offline work");
    await coreB.sessions.stop(id);
    coreB.identity.online = true;
    coreB.control.offline = false;
    await coreB.team.checkout.checkin(id);
    expect(server.profiles.get(id)?.headRev).toBe(2);
    expect(server.locks.get(id)).toBeUndefined();
    expect(coreB.team.store.get(id)).toMatchObject({ lockKind: null, syncState: "synced" });

    await coreA.team.list.refresh();
    await coreA.sessions.launch(id);
    expect(await readFile(join((await coreA.profiles.get(id))!.userDataDir, "trip.txt"), "utf8")).toBe("offline work");
  });

  it("R402: a checkout during a check-in upload waits for the upload", async () => {
    await coreB.team.list.refresh();
    await coreB.team.checkout.checkout(id, 2);
    await writeFile(join((await coreB.profiles.get(id))!.userDataDir, "trip.txt"), "offline work");

    const checkin = coreB.team.checkout.checkin(id);
    const again = coreB.team.checkout.checkout(id, 3);
    await checkin;
    await again;
    expect(server.profiles.get(id)?.headRev).toBe(2);
    expect(coreB.team.store.get(id)).toMatchObject({ lockKind: "checkout", syncState: "synced", conflict: null, localRev: 2 });
    expect(server.locks.get(id)).toMatchObject({ kind: "checkout" });
  });

  it("R402: an admin cancel makes the holder's later upload a conflict", async () => {
    await coreB.team.list.refresh();
    await coreB.team.checkout.checkout(id, 2);
    await expect(coreA.team.checkout.cancel(id)).rejects.toMatchObject({ statusCode: 403, code: "forbidden_role" });
    coreA.identity.role = "admin";
    await coreA.team.checkout.cancel(id);
    expect(server.locks.get(id)).toBeUndefined();

    await coreB.team.checkout.checkin(id);
    expect(coreB.team.store.get(id)?.syncState).toBe("conflict");
    expect(server.profiles.get(id)?.headRev).toBe(1);
  });
});
