// R106, R215 and the key wrap case of spec 3.3: after a share and a sync run,
// no table and no object holds a test secret in plaintext, and a member with
// a grant to group A cannot unwrap group B or download its archive.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KeyWrap, TeamProfileState } from "@antidetect/contracts";
import { unwrapGroupKey } from "../../../core/src/team/teamCrypto.ts";
import { seedCookies } from "./support/chromiumFixtures.ts";
import { waitFor } from "./support/http.ts";
import { scanBucket, scanDatabase } from "./support/plaintextScan.ts";
import { writeSessionFiles } from "./support/profileFiles.ts";
import { createProfile, launchOk, shareProfile, stopOk, waitSynced, waitTeam } from "./support/profiles.ts";
import { registerDirect, type ServerClient } from "./support/serverClient.ts";
import { openJoinedTeam, POLL_WAIT_MS, type TeamHarness } from "./support/teamHarness.ts";

const tag = (prefix: string): string => `${prefix}-${randomBytes(6).toString("hex")}`;

describe("end-to-end encryption on the server (R106, R215)", () => {
  let harness: TeamHarness;
  let owner: ServerClient;
  let groupB: { id: string };
  let groupA: string;
  let proxiedProfile: string;
  const needles = {
    cookieValue: tag("cookieval"),
    syncCookieValue: tag("synccookie"),
    proxyPassword: tag("proxypw"),
    profileName: tag("Profile"),
    syncProfileName: tag("SyncProfile"),
    groupName: tag("GroupB"),
    notes: tag("notes"),
  };

  beforeAll(async () => {
    harness = await openJoinedTeam();
    owner = await harness.ownerClient();
    groupA = await harness.defaultGroupId();
    groupB = await harness.a.core.api.post<{ id: string }>("/api/team/groups", { name: needles.groupName });
  }, 400_000);

  afterAll(async () => {
    await harness?.close();
  }, 120_000);

  it("keeps cookie values, the proxy password and names out of every table and object after a sync run", async () => {
    const { a, b } = harness;
    proxiedProfile = await createProfile(a.core, {
      name: needles.profileName,
      notes: needles.notes,
      proxy: { type: "HTTP", host: "proxy.team.test", port: 3128, username: "e2e-user", password: needles.proxyPassword },
    });
    await seedCookies(a.core.userDataDir(proxiedProfile), { host: ".example.test", name: "sid", value: needles.cookieValue });
    await shareProfile(a.core, proxiedProfile, groupB.id);

    const synced = await createProfile(a.core, { name: needles.syncProfileName });
    await seedCookies(a.core.userDataDir(synced), { host: ".example.test", name: "sid", value: needles.syncCookieValue });
    await shareProfile(a.core, synced, groupA);
    await waitTeam(b.core, synced, "listed on core B", () => true);
    await launchOk(b.core, synced);
    await writeSessionFiles(b.core.userDataDir(synced), "sync-run");
    await stopOk(b.core, synced);
    const view = await waitSynced(b.core, synced);
    expect(view.sync.headRev).toBe(2);

    const values = Object.values(needles);
    const database = await scanDatabase(harness.db, values);
    expect(database.rows).toBeGreaterThan(0);
    expect(database.hits).toEqual([]);

    const bucket = await scanBucket(harness.config.s3, values);
    expect(bucket.hits).toEqual([]);
    expect(bucket.objects.length).toBeGreaterThanOrEqual(3);
    for (const object of bucket.objects) {
      expect(object.gzipMagic, object.key).toBe(false);
      expect(object.gzipRatio, object.key).toBeGreaterThan(0.98);
    }
  }, 300_000);

  it("gives a member of group A no key of group B and refuses its group B download", async () => {
    const { a } = harness;
    const inviteCode = await harness.invite("member");
    const member = await registerDirect(a.replica.url, inviteCode, `${tag("member")}@team.example`, tag("pw"), "harness-member");
    const granted = await a.core.api.call("PUT", `/api/team/members/${member.userId}/grants`, {
      grants: [{ groupId: groupA, level: "member" }],
    });
    expect(granted.status, JSON.stringify(granted.body)).toBe(200);
    await harness.approve(a.core, "harness-member");

    // Positive control: the grant to group A reaches the member's machine.
    await waitFor("the member machine gets the group A key", POLL_WAIT_MS, async () =>
      (await member.groupKey(groupA)) ? true : undefined,
    );
    expect(await member.groupKey(groupB.id)).toBeNull();

    const rows = await harness.db.query<{ version: number; machine_id: string; wrapped: string }>(
      "SELECT version, machine_id, wrapped FROM key_wraps WHERE group_id = $1 AND machine_id IS NOT NULL",
      [groupB.id],
    );
    expect(rows.rows.length).toBeGreaterThan(0);
    for (const row of rows.rows) {
      const wrap: KeyWrap = { groupId: groupB.id, version: row.version, machineId: row.machine_id, wrapped: row.wrapped };
      expect(() => unwrapGroupKey(member.keys.privateKey, wrap, member.machineId)).toThrow();
      expect(() => unwrapGroupKey(member.keys.privateKey, wrap, row.machine_id)).toThrow();
    }

    const listed = await member.api.get<{ profiles: TeamProfileState[] }>("/v1/profiles");
    expect(listed.profiles.map((profile) => profile.id)).not.toContain(proxiedProfile);
    const download = await member.api.call("GET", `/v1/profiles/${proxiedProfile}/revisions/1/download`);
    expect([403, 404]).toContain(download.status);

    const ownerDownload = await owner.api.call("GET", `/v1/profiles/${proxiedProfile}/revisions/1/download`);
    expect(ownerDownload.status).toBe(200);
  }, 300_000);
});
