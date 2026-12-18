// The tags and the status label of a team profile reach the other core by
// name and color after the next poll (team-sharing spec 2.6; organisation
// spec 2.3, 2.4: tag and status ids are local to an install).
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ProfileTag } from "@antidetect/profiles";
import { waitFor } from "./support/http.ts";
import { createProfile, profileRow, shareProfile, waitTeam, type ProfileRow } from "./support/profiles.ts";
import { openJoinedTeam, POLL_WAIT_MS, type TeamHarness } from "./support/teamHarness.ts";

interface Labelled {
  status: string;
  tags: ProfileTag[];
}

describe("tags and the status label across two cores", () => {
  let harness: TeamHarness;
  let groupId: string;

  beforeAll(async () => {
    harness = await openJoinedTeam();
    groupId = await harness.defaultGroupId();
  }, 400_000);

  afterAll(async () => {
    await harness?.close();
  }, 120_000);

  it("shows a tag and a status added on core A on core B after the next sync", async () => {
    const { a, b } = harness;
    const id = await createProfile(a.core, { name: `Tagged-${randomBytes(4).toString("hex")}` });
    await shareProfile(a.core, id, groupId);
    await waitTeam(b.core, id, "listed on core B", () => true);

    const tag = await a.core.api.post<ProfileTag>("/api/tags", { name: "Shop", color: "#12ab34" });
    const status = await a.core.api.post<{ id: string }>("/api/statuses", { name: "Paused", color: "#ab1234" });
    const edited = await a.core.api.call("PATCH", `/api/profiles/${id}`, { tagIds: [tag.id], status: status.id });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);

    const copy = await waitFor(`core B shows tag Shop on ${id}`, POLL_WAIT_MS, async () => {
      const row = (await profileRow(b.core, id)) as (ProfileRow & Labelled) | undefined;
      return row && row.tags.length > 0 ? row : undefined;
    });
    expect(copy.tags).toEqual([{ id: expect.any(String), name: "Shop", color: "#12ab34" }]);
    const statuses = await b.core.api.get<Array<{ id: string; name: string; color: string }>>("/api/statuses");
    expect(statuses.find((item) => item.id === copy.status)).toMatchObject({ name: "Paused", color: "#ab1234" });
  }, 300_000);
});
