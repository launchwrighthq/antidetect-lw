// Machine approval (R105) and key rotation after a revoke or a removal (R107)
// of team-sharing spec 2.6, with two and three cores on one fake server.

import { describe, expect, it } from "vitest";
import { approveMachine, runKeyMaintenance } from "../../src/team/keyMaintenance.ts";
import { createTeamAdmin } from "../../src/team/teamAdmin.ts";
import { createFakeTeamServer, createTestCore, joinedCore, OWNER, ownerCore, type TestCore } from "./fakeTeamServer.ts";

function maintenance(core: TestCore) {
  return { http: core.http, keyring: core.keyring, account: core.account, log: () => {} };
}

describe("machine approval (R105)", () => {
  it("shows the pending machine's fingerprint on both cores and wraps every readable group key", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const admin = createTeamAdmin(owner);
    const groupA = await admin.createGroup("Group A");
    const groupB = await admin.createGroup("Group B");
    const member = await joinedCore(server, owner, "member", "m@example.com");
    await admin.setGrants(member.account.userId()!, [{ groupId: groupA.id, level: "member" }]);

    const pending = member.account.status();
    expect(pending.state).toBe("pending_approval");
    const listed = (await admin.listMachines()).find((machine) => machine.id === pending.machine!.id)!;
    expect(listed.approvedAt).toBeNull();
    expect(listed.fingerprint).toBe(pending.machine!.fingerprint);

    await admin.approveMachine(listed.id);
    const wraps = server.state.wraps.filter((wrap) => wrap.machineId === listed.id);
    expect(wraps.map((wrap) => wrap.groupId)).toEqual([groupA.id]);
    await member.account.refresh();
    expect(member.account.status().state).toBe("online");
    expect(member.keyring.currentKey(groupB.id)).toBeNull();
  });

  it("wraps every group to a second machine of the owner", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const admin = createTeamAdmin(owner);
    await admin.createGroup("Group A");
    const second = createTestCore(server);
    await second.account.connect(server.url);
    await second.account.signIn({ ...OWNER, machineName: "desktop" });
    expect(second.account.status().state).toBe("pending_approval");
    await approveMachine(maintenance(owner), second.account.machineId()!);
    await second.account.refresh();
    expect(second.keyring.heldGroupIds().sort()).toEqual(server.state.groups.map((group) => group.id).sort());
  });
});

