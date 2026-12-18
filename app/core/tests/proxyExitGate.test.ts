// The core side of spec 2026-11-20-proxy-exit-gate: built-in scripts (D5), the gate in
// the profile proxy setting (A1), the gated lease check (D1, D2, D7), exit_changed on
// reuse (D6) and the gate report in the lease and script test APIs. Fake probes and a
// stub checker stand in for the network.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { BUILTIN_SCRIPTS, createInMemoryKeychain, type GateReport, type GateRunDeps, type ProbeRequestOptions } from "@antidetect/proxy";
import { startHarness, type Harness } from "./support/proxyHarness.ts";

const GATED_SCRIPT = `
var meta = { name: "Gated", upstreamHosts: ["gw.example"], secrets: [], params: {}, gate: { probes: ["intel"] } };
function acquire(ctx, request) {
  return { type: "HTTP", host: "gw.example", port: 9000, username: "u-acquire", country: request.country || "US" };
}
function renew(ctx, lease, fault) {
  return { type: "HTTP", host: "gw.example", port: 9000, username: "u-" + fault + "-" + ctx.randomString(4), country: "US" };
}
`;

const ACCEPT_SCRIPT = `
var meta = { name: "Picky", upstreamHosts: ["gw.example"], secrets: [], params: {}, gate: { probes: ["google"] } };
function acquire(ctx, request) { return { type: "HTTP", host: "gw.example", port: 9000, username: "u-acquire", country: "US" }; }
function renew(ctx, lease, fault) { return { type: "HTTP", host: "gw.example", port: 9000, username: "u-" + fault, country: "US" }; }
function accept(ctx, report) { return report.exitIp === "203.0.113.1" ? "first exit refused" : true; }
`;

const UNGATED_SCRIPT = GATED_SCRIPT.replace(', gate: { probes: ["intel"] }', "");

const GOOGLE = "https://www.google.com/";
const READ_ONLY = "built-in scripts are read-only; duplicate it to change it";

interface FakeProbes extends GateRunDeps {
  calls: { url: string; options: ProbeRequestOptions }[];
}

// Google answers each status of googleStatuses in turn, then 200. No request leaves.
function fakeProbes(googleStatuses: number[] = []): FakeProbes {
  const calls: FakeProbes["calls"] = [];
  return {
    calls,
    dispatcherFor: () => ({ destroy: async () => {} }) as unknown as ReturnType<GateRunDeps["dispatcherFor"]>,
    request: async (url, options) => {
      calls.push({ url, options });
      const status = url.startsWith(GOOGLE) ? (googleStatuses.shift() ?? 200) : 200;
      return { status, headers: {}, body: url.startsWith("https://api64.ipify.org") ? "203.0.113.50" : "<html></html>" };
    },
  };
}

let dir: string;
let harness: Harness;
let probes: FakeProbes;

function start(googleStatuses: number[] = []): void {
  probes = fakeProbes(googleStatuses);
  harness = startHarness({ dir, keychain: createInMemoryKeychain(), gateRun: probes });
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-exit-gate-"));
});

