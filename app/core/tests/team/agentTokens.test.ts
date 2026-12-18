// Agent token introspection of team-sharing spec 2.4 step 6 and 2.10: cached
// 10 minutes, and 24 hours while the server does not answer.

import { describe, expect, it } from "vitest";
import { createAgentTokens } from "../../src/team/agentTokens.ts";
import { createTeamAdmin } from "../../src/team/teamAdmin.ts";
import { createFakeTeamServer, ownerCore, testClock } from "./fakeTeamServer.ts";

async function setup() {
  const server = createFakeTeamServer();
  const clock = testClock();
  const owner = await ownerCore(server, clock);
  const created = await createTeamAdmin(owner).createToken({ name: "worker-desktop", roleCap: "viewer", groupIds: [], expiresInDays: 30 });
  const tokens = createAgentTokens({ http: owner.http, now: clock.now });
  const introspections = () => server.calls.filter((call) => call === "POST /v1/tokens/introspect").length;
  return { server, clock, owner, created, tokens, introspections };
}

describe("agent tokens", () => {
  it("answers the token's cap and caches it for 10 minutes", async () => {
    const { clock, owner, created, tokens, introspections } = await setup();
    const info = await tokens.introspect(created.token);
    expect(info).toMatchObject({ tokenId: created.record.id, name: "worker-desktop", userId: owner.account.userId(), cap: { roleCap: "viewer", groupIds: [] } });
    clock.advance(9 * 60_000);
    await tokens.introspect(created.token);
    expect(introspections()).toBe(1);
    clock.advance(2 * 60_000);
    await tokens.introspect(created.token);
    expect(introspections()).toBe(2);
  });

  it("works from the cache for 24 hours while the server does not answer", async () => {
    const { server, clock, created, tokens } = await setup();
    await tokens.introspect(created.token);
    server.unreachable = true;
    clock.advance(23 * 3_600_000);
    expect(await tokens.introspect(created.token)).not.toBeNull();
    clock.advance(2 * 3_600_000);
    await expect(tokens.introspect(created.token)).rejects.toMatchObject({ code: "team_offline" });
  });

  it("refuses a revoked, unknown or foreign token", async () => {
    const { owner, created, tokens } = await setup();
    await createTeamAdmin(owner).revokeToken(created.record.id);
    expect(await tokens.introspect(created.token)).toBeNull();
    expect(await tokens.introspect("avp_nope_nope")).toBeNull();
    expect(await tokens.introspect("ghp_something")).toBeNull();
  });

  it("refuses a cached token after its expiry", async () => {
    const { clock, owner, tokens } = await setup();
    const short = await createTeamAdmin(owner).createToken({ name: "short", roleCap: "viewer", groupIds: [], expiresInDays: 1 });
    expect(await tokens.introspect(short.token)).not.toBeNull();
    clock.advance(5 * 60_000);
    const expiresAt = Date.parse(short.record.expiresAt);
    clock.advance(expiresAt - clock.now().getTime() + 1000);
    expect(await tokens.introspect(short.token)).toBeNull();
  });
});
