import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AntidetectError, Client, NotLaunched, Proxy } from "../../src/index.ts";
import { StubDaemon } from "./stub_daemon.ts";

let stub: StubDaemon;
let client: Client;

beforeEach(async () => {
  stub = await StubDaemon.start();
  client = new Client({ baseUrl: stub.url });
});

afterEach(async () => {
  await stub.close();
});

function bodyOf(method: string, path: string): unknown {
  const request = stub.sent(method, path).at(-1);
  expect(request, `${method} ${path} was sent`).toBeDefined();
  return request!.body.length === 0 ? undefined : JSON.parse(request!.body.toString());
}

describe("Client.open", () => {
  it("launches an idle profile, pins the default tab and dismisses dialogs", async () => {
    stub.running("p1", { tileStatus: "idle" });
    stub.route("POST", "/api/profiles/p1/launch", { body: { ok: true } });
    const session = await client.open("p1");
    expect(session.tabId).toBe("t1");
    expect(stub.sent("POST", "/api/profiles/p1/launch")).toHaveLength(1);
    expect(bodyOf("POST", "/api/profiles/p1/tools/set_dialog_policy")).toEqual({
      action: "dismiss",
      minDelayMs: 800,
      maxDelayMs: 2500,
      tab: "t1",
    });
  });

  it("reuses a running profile", async () => {
    stub.running("p1");
    const session = await client.open("p1");
    expect(session.ephemeral).toBe(false);
    expect(stub.sent("POST", "/api/profiles/p1/launch")).toHaveLength(0);
  });

  it("an unknown profile throws not_found", async () => {
    stub.route("GET", "/api/profiles", { body: [] });
    await expect(client.open("nope")).rejects.toMatchObject({ code: "not_found", status: 404 });
  });
});

describe("Client.devices", () => {
  it("returns the device rows of the daemon unchanged", async () => {
    const rows = [
      { id: "dell-xps-15-9530-win11", os: "Windows", formFactor: "desktop" },
      { id: "google-pixel-9-android15", os: "Android", formFactor: "mobile" },
    ];
    stub.route("GET", "/api/devices", { body: rows });
    const devices = await client.devices();
    expect(devices).toEqual(rows);
    expect(devices.filter((device) => device.formFactor === "mobile").map((device) => device.id)).toEqual(["google-pixel-9-android15"]);
  });

  it("a body that is not a list throws bad_response", async () => {
    stub.route("GET", "/api/devices", { body: { message: "no" } });
    await expect(client.devices()).rejects.toMatchObject({ code: "bad_response" });
  });
});

describe("Client.openEphemeral", () => {
  it("creates an ephemeral profile with the proxy and launches it", async () => {
    stub.route("POST", "/api/profiles", { body: { id: "e1" } });
    stub.route("POST", "/api/profiles/e1/launch", { body: { ok: true } });
    stub.running("e1");
    const proxy = new Proxy({ type: "SOCKS5", host: "127.0.0.1", port: 1080, username: "u", password: "secret-value" });
    const session = await client.openEphemeral({ deviceId: "dev-1", proxy, name: "n1" });
    expect(session.ephemeral).toBe(true);
    expect(bodyOf("POST", "/api/profiles")).toEqual({
      deviceProfileId: "dev-1",
      ephemeral: true,
      name: "n1",
      proxy: { type: "SOCKS5", host: "127.0.0.1", port: 1080, username: "u", password: "secret-value" },
    });
    expect(String(proxy)).not.toContain("secret-value");
  });

  it("deletes the profile when the launch fails, and notes a failed delete", async () => {
    stub.route("POST", "/api/profiles", { body: { id: "e1" } });
    stub.route("POST", "/api/profiles/e1/launch", { status: 500, body: { message: "internal error" } });
    stub.route("DELETE", "/api/profiles/e1", { status: 409, body: { message: "busy deleting" } });
    const error = await client.openEphemeral({ deviceId: "dev-1" }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(AntidetectError);
    expect((error as AntidetectError).code).toBe("internal");
    expect((error as AntidetectError).notes).toEqual([expect.stringContaining("the delete of profile e1 failed")]);
    expect(stub.sent("DELETE", "/api/profiles/e1")).toHaveLength(1);
  });

  it("closes the ephemeral session when the dialog policy fails", async () => {
    stub.route("POST", "/api/profiles", { body: { id: "e1" } });
    stub.route("POST", "/api/profiles/e1/launch", { body: { ok: true } });
    stub.tool("e1", "set_dialog_policy", { status: 409, body: { code: "not_launched", message: "gone" } });
    stub.running("e1");
    stub.route("POST", "/api/profiles/e1/stop", { body: { ok: true } });
    await expect(client.openEphemeral({ deviceId: "dev-1" })).rejects.toBeInstanceOf(NotLaunched);
    expect(stub.sent("POST", "/api/profiles/e1/stop")).toHaveLength(1);
  });
});

describe("profiles", () => {
  it("createProfile names a saved profile client-<8 hex digits>", async () => {
    stub.route("POST", "/api/profiles", { body: { id: "s1" } });
    expect(await client.createProfile("dev-1")).toBe("s1");
    expect(bodyOf("POST", "/api/profiles")).toEqual({ deviceProfileId: "dev-1", name: expect.stringMatching(/^client-[0-9a-f]{8}$/) });
  });

  it("deleteProfile deletes at once past the trash", async () => {
    stub.route("DELETE", "/api/profiles/s1", { status: 204 });
    await client.deleteProfile("s1");
    expect(stub.sent("DELETE", "/api/profiles/s1?permanent=true")).toHaveLength(1);
  });

  it("a profile list that is not a list throws bad_response", async () => {
    stub.route("GET", "/api/profiles", { body: { id: "p1" } });
    await expect(client.profiles()).rejects.toMatchObject({ code: "bad_response" });
  });
});

describe("Session.close", () => {
  it("a profile the daemon no longer holds counts as closed", async () => {
    stub.running("p1");
    stub.route("POST", "/api/profiles/p1/stop", { status: 404, body: { message: "no profile" } });
    const session = await client.open("p1");
    await session.close();
    await expect(session.click("e1")).rejects.toBeInstanceOf(NotLaunched);
  });

  it("a failed close goes up and a second close retries", async () => {
    stub.running("p1");
    stub.route("POST", "/api/profiles/p1/stop", { status: 500, body: { message: "internal error" } });
    stub.route("POST", "/api/profiles/p1/stop", { body: { ok: true } });
    const session = await client.open("p1");
    await expect(session.close()).rejects.toMatchObject({ code: "internal" });
    await session.close();
    expect(stub.sent("POST", "/api/profiles/p1/stop")).toHaveLength(2);
  });

  it("await using closes the session", async () => {
    stub.running("p1");
    stub.route("POST", "/api/profiles/p1/stop", { body: { ok: true } });
    {
      await using session = await client.open("p1");
      expect(session.profileId).toBe("p1");
    }
    expect(stub.sent("POST", "/api/profiles/p1/stop")).toHaveLength(1);
  });
});
