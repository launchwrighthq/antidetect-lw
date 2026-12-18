// The trash over HTTP (organisation spec 2.7, D6, D8): the "Trash" and the
// "Ephemeral and permanent" checks of 3.3, and the profile_in_trash guards.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApiHarness, type ApiHarness } from "./support/coreHarness.ts";
import type { ProfileDetail, ProfileFacets, ProfileSummary, TrashedProfile } from "../src/index.ts";

interface Reply<T> {
  status: number;
  body: T;
}

interface ErrorBody {
  code?: string;
  message: string;
}

const DAY_MS = 86_400_000;

let dir: string;
let harness: ApiHarness;

async function call<T>(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown): Promise<Reply<T>> {
  const reply = await harness.app.inject({ method, url, payload: payload as Record<string, unknown> | undefined });
  return { status: reply.statusCode, body: (reply.body === "" ? undefined : reply.json()) as T };
}

async function createProfile(body: Record<string, unknown>): Promise<ProfileSummary> {
  const reply = await call<ProfileSummary>("POST", "/api/profiles", { deviceProfileId: "dev-desktop", ...body });
  expect(reply.status).toBe(200);
  return reply.body;
}

async function folderOf(id: string): Promise<string> {
  return (await harness.profiles.get(id))!.userDataDir;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-trash-"));
  harness = await startApiHarness(dir);
});

afterEach(async () => {
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

describe("trash", () => {
  it("a delete hides the profile and keeps its folder; restore brings it back unchanged", async () => {
    const profile = await createProfile({ name: "Shopper-US-01" });
    const folder = await folderOf(profile.id);
    const cookies = join(folder, "Cookies");
    await writeFile(cookies, "cookie-bytes");

    expect((await call<undefined>("DELETE", `/api/profiles/${profile.id}`)).status).toBe(204);
    expect((await call<ProfileSummary[]>("GET", "/api/profiles")).body).toEqual([]);
    expect(existsSync(folder)).toBe(true);
    const detail = await call<ProfileDetail>("GET", `/api/profiles/${profile.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.deletedAt).toEqual(expect.any(String));
    expect((await call<ProfileFacets>("GET", "/api/profiles/facets")).body).toMatchObject({ all: 0, trash: 1 });

    const trash = await call<TrashedProfile[]>("GET", "/api/trash");
    expect(trash.body.map((entry) => entry.id)).toEqual([profile.id]);
    const [entry] = trash.body;
    expect(Date.parse(entry!.purgeAt!) - Date.parse(entry!.deletedAt)).toBe(30 * DAY_MS);

    const restored = await call<ProfileSummary>("POST", `/api/profiles/${profile.id}/restore`);
    expect(restored.status).toBe(200);
    expect(restored.body.id).toBe(profile.id);
    expect((await call<ProfileSummary[]>("GET", "/api/profiles")).body.map((p) => p.id)).toEqual([profile.id]);
    expect(await readFile(cookies, "utf8")).toBe("cookie-bytes");
    expect((await call<ProfileDetail>("GET", `/api/profiles/${profile.id}`)).body.deletedAt).toBeNull();

    const again = await call<ErrorBody>("POST", `/api/profiles/${profile.id}/restore`);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("not_in_trash");
  });

  it("refuses every action on a trashed profile with profile_in_trash", async () => {
    const profile = await createProfile({ name: "Trashed", proxy: { type: "HTTP", host: "gw.example", port: 8080 } });
    await call<undefined>("DELETE", `/api/profiles/${profile.id}`);
    const id = profile.id;
    const attempts: Array<["POST" | "PATCH", string, unknown?]> = [
      ["POST", `/api/profiles/${id}/launch`],
      ["POST", `/api/profiles/${id}/launch`, { display: "hidden" }],
      ["POST", `/api/profiles/${id}/show`],
      ["POST", `/api/profiles/${id}/focus`],
      ["POST", `/api/profiles/${id}/clone`],
      ["PATCH", `/api/profiles/${id}`, { name: "renamed" }],
      ["POST", `/api/profiles/${id}/proxy/check`],
      ["POST", `/api/profiles/${id}/self-test`],
    ];
    for (const [method, url, payload] of attempts) {
      const reply = await call<ErrorBody>(method, url, payload);
      expect({ url, status: reply.status, code: reply.body.code }).toEqual({ url, status: 409, code: "profile_in_trash" });
    }
  });

  it("lists the newest deletion first, purgeAt null with retention 0, and empties the trash", async () => {
    const first = await createProfile({ name: "First" });
    const second = await createProfile({ name: "Second" });
    await call<undefined>("DELETE", `/api/profiles/${first.id}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await call<undefined>("DELETE", `/api/profiles/${second.id}`);
    expect((await call<{ trashRetentionDays: number }>("PATCH", "/api/settings", { trashRetentionDays: 0 })).status).toBe(200);

    const trash = await call<TrashedProfile[]>("GET", "/api/trash");
    expect(trash.body.map((entry) => [entry.id, entry.purgeAt])).toEqual([
      [second.id, null],
      [first.id, null],
    ]);

    const folders = [await folderOf(first.id), await folderOf(second.id)];
    const emptied = await call<{ purged: number; failed: unknown[] }>("DELETE", "/api/trash");
    expect(emptied.body).toEqual({ purged: 2, failed: [] });
    expect(folders.map((folder) => existsSync(folder))).toEqual([false, false]);
    expect((await call<TrashedProfile[]>("GET", "/api/trash")).body).toEqual([]);
  });
});

describe("ephemeral and permanent delete", () => {
  it("an ephemeral delete and a permanent delete remove the folder and the row at once", async () => {
    const ephemeral = await createProfile({ ephemeral: true });
    const live = await createProfile({ name: "Live" });
    const trashed = await createProfile({ name: "Trashed" });
    await call<undefined>("DELETE", `/api/profiles/${trashed.id}`);
    const folders = await Promise.all([ephemeral, live, trashed].map((profile) => folderOf(profile.id)));

    expect((await call<undefined>("DELETE", `/api/profiles/${ephemeral.id}`)).status).toBe(204);
    expect((await call<undefined>("DELETE", `/api/profiles/${live.id}?permanent=true`)).status).toBe(204);
    expect((await call<undefined>("DELETE", `/api/profiles/${trashed.id}?permanent=true`)).status).toBe(204);

    for (const [index, profile] of [ephemeral, live, trashed].entries()) {
      expect((await call<ErrorBody>("GET", `/api/profiles/${profile.id}`)).status).toBe(404);
      expect(existsSync(folders[index]!)).toBe(false);
    }
    expect((await call<TrashedProfile[]>("GET", "/api/trash")).body).toEqual([]);
  });

  it("refuses a permanent value that is not true or false", async () => {
    const profile = await createProfile({ name: "Kept" });
    const refused = await call<ErrorBody>("DELETE", `/api/profiles/${profile.id}?permanent=yes`);
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe("invalid_query");
  });
});
