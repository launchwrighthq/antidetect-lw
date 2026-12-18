// The Allow agents switch (app spec D26, R32) on the MCP endpoint of a running
// core with the fake engine: a profile with the switch off is refused and left
// out of list_profiles, and the switch on lets the agent drive it.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ProfileInfo } from "@antidetect/mcp";
import type { ProfileSummary } from "../src/index.ts";
import { AGENTS_ALLOWED, postJson, requestJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

function text(result: CallToolResult): string {
  const first = result.content[0];
  return first?.type === "text" ? first.text : "";
}

describe("Allow agents on the MCP endpoint", { timeout: 30_000 }, () => {
  let dir: string;
  let harness: CoreHarness;
  let mcp: Client;

  async function launched(name: string, options?: Record<string, unknown>): Promise<ProfileSummary> {
    const profile = await postJson<ProfileSummary>(harness.base, "/api/profiles", { name, deviceProfileId: "dev-desktop", ...(options ? { options } : {}) });
    await postJson(harness.base, `/api/profiles/${profile.id}/launch`);
    return profile;
  }

  async function call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    return (await mcp.callTool({ name, arguments: args })) as CallToolResult;
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-allow-agents-"));
    harness = await startCoreHarness(dir);
    mcp = new Client({ name: "allow-agents-test", version: "0.0.0" });
    const address = harness.addresses.mcp!;
    await mcp.connect(new StreamableHTTPClientTransport(new URL(`http://${address.host}:${address.port}/mcp`)));
  });

  afterEach(async () => {
    await mcp.close();
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("refuses a profile with the switch off, by id, by name and as the focused profile", async () => {
    const closed = await launched("Closed");
    const refusal = `agents_not_allowed: profile "Closed" (${closed.id}) does not allow agents; turn on "Allow agents to drive this profile" in its editor, Automation group`;
    for (const args of [{ profile: closed.id }, { profile: "Closed" }, {}]) {
      const result = await call("snapshot", args);
      expect(result.isError).toBe(true);
      expect(text(result)).toBe(refusal);
    }
  });

  it("lists and drives only the profiles with the switch on", async () => {
    await launched("Closed");
    const open = await launched("Open", AGENTS_ALLOWED);
    const listed = (await call("list_profiles", { launched: "all" })).structuredContent as { profiles: ProfileInfo[] };
    expect(listed.profiles.map((profile) => profile.name)).toEqual(["Open"]);
    const snapshot = await call("snapshot", { profile: open.id });
    expect(snapshot.isError, text(snapshot)).toBeFalsy();
  });

  it("follows the switch at once when the editor turns it on", async () => {
    const profile = await launched("Later");
    expect((await call("snapshot", { profile: profile.id })).isError).toBe(true);
    const patched = await requestJson(harness.base, "PATCH", `/api/profiles/${profile.id}`, { options: AGENTS_ALLOWED });
    expect(patched.status).toBe(200);
    const snapshot = await call("snapshot", { profile: profile.id });
    expect(snapshot.isError, text(snapshot)).toBeFalsy();
  });
});
