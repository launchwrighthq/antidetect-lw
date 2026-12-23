import { createServer } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as client from "../../src/index.ts";
import { ERROR_CLASSES } from "../../src/errors.ts";
import { Transport } from "../../src/transport.ts";
import { StubDaemon } from "./stub_daemon.ts";

const { AntidetectError, Client, DaemonUnreachable, NotLaunched, TimeoutError } = client;

let stub: StubDaemon;

beforeEach(async () => {
  stub = await StubDaemon.start();
});

afterEach(async () => {
  await stub.close();
});

async function openSession(timeoutMs = 60000): Promise<client.Session> {
  stub.running("p1");
  return new Client({ baseUrl: stub.url, timeoutMs }).open("p1");
}

async function caught(promise: Promise<unknown>): Promise<client.AntidetectError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(AntidetectError);
  return error as client.AntidetectError;
}

describe("error codes", () => {
  const cases: Array<[string, number, string]> = [
    ["not_launched", 409, "NotLaunched"],
    ["no_such_ref", 422, "NoSuchRef"],
    ["busy", 422, "Busy"],
    ["out_of_viewport", 422, "OutOfViewport"],
    ["file_chooser_not_opened", 422, "FileChooserNotOpened"],
    ["navigation_failed", 422, "NavigationFailed"],
    ["timeout", 408, "TimeoutError"],
    ["no_such_frame", 422, "NoSuchFrame"],
    ["no_such_tab", 422, "NoSuchTab"],
    ["sync_active", 409, "SyncActive"],
    ["no_history", 422, "NoHistory"],
    ["button_held", 409, "ButtonHeld"],
    ["button_not_held", 409, "ButtonNotHeld"],
    ["key_held", 409, "KeyHeld"],
    ["key_not_held", 409, "KeyNotHeld"],
    ["text_input_unavailable", 422, "TextInputUnavailable"],
    ["touch_unavailable", 422, "TouchUnavailable"],
    ["unknown_tool", 404, "AntidetectError"],
    ["internal", 500, "AntidetectError"],
  ];

  it.each(cases)("a %s answer throws its class", async (code, status, className) => {
    const session = await openSession();
    stub.tool("p1", "click", { status, body: { code, message: "from the daemon" } });
    const error = await caught(session.click("e1"));
    const ErrorClass = (client as unknown as Record<string, new (...args: never[]) => Error>)[className];
    expect(ErrorClass).toBeDefined();
    expect(error).toBeInstanceOf(ErrorClass!);
    expect(error.constructor.name).toBe(className);
    expect(error.name).toBe(className);
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
    expect(error.message).toBe("from the daemon");
  });

  it("maps the same codes as the Python client", () => {
    const pythonCodes = [
      "not_launched", "no_such_ref", "busy", "out_of_viewport", "file_chooser_not_opened", "navigation_failed", "timeout",
      "no_such_frame", "no_such_tab", "sync_active", "no_history", "button_held", "button_not_held", "key_held",
      "key_not_held", "text_input_unavailable", "touch_unavailable",
      // extension-automation spec 2.13
      "extension_automation_off", "engine_without_extension_automation", "extension_not_loaded", "extension_not_in_library",
      "no_action", "action_disabled", "no_toolbar_window", "popup_failed", "no_options_page", "invalid_extension_path",
      "no_side_panel", "no_worker", "worker_start_timeout", "no_offscreen_document", "no_prompt", "no_host_permissions",
      "invalid_url", "unknown_command", "no_menu", "unknown_menu_item", "item_disabled", "live_load_failed", "unload_failed",
      "invalid_automation_extensions",
      // live-backup spec 2.6
      "profile_busy", "profile_ephemeral", "live_copy_torn", "live_copy_locked", "disk_full",
      // export and import
      "passphrase_too_short", "wrong_passphrase", "not_a_profile_file", "archive_damaged", "engine_too_old", "profile_exists",
      "export_file_missing",
      // tab-and-domain-proxy spec 2.9
      "proxy_unreachable", "invalid_proxy", "invalid_domain", "domain_taken", "too_many_rules", "engine_lacks_proxy_rules",
    ];
    expect(Object.keys(ERROR_CLASSES).sort()).toEqual(pythonCodes.sort());
    const exported = client as unknown as Record<string, unknown>;
    for (const ErrorClass of Object.values(ERROR_CLASSES)) expect(exported[ErrorClass.name]).toBe(ErrorClass);
  });

  it("a code that only the prototype has stays an AntidetectError", async () => {
    const session = await openSession();
    stub.tool("p1", "click", { status: 422, body: { code: "constructor", message: "odd" } });
    const error = await caught(session.click("e1"));
    expect(error.constructor).toBe(AntidetectError);
    expect(error.code).toBe("constructor");
  });
});

