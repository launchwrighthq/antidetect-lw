// The team routes of HttpCoreClient (team-sharing spec 2.3, 2.11): each method reaches its
// core route, every request carries x-antidetect-via: ui, and an error body gives its code.

import { describe, expect, it, vi } from "vitest";
import { CoreApiError, HttpCoreClient } from "../../src/api/client.ts";

type Call = [string, RequestInit | undefined];

function setup(body: unknown = {}, status = 200) {
  const fetchImpl = vi.fn(async () => new Response(status === 204 ? null : JSON.stringify(body), { status }));
  const client = new HttpCoreClient({ fetchImpl: fetchImpl as unknown as typeof fetch });
  const last = (): { url: string; method: string; body: unknown; headers: Record<string, string> } => {
    const [url, init] = fetchImpl.mock.calls.at(-1) as unknown as Call;
    return {
      url,
      method: init?.method ?? "",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      headers: (init?.headers ?? {}) as Record<string, string>,
    };
  };
  return { client, last };
}

describe("HttpCoreClient team routes", () => {
  it("sends x-antidetect-via: ui on every request", async () => {
    const { client, last } = setup([]);
    await client.listProfiles();
    expect(last().headers["x-antidetect-via"]).toBe("ui");
    await client.takeoverProfile("p 1", true);
    expect(last().headers).toMatchObject({ "x-antidetect-via": "ui", "content-type": "application/json" });
  });

  it.each([
    ["getTeamStatus", [], "GET", "/api/team", undefined],
    ["connectTeam", ["https://t"], "POST", "/api/team/connect", { serverUrl: "https://t" }],
    ["signInTeam", [{ email: "a", password: "b", machineName: "m" }], "POST", "/api/team/sign-in", { email: "a", password: "b", machineName: "m" }],
    ["joinTeam", [{ email: "a", password: "b", machineName: "m", serverUrl: "https://t", inviteCode: "i" }], "POST", "/api/team/join", { email: "a", password: "b", machineName: "m", serverUrl: "https://t", inviteCode: "i" }],
    ["setupTeam", [{ email: "a", password: "b", machineName: "m", serverUrl: "https://t", setupToken: "s" }], "POST", "/api/team/setup", { email: "a", password: "b", machineName: "m", serverUrl: "https://t", setupToken: "s" }],
    ["signOutTeam", [], "POST", "/api/team/sign-out", undefined],
    ["recoverTeam", ["CODE"], "POST", "/api/team/recover", { recoveryCode: "CODE" }],
    ["listTeamMembers", [], "GET", "/api/team/members", undefined],
    ["updateTeamMember", ["u1", { role: "admin" }], "PATCH", "/api/team/members/u1", { role: "admin" }],
    ["setTeamMemberGrants", ["u1", [{ groupId: "g", level: "viewer" }]], "PUT", "/api/team/members/u1/grants", { grants: [{ groupId: "g", level: "viewer" }] }],
    ["createTeamInvite", ["member"], "POST", "/api/team/invites", { role: "member" }],
    ["listTeamGroups", [], "GET", "/api/team/groups", undefined],
    ["createTeamGroup", ["Sales"], "POST", "/api/team/groups", { name: "Sales" }],
    ["listTeamMachines", [], "GET", "/api/team/machines", undefined],
    ["approveTeamMachine", ["m1"], "POST", "/api/team/machines/m1/approve", undefined],
    ["revokeTeamMachine", ["m1"], "POST", "/api/team/machines/m1/revoke", undefined],
    ["listAgentTokens", [], "GET", "/api/team/tokens", undefined],
    ["shareProfile", ["p1", "g1"], "POST", "/api/profiles/p1/share", { groupId: "g1" }],
    ["takeoverProfile", ["p1", false], "POST", "/api/profiles/p1/takeover", {}],
    ["takeoverProfile", ["p1", true], "POST", "/api/profiles/p1/takeover", { force: true }],
    ["resolveSyncConflict", ["p1", "mine"], "POST", "/api/profiles/p1/sync/resolve", { keep: "mine" }],
    ["listRevisions", ["p1"], "GET", "/api/profiles/p1/revisions", undefined],
    ["restoreRevision", ["p1", 7], "POST", "/api/profiles/p1/revisions/7/restore", undefined],
    ["checkoutProfile", ["p1", 5], "POST", "/api/profiles/p1/checkout", { days: 5 }],
    ["checkinProfile", ["p1"], "POST", "/api/profiles/p1/checkin", undefined],
    ["cancelCheckout", ["p1"], "POST", "/api/profiles/p1/checkout/cancel", undefined],
    ["listActivity", [{ user: "a@b", action: "profile.launched", from: "" }], "GET", "/api/activity?user=a%40b&action=profile.launched", undefined],
  ] as const)("%s reaches %s %s", async (method, args, verb, url, body) => {
    const { client, last } = setup({});
    await (client[method] as (...values: unknown[]) => Promise<unknown>)(...args);
    expect(last()).toMatchObject({ method: verb, url, body });
  });

  it("deletes members and tokens with 204", async () => {
    const { client, last } = setup(null, 204);
    await client.removeTeamMember("u1");
    expect(last()).toMatchObject({ method: "DELETE", url: "/api/team/members/u1" });
    await client.revokeAgentToken("t1");
    expect(last()).toMatchObject({ method: "DELETE", url: "/api/team/tokens/t1" });
  });

  it("builds the CSV link with the filters", () => {
    const { client } = setup();
    expect(client.activityCsvUrl({ machine: "laptop", cursor: "" })).toBe("/api/activity.csv?machine=laptop");
  });

  it("reads the code and fields of a locked_elsewhere error", async () => {
    const { client } = setup(
      { message: "locked on linux-desktop", code: "locked_elsewhere", machineName: "linux-desktop", userName: "Alice", since: "t" },
      409,
    );
    const error = await client.launchProfile("p1").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CoreApiError);
    expect(error).toMatchObject({
      status: 409,
      message: "locked on linux-desktop",
      code: "locked_elsewhere",
      fields: { machineName: "linux-desktop", userName: "Alice", since: "t" },
    });
  });
});
