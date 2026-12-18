// An MCP tool call acts as the caller of that request (team-sharing spec 2.4
// steps 6 and 7, R112). A member token cannot export a team profile's cookies
// while the owner is signed in, a loopback call with no token acts as the
// signed-in user, and each event logs via "mcp" with the token.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import { createMcpServerHost, createToolDispatcher, type ControllerResolver, type EngineController, type McpServerHandle } from "@antidetect/mcp";
import { openDatabase, type BrowserProfile } from "@antidetect/profiles";
import { createInMemoryKeychain } from "@antidetect/proxy";
import { CookieImportStore } from "../../src/cookieImportStore.ts";
import type { LaunchedSession } from "../../src/sessionManager.ts";
import { createAgentTokens } from "../../src/team/agentTokens.ts";
import { currentRequestActor } from "../../src/team/requestActor.ts";
import { createTeamAdmin } from "../../src/team/teamAdmin.ts";
import { createMcpAuthorize, systemActor, type TeamActor } from "../../src/team/teamAuth.ts";
import { TeamCookieService } from "../../src/team/teamCookieService.ts";
import type { TeamProfileRow } from "../../src/team/teamProfileStore.ts";
import { createFakeTeamServer, ownerCore } from "./fakeTeamServer.ts";

const PROFILE = "team-1";

const resolver: ControllerResolver = {
  resolve: (profile) => ({ id: profile ?? PROFILE, controller: {} as EngineController }),
  list: () => [],
};

let handle: McpServerHandle | null = null;
let client: Client | null = null;

afterEach(async () => {
  await client?.close();
  await handle?.close();
  client = null;
  handle = null;
});

// The identity and the event actor read the request actor as buildCore wires them.
async function teamMcp() {
  const server = createFakeTeamServer();
  const owner = await ownerCore(server);
  const groupId = server.state.groups[0]!.id;
  const admin = createTeamAdmin(owner);
  const member = await admin.createToken({ name: "worker-desktop", roleCap: "member", groupIds: [groupId], expiresInDays: 30 });
  const adminToken = await admin.createToken({ name: "ops-bot", roleCap: "admin", groupIds: [groupId], expiresInDays: 30 });
  const actors: TeamActor[] = [];
  const session = { automation: { getCookies: async () => [] } } as unknown as LaunchedSession;
  const cookies = new TeamCookieService(
    {
      profiles: { get: async (id: string) => ({ id, name: "Team one" }) as BrowserProfile },
      sessions: { get: () => session, isLaunching: () => false },
      store: new CookieImportStore(openDatabase(":memory:"), createInMemoryKeychain()),
      proxyStore: { record: () => null },
    },
    {
      store: { get: (id: string) => (id === PROFILE ? ({ profileId: id, teamGroupId: groupId } as TeamProfileRow) : null) },
      identity: { isOnline: () => true, subject: () => currentRequestActor()?.subject ?? owner.account.subject() },
      activity: { record: () => actors.push(currentRequestActor() ?? systemActor(owner.account)) },
    },
  );
  handle = await createMcpServerHost(createToolDispatcher(resolver, { cookieFiles: cookies })).start({
    enabled: true,
    port: 0,
    authorize: createMcpAuthorize({ account: owner.account, tokens: createAgentTokens({ http: owner.http }) }),
  });
  return { owner, member, adminToken, actors };
}

async function exportCookies(token: string | null): Promise<CallToolResult> {
  const headers: Record<string, string> = token === null ? {} : { authorization: `Bearer ${token}` };
  client = new Client({ name: "mcp-actor-test", version: "0.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${handle!.address!.port}/mcp`), { requestInit: { headers } }));
  const result = (await client.callTool({ name: "export_cookies", arguments: { profile: PROFILE, format: "json" } })) as CallToolResult;
  await client.close();
  client = null;
  return result;
}

describe("MCP request actor (R112)", () => {
  it("caps a member token below a cookie export while the owner is signed in", async () => {
    const { member, actors } = await teamMcp();
    const result = await exportCookies(member.token);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("forbidden_role");
    expect(actors).toEqual([]);
  });

  it("logs an admin token's export as that token via mcp", async () => {
    const { owner, adminToken, actors } = await teamMcp();
    const result = await exportCookies(adminToken.token);
    expect(result.isError).toBeFalsy();
    expect(actors).toEqual([
      expect.objectContaining({ userId: owner.account.userId(), tokenId: adminToken.record.id, tokenName: "ops-bot", via: "mcp" }),
    ]);
  });

  it("acts as the signed-in user on loopback with no token, logged via mcp", async () => {
    const { owner, actors } = await teamMcp();
    const result = await exportCookies(null);
    expect(result.isError).toBeFalsy();
    expect(actors).toEqual([expect.objectContaining({ userId: owner.account.userId(), tokenId: null, via: "mcp", subject: owner.account.subject() })]);
  });
});
