import { describe, expect, it, vi } from "vitest";
import { CoreApiError, HttpCoreClient } from "../src/api/client.ts";

type FetchArgs = [input: string, init?: RequestInit];

function setup(body: unknown = {}, status = 200) {
  const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(async () =>
    status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
  );
  const client = new HttpCoreClient({ fetchImpl: fetchImpl as unknown as typeof fetch });
  const sent = () => {
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    return { url, method: init?.method, body: init?.body === undefined ? undefined : JSON.parse(init.body as string) };
  };
  return { client, sent };
}

const listInput = { name: "UK news", country: "GB", sites: [{ url: "https://www.bbc.co.uk/news", theme: "news" as const }] };

describe("HttpCoreClient warm-up routes (warm-up spec 2.14)", () => {
  it.each([
    ["listWarmupSiteLists", (c: HttpCoreClient) => c.listWarmupSiteLists(), "GET", "/api/warmup/site-lists", undefined],
    ["getWarmupSiteList", (c: HttpCoreClient) => c.getWarmupSiteList("builtin:DE"), "GET", "/api/warmup/site-lists/builtin%3ADE", undefined],
    ["createWarmupSiteList", (c: HttpCoreClient) => c.createWarmupSiteList(listInput), "POST", "/api/warmup/site-lists", listInput],
    ["updateWarmupSiteList", (c: HttpCoreClient) => c.updateWarmupSiteList("ul-1", listInput), "PUT", "/api/warmup/site-lists/ul-1", listInput],
    ["checkWarmup", (c: HttpCoreClient) => c.checkWarmup({ profileIds: ["p1"], days: 3 }), "POST", "/api/warmup/check", { profileIds: ["p1"], days: 3 }],
    ["createWarmupPlan", (c: HttpCoreClient) => c.createWarmupPlan({ profileIds: ["p1", "p2"] }), "POST", "/api/warmup/plans", { profileIds: ["p1", "p2"] }],
    ["listWarmupPlans", (c: HttpCoreClient) => c.listWarmupPlans(), "GET", "/api/warmup/plans", undefined],
    ["getWarmupPlan", (c: HttpCoreClient) => c.getWarmupPlan("plan 1"), "GET", "/api/warmup/plans/plan%201", undefined],
    ["pauseWarmupPlan", (c: HttpCoreClient) => c.pauseWarmupPlan("plan-1"), "POST", "/api/warmup/plans/plan-1/pause", {}],
    ["resumeWarmupPlan", (c: HttpCoreClient) => c.resumeWarmupPlan("plan-1", "p1"), "POST", "/api/warmup/plans/plan-1/resume", { profileId: "p1" }],
    ["stopWarmupPlan", (c: HttpCoreClient) => c.stopWarmupPlan("plan-1", "p2"), "POST", "/api/warmup/plans/plan-1/stop", { profileId: "p2" }],
    ["listWarmupEvents", (c: HttpCoreClient) => c.listWarmupEvents("plan-1"), "GET", "/api/warmup/plans/plan-1/events", undefined],
    [
      "listWarmupEvents with a query",
      (c: HttpCoreClient) => c.listWarmupEvents("plan-1", { profileId: "p1", after: "e-9", limit: 50 }),
      "GET",
      "/api/warmup/plans/plan-1/events?profileId=p1&after=e-9&limit=50",
      undefined,
    ],
  ] as const)("%s hits %s %s", async (_name, call, method, url, body) => {
    const { client, sent } = setup();
    await call(client);
    expect(sent()).toEqual({ url, method, body });
  });

  it("deletes a site list with DELETE and reads the 204 as empty", async () => {
    const { client, sent } = setup(undefined, 204);
    await expect(client.deleteWarmupSiteList("ul-1")).resolves.toBeUndefined();
    expect(sent()).toEqual({ url: "/api/warmup/site-lists/ul-1", method: "DELETE", body: undefined });
  });

  it("builds the screenshot URL of a stop event on the base URL", () => {
    const client = new HttpCoreClient({ baseUrl: "http://127.0.0.1:4765/api/", fetchImpl: vi.fn() as unknown as typeof fetch });
    expect(client.warmupScreenshotUrl("e 5")).toBe("http://127.0.0.1:4765/api/warmup/events/e%205/screenshot");
  });

  it("carries the code and the verdicts of a 422 profiles_refused reply", async () => {
    const profiles = [{ profileId: "p1", ok: false, code: "no_proxy", localeCountry: "DE", exitCountry: null }];
    const { client } = setup({ message: "1 profile is refused", code: "profiles_refused", profiles }, 422);

    const error = await client.createWarmupPlan({ profileIds: ["p1"] }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CoreApiError);
    expect(error).toMatchObject({ status: 422, message: "1 profile is refused", code: "profiles_refused", fields: { profiles } });
  });

  it("names the field of a 422 invalid_plan reply", async () => {
    const { client } = setup({ message: "days must be a whole number from 1 to 30", code: "invalid_plan", field: "days" }, 422);
    await expect(client.createWarmupPlan({ profileIds: ["p1"], days: 40 })).rejects.toMatchObject({ code: "invalid_plan", fields: { field: "days" } });
  });
});