describe("message-only and non-JSON error bodies", () => {
  it.each([
    [400, "invalid_argument"],
    [404, "not_found"],
    [408, "timeout"],
    [409, "conflict"],
    [422, "unprocessable"],
    [500, "internal"],
    [418, "http_418"],
  ])("status %i with { message } takes the code %s", async (status, code) => {
    stub.route("GET", "/api/health", { status, body: { message: "profile route says no" } });
    const error = await caught(new Client({ baseUrl: stub.url }).health());
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
    expect(error.message).toBe("profile route says no");
  });

  it("an error body that is not JSON gives its text as the message", async () => {
    stub.route("GET", "/api/health", { status: 502, raw: "bad gateway" });
    const error = await caught(new Client({ baseUrl: stub.url }).health());
    expect([error.code, error.status, error.message]).toEqual(["http_502", 502, "bad gateway"]);
  });

  it("an empty code falls back to the status code", async () => {
    stub.route("GET", "/api/health", { status: 409, body: { code: "", message: "m" } });
    expect((await caught(new Client({ baseUrl: stub.url }).health())).code).toBe("conflict");
  });

  it("a message that is not a string gives the body text, cut at 500 characters", async () => {
    stub.route("GET", "/api/health", { status: 400, body: { code: "x", message: 3, pad: "y".repeat(600) } });
    const error = await caught(new Client({ baseUrl: stub.url }).health());
    expect(error.message.length).toBe(500);
    expect(error.message.startsWith('{"code":"x"')).toBe(true);
  });
});

describe("transport failures", () => {
  it("a closed port throws DaemonUnreachable with the base URL", async () => {
    const port = await freePort();
    const error = await caught(new Client({ baseUrl: `http://127.0.0.1:${port}/` }).health());
    expect(error).toBeInstanceOf(DaemonUnreachable);
    expect(error.code).toBe("daemon_unreachable");
    expect(error.status).toBeNull();
    expect(error.message).toContain(`no daemon answers at http://127.0.0.1:${port}:`);
  });

  it("no answer within timeoutMs throws TimeoutError with no status", async () => {
    stub.route("GET", "/api/health", { body: { status: "ok" }, delayMs: 500 });
    const error = await caught(new Client({ baseUrl: stub.url, timeoutMs: 100 }).health());
    expect(error).toBeInstanceOf(TimeoutError);
    expect([error.code, error.status]).toEqual(["timeout", null]);
    expect(error.message).toContain("GET /api/health: no answer in time");
  });

  it("a tool that waits gets its wait plus the margin as HTTP time", async () => {
    const session = await openSession(100);
    stub.tool("p1", "wait_for", { body: { ok: true }, delayMs: 300 });
    await session.waitFor({ text: "Ready", timeoutMs: 200 });
    stub.tool("p1", "click", { body: { ok: true }, delayMs: 300 });
    expect(await caught(session.click("e1"))).toBeInstanceOf(TimeoutError);
  });

  it("a success body that is not JSON throws bad_response", async () => {
    stub.route("GET", "/api/health", { raw: "<html>" });
    const error = await caught(new Client({ baseUrl: stub.url }).health());
    expect([error.code, error.status]).toEqual(["bad_response", 200]);
  });

  it("a bad base URL throws before any request", () => {
    expect(() => new Client({ baseUrl: "127.0.0.1:4765" })).toThrow(TypeError);
  });
});

describe("request shapes", () => {
  it("sends a JSON body with its content type, and no body when there is none", async () => {
    const transport = new Transport(`${stub.url}//`, 1000);
    stub.route("POST", "/api/x", { body: { done: true } });
    stub.route("POST", "/api/y", { status: 204 });
    expect(await transport.request("POST", "/api/x", { a: 1 })).toEqual({ done: true });
    expect(await transport.request("POST", "/api/y")).toBeNull();
    const [withBody, withoutBody] = stub.requests;
    expect(withBody?.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(withBody!.body.toString())).toEqual({ a: 1 });
    expect(withoutBody?.headers["content-type"]).toBeUndefined();
    expect(withoutBody?.body.length).toBe(0);
  });

  it("a tab-scoped tool carries the pinned tab and a profile-wide tool does not", async () => {
    const session = await openSession();
    stub.tool("p1", "click", { body: { ok: true } });
    stub.tool("p1", "clear_cookies", { body: { removed: 2 } });
    await session.click("e1");
    expect(await session.clearCookies({ domain: "example.com" })).toBe(2);
    const click = stub.sent("POST", "/api/profiles/p1/tools/click").at(-1)!;
    const clear = stub.sent("POST", "/api/profiles/p1/tools/clear_cookies").at(-1)!;
    expect(JSON.parse(click.body.toString())).toEqual({ ref: "e1", tab: "t1" });
    expect(JSON.parse(clear.body.toString())).toEqual({ domain: "example.com" });
  });

  it("a closed session refuses calls with NotLaunched", async () => {
    const session = await openSession();
    stub.route("POST", "/api/profiles/p1/stop", { body: { ok: true } });
    await session.close();
    await session.close();
    expect(stub.sent("POST", "/api/profiles/p1/stop")).toHaveLength(1);
    expect(await caught(session.click("e1"))).toBeInstanceOf(NotLaunched);
  });
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address !== null ? resolve(address.port) : reject(new Error("no port"))));
    });
  });
}
