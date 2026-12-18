// The default-group routes (default-group spec D5). GET /api/groups carries
// isDefault, and PUT /api/groups/:id/default sets it, clears it, and 404s an
// unknown id. Requests go through fastify inject over a real core context.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApiHarness, type ApiHarness } from "./support/coreHarness.ts";

let dir: string;
let harness: ApiHarness;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "default-group-routes-"));
  harness = await startApiHarness(dir);
});

afterEach(async () => {
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

function setDefault(id: string, isDefault: boolean) {
  return harness.app.inject({ method: "PUT", url: `/api/groups/${id}/default`, payload: { isDefault } });
}

describe("default-group routes", () => {
  it("lists groups with isDefault, and reflects a mark", async () => {
    const main = await harness.api.createGroup("Main");
    expect(main.isDefault).toBe(false);

    const marked = await setDefault(main.id, true);
    expect(marked.statusCode).toBe(200);
    expect(marked.json()).toMatchObject({ id: main.id, isDefault: true });

    const listed = await harness.app.inject({ method: "GET", url: "/api/groups" });
    expect(listed.json()).toEqual([{ id: main.id, name: "Main", color: null, isDefault: true }]);
  });

  it("clears the default, holding one at most", async () => {
    const a = await harness.api.createGroup("A");
    const b = await harness.api.createGroup("B");
    await setDefault(a.id, true);
    await setDefault(b.id, true);
    await setDefault(b.id, false);

    const groups = (await harness.app.inject({ method: "GET", url: "/api/groups" })).json() as Array<{
      id: string;
      isDefault: boolean;
    }>;
    expect(groups.filter((g) => g.isDefault)).toEqual([]);
  });

  // Organisation spec A2: the profiles of a deleted group stay, with no group.
  it("deletes a group and leaves its profile with no group", async () => {
    const group = await harness.api.createGroup("Shop");
    const created = await harness.app.inject({
      method: "POST",
      url: "/api/profiles",
      payload: { name: "Kept", deviceProfileId: "dev-desktop", groupId: group.id },
    });
    const profile = created.json() as { id: string; groupId: string | null };
    expect(profile.groupId).toBe(group.id);

    const deleted = await harness.app.inject({ method: "DELETE", url: `/api/groups/${group.id}` });
    expect(deleted.statusCode).toBe(204);

    const listed = await harness.app.inject({ method: "GET", url: "/api/groups" });
    expect(listed.json()).toEqual([]);
    const kept = await harness.api.getProfile(profile.id);
    expect(kept.groupId).toBeNull();

    const again = await harness.app.inject({ method: "DELETE", url: `/api/groups/${group.id}` });
    expect(again.statusCode).toBe(404);
  });

  it("404s an unknown id", async () => {
    const response = await setDefault("missing", true);
    expect(response.statusCode).toBe(404);
  });
});
