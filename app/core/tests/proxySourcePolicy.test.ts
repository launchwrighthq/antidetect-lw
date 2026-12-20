// readPolicy: today's three fields keep their stored defaults, a new field is stored only when
// the input sets it, and each refusal names the field and the fix.

import { describe, expect, it } from "vitest";
import { readPolicy, sourceConfigFromInput } from "../src/proxySourceConfig.ts";

const DEFAULTS = { onLaunch: "reuse", leadSeconds: 60, maxAttempts: 3 };

describe("readPolicy", () => {
  it("stores the three old fields with their defaults and no new field when the input sets none", () => {
    expect(readPolicy(undefined)).toEqual(DEFAULTS);
    expect(readPolicy({})).toEqual(DEFAULTS);
    expect(readPolicy({ maxAttempts: 5 })).toEqual({ ...DEFAULTS, maxAttempts: 5 });
    const config = sourceConfigFromInput({ source: "provider", provider: "webshare", account: "team-b", country: "us" });
    expect(config.policy).toEqual(DEFAULTS);
    expect(Object.keys(config.policy)).not.toContain("recovery");
  });

  it("stores each new field that the input sets, and only those", () => {
    expect(readPolicy({ onFault: "same" })).toEqual({ ...DEFAULTS, onFault: "same" });
    expect(readPolicy({ recovery: false })).toEqual({ ...DEFAULTS, recovery: false });
    expect(readPolicy({ recoverySeconds: 5, recoveryMaxSeconds: 3600 })).toEqual({ ...DEFAULTS, recoverySeconds: 5, recoveryMaxSeconds: 3600 });
    expect(readPolicy({ recoveryMaxSeconds: 30 })).toEqual({ ...DEFAULTS, recoveryMaxSeconds: 30 });
    expect(readPolicy({ onLaunch: "fresh", onFault: "next", recovery: true, recoverySeconds: 60, recoveryMaxSeconds: 60 })).toEqual({
      onLaunch: "fresh",
      leadSeconds: 60,
      maxAttempts: 3,
      onFault: "next",
      recovery: true,
      recoverySeconds: 60,
      recoveryMaxSeconds: 60,
    });
  });

  it("refuses a bad new field with a message that names the field and the fix", () => {
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ onFault: "retry" }, /proxy.policy.onFault is "retry"; use "same" or "next"/],
      [{ recovery: "on" }, /proxy.policy.recovery is "on"; use true or false/],
      [{ recoverySeconds: 4 }, /proxy.policy.recoverySeconds is 4; use a whole number of seconds from 5 to 3600/],
      [{ recoverySeconds: 3601 }, /recoverySeconds is 3601/],
      [{ recoverySeconds: 7.5 }, /recoverySeconds is 7.5/],
      [{ recoveryMaxSeconds: 29 }, /proxy.policy.recoveryMaxSeconds is 29; use a whole number of seconds from 30 to 3600/],
      [{ recoverySeconds: 120, recoveryMaxSeconds: 60 }, /recoveryMaxSeconds is 60; use a whole number of seconds from 120 to 3600/],
      [{ recoveryMaxSeconds: 3601 }, /recoveryMaxSeconds is 3601/],
    ];
    for (const [policy, message] of cases) expect(() => readPolicy(policy), JSON.stringify(policy)).toThrow(message);
  });

  it("keeps the old refusals of onLaunch, leadSeconds and maxAttempts", () => {
    expect(() => readPolicy({ onLaunch: "later" })).toThrow('proxy.policy.onLaunch is "later"; use "reuse" or "fresh"');
    expect(() => readPolicy({ leadSeconds: -1 })).toThrow("proxy.policy.leadSeconds is -1; use 0 or more seconds");
    expect(() => readPolicy({ maxAttempts: 11 })).toThrow("proxy.policy.maxAttempts is 11; use a whole number from 1 to 10");
    expect(() => readPolicy([])).toThrow("proxy.policy is not an object");
  });
});
