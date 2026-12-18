import { describe, expect, it } from "vitest";
import { GateConfigError, resolveGate, validateGateConfig } from "../src/gate/config.ts";

const scriptGate = { probes: ["ipv4" as const, "google" as const] };

describe("resolveGate", () => {
  it("takes the profile gate over the script gate", () => {
    expect(resolveGate({ probes: ["microsoft"] }, scriptGate)).toEqual({ probes: ["microsoft"] });
  });

  it("falls back to the script gate when the profile has none", () => {
    expect(resolveGate(null, scriptGate)).toEqual(scriptGate);
    expect(resolveGate(undefined, null)).toBeNull();
  });

  it("turns the gate off for a profile gate with no probes, also over a script gate", () => {
    expect(resolveGate({ probes: [] }, scriptGate)).toBeNull();
  });
});

describe("validateGateConfig", () => {
  it("refuses an unknown probe and names the field", () => {
    expect(() => validateGateConfig({ probes: ["spur"] }, "proxy.gate")).toThrow(GateConfigError);
    expect(() => validateGateConfig({ probes: ["spur"] }, "proxy.gate")).toThrow(/proxy\.gate\.probes/);
  });

  it("accepts an empty probe list", () => {
    expect(validateGateConfig({ probes: [] }, "proxy.gate")).toEqual({ probes: [] });
  });
});
