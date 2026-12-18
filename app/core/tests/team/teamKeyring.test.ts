// The keyring of team-sharing spec 2.6 (R106): a machine reads a group only
// through its own wrap, and the server state holds no plain key or name.

import { describe, expect, it } from "vitest";
import { decryptName, decryptRecord, encryptRecord, unwrapGroupKey } from "../../src/team/teamCrypto.ts";
import { createTeamAdmin } from "../../src/team/teamAdmin.ts";
import { approveMachine } from "../../src/team/keyMaintenance.ts";
import { MACHINE_KEYCHAIN_KEY } from "../../src/team/teamAccountStore.ts";
import { createFakeTeamServer, joinedCore, ownerCore } from "./fakeTeamServer.ts";

describe("team keyring", () => {
  it("gives a member the keys of granted groups only (R106)", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const admin = createTeamAdmin(owner);
    const groupA = await admin.createGroup("Group A");
    const groupB = await admin.createGroup("Group B");
    const member = await joinedCore(server, owner, "member", "m@example.com");
    await admin.setGrants(member.account.userId()!, [{ groupId: groupA.id, level: "member" }]);
    await approveMachine({ http: owner.http, keyring: owner.keyring, account: owner.account }, member.account.machineId()!);
    await member.account.refresh();

    expect(member.keyring.currentKey(groupA.id)).not.toBeNull();
    expect(member.keyring.groupName(groupA.id)).toBe("Group A");
    expect(member.keyring.currentKey(groupB.id)).toBeNull();
    expect(member.keyring.groupName(groupB.id)).toBeNull();

    const keyB = owner.keyring.currentKey(groupB.id)!.key;
    const recordB = encryptRecord(keyB, "p-b", 1, { name: "B profile" });
    const memberKeyA = member.keyring.currentKey(groupA.id)!.key;
    expect(() => decryptRecord(memberKeyA, "p-b", 1, recordB)).toThrow();
    expect(() => decryptName(memberKeyA, groupB.id, server.state.groups.find((group) => group.id === groupB.id)!.nameCt)).toThrow();

    // The owner's wrap of group B does not open with the member's machine key.
    const ownerWrapB = server.state.wraps.find((wrap) => wrap.groupId === groupB.id && wrap.machineId === owner.account.machineId())!;
    const memberKey = (await member.keychain.get(MACHINE_KEYCHAIN_KEY))!;
    expect(() => unwrapGroupKey(memberKey, ownerWrapB, member.account.machineId())).toThrow();
  });

  it("leaves no plain group key or group name on the server (R106)", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    await createTeamAdmin(owner).createGroup("Secret Client Name");
    const dump = JSON.stringify({ ...server.state, sessions: [...server.state.sessions.keys()], invites: [] });
    expect(dump).not.toContain("Secret Client Name");
    expect(dump).not.toContain(`"Default"`);
    for (const group of server.state.groups) {
      for (const { key } of owner.keyring.keysOf(group.id)) {
        expect(dump).not.toContain(key.toString("base64"));
        expect(dump).not.toContain(key.toString("hex"));
      }
    }
  });

  it("follows the group key version the server names", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const groupId = server.state.groups[0]!.id;
    const v1 = owner.keyring.currentKey(groupId)!;
    expect(v1.version).toBe(1);
    owner.keyring.install(groupId, 2, Buffer.alloc(32, 7));
    expect(owner.keyring.currentKey(groupId)!.version).toBe(1);
    expect(owner.keyring.keyFor(groupId, 2)).not.toBeNull();
    server.state.groups[0]!.keyVersion = 2;
    await owner.keyring.refresh();
    expect(owner.keyring.currentKey(groupId)!.version).toBe(2);
    expect(owner.keyring.keysOf(groupId).map((entry) => entry.version)).toEqual([1, 2]);
  });
});
