// parseScript: the check that runs when a script is saved (spec 2.9). It evaluates the
// script once in a throwaway sandbox and reads its meta and hooks.

import { loadScript, resolveLimits } from "./load.ts";
import { ScriptError } from "./errors.ts";
import type { SandboxHost } from "./sandbox.ts";
import type { ParsedScript } from "./types.ts";

// The top level of a script has no ctx, so only alert reaches the host. Its lines are dropped.
const PARSE_HOST: SandboxHost = {
  secret: () => {
    throw new ScriptError("ctx.secret is not available while the script loads.");
  },
  randomString: () => {
    throw new ScriptError("ctx.randomString is not available while the script loads.");
  },
  now: () => Date.now(),
  log: () => undefined,
};

export async function parseScript(source: string): Promise<ParsedScript> {
  const { sandbox, parsed } = await loadScript(source, PARSE_HOST, resolveLimits(undefined), (text) => text);
  sandbox.dispose();
  return parsed;
}
