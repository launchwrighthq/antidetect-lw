// A fake hCaptcha tab, a scripted vision model and a stepped clock for the
// vision solver tests. No window, no engine, no network.

import { defaultSolverSettings, type Box, type ProviderId, type FrameInfo, type ScreenshotParams } from "@antidetect/contracts";
import type { AutomationClient } from "@antidetect/engine-host";
import type { WarmupClock } from "../../../src/warmup/clock.ts";
import type { Challenge, SolverContext } from "../../../src/solvers/types.ts";
import type { ModelReply, TokenPrice, VisionAnswer, VisionModel, VisionReply, VisionRequest, VisionSolverId } from "../../../src/solvers/vision/visionModel.ts";
import type { GridAnswer } from "../../../src/solvers/vision/gridAnswer.ts";
import type { GridAsk } from "../../../src/solvers/puzzle/types.ts";
import { SUBMIT_BUTTON_SCRIPT } from "../../../src/solvers/puzzle/hcaptchaPoints.ts";
import { createPuzzleSolvers } from "../../../src/solvers/puzzle/puzzleSolvers.ts";
import { createServiceState, type ServiceState } from "../../../src/solvers/serviceState.ts";
import type { ProviderLink } from "../../../src/solvers/solverService.ts";
import { HCAPTCHA_FILLED_SCRIPT, visibleBox } from "../../../src/solvers/vision/hcaptchaFrames.ts";

export interface Point {
  x: number;
  y: number;
}

export const TAB = "tab-1";
export const PAGE = "https://login.example.com/sign-in";
export const VIEWPORT: Box = { x: 0, y: 0, width: 1280, height: 800 };
const ASSETS = "https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html";
export const WIDGET_URL = `${ASSETS}#frame=checkbox-invisible&id=0w1&host=login.example.com&sitekey=10000000-ffff-ffff-ffff-000000000001`;
export const CHECKBOX_URL = `${ASSETS}#frame=checkbox&id=0w1&host=login.example.com&sitekey=10000000-ffff-ffff-ffff-000000000001`;
export const CHALLENGE_URL = `${ASSETS}#frame=challenge&id=0w1&host=login.example.com&sitekey=10000000-ffff-ffff-ffff-000000000001`;

export type TabCall =
  | { method: "mouseMove" | "clickAt"; point: Point }
  | { method: "dragBetween"; from: Point; to: Point }
  | { method: "screenshot"; params: ScreenshotParams; atMs: number }
  | { method: "evaluate"; frameId: string | undefined };

export class FakeHcaptchaTab {
  readonly calls: TabCall[] = [];
  filled = false;
  challengeShown = true;
  widget: FrameInfo = { frameId: "w1", parentFrameId: "f1", url: WIDGET_URL, name: "", origin: "https://newassets.hcaptcha.com", isOOPIF: true, visible: false, loadState: "load", box: { x: 20, y: 300, width: 303, height: 78 } };
  challengeBox: Box = { x: 100, y: -18, width: 520, height: 570 };
  // The submit button in CSS pixels of the challenge frame, as SUBMIT_BUTTON_SCRIPT reads it; null for none.
  submitBox: Box | null = { x: 440, y: 520, width: 80, height: 40 };
  // Bitmap pixels per CSS pixel, as pixels_per_css in screenshot_method.cc.
  pixelRatio = 1;
  // Runs after each click with its point, so a test can open a round or fill the token.
  onClick: ((point: Point) => void) | undefined;
  navigationCount = 1;
  url = PAGE;
  // The clock time at which the page leaves for this URL, read by readLoadState.
  leave: { atMs: number; url: string } | undefined;

  constructor(readonly clock: WarmupClock) {}

  frames(): FrameInfo[] {
    const main: FrameInfo = { frameId: "f1", url: PAGE, name: "", origin: "https://login.example.com", isOOPIF: false, visible: true, loadState: "load", box: VIEWPORT };
    const challenge: FrameInfo = { frameId: "c1", parentFrameId: "f1", url: CHALLENGE_URL, name: "", origin: "https://newassets.hcaptcha.com", isOOPIF: true, visible: this.challengeShown, loadState: "load", box: this.challengeBox };
    return [main, this.widget, challenge];
  }

  clicks(): Point[] {
    return this.calls.flatMap((call) => (call.method === "clickAt" ? [call.point] : []));
  }

  drags(): Array<{ from: Point; to: Point }> {
    return this.calls.flatMap((call) => (call.method === "dragBetween" ? [{ from: call.from, to: call.to }] : []));
  }

  screenshots(): Array<{ params: ScreenshotParams; atMs: number }> {
    return this.calls.flatMap((call) => (call.method === "screenshot" ? [{ params: call.params, atMs: call.atMs }] : []));
  }

