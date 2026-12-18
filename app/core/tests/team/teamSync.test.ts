// Share, download and upload of team profiles against a stub server, with the
// fake engine (team-sharing spec 2.8; R201, R204, R210, R215 core side).

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GROUP, GROUP_NAME, settle, startTeamTestCore, type TeamTestCore } from "./teamTestCore.ts";
import { StubTeamServer } from "./teamProfileStub.ts";

async function treeHashes(root: string, prefix = ""): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of (await readdir(join(root, prefix))).sort()) {
    const relative = prefix ? `${prefix}/${name}` : name;
    const info = await stat(join(root, relative));
    if (info.isDirectory()) Object.assign(out, await treeHashes(root, relative));
    else out[relative] = createHash("sha256").update(await readFile(join(root, relative))).digest("hex");
  }
  return out;
}

async function writeBrowserData(userDataDir: string, cookie: string): Promise<void> {
  await mkdir(join(userDataDir, "Default", "Local Storage"), { recursive: true });
  await writeFile(join(userDataDir, "Default", "Cookies"), `cookie-db ${cookie}`);
  await writeFile(join(userDataDir, "Default", "Local Storage", "leveldb.log"), "site storage");
  await mkdir(join(userDataDir, "Default", "Cache"), { recursive: true });
  await writeFile(join(userDataDir, "Default", "Cache", "data_0"), "left out");
}

const TEST_COOKIE = {
  name: "session",
  value: "keep-me",
  domain: ".example.test",
  path: "/",
  expires: Math.floor(Date.now() / 1000) + 86_400,
  size: 14,
  httpOnly: true,
  secure: true,
  session: false,
  sameSite: "Lax" as const,
};

// The jar file of the fake engine (engine/fake-engine/src/cookieFile.ts), which
// its headless cookie read returns as the plaintext cookie list.
async function writeFakeCookieJar(userDataDir: string, cookies: unknown[]): Promise<void> {
  await writeFile(join(userDataDir, "Default", "Cookies"), JSON.stringify({ format: "antidetect-fake-cookies", version: 1, cookies }));
}

