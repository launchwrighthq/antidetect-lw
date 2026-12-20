// The lease settings of a provider account and the pool route: settings on an added and a
// Default account, the refusals that name the field, the row that goes with its account,
// and pool counts from a fake Webshare list and seeded holds.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { createInMemoryKeychain, type HttpResponse, type JsonHttpClient, type KeychainStore } from "@antidetect/proxy";
import { AccountPool } from "../src/accountPool.ts";
import { CoreApi, type CoreContext } from "../src/coreApi.ts";
import { buildHttpApi } from "../src/httpApi.ts";
import { startHarness, type Harness } from "./support/proxyHarness.ts";

const DEFAULT_KEY = "webshare-default-SECRET-4242";
const WEBSHARE_URL = "https://proxy.webshare.io/api/v2/proxy/list/?mode=direct&page_size=100";

function row(host: string, port: number, country: string, valid = true) {
  return { proxy_address: host, port, username: "ws-user", password: "row-SECRET", country_code: country, valid };
}

// US: three addresses, DE: one, one invalid row that the list drops.
const LIST = [
  row("198.51.100.1", 6001, "us"),
  row("198.51.100.2", 6002, "US"),
  row("198.51.100.3", 6003, "US"),
  row("198.51.100.9", 6009, "DE"),
  row("198.51.100.7", 6007, "FR", false),
];

function fakeWebshare(answer: () => HttpResponse): JsonHttpClient {
  return {
    async getJson(url) {
      if (url !== WEBSHARE_URL) throw new Error(`unexpected URL ${url}`);
      return answer();
    },
  };
}

let dir: string;
let keychain: KeychainStore;
let harness: Harness;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-account-settings-"));
  keychain = createInMemoryKeychain();
});

