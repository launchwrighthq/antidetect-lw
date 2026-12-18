// "Proxy on a clone" (bulk-actions spec 2.7 rules 3 and 4, D11): a clone and its
// source share one proxy row. A bulk assignment or a single PATCH of one of them
// gives it a new row, and the other keeps its proxy and its password.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInMemoryKeychain } from "@antidetect/proxy";
import { planAssignProxy } from "../src/proxyAssign.ts";
import { startAssignHarness, type AssignHarness } from "./support/assignHarness.ts";

const SOURCE_PROXY = { type: "HTTP" as const, host: "source.example", port: 8080, username: "src-user", password: "src-SECRET-1" };
const SOURCE_CONFIG = { type: "HTTP", host: "source.example", port: 8080, username: "src-user", password: "src-SECRET-1" };

let dir: string;
let harness: AssignHarness;
let sourceId: string;
let cloneId: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-proxy-shared-"));
  harness = startAssignHarness(dir, createInMemoryKeychain());
  sourceId = (await harness.api.createProfile({ name: "Source", deviceProfileId: "dev-desktop", proxy: SOURCE_PROXY })).id;
  cloneId = (await harness.api.cloneProfile(sourceId)).id;
});

afterEach(async () => {
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

async function proxyIdOf(id: string): Promise<string | undefined> {
  return (await harness.ctx.profiles.get(id))?.proxyId;
}

async function configOf(id: string): Promise<unknown> {
  const proxyId = await proxyIdOf(id);
  return proxyId ? harness.ctx.proxyStore.toProxyConfig(proxyId) : null;
}

describe("Proxy on a clone", () => {
  it("starts with the clone and its source on one row", async () => {
    expect(await proxyIdOf(cloneId)).toBe(await proxyIdOf(sourceId));
  });

  it("gives the clone a new row on a bulk assignment, and the source keeps its proxy", async () => {
    const shared = await proxyIdOf(sourceId);
    const deps = { api: harness.api, ctx: harness.ctx, availableMemoryBytes: async () => 8 * 1024 ** 3 };
    const plan = await planAssignProxy(deps, [cloneId], { mode: "each", lines: ["socks5://c:clone-SECRET-2@clone.example:1080"] });
    for (const item of plan.items) await item.run();
    expect(await proxyIdOf(sourceId)).toBe(shared);
    expect(await proxyIdOf(cloneId)).not.toBe(shared);
    expect(await configOf(sourceId)).toEqual(SOURCE_CONFIG);
    expect(await configOf(cloneId)).toEqual({ type: "SOCKS5", host: "clone.example", port: 1080, username: "c", password: "clone-SECRET-2" });
  });

  it("gives the clone a new row on a single PATCH, keeping the password it left out", async () => {
    const shared = await proxyIdOf(sourceId);
    const res = await harness.app.inject({
      method: "PATCH",
      url: `/api/profiles/${cloneId}`,
      payload: { proxy: { type: "HTTP", host: "moved.example", port: 8080, username: "src-user" } },
    });
    expect(res.statusCode).toBe(200);
    expect(await proxyIdOf(sourceId)).toBe(shared);
    expect(await proxyIdOf(cloneId)).not.toBe(shared);
    expect(await configOf(sourceId)).toEqual(SOURCE_CONFIG);
    expect(await configOf(cloneId)).toEqual({ ...SOURCE_CONFIG, host: "moved.example" });
  });

  it("edits the row in place once no other profile uses it", async () => {
    await harness.api.updateProfile(cloneId, { proxy: { type: "HTTP", host: "own.example", port: 1 } });
    const own = await proxyIdOf(cloneId);
    await harness.api.updateProfile(cloneId, { proxy: { type: "HTTP", host: "own2.example", port: 2 } });
    expect(await proxyIdOf(cloneId)).toBe(own);
    expect(await configOf(cloneId)).toEqual({ type: "HTTP", host: "own2.example", port: 2 });
  });

  it("leaves the shared row to the source when the clone detaches", async () => {
    const shared = await proxyIdOf(sourceId);
    await harness.api.updateProfile(cloneId, { proxy: null });
    expect(await proxyIdOf(cloneId)).toBeUndefined();
    expect(await proxyIdOf(sourceId)).toBe(shared);
    expect(await configOf(sourceId)).toEqual(SOURCE_CONFIG);
  });
});
