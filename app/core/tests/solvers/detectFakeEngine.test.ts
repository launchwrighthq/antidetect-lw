// The detector against the reference fake engine through AutomationClient: the
// /challenge page gives one Turnstile challenge at its widget frame, and the
// /frames page, whose challenge frame is on no captcha origin, gives none.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import net from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeEngine, TURNSTILE_FRAME_URL, createEngineServer, makeHandlers, sampleDesktopConfig } from "@antidetect/fake-engine";
import { AutomationClient, RecordingInjector, connectIpcClient, type EngineClient } from "@antidetect/engine-host";
import { detectChallenges } from "../../src/solvers/detect/detector.ts";
import type { DetectContext } from "../../src/solvers/types.ts";

describe("captcha detector on the fake engine", () => {
  let dir: string;
  let server: net.Server;
  let client: EngineClient;
  let automation: AutomationClient;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-detect-"));
    const socketPath = join(dir, "engine.sock");
    server = await createEngineServer(makeHandlers(new FakeEngine()), socketPath);
    client = await connectIpcClient(socketPath);
    automation = new AutomationClient(client, new RecordingInjector());
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
  });

  afterEach(async () => {
    await client.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  async function contextAt(url: string): Promise<DetectContext> {
    await automation.navigate(url);
    const [tab] = await automation.listTabs();
    return { automation, tabId: tab!.id, signal: new AbortController().signal };
  }

  it("finds the Turnstile widget of the /challenge page with its frame box", async () => {
    const ctx = await contextAt("https://shop.example/challenge");
    const { frames } = await automation.direct("listFrames", { tab: ctx.tabId });
    const widget = frames.find((frame) => frame.url === TURNSTILE_FRAME_URL);
    expect(widget?.box).toBeDefined();
    expect(await detectChallenges(ctx)).toEqual([
      { kind: "turnstile", tabId: ctx.tabId, host: "shop.example", pageUrl: "https://shop.example/challenge", frameId: widget!.frameId, box: widget!.box, options: {} },
    ]);
  });

  it("gives no challenge on the /frames page", async () => {
    expect(await detectChallenges(await contextAt("https://shop.example/frames"))).toEqual([]);
  });
});