afterEach(async () => {
  for (const body of harness.bodies) expect(body).not.toContain(DEFAULT_KEY);
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

async function addAccount(provider: string, label: string, slug: string): Promise<string> {
  const res = await harness.request("POST", "/api/proxy-accounts", { provider, label, slug });
  expect(res.status).toBe(201);
  return (res.body as { id: string }).id;
}

function settingsRow(provider: string, slug: string): unknown {
  return harness.db.prepare("SELECT assignment, max_per_address, on_fault FROM proxy_account_settings WHERE provider = ? AND slug = ?").get(provider, slug);
}

describe("account lease settings", () => {
  it("stores the three settings of an added account, and onFault follows the assignment until set", async () => {
    harness = startHarness({ dir, keychain });
    const id = await addAccount("webshare", "Team B", "team-b");

    const unique = await harness.request("PATCH", `/api/proxy-accounts/${id}`, { assignment: "unique", maxProfilesPerAddress: 2 });
    expect(unique).toMatchObject({ status: 200, body: { label: "Team B", assignment: "unique", maxProfilesPerAddress: 2, onFault: "same" } });
    expect(settingsRow("webshare", "team-b")).toEqual({ assignment: "unique", max_per_address: 2, on_fault: null });

    const next = await harness.request("PATCH", `/api/proxy-accounts/${id}`, { onFault: "next", label: "Team Bravo" });
    expect(next.body).toMatchObject({ label: "Team Bravo", assignment: "unique", maxProfilesPerAddress: 2, onFault: "next" });

    const reset = await harness.request("PATCH", `/api/proxy-accounts/${id}`, { onFault: null });
    expect(reset.body).toMatchObject({ onFault: "same" });
    expect(harness.control.proxyAccounts.leaseSettings("webshare", "team-b")).toEqual({ assignment: "unique", maxProfilesPerAddress: 2, onFault: "same", launchRecovery: null });

    const list = (await harness.request("GET", "/api/proxy-accounts")).body as { id: string; assignment: string }[];
    expect(list.find((account) => account.id === id)).toMatchObject({ assignment: "unique", maxProfilesPerAddress: 2, onFault: "same" });
  });

  it("takes the settings on the Default account and still refuses its label", async () => {
    harness = startHarness({ dir, keychain });
    expect(harness.control.proxyAccounts.leaseSettings("webshare", undefined)).toEqual({ assignment: "random", maxProfilesPerAddress: 1, onFault: "next", launchRecovery: null });

    const res = await harness.request("PATCH", "/api/proxy-accounts/default-webshare", { assignment: "unique" });
    expect(res).toMatchObject({ status: 200, body: { id: "default-webshare", builtin: true, assignment: "unique", onFault: "same" } });
    expect(harness.control.proxyAccounts.leaseSettings("webshare", "default")).toMatchObject({ assignment: "unique" });
    expect(harness.control.proxyAccounts.leaseSettings("iproyal", undefined)).toMatchObject({ assignment: "random" });

    const label = await harness.request("PATCH", "/api/proxy-accounts/default-webshare", { label: "Mine", onFault: "next" });
    expect(label).toMatchObject({ status: 409, body: { code: "account_builtin" } });
    expect(harness.control.proxyAccounts.leaseSettings("webshare", undefined).onFault).toBe("same");

    const iproyal = await harness.request("PATCH", "/api/proxy-accounts/default-iproyal", { onFault: "same", maxProfilesPerAddress: 3 });
    expect(iproyal).toMatchObject({ status: 200, body: { assignment: "random", maxProfilesPerAddress: 3, onFault: "same" } });
  });

  it("refuses a bad value with 422 that names the field and the fix, and changes nothing", async () => {
    harness = startHarness({ dir, keychain });
    const mobile = await addAccount("iproyal", "Mobile", "mobile");
    const team = await addAccount("webshare", "Team B", "team-b");
    const cases: Array<[string, unknown, RegExp]> = [
      [mobile, { assignment: "unique" }, /assignment "unique" applies to a Webshare account only.*Send "random"/],
      ["default-iproyal", { assignment: "unique" }, /Webshare account only/],
      [team, { assignment: "sticky" }, /assignment "sticky" is not valid; send "random" or "unique"/],
      [team, { maxProfilesPerAddress: 0 }, /maxProfilesPerAddress 0 is not valid; send a whole number from 1 to 100/],
      [team, { maxProfilesPerAddress: 101 }, /maxProfilesPerAddress 101/],
      [team, { maxProfilesPerAddress: 1.5 }, /maxProfilesPerAddress 1.5/],
      [team, { onFault: "retry" }, /onFault "retry" is not valid; send "same", "next", or null/],
      [team, { launchRecovery: "yes" }, /launchRecovery "yes" is not valid; send true, false, or null to inherit the core setting/],
      [team, { assignment: "unique", label: "" }, /account label "" is not valid/],
      [team, {}, /names no field to change; send one or more of \{ label, assignment, maxProfilesPerAddress, onFault, launchRecovery \}/],
    ];
    for (const [id, body, message] of cases) {
      const res = await harness.request("PATCH", `/api/proxy-accounts/${id}`, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect((res.body as { message: string }).message).toMatch(message);
    }
    expect(harness.db.prepare("SELECT COUNT(*) AS n FROM proxy_account_settings").get()).toEqual({ n: 0 });
  });

  it("stores launchRecovery on an account, the Default included, and null inherits again", async () => {
    harness = startHarness({ dir, keychain });
    const id = await addAccount("iproyal", "Mobile", "mobile");
    const off = await harness.request("PATCH", `/api/proxy-accounts/${id}`, { launchRecovery: false });
    expect(off).toMatchObject({ status: 200, body: { launchRecovery: false, assignment: "random" } });
    const launchColumn = (slug: string): unknown =>
      harness.db.prepare("SELECT launch_recovery FROM proxy_account_settings WHERE slug = ?").pluck().get(slug);
    expect(launchColumn("mobile")).toBe(0);
    expect((await harness.request("PATCH", "/api/proxy-accounts/default-webshare", { launchRecovery: true })).body).toMatchObject({
      launchRecovery: true,
    });
    expect(launchColumn("default")).toBe(1);
    const inherit = await harness.request("PATCH", `/api/proxy-accounts/${id}`, { launchRecovery: null });
    expect(inherit.body).toMatchObject({ launchRecovery: null });
    expect(launchColumn("mobile")).toBeNull();
  });

  it("deletes the settings row with its added account", async () => {
    harness = startHarness({ dir, keychain });
    const id = await addAccount("webshare", "Team B", "team-b");
    expect((await harness.request("PATCH", `/api/proxy-accounts/${id}`, { assignment: "unique" })).status).toBe(200);
    expect((await harness.request("DELETE", `/api/proxy-accounts/${id}`)).status).toBe(204);
    expect(settingsRow("webshare", "team-b")).toBeUndefined();
    await addAccount("webshare", "Team B again", "team-b");
    expect(harness.control.proxyAccounts.leaseSettings("webshare", "team-b")).toEqual({ assignment: "random", maxProfilesPerAddress: 1, onFault: "next", launchRecovery: null });
  });
});

describe("GET /api/proxy-accounts/:id/pool", () => {
  let answer: () => HttpResponse;
  let poolApp: FastifyInstance;

  // The harness core has no pool wired, so the pool route runs on a second app over its stores.
  function startPool(): void {
    harness = startHarness({ dir, keychain });
    const { proxyAccounts, proxySecrets, addressHolds } = harness.control;
    const accountPool = new AccountPool({ accounts: proxyAccounts, secrets: proxySecrets.reader(), http: fakeWebshare(() => answer()) });
    poolApp = buildHttpApi(new CoreApi({ proxyAccounts, addressHolds, accountPool } as unknown as CoreContext));
  }

  async function pool(id: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const res = await poolApp.inject({ method: "GET", url: `/api/proxy-accounts/${id}/pool` });
    harness.bodies.push(res.body);
    return { status: res.statusCode, body: res.json() };
  }

  async function profile(name: string): Promise<string> {
    const res = await harness.request("POST", "/api/profiles", { name, deviceProfileId: "dev-desktop" });
    expect(res.status).toBe(200);
    return (res.body as { id: string }).id;
  }

  beforeEach(() => {
    answer = () => ({ status: 200, body: { next: null, results: LIST } });
  });

  afterEach(async () => {
    await poolApp.close();
  });

  it("counts addresses, held and free per country from the list and the holds, under the cap", async () => {
    startPool();
    await keychain.set("proxy-secret/webshare.apiKey", DEFAULT_KEY);
    const holds = harness.control.addressHolds;
    const [a, b, c] = [await profile("A"), await profile("B"), await profile("C")];
    holds.set(a, "", { host: "198.51.100.1", port: 6001 });
    holds.set(b, "", { host: "198.51.100.1", port: 6001 });
    holds.set(c, "", { host: "198.51.100.2", port: 6002 });
    // A hold on an address the list does not hold counts nowhere.
    holds.set(c, "rule-1", { host: "203.0.113.50", port: 7000 });

    expect(await pool("default-webshare")).toEqual({
      status: 200,
      body: {
        accountId: "default-webshare",
        provider: "webshare",
        maxProfilesPerAddress: 1,
        countries: [
          { country: "DE", addresses: 1, held: 0, free: 1 },
          { country: "US", addresses: 3, held: 2, free: 1 },
        ],
      },
    });

    expect((await harness.request("PATCH", "/api/proxy-accounts/default-webshare", { maxProfilesPerAddress: 2 })).status).toBe(200);
    const wider = await pool("default-webshare");
    expect(wider.body.maxProfilesPerAddress).toBe(2);
    expect(wider.body.countries).toContainEqual({ country: "US", addresses: 3, held: 2, free: 2 });
  });

  it("answers 502 with the provider message on a list failure", async () => {
    startPool();
    await keychain.set("proxy-secret/webshare.apiKey", DEFAULT_KEY);
    answer = () => ({ status: 503, body: {} });
    const res = await pool("default-webshare");
    expect(res.status).toBe(502);
    expect(res.body.message).toMatch(/^Webshare address list: .*status 503/);
  });

  it("answers 422 for an IPRoyal account and for a missing API key, and 404 for an unknown id", async () => {
    startPool();
    const iproyal = await pool("default-iproyal");
    expect(iproyal.status).toBe(422);
    expect(iproyal.body.message).toMatch(/iproyal account; the pool lists the addresses of a Webshare account only/);
    const noKey = await pool("default-webshare");
    expect(noKey.status).toBe(422);
    expect(noKey.body.message).toMatch(/the secret webshare.apiKey of account "Default" is not set/);
    expect((await pool("account-missing")).status).toBe(404);
  });
});
