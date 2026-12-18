import { describe, expect, it } from "vitest";
import type { ProxyRecord } from "../src/api/types.ts";
import { clockTime, expiresIn, gateLines } from "../src/app/formatLease.ts";
import { defaultGate, withProbe, withRejectFlag } from "../src/app/gateDraft.ts";
import {
  emptySourceDraft,
  sourceDraftFromRecord,
  sourceForSave,
  sourceProblem,
} from "../src/app/proxySourceDraft.ts";

const scriptRecord: ProxyRecord = {
  id: "px-3",
  type: "HTTP",
  host: "",
  port: 0,
  username: null,
  provider: null,
  credentialSet: false,
  lastExitIp: null,
  lastExitCountry: null,
  lastLatencyMs: null,
  lastCheckedAt: null,
  lastIntel: null,
  source: "script",
  sourceConfig: {
    scriptId: "s-iproyal",
    country: "GB",
    params: { lifetimeMinutes: 60 },
    policy: { onLaunch: "reuse", leadSeconds: 60, maxAttempts: 3 },
  },
};

describe("proxySourceDraft", () => {
  it("reads a script record into the draft", () => {
    expect(sourceDraftFromRecord(scriptRecord)).toEqual({
      ...emptySourceDraft(),
      source: "script",
      scriptId: "s-iproyal",
      country: "GB",
      paramsText: '{"lifetimeMinutes":60}',
    });
  });

  it("reads the profile gate of a record, and null when it has none", () => {
    const gate = { probes: ["google" as const] };
    expect(sourceDraftFromRecord({ ...scriptRecord, sourceConfig: { ...scriptRecord.sourceConfig!, gate } }).gate).toEqual(gate);
    expect(sourceDraftFromRecord(scriptRecord).gate).toBeNull();
  });

  it("sends the profile gate of a provider source", () => {
    const draft = { ...emptySourceDraft(), source: "provider" as const, provider: "webshare" as const, country: "de", gate: defaultGate() };
    expect(sourceForSave(draft, null)).toEqual({
      source: "provider",
      provider: "webshare",
      country: "DE",
      policy: { onLaunch: "reuse" },
      gate: { probes: ["ipv4", "intel", "google", "microsoft"], intel: { reject: ["vpn", "proxy", "tor", "hosting", "datacenter"] } },
    });
  });

  it("keeps the account of a provider source and saves it only when it is not default (proxy screen D3)", () => {
    const record = { ...scriptRecord, source: "provider" as const, sourceConfig: { ...scriptRecord.sourceConfig!, provider: "webshare" as const, account: "team-b" } };
    const draft = sourceDraftFromRecord(record);
    expect(draft.account).toBe("team-b");
    expect(sourceForSave(draft, null)).toMatchObject({ source: "provider", provider: "webshare", account: "team-b" });
    expect(sourceDraftFromRecord({ ...record, sourceConfig: { ...record.sourceConfig, account: undefined } }).account).toBe("default");
    expect(sourceForSave({ ...draft, account: "default" }, null)).not.toHaveProperty("account");
  });

  it("reads a null or static record as Manual", () => {
    expect(sourceDraftFromRecord(null).source).toBe("static");
    expect(sourceDraftFromRecord({ ...scriptRecord, source: "static", sourceConfig: null }).source).toBe("static");
  });

  it("sends the manual proxy for a static source", () => {
    const manual = { type: "SOCKS5" as const, host: "proxy.example.com", port: 1080, password: "" };
    expect(sourceForSave(emptySourceDraft(), manual)).toEqual({ type: "SOCKS5", host: "proxy.example.com", port: 1080 });
    expect(sourceForSave(emptySourceDraft(), null)).toBeNull();
  });

  it("leaves out an empty script country and empty params", () => {
    const draft = { ...emptySourceDraft(), source: "script" as const, scriptId: "s1" };
    expect(sourceForSave(draft, null)).toEqual({ source: "script", scriptId: "s1", policy: { onLaunch: "reuse" }, gate: null });
  });

  it("names the first problem of a draft", () => {
    const provider = { ...emptySourceDraft(), source: "provider" as const };
    expect(sourceProblem(provider)).toMatch(/^Proxy country: Enter/);
    expect(sourceProblem({ ...provider, country: "USA" })).toMatch(/^Proxy country: Use a two-letter/);
    expect(sourceProblem({ ...provider, country: "US", lifetimeMinutes: "0" })).toMatch(/^Proxy lifetime/);
    expect(sourceProblem({ ...provider, country: "US", provider: "webshare", lifetimeMinutes: "0" })).toBeNull();
    const script = { ...emptySourceDraft(), source: "script" as const };
    expect(sourceProblem(script)).toBe("Proxy script: pick a script.");
    expect(sourceProblem({ ...script, scriptId: "s1", paramsText: "{" })).toMatch(/^Proxy parameters: The parameters are not valid JSON/);
    expect(sourceProblem({ ...script, scriptId: "s1" })).toBeNull();
  });
});

describe("formatLease", () => {
  const now = Date.parse("2026-11-19T12:00:00Z");

  it("gives the time left on a lease", () => {
    expect(expiresIn("2026-11-19T13:52:00Z", now)).toBe("1 h 52 min");
    expect(expiresIn("2026-11-19T12:09:30Z", now)).toBe("9 min");
    expect(expiresIn("2026-11-19T12:00:30Z", now)).toBe("under 1 min");
    expect(expiresIn("2026-11-19T11:59:00Z", now)).toBe("expired");
    expect(expiresIn(null, now)).toBe("no expiry");
  });

  it("gives the local clock time of an event", () => {
    const at = new Date(2026, 10, 19, 9, 5).toISOString();
    expect(clockTime(at)).toBe("09:05");
  });
});

describe("gate edits and lines", () => {
  it("keeps the probe and flag order of the spec", () => {
    const gate = withProbe(withProbe(defaultGate(), "ipv4", false), "ipv4", true);
    expect(gate.probes).toEqual(["ipv4", "intel", "google", "microsoft"]);
    expect(withRejectFlag({ probes: ["intel"] }, "hosting", false).intel).toEqual({ reject: ["vpn", "proxy", "tor", "datacenter"] });
  });

  it("gives one passed line, or each probe that did not pass", () => {
    const at = new Date(2026, 10, 20, 14, 2).toISOString();
    const pass = { name: "ipv4" as const, result: "pass" as const, reason: "IPv4" };
    expect(gateLines({ at, exitIp: "198.51.100.6", probes: [pass, { ...pass, name: "intel" }, { ...pass, name: "google" }, { ...pass, name: "microsoft" }], rejected: null })).toEqual([
      "at 14:02, all four probes",
    ]);
    expect(
      gateLines({
        at,
        exitIp: "198.51.100.17",
        probes: [pass, { name: "google", result: "fail", reason: "429" }, { name: "microsoft", result: "unknown", reason: "timeout after 10 s" }],
        rejected: "google: 429; microsoft: timeout after 10 s",
      }),
    ).toEqual(["google: 429", "microsoft: timeout after 10 s"]);
    expect(gateLines({ at, exitIp: null, probes: [pass], rejected: "not a mobile carrier" })).toEqual(["not a mobile carrier"]);
  });
});
