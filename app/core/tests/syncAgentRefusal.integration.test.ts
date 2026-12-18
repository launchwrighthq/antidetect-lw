// An agent input tool on a sync profile answers 409 sync_active, and a read tool still works
// (window-synchronizer spec 2.11, D14). A script on the CDP endpoint gets the same refusal (1.4).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { defaultProfileOptions, type CdpEndpoint } from "@antidetect/contracts";
import type { ProfileSummary } from "../src/index.ts";
import { postJson, requestJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";
import { withFakeCdp, type FakeChrome } from "./support/cdpDoubles.ts";

function cdpOptions() {
  const defaults = defaultProfileOptions();
  return { ...defaults, automation: { ...defaults.automation, cdp: { enabled: true, humanInput: true } } };
}

// Sends one CDP call and resolves with its reply.
function call(socket: WebSocket, id: number, method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const onMessage = (data: WebSocket.RawData) => {
      const reply = JSON.parse(String(data)) as Record<string, unknown>;
      if (reply.id !== id) return;
      socket.off("message", onMessage);
      resolve(reply);
    };
    socket.on("message", onMessage);
    socket.send(JSON.stringify({ id, method, params }));
  });
}

function opened(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.once("open", () => resolve(socket));
    socket.once("error", reject);
  });
}

describe("agent input during a sync", () => {
  let dir: string;
  let harness: CoreHarness;
  let chromes: FakeChrome[];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-sync-agent-"));
    chromes = [];
    harness = await startCoreHarness(dir, undefined, {
      sync: { log: () => undefined },
      wrapEngineHost: (host) => withFakeCdp(host, chromes),
    });
  });

  afterEach(async () => {
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function launched(name: string, options?: ReturnType<typeof cdpOptions>): Promise<string> {
    const id = (await postJson<ProfileSummary>(harness.base, "/api/profiles", { name, deviceProfileId: "dev-desktop", options })).id;
    await postJson(harness.base, `/api/profiles/${id}/launch`, { display: "visible" });
    await postJson(harness.base, `/api/profiles/${id}/tools/navigate`, { url: "https://site.test/" });
    return id;
  }

  async function startSync(leader: string, follower: string): Promise<void> {
    const started = await requestJson(harness.base, "POST", "/api/sync", {
      leaderId: leader,
      followerIds: [follower],
      jitter: { minMs: 0, maxMs: 10 },
    });
    expect(started.status).toBe(200);
  }

  it("D14: click on a follower or the leader answers 409 sync_active naming the leader; snapshot works", async () => {
    const leader = await launched("Main window");
    const follower = await launched("Second");
    await startSync(leader, follower);

    for (const id of [follower, leader]) {
      const click = await requestJson(harness.base, "POST", `/api/profiles/${id}/tools/click`, { ref: "e2" });
      expect([click.status, click.body.code]).toEqual([409, "sync_active"]);
      expect(String(click.body.message)).toContain("Main window");
    }
    const snapshot = await requestJson(harness.base, "POST", `/api/profiles/${follower}/tools/snapshot`, {});
    expect(snapshot.status).toBe(200);

    await postJson(harness.base, "/api/sync/stop");
    const after = await requestJson(harness.base, "POST", `/api/profiles/${follower}/tools/click`, { ref: "e2" });
    expect(after.body.code).not.toBe("sync_active");
  });

  it("1.4: a CDP script on the leader or a follower gets sync_active for input and navigation; reads pass", async () => {
    const leader = await launched("Main window", cdpOptions());
    const follower = await launched("Second", cdpOptions());
    await startSync(leader, follower);
    const sent = (chrome: FakeChrome, method: string) => chrome.received.filter((message) => message.method === method).length;

    for (const [index, id] of [follower, leader].entries()) {
      const endpoint = (await requestJson(harness.base, "GET", `/api/profiles/${id}`)).body.cdp as CdpEndpoint;
      const socket = await opened(endpoint.wsEndpoint);
      const chrome = chromes[id === leader ? 0 : 1]!;
      const base = index * 10;
      const refused = [
        await call(socket, base + 1, "Page.navigate", { url: "https://other.test/" }),
        await call(socket, base + 2, "Input.dispatchMouseEvent", { type: "mousePressed", x: 5, y: 5, button: "left", clickCount: 1 }),
        await call(socket, base + 3, "Input.insertText", { text: "x" }),
      ];
      for (const reply of refused) {
        const error = reply.error as { code: number; message: string };
        expect(error.code).toBe(-32000);
        expect(error.message).toContain("sync_active");
        expect(error.message).toContain("Main window");
      }
      expect(await call(socket, base + 4, "Runtime.evaluate", { expression: "1" })).toEqual({ id: base + 4, result: {} });
      expect([sent(chrome, "Page.navigate"), sent(chrome, "Input.dispatchMouseEvent"), sent(chrome, "Runtime.evaluate")]).toEqual([0, 0, 1]);
      socket.close();
      await harness.sessions.get(id)!.cdp!.bridge.whenReset();
    }

    await postJson(harness.base, "/api/sync/stop");
    const endpoint = (await requestJson(harness.base, "GET", `/api/profiles/${follower}`)).body.cdp as CdpEndpoint;
    const socket = await opened(endpoint.wsEndpoint);
    expect(await call(socket, 99, "Page.navigate", { url: "https://other.test/" })).toEqual({ id: 99, result: {} });
    expect(sent(chromes[1]!, "Page.navigate")).toBe(1);
    socket.close();
  });
});
