// testScript: the dry run behind POST /api/proxy-scripts/:id/test (spec 2.9). It runs
// acquire when present and one FindProxyForURL call. The result never holds a username
// or a password. A script failure becomes the error text; another failure goes up.

import { ScriptError } from "./errors.ts";
import { createScriptSource } from "./source.ts";
import type { ScriptSource, ScriptTestLease, ScriptTestOptions, ScriptTestResult } from "./types.ts";

const TEST_URL = "https://example.com/";
const TEST_HOST = "example.com";

function scriptMessage(error: unknown): string {
  if (error instanceof ScriptError) return error.message;
  throw error;
}

export async function testScript(options: ScriptTestOptions): Promise<ScriptTestResult> {
  let source: ScriptSource;
  try {
    source = await createScriptSource({ id: "script-test", source: options.source, secrets: options.secrets, params: options.params ?? {} });
  } catch (error) {
    return { lease: null, route: null, logs: [], error: scriptMessage(error) };
  }
  try {
    let lease: ScriptTestLease | null = null;
    let route: string | null = null;
    let failure: string | null = null;
    if (!source.plainPac) {
      try {
        const request = { profileId: "script-test", params: {}, ...(options.country ? { country: options.country.toUpperCase() } : {}) };
        const acquired = await source.acquire(request);
        lease = {
          type: acquired.type,
          host: acquired.host,
          port: acquired.port,
          country: acquired.country ?? null,
          expiresAt: acquired.expiresAt ?? null,
        };
      } catch (error) {
        failure = scriptMessage(error);
      }
    }
    try {
      route = await source.route(TEST_URL, TEST_HOST);
    } catch (error) {
      failure ??= scriptMessage(error);
    }
    return { lease, route, logs: source.logs(), error: failure };
  } finally {
    source.dispose();
  }
}
