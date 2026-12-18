// The account rules on the UI side (proxy screen spec 2.3).

import { describe, expect, it } from "vitest";
import { labelError, leaseSecretNames, slugError, slugFromLabel } from "../src/app/proxyAccounts.ts";

describe("proxyAccounts", () => {
  it("makes a slug from a label", () => {
    expect(slugFromLabel("Team B")).toBe("team-b");
    expect(slugFromLabel("  Ops / EU #2  ")).toBe("ops-eu-2");
    expect(slugFromLabel("x".repeat(40))).toHaveLength(32);
  });

  it("checks the slug pattern, default and a taken slug", () => {
    expect(slugError("team-b", [])).toBeNull();
    expect(slugError("-team", [])).toMatch(/lowercase letters/);
    expect(slugError("team.b", [])).toMatch(/lowercase letters/);
    expect(slugError("default", [])).toMatch(/Default account/);
    expect(slugError("team-b", ["default", "team-b"])).toMatch(/already has the slug team-b/);
  });

  it("checks the label length", () => {
    expect(labelError("Team B")).toBeNull();
    expect(labelError("  ")).not.toBeNull();
    expect(labelError("x".repeat(65))).not.toBeNull();
  });

  it("names the lease secrets of the Default account and of an added account", () => {
    expect(leaseSecretNames("webshare", "default")).toEqual(["webshare.apiKey"]);
    expect(leaseSecretNames("webshare", "team-b")).toEqual(["webshare.team-b.apiKey"]);
    expect(leaseSecretNames("iproyal", "team-b")).toEqual(["iproyal.team-b.username", "iproyal.team-b.password"]);
  });
});
