// Tags, status labels, search, filters, facets and notes over HTTP
// (organisation spec 2.3 to 2.5, 2.10), through app.inject on real stores. The
// "Tags", "Custom status", "Search" and "Filters" checks of 3.3 run here.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApiHarness, type ApiHarness } from "./support/coreHarness.ts";
import type { ProfileDetail, ProfileFacets, ProfileSummary } from "../src/index.ts";

interface Reply<T> {
  status: number;
  body: T;
}

interface ErrorBody {
  code?: string;
  message: string;
  count?: number;
  parameter?: string;
}

interface TagDto {
  id: string;
  name: string;
  color: string;
  count: number;
}

interface StatusDto extends TagDto {
  position: number;
}

let dir: string;
let harness: ApiHarness;

async function call<T>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown): Promise<Reply<T>> {
  const reply = await harness.app.inject({ method, url, payload: payload as Record<string, unknown> | undefined });
  return { status: reply.statusCode, body: (reply.body === "" ? undefined : reply.json()) as T };
}

async function createProfile(body: Record<string, unknown>): Promise<ProfileSummary> {
  const reply = await call<ProfileSummary>("POST", "/api/profiles", { deviceProfileId: "dev-desktop", ...body });
  expect(reply.status).toBe(200);
  return reply.body;
}

async function createTag(name: string, color?: string): Promise<TagDto> {
  const reply = await call<TagDto>("POST", "/api/tags", { name, color });
  expect(reply.status).toBe(201);
  return reply.body;
}

async function listIds(query: string): Promise<string[]> {
  const reply = await call<ProfileSummary[]>("GET", `/api/profiles${query}`);
  expect(reply.status).toBe(200);
  return reply.body.map((profile) => profile.id);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-org-"));
  harness = await startApiHarness(dir);
});

