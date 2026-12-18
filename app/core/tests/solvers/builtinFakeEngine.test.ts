// "Built-in on Turnstile" of spec 3.3 against the reference fake engine: the
// built-in solver clicks inside the widget box of the /challenge page once,
// through the in-engine human input path (D13), and the success check passes.

import { afterEach, beforeEach, expect, it } from "vitest";
import net from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TabId } from "@antidetect/contracts";
import { FakeEngine, createEngineServer, makeHandlers, sampleDesktopConfig } from "@antidetect/fake-engine";
import { AutomationClient, EngineInputInjector, connectIpcClient, type EngineClient, type PointerGesture } from "@antidetect/engine-host";
import { createBuiltinSolver } from "../../src/solvers/solve/builtin.ts";
import { challengeOf, solverContext, ScriptedTab } from "./support/solvePage.ts";

// The widget "Verify you are human" of the fake /challenge page (engine-ipc.md).
const WIDGET_BOX = { x: 16, y: 216, width: 300, height: 65 };
const PAGE = "https://shop.example/challenge";

class CountingInjector extends EngineInputInjector {
  readonly gestures: PointerGesture[] = [];

  override pointer(gesture: PointerGesture, tab?: TabId): Promise<void> {
    this.gestures.push(gesture);
    return super.pointer(gesture, tab);
  }
}

let dir: string;
let server: net.Server;
let client: EngineClient;
let injector: CountingInjector;
let automation: AutomationClient;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-builtin-solver-"));
  const socketPath = join(dir, "engine.sock");
  server = await createEngineServer(makeHandlers(new FakeEngine()), socketPath);
  client = await connectIpcClient(socketPath);
  injector = new CountingInjector(client, { touch: false });
  automation = new AutomationClient(client, injector);
  await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
});

afterEach(async () => {
  await client.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(dir, { recursive: true, force: true });
});

it("clicks the fake widget once with a human move and click, and the field then holds the token", async () => {
  await automation.navigate(PAGE);
  const tabId = (await automation.listTabs())[0]!.id;
  const ctx = solverContext(new ScriptedTab("", PAGE), { automation, tabId });
  const field = `document.querySelector('[name="cf-turnstile-response"]').value`;
  expect((await automation.evaluate(field, "isolated", { tab: tabId })).json).toBe("");

  const attempt = await createBuiltinSolver().attempt(challengeOf("turnstile", PAGE, { tabId, box: WIDGET_BOX }), ctx);

  expect(attempt).toEqual({ outcome: "solved", solverId: "builtin", costCents: 0 });
  expect(injector.gestures.map((gesture) => gesture.kind)).toEqual(["move", "click"]);
  const end = injector.gestures[1]!.path.at(-1)!;
  expect(end.x).toBeGreaterThanOrEqual(WIDGET_BOX.x);
  expect(end.x).toBeLessThanOrEqual(WIDGET_BOX.x + WIDGET_BOX.width);
  expect(end.y).toBeGreaterThanOrEqual(WIDGET_BOX.y);
  expect(end.y).toBeLessThanOrEqual(WIDGET_BOX.y + WIDGET_BOX.height);
  expect((await automation.evaluate(field, "isolated", { tab: tabId })).json).toBe("fake-challenge-token");
});
