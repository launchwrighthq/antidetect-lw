// PATCH /api/groups/:id (group-rename spec 2.2), one test per row of the table.
// Requests go through fastify inject over a real core context.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApiHarness, type ApiHarness } from "./support/coreHarness.ts";

let dir: string;
let harness: ApiHarness;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "group-rename-routes-"));
  harness = await startApiHarness(dir);
});

afterEach(async () => {
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

function rename(id: string, payload: unknown) {
  return harness.app.inject({ method: "PATCH", url: `/api/groups/${id}`, payload: payload as object });
}

describe("PATCH /api/groups/:id", () => {
  it("trims the name and keeps the id, the default mark and the profiles", async () => {
    const group = await harness.api.createGroup("Travel");
    await harness.api.setGroupDefault(group.id, true);
    const created = await harness.app.inject({
      method: "POST",
      url: "/api/profiles",
      payload: { name: "Kept", deviceProfileId: "dev-desktop", groupId: group.id },
    });
    const profileId = (created.json() as { id: string }).id;

    const response = await rename(group.id, { name: " Travel 2 " });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: group.id, name: "Travel 2", color: null, isDefault: true });
    const [kept] = await harness.api.listProfiles();
    expect(kept).toMatchObject({ id: profileId, groupId: group.id, groupName: "Travel 2" });
  });

  it("answers 200 for the same name in another case and stores that case", async () => {
    const group = await harness.api.createGroup("travel");
    const response = await rename(group.id, { name: "TRAVEL" });
    expect(response.statusCode).toBe(200);
    expect((await harness.api.listGroups())[0]?.name).toBe("TRAVEL");
  });

  it("answers 422 group_name_required for an empty, a blank and a missing name", async () => {
    const group = await harness.api.createGroup("Travel");
    for (const payload of [{ name: "" }, { name: "  " }, {}]) {
      const response = await rename(group.id, payload);
      expect(response.statusCode).toBe(422);
      expect(response.json()).toMatchObject({ code: "group_name_required" });
    }
  });

  it("answers 422 group_name_too_long for more than 64 characters after the trim", async () => {
    const group = await harness.api.createGroup("Travel");
    const response = await rename(group.id, { name: "x".repeat(65) });
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: "group_name_too_long" });
  });

  it("answers 409 group_name_taken with the field name for a name another group holds", async () => {
    await harness.api.createGroup("Shopping");
    const group = await harness.api.createGroup("Travel");
    const response = await rename(group.id, { name: " shopping " });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: "group_name_taken", name: "shopping" });
    expect((await harness.api.listGroups()).map((g) => g.name)).toEqual(["Shopping", "Travel"]);
  });

  it("answers 404 for an unknown id", async () => {
    const response = await rename("missing", { name: "Any" });
    expect(response.statusCode).toBe(404);
  });
});
