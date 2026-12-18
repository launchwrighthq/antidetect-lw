// The fingerprint guard (automation-port spec 2.8, R14): each refused method
// gets a CDP error that names the client option, and other methods pass.

import { describe, expect, it } from "vitest";
import { guardMethod } from "../src/index.ts";

const CASES: Array<[string, string[]]> = [
  ["Target.createBrowserContext", ["browser.contexts()[0]", "browser.defaultBrowserContext()"]],
  ["Emulation.setDeviceMetricsOverride", ["defaultViewport: null", "noDefaults: true"]],
  ["Emulation.setUserAgentOverride", ["userAgent option"]],
  ["Network.setUserAgentOverride", ["userAgent option"]],
  ["Emulation.setTimezoneOverride", ["profile's own settings"]],
  ["Emulation.setLocaleOverride", ["profile's own settings"]],
  ["Emulation.setGeolocationOverride", ["profile's own settings"]],
  ["Emulation.setHardwareConcurrencyOverride", ["profile's own settings"]],
  ["Emulation.setTouchEmulationEnabled", ["profile's own settings"]],
  ["Emulation.setEmitTouchEventsForMouse", ["profile's own settings"]],
  ["Emulation.setFocusEmulationEnabled", ["noDefaults: true"]],
  ["Emulation.setAutomationOverride", ["navigator.webdriver"]],
];

describe("guardMethod", () => {
  it.each(CASES)("refuses %s with a message that names the client option", (method, names) => {
    const answer = guardMethod({ id: 1, method });
    expect(answer).not.toBeNull();
    const { error } = answer as { error: { code: number; message: string } };
    expect(error.code).toBe(-32000);
    expect(error.message).toContain(method);
    for (const name of names) expect(error.message).toContain(name);
  });

  it.each(["Runtime.enable", "Page.navigate", "Input.dispatchMouseEvent", "Emulation.setEmulatedMedia", "Target.setAutoAttach"])(
    "passes %s",
    (method) => {
      expect(guardMethod({ id: 1, method })).toBeNull();
    },
  );
});
