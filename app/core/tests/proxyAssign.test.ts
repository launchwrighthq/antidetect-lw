// The assignProxy planner (bulk-actions spec 2.7, D11, R1) over real stores:
// "Proxy each", "Proxy shared", provider and none modes, refusals before any
// write, and no line, username or password in the plan or on stderr.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInMemoryKeychain } from "@antidetect/proxy";
import type { BatchDeps, BatchPlan } from "../src/batchPlan.ts";
import { BatchRunner } from "../src/batchRunner.ts";
import { BatchStore } from "../src/batchStore.ts";
import { HttpError } from "../src/errors.ts";
import { planAssignProxy } from "../src/proxyAssign.ts";
import { startAssignHarness, type AssignHarness } from "./support/assignHarness.ts";

const SECRETS = ["user-SECRET-41", "pass-SECRET-42", "user-SECRET-43", "pass-SECRET-44"];

let dir: string;
let harness: AssignHarness;
let deps: BatchDeps;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-proxy-assign-"));
  harness = startAssignHarness(dir, createInMemoryKeychain());
  deps = { api: harness.api, ctx: harness.ctx, availableMemoryBytes: async () => 8 * 1024 ** 3 };
});

afterEach(async () => {
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

async function createProfiles(count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 1; i <= count; i++) {
    ids.push((await harness.api.createProfile({ name: `P${i}`, deviceProfileId: "dev-desktop" })).id);
  }
  return ids;
}

async function runPlan(plan: BatchPlan): Promise<void> {
  for (const item of plan.items) await item.run();
}

async function proxyIdOf(id: string): Promise<string | undefined> {
  return (await harness.ctx.profiles.get(id))?.proxyId;
}

async function hostOf(id: string): Promise<string | null> {
  const proxyId = await proxyIdOf(id);
  return proxyId ? (harness.ctx.proxyStore.record(proxyId)?.host ?? null) : null;
}

function proxyRowCount(): number {
  return (harness.db.prepare("SELECT COUNT(*) AS n FROM proxies").get() as { n: number }).n;
}

async function refusal(promise: Promise<unknown>): Promise<HttpError> {
  const caught = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  if (!(caught instanceof HttpError)) throw new Error(`expected an HttpError, got ${String(caught)}`);
  return caught;
}

const lines = (count: number) => Array.from({ length: count }, (_, i) => `192.0.2.${i + 1}:800${i}`);

describe("Proxy each", () => {
  it("refuses 5 profiles with 4 lines before any write, with both counts", async () => {
    const ids = await createProfiles(5);
    const error = await refusal(planAssignProxy(deps, ids, { mode: "each", lines: lines(4) }));
    expect(error.statusCode).toBe(422);
    expect(error.code).toBe("not_enough_proxies");
    expect(error.fields).toEqual({ profiles: 5, lines: 4 });
    expect(proxyRowCount()).toBe(0);
  });

  it("gives 5 profiles one line each in profileIds order", async () => {
    const ids = await createProfiles(5);
    const order = [ids[3]!, ids[0]!, ids[4]!, ids[1]!, ids[2]!];
    const plan = await planAssignProxy(deps, order, { mode: "each", lines: lines(5) });
    expect(plan.items.map((item) => item.proxyLabel)).toEqual(lines(5).map((line) => `HTTP ${line}`));
    expect(plan.storedParams).toEqual({ mode: "each", unusedLines: 0 });
    await runPlan(plan);
    for (const [i, id] of order.entries()) expect(await hostOf(id)).toBe(`192.0.2.${i + 1}`);
    expect(proxyRowCount()).toBe(5);
  });

  it("counts extra lines as unused", async () => {
    const ids = await createProfiles(2);
    const plan = await planAssignProxy(deps, ids, { mode: "each", lines: [...lines(3), "  "] });
    expect(plan.storedParams).toEqual({ mode: "each", unusedLines: 1 });
  });
});

describe("roundRobin", () => {
  it("starts again at line 1 after the last line", async () => {
    const ids = await createProfiles(5);
    await runPlan(await planAssignProxy(deps, ids, { mode: "roundRobin", lines: lines(2) }));
    const hosts = await Promise.all(ids.map(hostOf));
    expect(hosts).toEqual(["192.0.2.1", "192.0.2.2", "192.0.2.1", "192.0.2.2", "192.0.2.1"]);
    expect(new Set(await Promise.all(ids.map(proxyIdOf))).size).toBe(5);
  });
});

describe("refusals", () => {
  it("refuses a bad line with its number and never the line, before any write", async () => {
    const ids = await createProfiles(3);
    const bad = `ftp://${SECRETS[0]}:${SECRETS[1]}@203.0.113.9:21`;
    const error = await refusal(planAssignProxy(deps, ids, { mode: "each", lines: [lines(1)[0]!, "", bad, lines(1)[0]!] }));
    expect(error.statusCode).toBe(422);
    expect(error.code).toBe("invalid_proxy_line");
    expect(error.fields).toEqual({ line: 3 });
    expect(JSON.stringify({ message: error.message, fields: error.fields })).not.toContain("SECRET");
    expect(proxyRowCount()).toBe(0);
  });

  it("refuses an unknown mode, a missing line and a bad provider with invalid_params", async () => {
    const ids = await createProfiles(1);
    for (const params of [null, { mode: "random" }, { mode: "shared" }, { mode: "each" }, { mode: "provider", provider: "iproyal", country: "USA" }]) {
      const error = await refusal(planAssignProxy(deps, ids, params));
      expect(error.statusCode).toBe(422);
      expect(error.code).toBe("invalid_params");
    }
  });
});

describe("Proxy shared", () => {
  it("gives 3 profiles 3 rows with one endpoint, and an edit of one leaves the other two", async () => {
    const ids = await createProfiles(3);
    const line = `socks5://${SECRETS[0]}:${SECRETS[1]}@198.51.100.5:1080`;
    await runPlan(await planAssignProxy(deps, ids, { mode: "shared", line }));
    const proxyIds = await Promise.all(ids.map(proxyIdOf));
    expect(new Set(proxyIds).size).toBe(3);
    for (const proxyId of proxyIds) {
      expect(await harness.ctx.proxyStore.toProxyConfig(proxyId!)).toEqual({
        type: "SOCKS5",
        host: "198.51.100.5",
        port: 1080,
        username: SECRETS[0],
        password: SECRETS[1],
      });
    }
    await harness.api.updateProfile(ids[0]!, { proxy: { type: "HTTP", host: "edited.example", port: 3128 } });
    expect(await hostOf(ids[0]!)).toBe("edited.example");
    expect(await hostOf(ids[1]!)).toBe("198.51.100.5");
    expect(await hostOf(ids[2]!)).toBe("198.51.100.5");
  });

  it("clears a stored password when the new line has no credentials", async () => {
    const [id] = await createProfiles(1);
    await harness.api.updateProfile(id!, { proxy: { type: "HTTP", host: "a.example", port: 1, username: SECRETS[2], password: SECRETS[3] } });
    await runPlan(await planAssignProxy(deps, [id!], { mode: "shared", line: "b.example:2" }));
    expect(await harness.ctx.proxyStore.toProxyConfig((await proxyIdOf(id!))!)).toEqual({ type: "HTTP", host: "b.example", port: 2 });
  });
});

describe("provider and none", () => {
  it("gives each profile its own provider source row", async () => {
    const ids = await createProfiles(3);
    const plan = await planAssignProxy(deps, ids, { mode: "provider", provider: "iproyal", country: "us", lifetimeMinutes: 30 });
    expect(plan.storedParams).toEqual({ mode: "provider", provider: "iproyal", country: "US", lifetimeMinutes: 30 });
    expect(plan.items.every((item) => item.proxyLabel === null)).toBe(true);
    await runPlan(plan);
    const records = (await Promise.all(ids.map(proxyIdOf))).map((proxyId) => harness.ctx.proxyStore.record(proxyId!)!);
    expect(new Set(records.map((record) => record.id)).size).toBe(3);
    for (const record of records) expect(record.sourceConfig).toMatchObject({ provider: "iproyal", country: "US", lifetimeMinutes: 30 });
  });

  it("detaches every profile in mode none", async () => {
    const ids = await createProfiles(2);
    await runPlan(await planAssignProxy(deps, ids, { mode: "shared", line: "c.example:3" }));
    await runPlan(await planAssignProxy(deps, ids, { mode: "none" }));
    expect(await Promise.all(ids.map(proxyIdOf))).toEqual([undefined, undefined]);
  });
});

const BATCH_ROWS = "SELECT id, action, state, params_json, total, created_at, finished_at FROM batches";
const ITEM_ROWS =
  "SELECT batch_id, seq, profile_id, row_number, label, state, code, message, result_profile_id, proxy_label FROM batch_items";

describe("R1: no secret in the batch tables, the reply or stderr", () => {
  it("keeps every username and password out of batches, batch_items, the BatchDto and stderr", async () => {
    const ids = await createProfiles(2);
    const written: string[] = [];
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
      written.push(String(chunk));
      return true;
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void written.push(args.map(String).join(" ")));
    try {
      const plan = await planAssignProxy(deps, ids, {
        mode: "roundRobin",
        lines: [`http://${SECRETS[0]}:${SECRETS[1]}@203.0.113.1:8080`, `203.0.113.2:9000:${SECRETS[2]}:${SECRETS[3]}`],
      });
      const runner = new BatchRunner({ store: new BatchStore(harness.db), launchConcurrency: () => 2, availableMemoryBytes: deps.availableMemoryBytes });
      const started = runner.start("assignProxy", plan);
      await runner.settled(started.id);
      const dto = runner.read(started.id);
      expect(dto.items.map((item) => item.state)).toEqual(["done", "done"]);
      const tables = JSON.stringify([harness.db.prepare(BATCH_ROWS).all(), harness.db.prepare(ITEM_ROWS).all()]);
      expect(tables).toContain("HTTP 203.0.113.1:8080");
      for (const secret of SECRETS) {
        expect(tables).not.toContain(secret);
        expect(JSON.stringify(dto)).not.toContain(secret);
      }
      const rows = JSON.stringify(harness.db.prepare("SELECT * FROM proxies").all());
      for (const secret of [SECRETS[1], SECRETS[3]]) expect(rows).not.toContain(secret);
    } finally {
      stderr.mockRestore();
      consoleError.mockRestore();
    }
    for (const secret of SECRETS) expect(written.join("\n")).not.toContain(secret);
  });
});
