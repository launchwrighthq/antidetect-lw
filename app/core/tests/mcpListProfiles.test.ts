// list_profiles filters of profile-organisation spec 2.11 (D12) on a running
// core with the fake engine. The resolver reads a second connection to the
// core's app database, and its queryProfiles calls GET /api/profiles, the filter
// buildCore wires.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createToolDispatcher, type ProfileInfo, type ToolDispatcher } from "@antidetect/mcp";
import { openDatabase, type Db } from "@antidetect/profiles";
import { profileNameReader, sessionResolver, type ProfileSummary } from "../src/index.ts";
import type { ResolverProfileQuery } from "../src/mcpTarget.ts";
import { AGENTS_ALLOWED, postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

interface Tag {
  id: string;
  name: string;
}

function text(result: CallToolResult): string {
  const first = result.content[0];
  return first?.type === "text" ? first.text : "";
}

function listed(result: CallToolResult): ProfileInfo[] {
  expect(result.isError, text(result)).toBeFalsy();
  const profiles = (result.structuredContent as { profiles: ProfileInfo[] }).profiles;
  return [...profiles].sort((a, b) => a.name.localeCompare(b.name));
}

describe("list_profiles filters", () => {
  let dir: string;
  let harness: CoreHarness;
  let db: Db;
  let tools: ToolDispatcher;

  async function profilesWhere(query: ResolverProfileQuery): Promise<ProfileSummary[]> {
    const params = new URLSearchParams();
    if (query.search !== undefined) params.append("search", query.search);
    for (const tag of query.tag ?? []) params.append("tag", tag);
    for (const status of query.status ?? []) params.append("status", status);
    const response = await fetch(`${harness.base}/api/profiles?${params.toString()}`);
    if (!response.ok) throw new Error(`GET /api/profiles?${params.toString()} failed: ${response.status}`);
    return (await response.json()) as ProfileSummary[];
  }

  async function profile(name: string, body: Record<string, unknown> = {}): Promise<ProfileSummary> {
    return postJson<ProfileSummary>(harness.base, "/api/profiles", { name, deviceProfileId: "dev-desktop", ...body });
  }

  async function launched(name: string, body: Record<string, unknown> = {}): Promise<ProfileSummary> {
    const created = await profile(name, body);
    await postJson(harness.base, `/api/profiles/${created.id}/launch`);
    return created;
  }

  async function trash(id: string): Promise<void> {
    const response = await fetch(`${harness.base}/api/profiles/${id}`, { method: "DELETE" });
    expect(response.status).toBe(204);
  }

  async function list(args: Record<string, unknown>): Promise<CallToolResult> {
    return tools.call("list_profiles", args);
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-mcp-list-"));
    harness = await startCoreHarness(dir);
    db = openDatabase(join(dir, "app.db"));
    tools = createToolDispatcher(
      sessionResolver({ sessions: harness.sessions, profileNames: profileNameReader(db), engine: "fake", queryProfiles: profilesWhere }),
    );
  });

  afterEach(async () => {
    db.close();
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("lists the launched profiles that match search, tag and status, each with its status and tags", async () => {
    const ads = await postJson<Tag>(harness.base, "/api/tags", { name: "ads" });
    const us = await postJson<Tag>(harness.base, "/api/tags", { name: "us" });
    const banned = await postJson<Tag>(harness.base, "/api/statuses", { name: "Banned", color: "#111111" });
    const alpha = await launched("Alpha", { tagIds: [ads.id], status: "warming", notes: "shopping cart" });
    const beta = await launched("Beta", { tagIds: [us.id, ads.id], status: banned.id });
    const gamma = await launched("Gamma", { status: "active" });
    await profile("Idle", { tagIds: [ads.id], status: "warming" });

    const alphaInfo = { id: alpha.id, name: "Alpha", focused: false, launched: true, engine: "fake", cdp: null, status: "Warming", tags: ["ads"] };
    const betaInfo = { id: beta.id, name: "Beta", focused: false, launched: true, engine: "fake", cdp: null, status: "Banned", tags: ["ads", "us"] };
    const gammaInfo = { id: gamma.id, name: "Gamma", focused: true, launched: true, engine: "fake", cdp: null, status: "Active", tags: [] };

    expect(listed(await list({ tag: "ads" }))).toEqual([alphaInfo, betaInfo]);
    expect(listed(await list({ tag: ads.id }))).toEqual([alphaInfo, betaInfo]);
    expect(listed(await list({ tag: [us.id, "ads"] }))).toEqual([alphaInfo, betaInfo]);
    expect(listed(await list({ status: "Warming" }))).toEqual([alphaInfo]);
    expect(listed(await list({ status: "active" }))).toEqual([gammaInfo]);
    expect(listed(await list({ status: banned.id }))).toEqual([betaInfo]);
    expect(listed(await list({ tag: "ads", status: "Banned" }))).toEqual([betaInfo]);
    expect(listed(await list({ search: "shopping" }))).toEqual([alphaInfo]);
    expect(listed(await list({}))).toEqual([alphaInfo, betaInfo, gammaInfo]);
  });

  it("answers an unknown tag or status name with invalid_argument", async () => {
    await postJson<Tag>(harness.base, "/api/tags", { name: "ads" });
    await launched("Alpha");
    const unknownTag = await list({ tag: ["ads", "ADS-typo"] });
    expect(unknownTag.isError).toBe(true);
    expect(text(unknownTag)).toBe('invalid_argument: no tag "ADS-typo"; pass a tag id or an exact tag name');
    const unknownStatus = await list({ status: "Ready" });
    expect(text(unknownStatus)).toBe('invalid_argument: no status "Ready"; pass a status id or an exact status name');
  });

  it("does not count a trashed profile with a shared name as a second match", async () => {
    const live = await launched("Twin", { options: AGENTS_ALLOWED });
    const trashed = await profile("Twin");
    await trash(trashed.id);

    const snapshot = await harness.tools.call("snapshot", { profile: "Twin" });
    expect(snapshot.isError, text(snapshot)).toBeFalsy();
    expect(harness.resolver.resolve("Twin").id).toBe(live.id);
    expect(await harness.resolver.list()).toEqual([
      { id: live.id, name: "Twin", focused: true, launched: true, engine: "fake", cdp: null, status: "New", tags: [] },
    ]);
  });
});
