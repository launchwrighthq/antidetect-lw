// The five team states of team-sharing spec 2.3, the owner bootstrap and the
// recovery flow of 2.6 (R108), against the in-process fake team server.

import { describe, expect, it } from "vitest";
import { MACHINE_KEYCHAIN_KEY, SESSION_KEYCHAIN_KEY } from "../../src/team/teamAccountStore.ts";
import { decryptName } from "../../src/team/teamCrypto.ts";
import { approveMachine } from "../../src/team/keyMaintenance.ts";
import { createTeamStack } from "../../src/team/teamAccount.ts";
import { createTeamAdmin } from "../../src/team/teamAdmin.ts";
import { createFakeTeamServer, createTestCore, joinedCore, OWNER, ownerCore, testClock } from "./fakeTeamServer.ts";

describe("team states", () => {
  it("starts off and changes nothing with no team", () => {
    const core = createTestCore(createFakeTeamServer());
    expect(core.account.status()).toMatchObject({ state: "off", serverUrl: null, user: null });
    expect(core.account.isTeamActive()).toBe(false);
    expect(core.account.subject()).toBeNull();
  });

  it("is signed_out after connect, online after setup, offline when the server goes away", async () => {
    const server = createFakeTeamServer();
    const clock = testClock();
    const core = createTestCore(server, clock);
    await core.account.connect(`${server.url}/`);
    expect(core.account.status()).toMatchObject({ state: "signed_out", serverUrl: server.url });

    const owner = await ownerCore(server, clock);
    const status = owner.account.status();
    expect(status.state).toBe("online");
    expect(status.role).toBe("owner");
    expect(status.machine?.approved).toBe(true);
    expect(status.machine?.fingerprint).toMatch(/^[0-9A-F]{4}( [0-9A-F]{4}){5}$/);
    expect(owner.recoveryCode).toHaveLength(26);

    clock.advance(61_000);
    expect(owner.account.status().state).toBe("offline");
    await owner.account.refresh();
    expect(owner.account.status().state).toBe("online");

    server.unreachable = true;
    await expect(owner.account.refresh()).rejects.toMatchObject({ statusCode: 409, code: "team_offline" });
    expect(owner.account.status().state).toBe("offline");
    expect(thrownBy(() => owner.account.requireOnline())).toMatchObject({ statusCode: 409, code: "team_offline" });
  });

  it("makes the default group with a name the server cannot read", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    expect(server.state.groups).toHaveLength(1);
    const group = server.state.groups[0]!;
    expect(group.isDefault).toBe(true);
    expect(group.nameCt).not.toContain("Default");
    expect(owner.keyring.groupName(group.id)).toBe("Default");
    const key = owner.keyring.currentKey(group.id)!;
    expect(decryptName(key.key, group.id, group.nameCt)).toBe("Default");
    expect(server.state.wraps.filter((wrap) => wrap.groupId === group.id).map((wrap) => wrap.machineId === null)).toEqual([false, true]);
  });

  it("stays pending_approval until a wrap arrives, then goes online", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const member = await joinedCore(server, owner, "member", "m@example.com");
    expect(member.account.status().state).toBe("pending_approval");
    const machineId = member.account.machineId()!;
    const group = server.state.groups[0]!;
    await owner.http.request("PUT", `/v1/members/${member.account.userId()}/grants`, { grants: [{ groupId: group.id, level: "member" }] });
    await approveMachine({ http: owner.http, keyring: owner.keyring, account: owner.account }, machineId);
    await member.account.refresh();
    expect(member.account.status().state).toBe("online");
    expect(member.keyring.currentKey(group.id)?.key.equals(owner.keyring.currentKey(group.id)!.key)).toBe(true);
  });

  it("moves to signed_out on a 401 and keeps the server address", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    server.state.sessions.clear();
    await expect(owner.account.refresh()).rejects.toMatchObject({ statusCode: 401 });
    await new Promise((resolve) => setImmediate(resolve));
    expect(owner.account.status()).toMatchObject({ state: "signed_out", serverUrl: server.url, user: null });
    expect(await owner.keychain.get(SESSION_KEYCHAIN_KEY)).toBeNull();
    expect(await owner.keychain.get(MACHINE_KEYCHAIN_KEY)).not.toBeNull();
  });

  it("signs out and in again on the same machine key", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const fingerprint = owner.account.status().machine?.fingerprint;
    await owner.account.signOut();
    expect(owner.account.status().state).toBe("signed_out");
    expect(server.state.sessions.size).toBe(0);
    await owner.account.signIn({ ...OWNER, machineName: "laptop" });
    expect(owner.account.status()).toMatchObject({ state: "online", machine: { fingerprint } });
    expect(server.state.machines).toHaveLength(1);
  });

  it("keeps no secret in app.db", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const rows = JSON.stringify(owner.db.prepare("SELECT * FROM team_cache").all());
    const session = (await owner.keychain.get(SESSION_KEYCHAIN_KEY))!;
    const machineKey = (await owner.keychain.get(MACHINE_KEYCHAIN_KEY))!;
    expect(rows).not.toContain(session);
    expect(rows).not.toContain(machineKey);
    const groupKey = owner.keyring.currentKey(server.state.groups[0]!.id)!.key;
    expect(rows).not.toContain(groupKey.toString("base64"));
    expect(rows).not.toContain(owner.recoveryCode);
  });

  it("reads the cached keys on an offline restart", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const groupId = server.state.groups[0]!.id;
    server.unreachable = true;
    const restarted = createTeamStack({ db: owner.db, keychain: owner.keychain, fetchImpl: server.fetch });
    await restarted.account.init();
    expect(restarted.keyring.currentKey(groupId)?.key.equals(owner.keyring.currentKey(groupId)!.key)).toBe(true);
    expect(restarted.account.status().state).toBe("offline");
  });
});

describe("recovery (R108)", () => {
  it("unwraps every group key on a fresh data folder with the code", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const second = await createTeamAdmin(owner).createGroup("Client B");

    const fresh = createTestCore(server);
    await fresh.account.connect(server.url);
    await fresh.account.signIn({ ...OWNER, machineName: "new laptop" });
    expect(fresh.account.status().state).toBe("pending_approval");

    await expect(fresh.account.recover("0000000000000000000000000Z")).rejects.toMatchObject({ statusCode: 422 });
    expect(fresh.keyring.hasAnyKey()).toBe(false);

    const result = await fresh.account.recover(owner.recoveryCode);
    expect(result.groups).toBe(2);
    expect(fresh.account.status().state).toBe("online");
    for (const group of server.state.groups) {
      expect(fresh.keyring.currentKey(group.id)?.key.equals(owner.keyring.currentKey(group.id)!.key)).toBe(true);
    }
    expect(fresh.keyring.groupName(second.id)).toBe("Client B");
  });
});

function thrownBy(action: () => void): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  return null;
}
