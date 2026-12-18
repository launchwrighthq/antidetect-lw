// The extension policy of the fake engine (extension-settings spec 2.2, 2.3).
// It reads the file of --antidetect-extension-policy once, as the engine
// provider does, and records each setExtensionPolicy call, so a core test can
// assert both.

import { readFileSync } from "node:fs";
import { UNKNOWN_METHOD_CODE, type ExtensionPolicy, type Ok, type SetExtensionPolicyParams } from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import { FAKE_ENGINE_SWITCH_PREFIX } from "./loadedExtensions.ts";

// setExtensionPolicy answers unknown_method, as an engine build before the method.
export const NO_EXTENSION_POLICY_SWITCH = `${FAKE_ENGINE_SWITCH_PREFIX}no-extension-policy`;

// The test-only request that reads the record. It is not in ENGINE_METHODS.
export const FAKE_EXTENSION_POLICY_METHOD = "fakeExtensionPolicy";

const EXTENSION_ID = /^[a-p]{32}$/;

export interface ExtensionPolicyRecord {
  // The value of --antidetect-extension-policy, or null with no switch.
  switchPath: string | null;
  // The file content that the provider took, or null with no switch or a bad file.
  launchPolicy: ExtensionPolicy | null;
  // Each setExtensionPolicy policy, in call order.
  calls: ExtensionPolicy[];
  // The bundle that the provider holds now.
  policy: ExtensionPolicy;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// The provider keeps each valid id with an object value and skips the rest.
function validEntries(policy: Record<string, unknown>): ExtensionPolicy {
  const kept: ExtensionPolicy = {};
  for (const [id, values] of Object.entries(policy)) {
    if (EXTENSION_ID.test(id) && isObject(values)) kept[id] = structuredClone(values);
    else process.stderr.write(`fake-engine: extension policy skips ${JSON.stringify(id)}\n`);
  }
  return kept;
}

// A missing or bad file gives one error line and an empty bundle; the engine starts.
function readPolicyFile(path: string): ExtensionPolicy | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isObject(parsed)) throw new Error("the file is not a JSON object");
    return validEntries(parsed);
  } catch (error) {
    process.stderr.write(`fake-engine: extension policy ${path}: ${error instanceof Error ? error.message : String(error)}\n`);
    return null;
  }
}

export class ExtensionPolicyState {
  private readonly launchPolicy: ExtensionPolicy | null;
  private readonly calls: ExtensionPolicy[] = [];
  private policy: ExtensionPolicy;

  constructor(
    private readonly switchPath: string | null,
    private readonly available: boolean,
  ) {
    this.launchPolicy = switchPath === null ? null : readPolicyFile(switchPath);
    this.policy = this.launchPolicy ?? {};
  }

  set(params: SetExtensionPolicyParams): Ok {
    if (!this.available) throw new EngineRpcError(UNKNOWN_METHOD_CODE, "unknown method setExtensionPolicy");
    if (!isObject(params?.policy)) throw new EngineRpcError("invalid_params", "policy must be an object of extension ids");
    this.calls.push(structuredClone(params.policy) as ExtensionPolicy);
    this.policy = validEntries(params.policy);
    return { ok: true };
  }

  record(): ExtensionPolicyRecord {
    return {
      switchPath: this.switchPath,
      launchPolicy: this.launchPolicy,
      calls: structuredClone(this.calls),
      policy: structuredClone(this.policy),
    };
  }
}