afterEach(async () => {
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

async function saveScript(source: string): Promise<string> {
  const res = await harness.request("POST", "/api/proxy-scripts", { source });
  expect(res.status).toBe(201);
  return (res.body as { id: string }).id;
}

async function createProfile(proxy: unknown): Promise<string> {
  const res = await harness.request("POST", "/api/profiles", { name: "Gate", deviceProfileId: "dev-desktop", proxy });
  expect(res.status).toBe(200);
  return (res.body as { id: string }).id;
}

async function lease(id: string): Promise<{ exitIp: string; gate: GateReport | null }> {
  const res = await harness.request("GET", `/api/profiles/${id}/proxy/lease`);
  expect(res.status).toBe(200);
  return res.body as { exitIp: string; gate: GateReport | null };
}

async function events(id: string): Promise<{ fault: string; fromExit: string | null; toExit: string | null; message: string | null }[]> {
  return (await harness.request("GET", `/api/profiles/${id}/proxy/events`)).body as never;
}

function scriptRows(): unknown[] {
  return harness.db.prepare("SELECT * FROM proxy_scripts ORDER BY id").all();
}

describe("built-in scripts", () => {
  it("seeds each built-in once, updates an older version, and leaves a user script alone", async () => {
    start();
    const userId = await saveScript(UNGATED_SCRIPT);
    await harness.control.proxyScripts.seedBuiltins(BUILTIN_SCRIPTS);
    const first = scriptRows();
    expect(first).toHaveLength(3);
    await harness.control.proxyScripts.seedBuiltins(BUILTIN_SCRIPTS);
    expect(scriptRows()).toEqual(first);

    harness.db.prepare("UPDATE proxy_scripts SET version = 0, source = 'old' WHERE id = 'builtin:iproyal-sticky-gated'").run();
    await harness.control.proxyScripts.seedBuiltins(BUILTIN_SCRIPTS);
    const updated = harness.control.proxyScripts.get("builtin:iproyal-sticky-gated");
    expect(updated).toMatchObject({ builtin: true, version: 1, name: "IPRoyal sticky, gated" });
    expect(updated.source).not.toBe("old");
    expect(updated.meta?.gate).toEqual({ probes: ["ipv4", "intel", "google", "microsoft"] });
    expect(harness.control.proxyScripts.get(userId)).toMatchObject({ builtin: false, version: null, name: "Gated" });
  });

  it("refuses PUT and DELETE of a built-in with 409, and duplicates it into a user script", async () => {
    start();
    await harness.control.proxyScripts.seedBuiltins(BUILTIN_SCRIPTS);
    const id = "builtin:dataimpulse-sticky-gated";
    const put = await harness.request("PUT", `/api/proxy-scripts/${id}`, { source: UNGATED_SCRIPT });
    expect(put).toEqual({ status: 409, body: { message: READ_ONLY } });
    const del = await harness.request("DELETE", `/api/proxy-scripts/${id}`);
    expect(del).toEqual({ status: 409, body: { message: READ_ONLY } });

    const copy = await harness.request("POST", `/api/proxy-scripts/${id}/duplicate`);
    expect(copy.status).toBe(201);
    const dto = copy.body as { id: string; name: string; builtin: boolean; version: number | null; source: string };
    expect(dto).toMatchObject({ name: "DataImpulse sticky, gated (copy)", builtin: false, version: null });
    expect(dto.id.startsWith("builtin:")).toBe(false);
    expect(dto.source).toBe(harness.control.proxyScripts.get(id).source);
    expect((await harness.request("PUT", `/api/proxy-scripts/${dto.id}`, { source: UNGATED_SCRIPT })).status).toBe(200);
    expect((await harness.request("DELETE", `/api/proxy-scripts/${dto.id}`)).status).toBe(204);

    const listed = (await harness.request("GET", "/api/proxy-scripts")).body as { id: string; builtin: boolean; version: number | null }[];
    expect(listed.find((script) => script.id === id)).toMatchObject({ builtin: true, version: 1 });
    expect((await harness.request("POST", "/api/proxy-scripts/nope/duplicate")).status).toBe(404);
  });
});

describe("gate in the profile proxy setting", () => {
  it("stores a gate on a provider source and refuses one on a static proxy or with a bad shape", async () => {
    start();
    const id = await createProfile({ source: "provider", provider: "iproyal", country: "US", gate: { probes: ["ipv4", "intel"] } });
    const detail = (await harness.request("GET", `/api/profiles/${id}`)).body as { proxy: { sourceConfig: { gate?: unknown } } };
    expect(detail.proxy.sourceConfig.gate).toEqual({ probes: ["ipv4", "intel"] });

    const plain = await createProfile({ source: "provider", provider: "iproyal", country: "US", gate: null });
    const plainDetail = (await harness.request("GET", `/api/profiles/${plain}`)).body as { proxy: { sourceConfig: { gate?: unknown } } };
    expect(plainDetail.proxy.sourceConfig.gate ?? null).toBeNull();

    const staticGate = await harness.request("PATCH", `/api/profiles/${id}`, {
      proxy: { type: "HTTP", host: "proxy.example", port: 8080, gate: { probes: ["ipv4"] } },
    });
    expect(staticGate.status).toBe(400);
    expect((staticGate.body as { message: string }).message).toMatch(/static proxy cannot rotate/);

    const badGate = await harness.request("PATCH", `/api/profiles/${id}`, {
      proxy: { source: "provider", provider: "iproyal", country: "US", gate: { probes: ["bing"] } },
    });
    expect(badGate.status).toBe(400);
    expect((badGate.body as { message: string }).message).toMatch(/proxy\.gate\.probes/);
  });
});

describe("gated lease check", () => {
  it("runs the script's meta.gate, and the profile gate overrides it", async () => {
    start();
    const scriptId = await saveScript(GATED_SCRIPT);
    const fromMeta = await createProfile({ source: "script", scriptId });
    expect((await harness.request("POST", `/api/profiles/${fromMeta}/launch`)).status).toBe(200);
    expect((await lease(fromMeta)).gate?.probes.map((probe) => probe.name)).toEqual(["intel"]);
    expect(probes.calls).toHaveLength(0);

    const fromProfile = await createProfile({ source: "script", scriptId, gate: { probes: ["google"] } });
    expect((await harness.request("POST", `/api/profiles/${fromProfile}/launch`)).status).toBe(200);
    const report = (await lease(fromProfile)).gate;
    expect(report).toMatchObject({ rejected: null, probes: [{ name: "google", result: "pass" }] });
    expect(probes.calls).toHaveLength(1);
    expect(probes.calls[0]!.options.headers).toEqual({
      "User-Agent": sampleDesktopConfig().navigator.userAgent,
      "Accept-Language": expect.stringMatching(/^[a-z]{2}/),
    });
  });

  it("keeps the ungated check for a script with no meta.gate", async () => {
    start();
    const id = await createProfile({ source: "script", scriptId: await saveScript(UNGATED_SCRIPT) });
    expect((await harness.request("POST", `/api/profiles/${id}/launch`)).status).toBe(200);
    expect((await lease(id)).gate).toBeNull();
    expect(probes.calls).toHaveLength(0);
  });

  it("renews a rejected lease with the fault reputation and installs the next one that passes", async () => {
    start([429]);
    const scriptId = await saveScript(GATED_SCRIPT);
    const id = await createProfile({ source: "script", scriptId, gate: { probes: ["google"] } });
    expect((await harness.request("POST", `/api/profiles/${id}/launch`)).status).toBe(200);
    expect(harness.checker.configs.map((config) => config.username)).toEqual(["u-acquire", expect.stringMatching(/^u-reputation-/)]);
    expect(await lease(id)).toMatchObject({ exitIp: "203.0.113.2", gate: { rejected: null } });
    const log = await events(id);
    expect(log[0]).toMatchObject({ fault: "acquired", toExit: "203.0.113.2" });
    expect(log[1]).toMatchObject({ fault: "reputation", toExit: null, message: expect.stringMatching(/^google: /) });
  });

  it("rejects a lease when the accept hook returns a reason", async () => {
    start();
    const id = await createProfile({ source: "script", scriptId: await saveScript(ACCEPT_SCRIPT) });
    expect((await harness.request("POST", `/api/profiles/${id}/launch`)).status).toBe(200);
    expect(harness.checker.configs.map((config) => config.username)).toEqual(["u-acquire", "u-reputation"]);
    expect(await lease(id)).toMatchObject({ exitIp: "203.0.113.2", gate: { rejected: null } });
  });

  it("tries a gated lease 6 times unless the profile sets maxAttempts", async () => {
    start(Array(20).fill(429));
    const scriptId = await saveScript(GATED_SCRIPT);
    const gate = { probes: ["google"] };
    const id = await createProfile({ source: "script", scriptId, gate });
    expect((await harness.request("POST", `/api/profiles/${id}/launch`)).status).toBe(502);
    expect(harness.checker.configs).toHaveLength(6);
    const [failed] = await events(id);
    expect(failed).toMatchObject({ fault: "acquire_failed" });
    expect(failed!.message).toMatch(/after 6 attempts: the exit gate rejected the lease: google: 429/);

    const capped = await createProfile({ source: "script", scriptId, gate, policy: { maxAttempts: 2 } });
    expect((await harness.request("POST", `/api/profiles/${capped}/launch`)).status).toBe(502);
    expect(harness.checker.configs).toHaveLength(8);
  });

  it("records exit_changed when a reused lease reads a new exit IP, then runs the gate", async () => {
    start();
    const id = await createProfile({ source: "script", scriptId: await saveScript(GATED_SCRIPT), gate: { probes: ["google"] } });
    expect((await harness.request("POST", `/api/profiles/${id}/launch`)).status).toBe(200);
    expect((await harness.request("POST", `/api/profiles/${id}/stop`)).status).toBe(200);
    expect((await harness.request("POST", `/api/profiles/${id}/launch`)).status).toBe(200);
    expect((await events(id)).map((event) => [event.fault, event.fromExit, event.toExit])).toEqual([
      ["reused", null, "203.0.113.2"],
      ["exit_changed", "203.0.113.1", "203.0.113.2"],
      ["acquired", null, "203.0.113.1"],
    ]);
    expect(probes.calls).toHaveLength(2);
    expect(await lease(id)).toMatchObject({ exitIp: "203.0.113.2", gate: { exitIp: "203.0.113.2", rejected: null } });
  });
});

describe("script test with the gate", () => {
  it("returns the gate report of meta.gate or of the request gate, with the accept verdict", async () => {
    start();
    const id = await saveScript(ACCEPT_SCRIPT);
    const checked = await harness.request("POST", `/api/proxy-scripts/${id}/test`, { check: true });
    expect(checked.status).toBe(200);
    expect((checked.body as { gate: GateReport }).gate).toMatchObject({
      exitIp: "203.0.113.1",
      probes: [{ name: "google", result: "pass" }],
      rejected: "first exit refused",
    });

    const override = await harness.request("POST", `/api/proxy-scripts/${id}/test`, { check: true, gate: { probes: ["ipv4"] } });
    expect((override.body as { gate: GateReport }).gate).toMatchObject({ probes: [{ name: "ipv4", result: "pass" }], rejected: null });

    const unchecked = await harness.request("POST", `/api/proxy-scripts/${id}/test`, {});
    expect((unchecked.body as { gate: unknown }).gate).toBeNull();
    expect((await harness.request("POST", `/api/proxy-scripts/${id}/test`, { check: true, gate: { probes: [1] } })).status).toBe(400);
  });
});
