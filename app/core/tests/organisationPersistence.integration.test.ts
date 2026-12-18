// Organisation state survives a core restart (organisation spec D1): tags, a
// custom status, a trashed profile and start pages are written, the core stops,
// and a new core on the same data folder reads each back.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";
import type { ProfileDetail, ProfileSummary, TrashedProfile } from "../src/index.ts";

let dir: string;
let harness: CoreHarness | undefined;

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${harness!.base}${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${path} failed: ${response.status} ${await response.text()}`);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-org-restart-"));
});

afterEach(async () => {
  await harness?.service.stop();
  harness = undefined;
  await rm(dir, { recursive: true, force: true });
});

describe("organisation persistence", () => {
  it("reads tags, statuses, the trash and start pages back after a restart", async () => {
    harness = await startCoreHarness(dir);
    const keychain = harness.keychain;
    const tag = await send<{ id: string }>("POST", "/api/tags", { name: "ads", color: "#123456" });
    const status = await send<{ id: string }>("POST", "/api/statuses", { name: "Banned", color: "#000000" });
    const kept = await send<ProfileSummary>("POST", "/api/profiles", {
      name: "Kept",
      deviceProfileId: "dev-desktop",
      tagIds: [tag.id],
      status: status.id,
      options: { startPages: ["https://example.com/start"] },
    });
    const trashed = await send<ProfileSummary>("POST", "/api/profiles", { name: "Trashed", deviceProfileId: "dev-desktop" });
    await send("DELETE", `/api/profiles/${trashed.id}`);
    await harness.service.stop();

    harness = await startCoreHarness(dir, undefined, { keychain });
    expect(await send<Array<{ id: string; name: string; color: string; count: number }>>("GET", "/api/tags")).toEqual([
      { id: tag.id, name: "ads", color: "#123456", count: 1 },
    ]);
    const statuses = await send<Array<{ id: string; name: string }>>("GET", "/api/statuses");
    expect(statuses.map((entry) => entry.name)).toEqual(["New", "Warming", "Active", "Flagged", "Retired", "Banned"]);

    const detail = await send<ProfileDetail>("GET", `/api/profiles/${kept.id}`);
    expect(detail.status).toBe(status.id);
    expect(detail.tags).toEqual([{ id: tag.id, name: "ads", color: "#123456" }]);
    expect(detail.options.startPages).toEqual(["https://example.com/start"]);

    expect((await send<ProfileSummary[]>("GET", "/api/profiles")).map((profile) => profile.id)).toEqual([kept.id]);
    const trash = await send<TrashedProfile[]>("GET", "/api/trash");
    expect(trash.map((entry) => entry.id)).toEqual([trashed.id]);
    expect(trash[0]!.deletedAt).toEqual(expect.any(String));
  });
});