describe("team sync", () => {
  let root: string;
  let server: StubTeamServer;
  let coreA: TeamTestCore;
  let coreB: TeamTestCore;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "team-sync-"));
    server = new StubTeamServer();
    await mkdir(join(root, "a"));
    await mkdir(join(root, "b"));
    coreA = await startTeamTestCore(join(root, "a"), server, { machine: "laptop" });
    coreB = await startTeamTestCore(join(root, "b"), server, { machine: "desktop" });
  });

  afterEach(async () => {
    await coreA.close();
    await coreB.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("R201: share makes a team profile with the same id and revision 1", async () => {
    const id = await coreA.createProfile("Shop account");
    const profile = (await coreA.profiles.get(id))!;
    await writeBrowserData(profile.userDataDir, "secret-cookie-value");
    await coreA.team.sync.share(id, GROUP);

    expect(server.profiles.get(id)?.headRev).toBe(1);
    expect(coreA.team.store.get(id)).toMatchObject({ teamGroupId: GROUP, localRev: 1, recordVersion: 1, syncState: "synced" });
    const summary = await coreA.api.profileSummaryOf(id);
    expect(summary.team).toMatchObject({ groupId: GROUP, groupName: GROUP_NAME, sync: { state: "synced", localRev: 1, headRev: 1 } });
    expect(summary.groupName).toBe(GROUP_NAME);
    expect(coreA.events.map((event) => event.action)).toContain("profile.shared");
  });

  it("R201: share refuses a running profile with stop_first", async () => {
    const id = await coreA.createProfile("Busy");
    await coreA.sessions.launch(id);
    await expect(coreA.team.sync.share(id, GROUP)).rejects.toMatchObject({ statusCode: 409, code: "stop_first" });
  });

  it("R204: the next machine downloads the new head and its files hash equal", async () => {
    const id = await coreA.createProfile("Travel");
    await coreA.team.sync.share(id, GROUP);
    await coreA.sessions.launch(id);
    expect((await coreA.api.profileSummaryOf(id)).team?.lock).toMatchObject({ state: "mine", machineName: "laptop" });
    const folderA = (await coreA.profiles.get(id))!.userDataDir;
    await writeBrowserData(folderA, "after-session");
    await coreA.sessions.stop(id);
    await coreA.team.sync.idle(id);
    expect(server.profiles.get(id)?.headRev).toBe(2);
    expect(server.liveLock(id)).toBeNull();
    expect((await coreA.api.profileSummaryOf(id)).team?.lock.state).toBe("free");

    await coreB.team.list.refresh();
    const before = await coreB.api.profileSummaryOf(id);
    expect(before.name).toBe("Travel");
    expect(before.team?.sync.state).toBe("not_on_machine");

    const ack = await coreB.api.launchProfile(id);
    expect(ack.restore).toEqual({ revision: 2, passwordsLeftBehind: 0, cookiesQueued: 0 });
    const folderB = (await coreB.profiles.get(id))!.userDataDir;
    expect(folderB).toBe(join(coreB.dir, "user-data", id));
    expect((await coreB.profiles.get(id))!.seeds).toEqual((await coreA.profiles.get(id))!.seeds);
    expect(coreB.team.store.get(id)?.localRev).toBe(2);
    const hashesA = await treeHashes(folderA);
    const hashesB = await treeHashes(folderB);
    delete hashesA["Default/Cache/data_0"];
    // Another install drops the cookie file and takes the cookies as a pending import (D12).
    delete hashesA["Default/Cookies"];
    expect(hashesB).toEqual(hashesA);
    const launched = coreB.events.find((event) => event.action === "profile.launched");
    expect(launched?.detail).toMatchObject({ display: "visible", revisionDownloaded: 2 });
    // R304: the event carries the name, so Activity can show it decrypted.
    expect(launched?.profileName).toBe("Travel");
  });

  it("R212: the profile view carries the byte progress of an upload and a download", async () => {
    const id = await coreA.createProfile("Progress");
    await writeBrowserData((await coreA.profiles.get(id))!.userDataDir, "progress");
    const seen: unknown[] = [];
    coreA.control.midTransfer = async () => void seen.push((await coreA.api.profileSummaryOf(id)).team?.sync);
    await coreA.team.sync.share(id, GROUP);
    const archiveSize = server.revisions.get(id)![0]!.object!.length;
    expect(seen).toEqual([expect.objectContaining({ state: "uploading", progress: Math.floor(archiveSize / 2) / archiveSize })]);
    expect((await coreA.api.profileSummaryOf(id)).team?.sync.progress).toBeNull();

    await coreB.team.list.refresh();
    coreB.control.midTransfer = async () => void seen.push((await coreB.api.profileSummaryOf(id)).team?.sync);
    await coreB.team.sync.download(id, 1);
    expect(seen[1]).toEqual(expect.objectContaining({ state: "downloading", progress: Math.floor(archiveSize / 2) / archiveSize }));
    expect((await coreB.api.profileSummaryOf(id)).team?.sync.progress).toBeNull();
  });

  it("R210: the restore queues the cookies, leaves saved passwords behind and reports them", async () => {
    const id = await coreA.createProfile("Logins");
    const folder = (await coreA.profiles.get(id))!.userDataDir;
    await writeBrowserData(folder, "keep-me");
    await writeFakeCookieJar(folder, [TEST_COOKIE]);
    const logins = new Database(join(folder, "Default", "Login Data"));
    logins.exec("CREATE TABLE logins (origin_url TEXT); INSERT INTO logins VALUES ('a'), ('b');");
    logins.close();
    await coreA.team.sync.share(id, GROUP);

    await coreB.team.list.refresh();
    const report = await coreB.team.sync.download(id, 1);
    const folderB = (await coreB.profiles.get(id))!.userDataDir;
    expect(report).toEqual({ passwordsLeftBehind: 2, cookiesQueued: 1 });
    await expect(stat(join(folderB, "Default", "Cookies"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(join(folderB, "Default", "Login Data"))).rejects.toMatchObject({ code: "ENOENT" });
    const queued = JSON.parse((await coreB.context.keychain.get(`cookie-import/${id}`))!) as Array<{ name: string; value: string }>;
    expect(queued).toEqual([expect.objectContaining({ name: TEST_COOKIE.name, value: TEST_COOKIE.value })]);
  });

  it("R215: nothing sent to the server holds the profile name, proxy password or cookie value", async () => {
    const id = await coreA.createProfile("Plaintext-Name-7731");
    await coreA.api.updateProfile(id, {
      proxy: { type: "HTTP", host: "proxy.example.test", port: 8080, username: "u", password: "Proxy-Pass-5512" },
    });
    await writeBrowserData((await coreA.profiles.get(id))!.userDataDir, "Cookie-Value-9047");
    await coreA.team.sync.share(id, GROUP);
    await coreA.api.updateProfile(id, { notes: "edited" });
    await settle();

    const objects = [...server.revisions.values()].flat().map((item) => item.object?.toString("latin1") ?? "");
    const wire = [...server.sent, ...[...server.profiles.values()].map((item) => item.recordCt), ...objects].join("\n");
    for (const secret of ["Plaintext-Name-7731", "Proxy-Pass-5512", "Cookie-Value-9047", "proxy.example.test"]) {
      expect(wire).not.toContain(secret);
    }
    await coreB.team.list.refresh();
    const copy = await coreB.api.getProfile(id);
    expect(copy.name).toBe("Plaintext-Name-7731");
    expect(copy.notes).toBe("edited");
    expect(copy.proxy).toMatchObject({ host: "proxy.example.test", credentialSet: true });
  });

  it("a stale record version on edit answers record_changed and reloads the server values", async () => {
    const id = await coreA.createProfile("Shared");
    await coreA.team.sync.share(id, GROUP);
    await coreB.team.list.refresh();
    await coreB.api.updateProfile(id, { notes: "from desktop" });

    await expect(coreA.api.updateProfile(id, { notes: "from laptop" })).rejects.toMatchObject({ statusCode: 409, code: "record_changed" });
    expect((await coreA.profiles.get(id))!.notes).toBeUndefined();
    await coreA.team.list.refresh();
    expect((await coreA.profiles.get(id))!.notes).toBe("from desktop");
    const edited = coreB.events.find((event) => event.action === "profile.edited");
    expect(edited?.detail).toEqual({ fields: ["notes"] });
  });
  it("tags and the status label travel by name and match a local name case-insensitively", async () => {
    const id = await coreA.createProfile("Labelled");
    await coreA.team.sync.share(id, GROUP);
    await coreB.team.list.refresh();
    const shopB = await coreB.profiles.createTag({ name: "shop", color: "#000000" });
    const shopA = await coreA.profiles.createTag({ name: "Shop", color: "#111111" });
    const vipA = await coreA.profiles.createTag({ name: "VIP", color: "#222222" });
    const pausedA = await coreA.profiles.createStatus({ name: "Paused", color: "#333333" });

    await coreA.api.updateProfile(id, { tagIds: [shopA.id, vipA.id], status: pausedA.id });
    expect(server.profiles.get(id)?.recordVersion).toBe(2);
    expect(coreA.events.find((event) => event.action === "profile.edited")?.detail).toEqual({ fields: ["tagIds", "status"] });

    await coreB.team.list.refresh();
    const copy = (await coreB.profiles.get(id))!;
    expect(copy.tags).toEqual([
      { id: shopB.id, name: "shop", color: "#000000" },
      { id: expect.not.stringMatching(vipA.id), name: "VIP", color: "#222222" },
    ]);
    const statusB = (await coreB.profiles.listStatuses()).find((status) => status.id === copy.status);
    expect(statusB).toMatchObject({ name: "Paused", color: "#333333" });

    await coreA.api.updateTag(vipA.id, { name: "Gold" });
    expect(server.profiles.get(id)?.recordVersion).toBe(3);
    await coreB.team.list.refresh();
    expect((await coreB.profiles.get(id))!.tags!.map((tag) => tag.name)).toEqual(["Gold", "shop"]);

    await coreA.api.updateProfile(id, { tagIds: [] });
    await coreB.team.list.refresh();
    expect((await coreB.profiles.get(id))!.tags).toEqual([]);
  });

  it("a record from before tags travelled leaves the local tags and an unknown status id as they are", async () => {
    const id = await coreA.createProfile("Older record");
    await coreA.team.sync.share(id, GROUP);
    await coreB.team.list.refresh();
    const local = await coreB.profiles.createTag({ name: "local only" });
    const flagged = await coreB.profiles.update(id, { tagIds: [local.id], status: "flagged" });

    const legacy = await coreA.team.sync.buildRecord(id);
    delete legacy.tags;
    delete legacy.statusLabel;
    await coreB.team.sync.applyRecord(id, GROUP, { ...legacy, notes: "older core", status: "an-id-of-another-install" });

    const after = (await coreB.profiles.get(id))!;
    expect(after.notes).toBe("older core");
    expect(after.tags).toEqual(flagged.tags);
    expect(after.status).toBe("flagged");
    await coreB.team.sync.applyRecord(id, GROUP, { ...legacy, status: "retired" });
    expect((await coreB.profiles.get(id))!.status).toBe("retired");
  });
});
