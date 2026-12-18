// R301: each team action done through core A reaches GET /v1/events exactly
// once, with the acting user, via, machine and time (spec 2.11).
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActivityAction, CreateTokenResponse, ListEventsResponse, TeamEventOut } from "@antidetect/contracts";
import { waitFor } from "./support/http.ts";
import { createProfile, launchOk, shareProfile, stopOk, waitSynced, waitTeam } from "./support/profiles.ts";
import type { ServerClient } from "./support/serverClient.ts";
import { openJoinedTeam, type TeamHarness } from "./support/teamHarness.ts";

interface Expected {
  action: ActivityAction;
  profileId: string | null;
}

async function eventsOfMachine(client: ServerClient, machineId: string): Promise<TeamEventOut[]> {
  const events: TeamEventOut[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ machine: machineId });
    if (cursor) query.set("cursor", cursor);
    const page: ListEventsResponse = await client.api.get<ListEventsResponse>(`/v1/events?${query.toString()}`);
    events.push(...page.events);
    cursor = page.cursor;
  } while (cursor);
  return events;
}

describe("R301 activity events from core A", () => {
  let harness: TeamHarness;
  let owner: ServerClient;

  beforeAll(async () => {
    harness = await openJoinedTeam();
  }, 400_000);

  afterAll(async () => {
    await harness?.close();
  }, 120_000);

  it("records each action once with user, via, machine and time", async () => {
    const { a } = harness;
    const startedAt = Date.now();
    const machineA = (await harness.status(a.core)).machine;
    if (!machineA) throw new Error("core A shows no machine");
    // The approval of the harness machine is a team action done through core A.
    owner = await harness.ownerClient();
    const groupId = await harness.defaultGroupId();

    const id = await createProfile(a.core, { name: `R301-${randomBytes(4).toString("hex")}` });
    await shareProfile(a.core, id, groupId);
    await launchOk(a.core, id);
    await waitTeam(a.core, id, "lock mine", (team) => team.lock.state === "mine");
    await stopOk(a.core, id);
    await waitSynced(a.core, id);
    const secretNote = `note-${randomBytes(6).toString("hex")}`;
    await a.core.api.patch(`/api/profiles/${id}`, { notes: secretNote });
    await harness.invite("viewer");
    const token = await a.core.api.post<CreateTokenResponse>("/api/team/tokens", {
      name: "ci-e2e",
      roleCap: "member",
      groupIds: [groupId],
      expiresInDays: 1,
    });
    await a.core.api.del(`/api/team/tokens/${token.record.id}`);
    await a.core.api.del(`/api/profiles/${id}`);

    const expected: Expected[] = [
      { action: "machine.approved", profileId: null },
      { action: "profile.shared", profileId: id },
      { action: "profile.launched", profileId: id },
      { action: "profile.stopped", profileId: id },
      { action: "profile.edited", profileId: id },
      { action: "member.invited", profileId: null },
      { action: "token.created", profileId: null },
      { action: "token.revoked", profileId: null },
      { action: "profile.deleted", profileId: id },
    ];
    // Core B's approval and the sign-ins happened before startedAt.
    const matches = (event: TeamEventOut, want: Expected): boolean =>
      event.action === want.action &&
      (want.profileId === null || event.profileId === want.profileId) &&
      Date.parse(event.at) >= startedAt;

    const events = await waitFor("every action reaches GET /v1/events", 60_000, async () => {
      const all = await eventsOfMachine(owner, machineA.id);
      return expected.every((want) => all.some((event) => matches(event, want))) ? all : undefined;
    });

    for (const want of expected) {
      const found = events.filter((event) => matches(event, want));
      expect(found, want.action).toHaveLength(1);
      const event = found[0]!;
      expect(event.actorUserId, want.action).toBe(owner.userId);
      expect(event.via, want.action).toBe("local-api");
      expect(event.machineId, want.action).toBe(machineA.id);
      const at = Date.parse(event.at);
      expect(at, want.action).toBeLessThanOrEqual(Date.now() + 5_000);
      expect(Number.isNaN(Date.parse(event.receivedAt)), want.action).toBe(false);
    }
    const edited = events.find((event) => event.action === "profile.edited")!;
    expect(JSON.stringify(edited.detail)).not.toContain(secretNote);
    expect(JSON.stringify(events)).not.toContain(token.token);
  }, 300_000);

  it("writes one auth.signed_in for the setup sign-in and one of each for a join", async () => {
    const reader = await harness.ownerClient();
    const count = (events: TeamEventOut[], action: ActivityAction) => events.filter((event) => event.action === action);
    for (const [core, joined] of [
      [harness.a.core, false],
      [harness.b.core, true],
    ] as const) {
      const machine = (await harness.status(core)).machine;
      if (!machine) throw new Error("a harness core shows no machine");
      // machine.enrolled leaves the core outbox in the batch that held its own sign-in events.
      const events = await waitFor("the enrollment reaches GET /v1/events", 60_000, async () => {
        const all = await eventsOfMachine(reader, machine.id);
        return all.some((event) => event.action === "machine.enrolled") ? all : undefined;
      });
      expect(count(events, "machine.enrolled"), machine.name).toHaveLength(1);
      expect(count(events, "auth.signed_in"), machine.name).toEqual([expect.objectContaining({ via: "server", machineId: machine.id })]);
      expect(count(events, "member.joined"), machine.name).toHaveLength(joined ? 1 : 0);
    }
  }, 120_000);
});
