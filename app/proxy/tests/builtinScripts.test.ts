import { afterEach, describe, expect, it } from "vitest";
import type { SecretReader } from "../src/lease/types.ts";
import { BUILTIN_SCRIPTS, createScriptSource, parseScript, type ScriptSource } from "../src/script/index.ts";

const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);
const FULL_GATE = { probes: ["ipv4", "intel", "google", "microsoft"] };
const SECRETS: Record<string, string> = {
  "iproyal.username": "royaluser",
  "iproyal.password": "Base9pass",
  "dataimpulse.username": "impulseuser",
  "dataimpulse.password": "Impulse7pass",
};

const secrets: SecretReader = { get: async (name) => SECRETS[name] ?? null };
const sources: ScriptSource[] = [];

afterEach(() => {
  while (sources.length > 0) sources.pop()?.dispose();
});

function builtin(id: string): string {
  const script = BUILTIN_SCRIPTS.find((item) => item.id === id);
  if (!script) throw new Error(`No built-in script ${id}.`);
  return script.source;
}

async function source(id: string): Promise<ScriptSource> {
  const created = await createScriptSource({ id, source: builtin(id), secrets, now: () => NOW });
  sources.push(created);
  return created;
}

describe("BUILTIN_SCRIPTS", () => {
  it("lists the two gated built-ins at version 1", () => {
    expect(BUILTIN_SCRIPTS.map(({ id, version, name }) => ({ id, version, name }))).toEqual([
      { id: "builtin:iproyal-sticky-gated", version: 1, name: "IPRoyal sticky, gated" },
      { id: "builtin:dataimpulse-sticky-gated", version: 1, name: "DataImpulse sticky, gated" },
    ]);
  });

  it.each(BUILTIN_SCRIPTS.map((script) => [script.id, script] as const))("%s parses with the full gate and its own name", async (_id, script) => {
    const parsed = await parseScript(script.source);
    expect(parsed.meta?.name).toBe(script.name);
    expect(parsed.meta?.gate).toEqual(FULL_GATE);
    expect(parsed).toMatchObject({ hasAcquire: true, hasRenew: true, hasRoute: true, hasAccept: false, plainPac: false });
  });
});

describe("IPRoyal sticky, gated", () => {
  const ID = "builtin:iproyal-sticky-gated";
  const PASSWORD = /^Base9pass_country-(\w\w)_session-([A-Za-z0-9]{8})_lifetime-24h$/;

  it("acquires a 24-hour sticky session in the profile country", async () => {
    const iproyal = await source(ID);
    const lease = await iproyal.acquire({ profileId: "p1", params: {} });
    expect(lease).toMatchObject({ type: "HTTP", host: "geo.iproyal.com", port: 12321, username: "royaluser", country: "US", expiresAt: NOW + 24 * 3_600_000 });
    expect(lease.password).toMatch(PASSWORD);
    expect(PASSWORD.exec(lease.password ?? "")?.[1]).toBe("us");
    expect(await iproyal.route("https://www.google.com/", "www.google.com")).toBe("PROXY UPSTREAM");
  });

  it("renews any fault to a new session in the same country", async () => {
    const iproyal = await source(ID);
    const lease = await iproyal.acquire({ profileId: "p1", country: "DE", params: {} });
    const renewed = await iproyal.renew(lease, "reputation", { profileId: "p1", params: {} });
    expect(renewed?.country).toBe("DE");
    const before = PASSWORD.exec(lease.password ?? "");
    const after = PASSWORD.exec(renewed?.password ?? "");
    expect(after?.[1]).toBe("de");
    expect(after?.[2]).not.toBe(before?.[2]);
    expect(iproyal.logs()).toEqual(["acquire DE", "renew after reputation, next session in DE"]);
  });

  it("writes a minute lifetime when the profile sets one that is not whole hours", async () => {
    const iproyal = await createScriptSource({ id: ID, source: builtin(ID), secrets, now: () => NOW, params: { lifetimeMinutes: 90 } });
    sources.push(iproyal);
    const lease = await iproyal.acquire({ profileId: "p1", params: {} });
    expect(lease.password).toMatch(/_lifetime-90m$/);
    expect(lease.expiresAt).toBe(NOW + 90 * 60_000);
  });
});

describe("DataImpulse sticky, gated", () => {
  const ID = "builtin:dataimpulse-sticky-gated";
  const USERNAME = /^impulseuser__cr\.(\w\w);sessid\.([A-Za-z0-9]{8})$/;

  it("acquires a 30-minute sessid in the profile country", async () => {
    const dataimpulse = await source(ID);
    const lease = await dataimpulse.acquire({ profileId: "p1", params: {} });
    expect(lease).toMatchObject({ type: "HTTP", host: "gw.dataimpulse.com", port: 823, password: "Impulse7pass", country: "US", expiresAt: NOW + 30 * 60_000 });
    expect(USERNAME.exec(lease.username ?? "")?.[1]).toBe("us");
    expect(await dataimpulse.route("https://login.live.com/", "login.live.com")).toBe("PROXY UPSTREAM");
  });

  it.each(["reputation", "auth_rejected", "expired"] as const)("renews after %s to a new sessid in the same country", async (fault) => {
    const dataimpulse = await source(ID);
    const lease = await dataimpulse.acquire({ profileId: "p1", country: "GB", params: {} });
    const renewed = await dataimpulse.renew(lease, fault, { profileId: "p1", params: {} });
    const before = USERNAME.exec(lease.username ?? "");
    const after = USERNAME.exec(renewed?.username ?? "");
    expect(renewed).toMatchObject({ host: "gw.dataimpulse.com", port: 823, country: "GB" });
    expect(after?.[1]).toBe("gb");
    expect(after?.[2]).not.toBe(before?.[2]);
  });
});
