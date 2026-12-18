// R107 with the owner offline: core A (owner) loses the server, core B (admin)
// revokes the owner's third machine, rotates the group key on its next poll and
// creates a group. Both keys are wrapped to recovery without the owner core.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TeamGroup, TeamMachine } from "@antidetect/contracts";
import { waitFor } from "./support/http.ts";
import { openJoinedTeam, POLL_WAIT_MS, type TeamHarness } from "./support/teamHarness.ts";

interface WrapRow {
  name: string | null;
  recovery: boolean;
}

describe("R107 key rotation on an admin core while the owner core is offline", () => {
  let harness: TeamHarness;

  beforeAll(async () => {
    harness = await openJoinedTeam();
  }, 400_000);

  afterAll(async () => {
    await harness?.close();
  }, 120_000);

  async function wrapsOf(groupId: string, version: number): Promise<WrapRow[]> {
    const rows = await harness.db.query<WrapRow>(
      `SELECT m.name, w.recovery FROM key_wraps w LEFT JOIN machines m ON m.id = w.machine_id
       WHERE w.group_id = $1 AND w.version = $2 ORDER BY m.name`,
      [groupId, version],
    );
    return rows.rows;
  }

  it("rotates the default group and creates a group from core B alone", async () => {
    const { a, b } = harness;
    const groupId = await harness.defaultGroupId();
    await harness.ownerClient();
    a.gate.cut();
    await harness.waitState(a.core, "offline");

    const machines = await b.core.api.get<TeamMachine[]>("/api/team/machines");
    const third = machines.find((machine) => machine.name === "harness-owner" && machine.revokedAt === null);
    if (!third) throw new Error(`core B lists no harness-owner machine: ${JSON.stringify(machines)}`);
    await b.core.api.post(`/api/team/machines/${third.id}/revoke`);

    await waitFor("core B rotates the default group to version 2", POLL_WAIT_MS, async () => {
      const rows = await harness.db.query<{ version: number; rotation_due: boolean }>(
        "SELECT version, rotation_due FROM group_keys WHERE group_id = $1 ORDER BY version DESC LIMIT 1",
        [groupId],
      );
      const head = rows.rows[0];
      return head?.version === 2 && !head.rotation_due ? true : undefined;
    });
    expect(await wrapsOf(groupId, 2)).toEqual([
      { name: a.machineName, recovery: false },
      { name: b.machineName, recovery: false },
      { name: null, recovery: true },
    ]);

    const created = await b.core.api.post<TeamGroup>("/api/team/groups", { name: `R107-${randomBytes(4).toString("hex")}` });
    expect((await wrapsOf(created.id, 1)).filter((row) => row.recovery)).toHaveLength(1);
    a.gate.restore();
  }, 300_000);
});