  client(): AutomationClient {
    let shots = 0;
    const client = {
      direct: async (method: string) => {
        if (method === "listFrames") return { frames: this.frames() };
        if (method === "readLoadState" && this.leave !== undefined && this.clock.now().getTime() >= this.leave.atMs) {
          this.navigationCount += 1;
          this.url = this.leave.url;
          this.leave = undefined;
        }
        if (method === "readLoadState") return { navigationCount: this.navigationCount, url: this.url, phase: "load", idle: true };
        throw new Error(`the fake hCaptcha tab has no ${method}`);
      },
      evaluate: async (script: string, world: string, options: { frameId?: string } = {}) => {
        this.calls.push({ method: "evaluate", frameId: options.frameId });
        if (script === SUBMIT_BUTTON_SCRIPT) return { kind: "script", world, ok: true, json: this.submitBox };
        if (script !== HCAPTCHA_FILLED_SCRIPT) throw new Error("the fake hCaptcha tab runs only the response field and submit button reads");
        return { kind: "script", world, ok: true, json: this.filled };
      },
      screenshot: async (params: ScreenshotParams) => {
        this.calls.push({ method: "screenshot", params, atMs: this.clock.now().getTime() });
        shots += 1;
        const visible = visibleBox(this.challengeBox, VIEWPORT);
        if (visible === undefined) throw new Error("the fake hCaptcha tab has no visible challenge frame to shoot");
        const scaled = (css: number): number => Math.ceil(css * this.pixelRatio);
        return { format: "png", width: scaled(visible.width), height: scaled(visible.height), dataBase64: `shot-${shots}` };
      },
      mouseMove: async (point: Point) => void this.calls.push({ method: "mouseMove", point }),
      clickAt: async (point: Point) => {
        this.calls.push({ method: "clickAt", point });
        this.onClick?.(point);
      },
      dragBetween: async (from: Point, to: Point) => void this.calls.push({ method: "dragBetween", from, to }),
    };
    return client as unknown as AutomationClient;
  }
}

// A clock whose sleep ends on the next macrotask and only then moves the time,
// so a model reply that resolves at once wins its race with the 30 s timer, and
// the aborted timer adds no time.
export function steppedClock(start = new Date("2026-12-06T10:00:00Z")): WarmupClock & { elapsedMs(): number } {
  let nowMs = start.getTime();
  return {
    now: () => new Date(nowMs),
    sleep(ms, signal) {
      signal?.throwIfAborted();
      return new Promise((resolve, reject) =>
        setImmediate(() => {
          if (signal?.aborted) {
            reject(signal.reason);
            return;
          }
          nowMs += Math.max(0, ms);
          resolve();
        }),
      );
    },
    elapsedMs: () => nowMs - start.getTime(),
  };
}

export const CLAUDE_PRICE: TokenPrice = { inputCentsPerMillion: 400, outputCentsPerMillion: 2000 };

export type ScriptedReply = VisionReply | ((signal: AbortSignal) => Promise<VisionReply>);

export class ScriptedModel implements VisionModel {
  readonly requests: VisionRequest[] = [];
  readonly gridAsks: GridAsk[] = [];
  readonly keys: string[] = [];
  readonly gridReplies: ModelReply<GridAnswer>[] = [];
  listError: Error | undefined;

  constructor(
    private readonly replies: ScriptedReply[],
    readonly price: TokenPrice = CLAUDE_PRICE,
  ) {}

  async askGrid(ask: GridAsk, key: string): Promise<ModelReply<GridAnswer>> {
    this.gridAsks.push(ask);
    this.keys.push(key);
    const reply = this.gridReplies.shift();
    if (reply === undefined) throw new Error("the scripted model has no grid reply left");
    return reply;
  }

  async ask(request: VisionRequest, key: string, signal: AbortSignal): Promise<VisionReply> {
    this.requests.push(request);
    this.keys.push(key);
    const reply = this.replies.shift();
    if (reply === undefined) throw new Error("the scripted model has no reply left");
    return typeof reply === "function" ? reply(signal) : reply;
  }

  async listModels(key: string): Promise<void> {
    this.keys.push(key);
    if (this.listError) throw this.listError;
  }
}

export function answerReply(answer: Partial<VisionAnswer>, usage = { inputTokens: 2000, outputTokens: 300 }): VisionReply {
  return { status: "answer", usage, answer: { prompt: "Click the animals", actions: [], submit: { x: 480, y: 530 }, skip: false, ...answer } };
}

export function visionContext(tab: FakeHcaptchaTab, clock: WarmupClock, overrides: Partial<SolverContext> = {}): SolverContext & { log: { lines: string[]; info(m: string): void; warn(m: string): void } } {
  const lines: string[] = [];
  let seed = 0.37;
  return {
    automation: tab.client(),
    tabId: TAB,
    profileId: "profile-1",
    signal: new AbortController().signal,
    clock,
    random: () => {
      seed = (seed * 9301 + 0.49297) % 1;
      return seed;
    },
    proxy: undefined,
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36", // publish-audit: allow version string
    settings: defaultSolverSettings(),
    log: { lines, info: (message: string) => void lines.push(message), warn: (message: string) => void lines.push(message) },
    ...overrides,
  } as SolverContext & { log: { lines: string[]; info(m: string): void; warn(m: string): void } };
}

export function hcaptchaChallenge(extra: Partial<Challenge> = {}): Challenge {
  return { kind: "hcaptcha", tabId: TAB, host: "login.example.com", pageUrl: PAGE, frameId: "w1", siteKey: "10000000-ffff-ffff-ffff-000000000001", options: { invisible: true }, ...extra };
}

// The two vision puzzle links over scripted models, each with its own service state.
export function visionLinks(readKey: (id: string) => Promise<string | null>, models: Record<VisionSolverId, VisionModel>): ProviderLink[] {
  const states = new Map<ProviderId, ServiceState>([
    ["claude-vision", createServiceState("claude-vision")],
    ["openai-vision", createServiceState("openai-vision")],
  ]);
  return createPuzzleSolvers({ readKey, states, entries: [], models });
}