describe("key maintenance", () => {
  it("wraps a newly granted group to the member's machine", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const admin = createTeamAdmin(owner);
    const groupA = await admin.createGroup("Group A");
    const member = await joinedCore(server, owner, "member", "m@example.com");
    await admin.approveMachine(member.account.machineId()!);
    await admin.setGrants(member.account.userId()!, [{ groupId: groupA.id, level: "viewer" }]);
    const result = await runKeyMaintenance(maintenance(owner));
    expect(result.wrapped).toBe(1);
    await member.account.refresh();
    expect(member.keyring.currentKey(groupA.id)).not.toBeNull();
  });

  it("does nothing on a member core", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const member = await joinedCore(server, owner, "member", "m@example.com");
    expect(await runKeyMaintenance(maintenance(member))).toEqual({ wrapped: 0, rotated: [] });
    expect(server.calls).not.toContain("GET /v1/keys/pending");
  });

  it("rotates a group to N+1 after a revoke, for the remaining machines and recovery (R107)", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const admin = createTeamAdmin(owner);
    const groupId = server.state.groups[0]!.id;
    const stay = await joinedCore(server, owner, "admin", "stay@example.com");
    const leave = await joinedCore(server, owner, "member", "leave@example.com");
    await admin.setGrants(leave.account.userId()!, [{ groupId, level: "member" }]);
    await admin.approveMachine(stay.account.machineId()!);
    await admin.approveMachine(leave.account.machineId()!);
    const oldKey = owner.keyring.currentKey(groupId)!.key;

    await admin.revokeMachine(leave.account.machineId()!);
    expect(server.state.wraps.some((wrap) => wrap.machineId === leave.account.machineId())).toBe(false);
    expect([...server.state.sessions.values()].some((session) => session.machineId === leave.account.machineId())).toBe(false);
    expect(server.state.groups[0]!.rotationDue).toBe(true);

    const result = await runKeyMaintenance(maintenance(owner));
    expect(result.rotated).toEqual([groupId]);
    const group = server.state.groups[0]!;
    expect(group).toMatchObject({ keyVersion: 2, rotationDue: false });
    const v2 = server.state.wraps.filter((wrap) => wrap.groupId === groupId && wrap.version === 2);
    expect(v2.map((wrap) => wrap.machineId).sort()).toEqual([owner.account.machineId(), stay.account.machineId(), null].sort());

    const newKey = owner.keyring.currentKey(groupId)!;
    expect(newKey.version).toBe(2);
    expect(newKey.key.equals(oldKey)).toBe(false);
    await stay.account.refresh();
    expect(stay.keyring.currentKey(groupId)!.key.equals(newKey.key)).toBe(true);
    expect(stay.keyring.keyFor(groupId, 1)!.equals(oldKey)).toBe(true);

    // The recovery wrap of N+1 opens with the recovery key, as recover does.
    const fresh = createTestCore(server);
    await fresh.account.connect(server.url);
    await fresh.account.signIn({ ...OWNER, machineName: "rebuilt" });
    await fresh.account.recover(owner.recoveryCode);
    expect(fresh.keyring.keyFor(groupId, 2)!.equals(newKey.key)).toBe(true);
  });

  it("rotates after a user is removed, and ends that user's sessions (R107)", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const admin = createTeamAdmin(owner);
    const groupId = server.state.groups[0]!.id;
    const gone = await joinedCore(server, owner, "admin", "gone@example.com");
    await admin.approveMachine(gone.account.machineId()!);
    await admin.removeMember(gone.account.userId()!);
    await expect(gone.account.refresh()).rejects.toMatchObject({ statusCode: 401 });
    expect(server.state.groups[0]!.rotationDue).toBe(true);
    await runKeyMaintenance(maintenance(owner));
    const v2 = server.state.wraps.filter((wrap) => wrap.groupId === groupId && wrap.version === 2);
    expect(v2.map((wrap) => wrap.machineId).sort()).toEqual([owner.account.machineId(), null].sort());
  });

  it("rotates and creates a group on an admin core while the owner core is offline (R107)", async () => {
    const server = createFakeTeamServer();
    const owner = await ownerCore(server);
    const ownerAdmin = createTeamAdmin(owner);
    const groupId = server.state.groups[0]!.id;
    const adminCore = await joinedCore(server, owner, "admin", "admin@example.com");
    const leave = await joinedCore(server, owner, "member", "leave@example.com");
    await ownerAdmin.setGrants(leave.account.userId()!, [{ groupId, level: "member" }]);
    await ownerAdmin.approveMachine(adminCore.account.machineId()!);
    await ownerAdmin.approveMachine(leave.account.machineId()!);
    await adminCore.account.refresh();
    await expect(adminCore.http.request("GET", "/v1/recovery")).rejects.toMatchObject({ statusCode: 403 });

    // The owner revokes, then only the admin core polls.
    await ownerAdmin.revokeMachine(leave.account.machineId()!);
    const result = await runKeyMaintenance(maintenance(adminCore));
    expect(result.rotated).toEqual([groupId]);
    const v2 = server.state.wraps.filter((wrap) => wrap.groupId === groupId && wrap.version === 2);
    expect(v2.map((wrap) => wrap.machineId).sort()).toEqual([owner.account.machineId(), adminCore.account.machineId(), null].sort());

    const created = await createTeamAdmin(adminCore).createGroup("Admin group");
    expect(server.state.wraps.some((wrap) => wrap.groupId === created.id && wrap.machineId === null)).toBe(true);

    const fresh = createTestCore(server);
    await fresh.account.connect(server.url);
    await fresh.account.signIn({ ...OWNER, machineName: "rebuilt" });
    await fresh.account.recover(owner.recoveryCode);
    expect(fresh.keyring.keyFor(groupId, 2)!.equals(adminCore.keyring.currentKey(groupId)!.key)).toBe(true);
    expect(fresh.keyring.currentKey(created.id)!.key.equals(adminCore.keyring.currentKey(created.id)!.key)).toBe(true);
  });
});
