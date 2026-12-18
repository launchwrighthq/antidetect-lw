// The batch paths that call profile-organisation (bulk-actions spec 2.4, 2.12,
// D16) over the real tag and start-page port that buildCore wires: the tags
// action and the tags and start_pages columns of a CSV row.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { planProfileAction } from "../src/batchActions.ts";
import type { BatchDeps } from "../src/batchPlan.ts";
import { planCreateFromCsv, previewCsv } from "../src/csvBatch.ts";
import { organisationPort } from "../src/organisationPort.ts";
import { runItems, startCreateHarness, type CreateHarness } from "./support/createHarness.ts";

describe("batches over profile-organisation", () => {
  let core: CreateHarness;
  let deps: BatchDeps;

  beforeEach(async () => {
    core = await startCreateHarness();
    deps = core.deps({ organisation: organisationPort(core.ctx.profiles, core.ctx.profileOptions) });
  });

  afterEach(async () => {
    await core.dispose();
  });

  async function tagNames(profileId: string): Promise<string[]> {
    return (await core.api.getProfile(profileId)).tags.map((tag) => tag.name).sort();
  }

  it("D16: the tags action adds and removes tags by name and creates a new name once", async () => {
    const old = await core.ctx.profiles.createTag({ name: "old" });
    const created = await runItems(await planCreateFromCsv(deps, { csv: "name\nOne\nTwo\n" }));
    const ids = created.map((outcome) => (outcome as { resultProfileId: string }).resultProfileId);
    await core.ctx.profiles.assignTag(old.id, ids, "add");

    const outcomes = await runItems(await planProfileAction(deps, "tags", ids, { add: ["Shop", "shop"], remove: ["old"] }));

    expect(outcomes.every((outcome) => !(outcome instanceof Error))).toBe(true);
    expect(await tagNames(ids[0]!)).toEqual(["Shop"]);
    expect(await tagNames(ids[1]!)).toEqual(["Shop"]);
    expect((await core.ctx.profiles.listTags()).map((tag) => tag.name).sort()).toEqual(["Shop", "old"]);
  });

  it("D16: a CSV row writes its tags and start pages through the organisation services", async () => {
    const csv = "name,tags,start_pages\nOrganised,shop|US,https://example.com|https://example.org\n";
    expect((await previewCsv(deps, { csv })).rows[0]!.errors).toEqual([]);

    const [outcome] = await runItems(await planCreateFromCsv(deps, { csv }));

    const id = (outcome as { resultProfileId: string }).resultProfileId;
    expect(await tagNames(id)).toEqual(["US", "shop"]);
    expect(core.ctx.profileOptions.get(id).startPages).toEqual(["https://example.com/", "https://example.org/"]);
  });
});
