// The fingerprint guard (automation-port spec 2.8, D8, Q5). The core answers
// these CDP methods with an error and never forwards them: each one overrides a
// surface of the device config or opens a second identity. The message names
// the client option that avoids the call.

import type { CdpAnswer, CdpRequest } from "./cdpBridge.ts";

// The JSON-RPC server error range that Chrome itself answers with.
export const REFUSED_CODE = -32000;

const PROFILE_SETTINGS = "Use the profile's own settings: the engine already holds this value from the device config.";

const REFUSALS: Readonly<Record<string, string>> = {
  "Target.createBrowserContext":
    "A second browser context has other cookies and another viewport. Use browser.contexts()[0] (Playwright) or browser.defaultBrowserContext() (Puppeteer).",
  "Emulation.setDeviceMetricsOverride":
    "It contradicts the screen and window of the device config. Connect with defaultViewport: null (Puppeteer) or noDefaults: true (Playwright).",
  "Emulation.setUserAgentOverride":
    "It contradicts the spoofed User-Agent and client hints. Leave the userAgent option unset.",
  "Network.setUserAgentOverride":
    "It contradicts the spoofed User-Agent and client hints. Leave the userAgent option unset.",
  "Emulation.setTimezoneOverride": PROFILE_SETTINGS,
  "Emulation.setLocaleOverride": PROFILE_SETTINGS,
  "Emulation.setGeolocationOverride": PROFILE_SETTINGS,
  "Emulation.setHardwareConcurrencyOverride": PROFILE_SETTINGS,
  "Emulation.setTouchEmulationEnabled": PROFILE_SETTINGS,
  "Emulation.setEmitTouchEventsForMouse": PROFILE_SETTINGS,
  "Emulation.setFocusEmulationEnabled":
    "A page would read focus that a person does not have. Connect with noDefaults: true (Playwright).",
  "Emulation.setAutomationOverride": "navigator.webdriver comes from the profile and stays false.",
};

export function isRefusedMethod(method: string): boolean {
  return Object.hasOwn(REFUSALS, method);
}

// null means the method passes to the engine.
export function guardMethod(request: CdpRequest): CdpAnswer | null {
  const reason = isRefusedMethod(request.method) ? REFUSALS[request.method] : undefined;
  if (reason === undefined) return null;
  return {
    error: { code: REFUSED_CODE, message: `${request.method} is refused on an antidetect profile. ${reason}` },
  };
}
