// The warm-up plan service and session runner over a WarmupWorld, with a fake
// SessionManager, a fake ToolDispatcher and a scripted browsing loop.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { WarmupSession } from "@antidetect/contracts";
import type { LaunchedSession, LaunchRequest } from "../../../src/sessionManager.ts";
import type { BrowsingInput, BrowsingOutcome } from "../../../src/warmup/browsingLoop.ts";
import { createFakeClock, type FakeClock } from "../../../src/warmup/clock.ts";
import { WarmupEventStore } from "../../../src/warmup/eventStore.ts";
import { WarmupLoginWallStore } from "../../../src/warmup/loginWallStore.ts";
import { WarmupPlanService } from "../../../src/warmup/planService.ts";
import { WarmupPlanStore } from "../../../src/warmup/planStore.ts";
import { createSessionRunner, type SessionRunner, type WarmupCaptcha } from "../../../src/warmup/sessionRunner.ts";
import { WarmupSessionStore } from "../../../src/warmup/sessionStore.ts";
import type { WarmupWorld } from "./warmupWorld.ts";

export const START = new Date("2026-11-23T08:00:00.000Z");
export const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

export class FakeDispatcher {
  readonly calls: ToolCall[] = [];
  cookies = 3;

  async run(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    this.calls.push({ name, args });
    if (name === "get_cookies") return json({ cookies: Array.from({ length: this.cookies }, (_, index) => ({ name: `c${index}` })) });
    if (name === "screenshot") return { content: [{ type: "image", data: PNG.toString("base64"), mimeType: "image/png" }] };
    if (name === "navigate") return json({ url: String(args.url), title: "Page" });
    return json({});
  }
}

function json(value: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
}

export class FakeSessions {
  readonly launches: Array<{ profileId: string; request: LaunchRequest | undefined }> = [];
  readonly stops: string[] = [];
  readonly live = new Map<string, LaunchedSession>();
  launchError: unknown = null;
  // Runs inside stop, before the session leaves the map.
  onStop: (profileId: string) => void = () => undefined;

  async launch(profileId: string, request?: LaunchRequest): Promise<LaunchedSession> {
    this.launches.push({ profileId, request });
    if (this.launchError) throw this.launchError;
    const session = { profileId, sessionId: `s-${profileId}`, pid: 1, display: request?.display ?? "visible" } as LaunchedSession;
    this.live.set(profileId, session);
    return session;
  }

  async stop(profileId: string): Promise<void> {
    this.onStop(profileId);
    this.stops.push(profileId);
    this.live.delete(profileId);
  }

  get(profileId: string): LaunchedSession | undefined {
    return this.live.get(profileId);
  }
}

export type Browse = (input: BrowsingInput) => Promise<BrowsingOutcome>;

export function outcome(patch: Partial<BrowsingOutcome> = {}): BrowsingOutcome {
  return { end: "done", reason: null, spentMs: 60_000, pages: 2, hosts: ["news.de.example"], loginWalls: { walled: [], clear: ["news.de.example"] }, ...patch };
}

export class WarmupHarness {
  readonly clock: FakeClock = createFakeClock(START);
  readonly plans: WarmupPlanStore;
  readonly sessionStore: WarmupSessionStore;
  readonly events: WarmupEventStore;
  readonly loginWalls: WarmupLoginWallStore;
  readonly dispatcher = new FakeDispatcher();
  readonly fakeSessions = new FakeSessions();
  readonly runner: SessionRunner;
  readonly service: WarmupPlanService;
  readonly browseInputs: BrowsingInput[] = [];
  browse: Browse = async () => outcome();
  // The solver chain of the captcha rule; absent, solving reads as off.
  captcha: WarmupCaptcha | undefined;

  constructor(readonly world: WarmupWorld) {
    this.plans = new WarmupPlanStore(world.db);
    this.sessionStore = new WarmupSessionStore(world.db);
    this.events = new WarmupEventStore(world.db);
    this.loginWalls = new WarmupLoginWallStore(world.db);
    const gates = { ...world.gateDeps(), activePlanIdForProfile: (id: string) => this.plans.activePlanIdForProfile(id) };
    this.runner = createSessionRunner({
      gates,
      profiles: world.profiles,
      plans: this.plans,
      sessionStore: this.sessionStore,
      events: this.events,
      loginWalls: this.loginWalls,
      sessions: this.fakeSessions,
      tools: this.dispatcher,
      clock: this.clock,
      phrases: () => ({ en: { accept: ["Accept all"], reject: ["Reject all"], play: ["Play"], deny: ["sign in"] } }),
      browse: (input) => {
        this.browseInputs.push(input);
        return this.browse(input);
      },
      afterSession: (session, end) => this.service.afterSession(session, end),
      captcha: {
        solvingOn: async (profileId) => (this.captcha ? this.captcha.solvingOn(profileId) : false),
        solve: (profileId) => {
          if (!this.captcha) throw new Error("the harness has no captcha solver");
          return this.captcha.solve(profileId);
        },
      },
    });
    this.service = new WarmupPlanService({
      db: world.db,
      gates,
      profiles: world.profiles,
      plans: this.plans,
      sessions: this.sessionStore,
      events: this.events,
      clock: this.clock,
      running: this.runner,
    });
  }

  // A plan created through the service, and its sessions in due order.
  async plan(profileIds: string[], body: Record<string, unknown> = {}): Promise<{ planId: string; sessions: WarmupSession[] }> {
    const plan = await this.service.create({ profileIds, days: 3, ...body });
    return { planId: plan.id, sessions: this.sessionStore.forPlan(plan.id) };
  }

  // Claims and marks the session running, as the scheduler tick does.
  start(session: WarmupSession): WarmupSession {
    const now = this.clock.now();
    if (!this.sessionStore.claim(session.id, "core-a", new Date(now.getTime() + 90_000).toISOString())) throw new Error(`claim of ${session.id} failed`);
    if (!this.sessionStore.markRunning(session.id, now.toISOString())) throw new Error(`markRunning of ${session.id} failed`);
    const running = this.sessionStore.get(session.id);
    if (!running) throw new Error(`session ${session.id} vanished`);
    return running;
  }

  run(session: WarmupSession): Promise<void> {
    return this.runner.run(this.start(session));
  }

  row(id: string): WarmupSession {
    const row = this.sessionStore.get(id);
    if (!row) throw new Error(`no session ${id}`);
    return row;
  }
}
