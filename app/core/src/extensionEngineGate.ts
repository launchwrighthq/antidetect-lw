// The extension automation state of one running engine (extension-automation
// spec 2.2, R4). The core sends setExtensionAutomation after the launch
// handshake. An engine build before the method answers unknown_method, a build
// with no automation endpoint answers NO_AUTOMATION_ENDPOINT, and the session is
// then "missing": every extension method fails with
// engine_without_extension_automation.

import { EngineCallError, isUnknownMethod, NO_AUTOMATION_ENDPOINT_CODE, type AutomationClient } from "@antidetect/engine-host";

export type ExtensionAutomationEngine = "ready" | "missing";

export const ENGINE_WITHOUT_EXTENSION_AUTOMATION = "engine_without_extension_automation";

export function engineWithoutExtensionAutomation(method: string): EngineCallError {
  return new EngineCallError(
    ENGINE_WITHOUT_EXTENSION_AUTOMATION,
    `${method} needs extension automation, and the engine of this profile has none; update the engine and launch the profile again`,
  );
}

// The engine build has no such method, or no automation endpoint at all.
export function lacksEngineMethod(error: unknown): boolean {
  return isUnknownMethod(error) || (error instanceof EngineCallError && error.code === NO_AUTOMATION_ENDPOINT_CODE);
}

// Sends the switch value. Any other error goes up.
export async function sendExtensionAutomation(
  automation: Pick<AutomationClient, "setExtensionAutomation">,
  enabled: boolean,
): Promise<ExtensionAutomationEngine> {
  try {
    await automation.setExtensionAutomation(enabled);
    return "ready";
  } catch (error) {
    if (lacksEngineMethod(error)) return "missing";
    throw error;
  }
}

// Runs one extension engine call. A "missing" engine refuses it before the
// call, and an engine that lacks the method is marked "missing".
export async function gatedExtensionCall<T>(
  method: string,
  engine: { extensionAutomationEngine?: ExtensionAutomationEngine },
  call: () => Promise<T>,
): Promise<T> {
  if (engine.extensionAutomationEngine === "missing") throw engineWithoutExtensionAutomation(method);
  try {
    return await call();
  } catch (error) {
    if (!lacksEngineMethod(error)) throw error;
    engine.extensionAutomationEngine = "missing";
    throw engineWithoutExtensionAutomation(method);
  }
}
