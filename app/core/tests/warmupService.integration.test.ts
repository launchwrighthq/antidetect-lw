// D1 (profile-warmup spec 2.2): a 1-day plan over a user list of the fake-engine
// /warmup/ fixture pages runs inside the core. The robot drives the fake engine
// through the shared ToolDispatcher with automation.allowAgents off, writes the
// event kinds of 2.9 and stops the profile. The built-in list folder holds only
// the phrase file, so the user list is the only list of the session.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { WarmupEventPage, WarmupPlan, WarmupPlanDetail, WarmupSiteList } from "@antidetect/contracts";
import type { ToolDispatcher } from "@antidetect/mcp";
import { createFakeClock, type FakeClock } from "../src/warmup/clock.ts";
import { ROBOT_TOOL_ALLOWLIST } from "../src/warmup/robotTools.ts";
import { createWarmupProfile, postJson, startCoreHarness, tickWarmup, waitFor, type CoreHarness } from "./support/coreHarness.ts";

// 10:00 in Berlin, inside the default window.
const START = new Date("2026-11-23T09:00:00.000Z");
const PHRASES = fileURLToPath(new URL("../warmup-sites/consent-phrases.json", import.meta.url));
const FIXTURE_SITES = [
  { url: "https://news.example.de/warmup/links", theme: "news" },
  { url: "https://wetter.example.de/warmup/banner", theme: "weather" },
  { url: "https://sport.example.de/warmup/frame-banner", theme: "sport" },
  { url: "https://konto.example.de/warmup/login", theme: "shopping" },
  { url: "https://lexikon.example.de/warmup/links", theme: "reference" },
  { url: "https://kochen.example.de/warmup/banner", theme: "food" },
];
const REQUIRED_KINDS = ["session_start", "navigate", "scroll", "cookie_banner", "session_end"];

describe("warm-up service with the fake engine (D1)", () => {
  let dir: string;
  let core: CoreHarness;
  let clock: FakeClock;
  const toolCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

  beforeEach(async () => {
    toolCalls.length = 0;
    dir = await mkdtemp(join(tmpdir(), "antidetect-warmup-service-"));
    const sitesDir = join(dir, "warmup-sites");
    await mkdir(sitesDir);
    await copyFile(PHRASES, join(sitesDir, "consent-phrases.json"));
    clock = createFakeClock(START);
    core = await startCoreHarness(dir, undefined, { warmup: { clock, exitCountry: "DE", sitesDir } });
    // The robot holds the dispatcher the MCP server holds, so a spy on it sees every call.
    const dispatcher = core.tools as { run: ToolDispatcher["run"] };
    const run = dispatcher.run.bind(core.tools);
    dispatcher.run = (name, args) => {
      toolCalls.push({ name, args: args as Record<string, unknown> });
      return run(name, args);
    };
  });

  afterEach(async () => {
    await core.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("runs a 1-day plan over fixture pages and writes the event kinds", async () => {
    const id = await createWarmupProfile(core.base);
    expect(core.context.profileOptions.get(id).automation.allowAgents).toBe(false);
    const list = await postJson<WarmupSiteList>(core.base, "/api/warmup/site-lists", { name: "Fixtures", country: "DE", sites: FIXTURE_SITES });
    const plan = await postJson<WarmupPlan>(core.base, "/api/warmup/plans", {
      profileIds: [id],
      siteListIds: [list.id],
      global: false,
      days: 1,
      minutesPerDay: 5,
      search: false,
    });

    await tickWarmup(core);
    await waitFor(
      async () => {
        if (clock.pendingSleeps() > 0) clock.advance(10_000);
        const detail = await (await fetch(`${core.base}/api/warmup/plans/${plan.id}`)).json() as WarmupPlanDetail;
        return detail.sessions.every((session) => ["done", "stopped", "failed"].includes(session.state));
      },
      "the warm-up session end",
      240_000,
    );

    const detail = await (await fetch(`${core.base}/api/warmup/plans/${plan.id}`)).json() as WarmupPlanDetail;
    const [session] = detail.sessions;
    expect(session).toMatchObject({ state: "done", stopReason: null });
    expect(session!.pages).toBeGreaterThan(0);
    expect(session!.hosts.every((host) => host.endsWith("example.de"))).toBe(true);
    expect(detail.state).toBe("done");
    // The row is final before SessionManager.stop returns (spec 2.2 step 5).
    await waitFor(() => core.sessions.get(id) === undefined, "the engine stop after the session", 30_000);

    const page = await (await fetch(`${core.base}/api/warmup/plans/${plan.id}/events?limit=500`)).json() as WarmupEventPage;
    const kinds = new Set(page.events.map((event) => event.kind));
    for (const kind of REQUIRED_KINDS) expect(kinds).toContain(kind);
    expect(page.events.every((event) => event.path === null || !event.path.includes("?"))).toBe(true);

    expect(toolCalls.length).toBeGreaterThan(0);
    expect(toolCalls.every((call) => call.args.profile === id)).toBe(true);
    const allowed: readonly string[] = ROBOT_TOOL_ALLOWLIST;
    expect(toolCalls.filter((call) => !allowed.includes(call.name))).toEqual([]);
    expect(toolCalls.map((call) => call.name)).toContain("navigate");
    expect(toolCalls.some((call) => call.args.world === "main")).toBe(false);

    const summary = await (await fetch(`${core.base}/api/profiles/${id}`)).json() as { status: string };
    expect(summary.status).toBe("active");
  }, 300_000);
});
