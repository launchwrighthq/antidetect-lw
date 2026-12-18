// Session.show, Session.hide and their fakes (agent-display spec 2.7).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AntidetectError, NotLaunched, Session } from "../../src/index.ts";
import { FakeSession } from "../../src/testing.ts";
import { Transport } from "../../src/transport.ts";
import { rejection } from "../contract/backend.ts";
import { StubDaemon } from "./stub_daemon.ts";

const SHOW = "/api/profiles/p%201/show";
const HIDE = "/api/profiles/p%201/hide";
const LIST_TABS = "/api/profiles/p%201/tools/list_tabs";
const DIALOG_POLICY = "/api/profiles/p%201/tools/set_dialog_policy";
const STOP = "/api/profiles/p%201/stop";

let stub: StubDaemon;
let session: Session;

function tabs(tabId: string): { body: unknown } {
  return { body: { tabs: [{ id: tabId, url: "about:blank", title: "", windowId: "w1", active: true, default: true }] } };
}

// Pin the tab of the first list_tabs answer. A later answer goes to the next list_tabs call.
async function pin(...tabIds: string[]): Promise<void> {
  for (const tabId of tabIds) stub.route("POST", LIST_TABS, tabs(tabId));
  await session._pinTab();
  stub.requests.length = 0;
}

function sent(): string[] {
  return stub.requests.map((request) => request.url);
}

beforeEach(async () => {
  stub = await StubDaemon.start();
  session = new Session(new Transport(stub.url, 5000), "p 1", false);
});

afterEach(async () => {
  await stub.close();
});

describe("Session.show and Session.hide", () => {
  it("hide posts the hide route and returns the display", async () => {
    await pin("t1");
    stub.route("POST", HIDE, { body: { id: "p 1", display: "hidden" } });
    expect(await session.hide()).toEqual({ id: "p 1", display: "hidden" });
    expect(sent()).toEqual([HIDE]);
    expect(session.tabId).toBe("t1");
  });

  it("a live show keeps the pinned tab", async () => {
    await pin("t1");
    stub.route("POST", SHOW, { body: { display: "visible", restarted: false } });
    expect(await session.show()).toEqual({ id: "p 1", display: "visible", restarted: false });
    expect(sent()).toEqual([SHOW]);
    expect(session.tabId).toBe("t1");
  });

  it("a show that restarted pins the new default tab and dismisses dialogs", async () => {
    await pin("t1", "t9");
    stub.route("POST", SHOW, { body: { display: "visible", restarted: true } });
    stub.route("POST", DIALOG_POLICY, { body: { ok: true } });
    expect(await session.show()).toEqual({ id: "p 1", display: "visible", restarted: true });
    expect(sent()).toEqual([SHOW, LIST_TABS, DIALOG_POLICY]);
    expect(session.tabId).toBe("t9");
    expect(JSON.parse(stub.requests[2]!.body.toString()).action).toBe("dismiss");
  });

  it("a show reply with no restarted throws bad_result", async () => {
    stub.route("POST", SHOW, { body: { display: "visible" } });
    expect((await rejection(session.show())).code).toBe("bad_result");
  });

  it("a refused move throws the code of the daemon", async () => {
    const cases: [string, string, number, () => Promise<unknown>][] = [
      [HIDE, "engine_too_old", 409, () => session.hide()],
      [HIDE, "display_unavailable", 422, () => session.hide()],
      [SHOW, "display_failed", 503, () => session.show()],
    ];
    for (const [path, code, status] of cases) stub.route("POST", path, { status, body: { code, message: "refused" } });
    for (const [, code, status, move] of cases) {
      const error = await rejection(move());
      expect(error).toBeInstanceOf(AntidetectError);
      expect([error.code, error.status]).toEqual([code, status]);
    }
  });

  it("a closed session sends no move", async () => {
    stub.route("POST", STOP, { body: {} });
    await session.close();
    expect(await rejection(session.show())).toBeInstanceOf(NotLaunched);
    expect(await rejection(session.hide())).toBeInstanceOf(NotLaunched);
    expect(sent()).toEqual([STOP]);
  });
});

describe("FakeSession.show and FakeSession.hide", () => {
  it("moves its display and records each call", async () => {
    const fake = new FakeSession({ profileId: "f1" });
    expect(fake.display).toBe("visible");
    expect(await fake.hide()).toEqual({ id: "f1", display: "hidden" });
    expect(fake.display).toBe("hidden");
    expect(await fake.show()).toEqual({ id: "f1", display: "visible", restarted: false });
    expect(fake.display).toBe("visible");
    expect(fake.calls).toEqual([
      ["hide", {}],
      ["show", {}],
    ]);
  });

  it("plays an answer and refuses a closed session", async () => {
    const fake = new FakeSession({ profileId: "f1" });
    fake.answer("show", { id: "f1", display: "visible", restarted: true });
    fake.answer("hide", new AntidetectError("engine_too_old", "update the engine", 409));
    expect((await fake.show()).restarted).toBe(true);
    expect((await rejection(fake.hide())).code).toBe("engine_too_old");
    await fake.close();
    expect(await rejection(fake.show())).toBeInstanceOf(NotLaunched);
  });
});
