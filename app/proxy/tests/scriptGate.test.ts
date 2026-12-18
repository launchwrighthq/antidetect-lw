import type { IpIntel } from "@antidetect/contracts";
import { afterEach, describe, expect, it } from "vitest";
import type { GateReport } from "../src/gate/types.ts";
import type { SecretReader } from "../src/lease/types.ts";
import { createScriptSource, parseScript, ScriptError, type ScriptSource } from "../src/script/index.ts";

const GATED_META = `
var meta = {
  name: "Gated",
  upstreamHosts: ["geo.iproyal.com"],
  secrets: [],
  params: { carrier: "mobile" },
  gate: {
    probes: ["ipv4", "intel", "google", "microsoft"],
    intel: { reject: ["vpn", "hosting"] },
    onUnknown: { google: "pass" }
  }
};
function acquire(ctx, request) { return { type: "HTTP", host: "geo.iproyal.com", port: 12321 }; }
`;

const REPORT: GateReport = {
  at: "2026-11-20T12:00:00.000Z",
  exitIp: "203.0.113.7",
  probes: [{ name: "google", result: "pass", reason: "200" }],
  rejected: null,
};

const INTEL = { connection: "residential", vpn: false } as unknown as IpIntel;

function withAccept(body: string): string {
  return `${GATED_META}\nfunction accept(ctx, report) { ${body} }`;
}

const noSecrets: SecretReader = { get: async () => null };
const sources: ScriptSource[] = [];

afterEach(() => {
  while (sources.length > 0) sources.pop()?.dispose();
});

async function source(script: string): Promise<ScriptSource> {
  const created = await createScriptSource({ id: "gate", source: script, secrets: noSecrets });
  sources.push(created);
  return created;
}

describe("meta.gate", () => {
  it("parses a gate config into the meta", async () => {
    const parsed = await parseScript(GATED_META);
    expect(parsed.meta?.gate).toEqual({
      probes: ["ipv4", "intel", "google", "microsoft"],
      intel: { reject: ["vpn", "hosting"] },
      onUnknown: { google: "pass" },
    });
    expect(parsed.hasAccept).toBe(false);
  });

  it("refuses a script that names an unknown probe", async () => {
    const script = GATED_META.replace('"microsoft"]', '"spur"]');
    const refused = parseScript(script);
    await expect(refused).rejects.toBeInstanceOf(ScriptError);
    await expect(refused).rejects.toThrow('meta.gate.probes holds "spur", which is not one of ipv4, intel, google, microsoft.');
  });

  it("refuses a gate that is not an object", async () => {
    await expect(parseScript(GATED_META.replace(/gate: \{[\s\S]*?\n {2}\}\n/, 'gate: "on"\n'))).rejects.toThrow(/meta\.gate is not an object/);
  });

  it("keeps gate null for a script without meta.gate", async () => {
    const parsed = await parseScript(GATED_META.replace(/,\n {2}gate: \{[\s\S]*?\n {2}\}\n/, "\n"));
    expect(parsed.meta?.gate).toBeNull();
  });
});

describe("accept", () => {
  it("accepts every report when the script has no accept", async () => {
    const gated = await source(GATED_META);
    expect(await gated.accept(REPORT, INTEL)).toBe(true);
  });

  it("returns true when accept returns true", async () => {
    const gated = await source(withAccept("return true;"));
    expect(await gated.accept(REPORT, INTEL)).toBe(true);
  });

  it("passes the report, the intel and the params to accept", async () => {
    const gated = await source(
      withAccept('if (report.intel.connection !== ctx.params.carrier) return "not " + ctx.params.carrier + " on " + report.exitIp + " (" + report.probes[0].name + ")"; return true;'),
    );
    expect(await gated.accept(REPORT, INTEL)).toBe("not mobile on 203.0.113.7 (google)");
    expect(await gated.accept(REPORT, { ...INTEL, connection: "mobile" } as IpIntel)).toBe(true);
  });

  it("gives accept a null intel when no intel source answered", async () => {
    const gated = await source(withAccept('return report.intel === null ? "no intel" : true;'));
    expect(await gated.accept(REPORT, null)).toBe("no intel");
  });

  it("rejects with the message of an exception", async () => {
    const gated = await source(withAccept('throw new Error("carrier unknown");'));
    expect(await gated.accept(REPORT, INTEL)).toBe("accept threw Error: carrier unknown");
  });

  it("rejects with a reason that names any other value", async () => {
    const gated = await source(withAccept("return 42;"));
    expect(await gated.accept(REPORT, INTEL)).toBe("accept returned 42. Return true to accept or a reason string to reject.");
    const empty = await source(withAccept("return false;"));
    expect(await empty.accept(REPORT, INTEL)).toBe("accept returned false. Return true to accept or a reason string to reject.");
  });

  it("rejects when accept runs past the lifecycle deadline", async () => {
    const gated = await createScriptSource({ id: "slow", source: withAccept("for (;;) {}"), secrets: noSecrets, limits: { lifecycleMs: 50 } });
    sources.push(gated);
    expect(await gated.accept(REPORT, INTEL)).toBe("accept ran past its 50 ms limit. Make the script return sooner.");
  });

  it("gives accept no network, file system or timers", async () => {
    const gated = await source(withAccept('return [typeof fetch, typeof require, typeof setTimeout, typeof XMLHttpRequest].join(",");'));
    expect(await gated.accept(REPORT, INTEL)).toBe("undefined,undefined,undefined,undefined");
  });

  it("reports hasAccept on parse", async () => {
    expect((await parseScript(withAccept("return true;"))).hasAccept).toBe(true);
  });
});
