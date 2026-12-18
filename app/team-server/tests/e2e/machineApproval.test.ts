// R105: a new machine waits in pending_approval until an approved core
// approves it, both cores show one key fingerprint, and the approver's core
// then wraps the group key, so the new machine reads the group.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sleep, waitFor } from "./support/http.ts";
import { createProfile, launch, profileRow, shareProfile } from "./support/profiles.ts";
import { openTeamHarness, POLL_WAIT_MS, type TeamHarness } from "./support/teamHarness.ts";

const FINGERPRINT = /^[0-9A-F]{4}( [0-9A-F]{4}){5}$/;

describe("R105 machine approval across two cores", () => {
  let harness: TeamHarness;

  beforeAll(async () => {
    harness = await openTeamHarness();
    await harness.setupOwner();
  }, 300_000);

  afterAll(async () => {
    await harness?.close();
  }, 120_000);

  it("keeps core B pending until core A approves it, then B decrypts the group", async () => {
    const { a, b } = harness;
    const groupId = await harness.defaultGroupId();
    const name = `R105-${randomBytes(4).toString("hex")}`;
    const profileId = await createProfile(a.core, { name });
    await shareProfile(a.core, profileId, groupId);

    await harness.joinB("admin");
    const pending = await harness.waitState(b.core, "pending_approval");
    expect(pending.machine?.approved).toBe(false);
    expect(pending.machine?.fingerprint).toMatch(FINGERPRINT);

    // Longer than one poll: nothing but an approval moves the state.
    await sleep(12_000);
    expect((await harness.status(b.core)).state).toBe("pending_approval");
    const refused = await launch(b.core, profileId);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.status).toBeLessThan(500);

    const approval = await harness.approve(a.core, b.machineName);
    expect(approval.approverFingerprint).toMatch(FINGERPRINT);
    expect(approval.approverFingerprint).toBe(approval.newMachineFingerprint);
    expect(approval.newMachineFingerprint).toBe(pending.machine?.fingerprint);

    const online = await harness.waitState(b.core, "online");
    expect(online.machine?.approved).toBe(true);

    const wraps = await harness.db.query(
      "SELECT w.version FROM key_wraps w JOIN machines m ON m.id = w.machine_id WHERE m.name = $1 AND w.group_id = $2",
      [b.machineName, groupId],
    );
    expect(wraps.rows.length).toBeGreaterThanOrEqual(1);

    const row = await waitFor("core B shows the shared profile with its decrypted name", POLL_WAIT_MS, async () => {
      const found = await profileRow(b.core, profileId);
      return found?.name === name ? found : undefined;
    });
    expect(row.team?.groupId).toBe(groupId);
    expect(row.team?.groupName).toEqual(expect.any(String));
    expect(row.team?.sync.state).toBe("not_on_machine");
  }, 300_000);
});