afterEach(async () => {
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

describe("tags", () => {
  it("refuses a name taken without regard to case, and a rename shows on every tagged profile", async () => {
    const ads = await createTag("ads", "#FF0000");
    const clash = await call<ErrorBody>("POST", "/api/tags", { name: "ADS" });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe("tag_exists");

    const first = await createProfile({ name: "First", tagIds: [ads.id] });
    const second = await createProfile({ name: "Second" });
    const tagged = await call<ProfileSummary>("PATCH", `/api/profiles/${second.id}`, { tagIds: [ads.id] });
    expect(tagged.body.tags).toEqual([{ id: ads.id, name: "ads", color: "#FF0000" }]);

    const renamed = await call<TagDto>("PATCH", `/api/tags/${ads.id}`, { name: "paid-ads", color: "#00FF00" });
    expect(renamed.status).toBe(200);
    const listed = await call<ProfileSummary[]>("GET", "/api/profiles?sort=name");
    expect(listed.body.map((profile) => profile.tags)).toEqual([
      [{ id: ads.id, name: "paid-ads", color: "#00FF00" }],
      [{ id: ads.id, name: "paid-ads", color: "#00FF00" }],
    ]);
    const tags = await call<TagDto[]>("GET", "/api/tags");
    expect(tags.body).toEqual([{ id: ads.id, name: "paid-ads", color: "#00FF00", count: 2 }]);
    const detail = await call<ProfileDetail>("GET", `/api/profiles/${first.id}`);
    expect(detail.body.tags).toEqual([{ id: ads.id, name: "paid-ads", color: "#00FF00" }]);
  });

  it("a delete removes the tag from every profile and changes nothing else", async () => {
    const ads = await createTag("ads");
    const shop = await createTag("shop");
    const profile = await createProfile({ name: "Tagged", notes: "keep me", tagIds: [ads.id, shop.id] });
    const before = await call<ProfileDetail>("GET", `/api/profiles/${profile.id}`);

    const removed = await call<undefined>("DELETE", `/api/tags/${ads.id}`);
    expect(removed.status).toBe(204);
    const after = await call<ProfileDetail>("GET", `/api/profiles/${profile.id}`);
    expect(after.body.tags.map((tag) => tag.name)).toEqual(["shop"]);
    expect({ ...after.body, tags: [] }).toEqual({ ...before.body, tags: [] });
    expect((await call<ErrorBody>("PATCH", `/api/tags/${ads.id}`, { name: "x" })).status).toBe(404);
  });

  it("refuses an unknown tag id and more than 100 tags", async () => {
    const profile = await createProfile({ name: "Limits" });
    const unknown = await call<ErrorBody>("PATCH", `/api/profiles/${profile.id}`, { tagIds: ["no-such-tag"] });
    expect(unknown.status).toBe(422);
    expect(unknown.body.code).toBe("unknown_tag");

    const ids: string[] = [];
    for (let index = 0; index < 101; index += 1) ids.push((await createTag(`tag-${index}`)).id);
    const tooMany = await call<ErrorBody>("PATCH", `/api/profiles/${profile.id}`, { tagIds: ids });
    expect(tooMany.status).toBe(422);
    expect(tooMany.body.code).toBe("too_many_tags");
    const hundred = await call<ProfileSummary>("PATCH", `/api/profiles/${profile.id}`, { tagIds: ids.slice(0, 100) });
    expect(hundred.body.tags).toHaveLength(100);
  });

  it("leaves no proxy row behind when a create is refused for its tags", async () => {
    const refused = await call<ErrorBody>("POST", "/api/profiles", {
      deviceProfileId: "dev-desktop",
      name: "Orphan",
      proxy: { type: "HTTP", host: "gw.example", port: 8080 },
      tagIds: ["no-such-tag"],
    });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe("unknown_tag");
    expect(harness.appDb.prepare("SELECT COUNT(*) AS n FROM proxies").get()).toEqual({ n: 0 });
  });
});

describe("status labels", () => {
  it("lists the five seeds and saves, renames, reorders and replaces a custom status", async () => {
    const seeds = await call<StatusDto[]>("GET", "/api/statuses");
    expect(seeds.body.map((status) => status.id)).toEqual(["new", "warming", "active", "flagged", "retired"]);

    const banned = await call<StatusDto>("POST", "/api/statuses", { name: "Banned", color: "#000000" });
    expect(banned.status).toBe(201);
    expect(banned.body.position).toBe(5);
    expect((await call<ErrorBody>("POST", "/api/statuses", { name: "banned", color: "#111111" })).body.code).toBe(
      "status_exists",
    );

    const profile = await createProfile({ name: "Flagged one" });
    expect(profile.status).toBe("new");
    const saved = await call<ProfileSummary>("PATCH", `/api/profiles/${profile.id}`, { status: banned.body.id });
    expect(saved.body.status).toBe(banned.body.id);
    const unknown = await call<ErrorBody>("PATCH", `/api/profiles/${profile.id}`, { status: "nope" });
    expect(unknown.status).toBe(422);
    expect(unknown.body.code).toBe("unknown_status");

    const renamed = await call<StatusDto>("PATCH", `/api/statuses/${banned.body.id}`, { name: "Blocked", color: "#222222" });
    expect(renamed.body).toMatchObject({ name: "Blocked", color: "#222222" });

    const ids = [banned.body.id, ...seeds.body.map((status) => status.id)];
    expect((await call<ErrorBody>("PUT", "/api/statuses/order", { ids: ids.slice(1) })).body.code).toBe("order_mismatch");
    const reordered = await call<StatusDto[]>("PUT", "/api/statuses/order", { ids });
    expect(reordered.body.map((status) => status.id)).toEqual(ids);

    const inUse = await call<ErrorBody>("DELETE", `/api/statuses/${banned.body.id}`);
    expect(inUse.status).toBe(409);
    expect(inUse.body).toMatchObject({ code: "status_in_use", count: 1 });
    const replaced = await call<undefined>("DELETE", `/api/statuses/${banned.body.id}?replaceWith=active`);
    expect(replaced.status).toBe(204);
    expect((await call<ProfileDetail>("GET", `/api/profiles/${profile.id}`)).body.status).toBe("active");
  });

  it("keeps the last status", async () => {
    const seeds = await call<StatusDto[]>("GET", "/api/statuses");
    const last = seeds.body.at(-1)!.id;
    for (const status of seeds.body.slice(0, -1)) {
      expect((await call<undefined>("DELETE", `/api/statuses/${status.id}?replaceWith=${last}`)).status).toBe(204);
    }
    const refused = await call<ErrorBody>("DELETE", `/api/statuses/${last}`);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("last_status");
  });
});

describe("search and filters", () => {
  it("finds one profile per field by a word only that field holds, and two words with AND", async () => {
    const quokka = await createTag("quokka");
    const group = await call<{ id: string }>("POST", "/api/groups", { name: "Walrus-group" });
    const byNotes = await createProfile({ name: "One", notes: "zebra crossing" });
    const byTag = await createProfile({ name: "Two", tagIds: [quokka.id] });
    const byProxy = await createProfile({ name: "Three", proxy: { type: "HTTP", host: "gw.okapi.example", port: 8080 } });
    const byDevice = await createProfile({ name: "Four", deviceProfileId: "dev-mobile" });
    const pair = await createProfile({ name: "Five", notes: "narwhal", groupId: group.body.id });

    expect(await listIds("?search=ZEBRA")).toEqual([byNotes.id]);
    expect(await listIds("?search=quokka")).toEqual([byTag.id]);
    expect(await listIds("?search=okapi")).toEqual([byProxy.id]);
    expect(await listIds("?search=android")).toEqual([byDevice.id]);
    expect(await listIds("?search=narwhal%20walrus")).toEqual([pair.id]);
    expect(await listIds("?search=narwhal%20zebra")).toEqual([]);
  });

  it("filters by every parameter, unites repeated values and intersects parameters", async () => {
    const ads = await createTag("ads");
    const shop = await createTag("shop");
    const group = await call<{ id: string }>("POST", "/api/groups", { name: "Clients" });
    const a = await createProfile({ name: "A", tagIds: [ads.id], groupId: group.body.id });
    const b = await createProfile({ name: "B", tagIds: [shop.id], status: "active" });
    const c = await createProfile({ name: "C", tagIds: [ads.id, shop.id], status: "active" });
    const d = await createProfile({ name: "D", deviceProfileId: "dev-mobile", proxy: { type: "HTTP", host: "gw.example", port: 1 } });
    const proxyId = (await harness.profiles.get(d.id))!.proxyId!;
    harness.context.proxyStore.recordCheck(proxyId, "203.0.113.9", "DE", 30, new Date().toISOString(), null);
    harness.sessions.running.set(b.id, "hidden");
    harness.sessions.running.set(c.id, "visible");

    expect(await listIds(`?sort=name&group=${group.body.id}`)).toEqual([a.id]);
    expect(await listIds("?sort=name&group=none")).toEqual([b.id, c.id, d.id]);
    expect(await listIds(`?sort=name&tag=${ads.id}&tag=${shop.id}`)).toEqual([a.id, b.id, c.id]);
    expect(await listIds(`?sort=name&tag=${ads.id}&status=active`)).toEqual([c.id]);
    expect(await listIds("?sort=name&status=new&status=active")).toEqual([a.id, b.id, c.id, d.id]);
    expect(await listIds("?sort=name&running=true")).toEqual([b.id, c.id]);
    expect(await listIds("?sort=name&display=hidden")).toEqual([b.id]);
    expect(await listIds("?sort=name&formFactor=mobile")).toEqual([d.id]);
    expect(await listIds("?sort=name&country=de")).toEqual([d.id]);
    expect(await listIds("?sort=name&country=none")).toEqual([a.id, b.id, c.id]);
    expect(await listIds("?sort=status")).toEqual([a.id, d.id, b.id, c.id]);

    const refused = await call<ErrorBody>("GET", "/api/profiles?formFactor=hidden");
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: "invalid_query", parameter: "formFactor" });

    const facets = await call<ProfileFacets>("GET", "/api/profiles/facets");
    expect(facets.body).toEqual({
      all: 4,
      running: 2,
      hidden: 1,
      trash: 0,
      groups: [{ id: group.body.id, count: 1 }],
      tags: [
        { id: ads.id, count: 2 },
        { id: shop.id, count: 2 },
      ].sort((left, right) => left.id.localeCompare(right.id)),
      statuses: [
        { id: "active", count: 2 },
        { id: "new", count: 2 },
      ],
      countries: [{ code: "DE", count: 1 }],
      formFactors: { desktop: 3, mobile: 1 },
    });
  });
});

describe("notes", () => {
  it("refuses a note over 10,000 characters and shows the first line as notesPreview", async () => {
    const tooLong = "x".repeat(10_001);
    const refused = await call<ErrorBody>("POST", "/api/profiles", { name: "Long", deviceProfileId: "dev-desktop", notes: tooLong });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe("notes_too_long");

    const firstLine = `${"a".repeat(130)}`;
    const profile = await createProfile({ name: "Noted", notes: `${firstLine}\nsecret second line` });
    expect(profile.notesPreview).toBe("a".repeat(120));
    expect(profile).not.toHaveProperty("notes");
    const patched = await call<ErrorBody>("PATCH", `/api/profiles/${profile.id}`, { notes: tooLong });
    expect(patched.status).toBe(422);
    expect(patched.body.code).toBe("notes_too_long");
    const atLimit = await call<ProfileSummary>("PATCH", `/api/profiles/${profile.id}`, { notes: "y".repeat(10_000) });
    expect(atLimit.status).toBe(200);
    const detail = await call<ProfileDetail>("GET", `/api/profiles/${profile.id}`);
    expect(detail.body.notes).toHaveLength(10_000);
    expect((await createProfile({ name: "Empty" })).notesPreview).toBeNull();
  });
});
