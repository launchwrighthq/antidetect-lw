// A captcha provider task carries the proxy of the page that shows the captcha
// (tab-and-domain-proxy D13): the domain rule of its host, then the rule of its tab. A rule with
// a lease sends no proxy, as a profile with a lease does today. The challenge is a stub, because
// the page of the fake engine has no site key; the profile, the rules and the task are real.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SOLVER_ENTRIES } from "@antidetect/contracts";
import { createInMemoryKeychain } from "@antidetect/proxy";
import type { ProfileSummary } from "../../src/index.ts";
import { createProviderSolver } from "../../src/solvers/providers/providerSolver.ts";
import { PROVIDER_REGISTRY } from "../../src/solvers/providers/registry.ts";
import { createServiceState } from "../../src/solvers/serviceState.ts";
import { SolverEventsStore } from "../../src/solvers/solverEventsStore.ts";
import { SolverKeys } from "../../src/solvers/solverKeys.ts";
import { createSolverService } from "../../src/solvers/solverService.ts";
import { SolverSettingsStore } from "../../src/solvers/solverSettingsStore.ts";
import { postJson, startCoreHarness, type CoreHarness } from "../support/coreHarness.ts";
import { LOGIN, ruleApi, startUpstream, upstreamChecker, type RuleApi, type Upstream } from "../support/ruleHarness.ts";
import { challengeOf, fakeSolver, instantClock } from "./chainFixtures.ts";
import { atFake, fakeDelivery, startFakeProvider, type FakeProvider } from "./fakeProvider.ts";

const TIMEOUT = 60_000;
const PAGE = "https://login.shop.example/";

describe("the proxy of a captcha task", { timeout: TIMEOUT }, () => {
  let dir: string;
  let harness: CoreHarness;
  let api: RuleApi;
  let profileId: string;
  let provider: FakeProvider;
  let upstreams: Upstream[];
  let solveOn: (tab: string) => Promise<unknown>;

  async function upstream(name: string, login: typeof LOGIN): Promise<Upstream> {
    const started = await startUpstream(name, {}, login);
    upstreams.push(started);
    return started;
  }

  // The proxy fields of the task that the provider got for a solve on the tab.
  async function taskProxyOf(tab: string): Promise<unknown[]> {
    const before = provider.requestsTo("/createTask").length;
    const solved = await solveOn(tab);
    const tasks = provider.requestsTo("/createTask").slice(before);
    expect(tasks.length, JSON.stringify(solved)).toBeGreaterThan(0);
    const task = tasks[0]!.body.task as Record<string, unknown>;
    return [task.proxyAddress, task.proxyPort, task.proxyLogin, task.proxyPassword];
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-rule-captcha-"));
    upstreams = [];
    provider = await startFakeProvider();
    harness = await startCoreHarness(dir, undefined, {
      proxy: {
        checker: upstreamChecker(),
        http: {
          getJson: async () => ({
            status: 200,
            body: { next: null, results: [{ proxy_address: "127.0.0.1", port: upstreams[0]!.port, ...LOGIN, country_code: "DE", valid: true }] },
          }),
        },
      },
    });
    const keys = new SolverKeys(createInMemoryKeychain());
    await keys.set("2captcha", "fake-key");
    const settings = new SolverSettingsStore(harness.db);
    settings.update({
      solveThroughProxy: true,
      chain: SOLVER_ENTRIES.map((ref) => ({ ...ref, enabled: ref.id === "2captcha" && ref.mode === "token" })),
    });
    const service = createSolverService({
      settings,
      keys,
      events: new SolverEventsStore(harness.db),
      builtin: fakeSolver("builtin", []),
      providers: [
        createProviderSolver({
          entry: atFake(PROVIDER_REGISTRY.find((entry) => entry.id === "2captcha")!, provider),
          readKey: () => keys.get("2captcha"),
          state: createServiceState("2captcha"),
          delivery: fakeDelivery(),
        }),
      ],
      detect: async ({ tabId }) => [challengeOf({ tabId, pageUrl: PAGE, siteKey: "site-key" })],
      sessions: harness.sessions,
      lane: (_profileId, _tabId, task) => task(),
      modeOf: () => "on",
      routedUpstream: (id, tab) => harness.context.proxyRules.routedUpstream(id, tab),
      clock: instantClock(),
      random: () => 0.5,
      log: { info: () => undefined, warn: () => undefined },
    });
    profileId = (await postJson<ProfileSummary>(harness.base, "/api/profiles", { name: "Captcha", deviceProfileId: "dev-desktop" })).id;
    await postJson(harness.base, `/api/profiles/${profileId}/launch`);
    api = ruleApi(harness, profileId);
    solveOn = (tab) => service.solveNow(profileId, tab, 20_000);
  });

  afterEach(async () => {
    await harness.service.stop();
    await provider.close();
    for (const started of upstreams) await started.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("is the tab proxy, then the domain proxy of the page, and none for a lease", async () => {
    const tabProxy = await upstream("tab", LOGIN);
    const domainProxy = await upstream("domain", { username: "domain-user", password: "domain-pass" });
    await harness.context.proxySecrets.set("webshare.apiKey", "key");
    const none = [undefined, undefined, undefined, undefined];
    const plain = await api.newTab(PAGE);
    const routed = await api.newTab(PAGE, tabProxy.line);
    expect(await taskProxyOf(plain.id)).toEqual(none);
    expect(await taskProxyOf(routed.id)).toEqual(["127.0.0.1", tabProxy.port, LOGIN.username, LOGIN.password]);

    const other = await api.call("POST", "/proxy/domain-rules", { domains: ["other.example"], proxy: domainProxy.line });
    expect(other.status).toBe(200);
    expect(await taskProxyOf(routed.id)).toEqual(["127.0.0.1", tabProxy.port, LOGIN.username, LOGIN.password]);
    await api.call("POST", "/proxy/domain-rules", { domains: ["shop.example"], proxy: domainProxy.line });
    const viaDomain = ["127.0.0.1", domainProxy.port, "domain-user", "domain-pass"];
    expect(await taskProxyOf(routed.id)).toEqual(viaDomain);
    expect(await taskProxyOf(plain.id)).toEqual(viaDomain);

    const leased = await api.call("POST", "/proxy/domain-rules", {
      domains: ["shop.example"],
      proxy: { source: "provider", provider: "webshare", country: "DE" },
    });
    expect(leased.status, JSON.stringify(leased.body)).toBe(200);
    expect(await taskProxyOf(routed.id)).toEqual(none);
  });
});
