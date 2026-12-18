// The CDP bridge (automation-port spec 2.4, 2.7, R11): frames pass one to one,
// the core's own ids stay above 2^31, one client at a time, and a closed client
// leaves the browser session reset in the order of 2.7.
// The core's ids sit above 2^30, below Chrome's int32 limit.

import { describe, expect, it } from "vitest";
import { CdpBridge, CORE_ID_FLOOR, guardMethod } from "../src/index.ts";
import { FakeClientSocket, fakeChrome, until } from "./support/cdpDoubles.ts";

describe("CdpBridge", () => {
  it("passes a client frame to the pipe unchanged and a pipe message back", async () => {
    const chrome = fakeChrome((message) => ({ id: message.id, result: { product: "Chrome/141" } }));
    const bridge = new CdpBridge(chrome.pipe);
    const client = new FakeClientSocket();
    expect(bridge.attach(client)).toBe(true);
    client.frame({ id: 7, method: "Browser.getVersion", params: {} });
    await until(() => client.sent.length === 1);
    expect(chrome.received).toEqual([{ id: 7, method: "Browser.getVersion", params: {} }]);
    expect(client.sent[0]).toEqual({ id: 7, result: { product: "Chrome/141" } });
  });

  it("refuses a client id above 2^30 and keeps its own calls above it, below 2^31", async () => {
    const chrome = fakeChrome();
    const bridge = new CdpBridge(chrome.pipe);
    const client = new FakeClientSocket();
    bridge.attach(client);
    client.frame({ id: CORE_ID_FLOOR + 5, method: "Target.getTargets" });
    expect(client.sent[0]).toMatchObject({ id: CORE_ID_FLOOR + 5, error: { code: -32600 } });

    const reply = await bridge.call("Target.getTargets");
    expect(reply.id).toBeGreaterThan(CORE_ID_FLOOR);
    expect(reply.id).toBeLessThan(2 ** 31);
    expect(chrome.received.map((message) => message.id)).toEqual([reply.id]);
    // The reply of the core's own call never reaches the client.
    expect(client.sent).toHaveLength(1);
  });

  it("answers an intercepted method itself and sends nothing to the pipe", () => {
    const chrome = fakeChrome();
    const bridge = new CdpBridge(chrome.pipe, { interceptors: [guardMethod] });
    const client = new FakeClientSocket();
    bridge.attach(client);
    client.frame({ id: 3, method: "Target.createBrowserContext", sessionId: "S1" });
    expect(chrome.received).toEqual([]);
    expect(client.sent[0]).toMatchObject({ id: 3, sessionId: "S1", error: { code: -32000 } });
  });

  it("takes one client at a time and resets the session in order after it closes", async () => {
    const chrome = fakeChrome((message) =>
      message.method === "Target.detachFromTarget" && (message.params as { sessionId: string }).sessionId === "CHILD"
        ? { id: message.id, error: { code: -32602, message: "No session with given id" } }
        : { id: message.id, result: {} },
    );
    const logged: string[] = [];
    const bridge = new CdpBridge(chrome.pipe, { log: (line) => logged.push(line) });
    const first = new FakeClientSocket();
    expect(bridge.attach(first)).toBe(true);
    expect(bridge.connected).toBe(true);
    expect(bridge.attach(new FakeClientSocket())).toBe(false);

    chrome.emit({ method: "Target.attachedToTarget", params: { sessionId: "PAGE", targetInfo: { targetId: "T1", type: "page", url: "chrome-extension://abc/popup.html" } } });
    chrome.emit({ method: "Target.attachedToTarget", sessionId: "PAGE", params: { sessionId: "CHILD", targetInfo: { targetId: "T2" } } });
    chrome.emit({ method: "Target.attachedToTarget", params: { sessionId: "GONE", targetInfo: { targetId: "T3" } } });
    chrome.emit({ method: "Target.detachedFromTarget", params: { sessionId: "GONE" } });
    await until(() => first.sent.length === 4);
    expect(bridge.targetOf("PAGE")).toBe("T1");
    expect(bridge.urlOf("PAGE")).toBe("chrome-extension://abc/popup.html");
    expect(bridge.urlOf("CHILD")).toBeUndefined();

    first.close();
    expect(bridge.connected).toBe(false);
    expect(bridge.busy).toBe(true);
    expect(bridge.attach(new FakeClientSocket())).toBe(false);
    await bridge.whenReset();
    expect(bridge.busy).toBe(false);

    const steps = chrome.received.map((message) => [message.method, message.params]);
    expect(steps).toEqual([
      ["Target.detachFromTarget", { sessionId: "PAGE" }],
      ["Target.detachFromTarget", { sessionId: "CHILD" }],
      ["Target.setAutoAttach", { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }],
      ["Target.setDiscoverTargets", { discover: false }],
      ["Browser.setDownloadBehavior", { behavior: "default" }],
    ]);
    expect(chrome.received.every((message) => (message.id as number) > CORE_ID_FLOOR)).toBe(true);
    // A child session that went with its parent is no failure.
    expect(logged).toEqual([]);
    expect(bridge.targetOf("PAGE")).toBeUndefined();
    expect(bridge.attach(new FakeClientSocket())).toBe(true);
  });

  it("closes the client when the pipe closes", async () => {
    const chrome = fakeChrome();
    const bridge = new CdpBridge(chrome.pipe);
    const client = new FakeClientSocket();
    bridge.attach(client);
    chrome.pipe.close();
    await until(() => client.closedWith !== null);
    expect(client.closedWith).toEqual({ code: 1001, reason: "the browser closed" });
    expect(bridge.busy).toBe(false);
  });
});
