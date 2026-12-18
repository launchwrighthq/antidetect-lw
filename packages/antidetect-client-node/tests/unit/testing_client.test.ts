import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AntidetectError, NotLaunched, Proxy } from "../../src/index.ts";
import { FakeClient, FakeSession } from "../../src/testing.ts";

const NETSCAPE = [
  "# Netscape HTTP Cookie File",
  "#HttpOnly_.example.com\tTRUE\t/\tTRUE\t4102444800\tsid\ts1",
  "shop.example.com\tFALSE\t/\tFALSE\t0\tcart\tc1",
  "",
  "broken line",
  "",
].join("\n");

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "fake-client-"));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe("FakeClient", () => {
  it("hands out the given sessions, then fresh ones", async () => {
    const scripted = new FakeSession();
    const client = new FakeClient(scripted);
    const proxy = new Proxy({ type: "HTTP", host: "h", port: 8080 });
    const first = await client.openEphemeral({ deviceId: "dev-1", proxy });
    const second = await client.open("p7");
    expect(first).toBe(scripted);
    expect([first.profileId, first.ephemeral]).toEqual(["ephemeral-1", true]);
    expect([second.profileId, second.ephemeral]).toEqual(["p7", false]);
    expect(client.calls[0]).toEqual(["open_ephemeral", { deviceId: "dev-1", proxy, name: undefined }]);
  });

  it("throws a scripted open error", async () => {
    const client = new FakeClient();
    client.answer("open", new AntidetectError("not_found", "no profile p1", 404));
    await expect(client.open("p1")).rejects.toBeInstanceOf(AntidetectError);
    expect(() => client.answer("goto", 1)).toThrow(/has no method goto/);
  });

  it("lists the scripted devices, or none", async () => {
    const client = new FakeClient();
    expect(await client.devices()).toEqual([]);
    client.answer("devices", [{ id: "google-pixel-9-android15", formFactor: "mobile" }]);
    expect((await client.devices()).map((device) => device.id)).toEqual(["google-pixel-9-android15"]);
    expect(client.calls.map(([name]) => name)).toEqual(["devices", "devices"]);
  });

  it("manages profiles", async () => {
    const client = new FakeClient();
    const profileId = await client.createProfile("dev-1", { name: "demo" });
    expect((await client.profiles()).map((profile) => profile.id)).toEqual([profileId]);
    await client.deleteProfile(profileId);
    expect(await client.profiles()).toEqual([]);
  });

  it("queues an import for a stopped profile and writes it at open", async () => {
    const jar = join(folder, "cookies.txt");
    await writeFile(jar, NETSCAPE);
    const fake = new FakeClient();
    const preview = await fake.importCookies("p1", jar, { dryRun: true });
    expect(preview.state).toBe("preview");
    expect(preview.entries.map((entry) => entry.status)).toEqual(["ready", "ready", "skipped"]);
    expect(preview.entries[2]).toEqual({ index: 5, name: "", domain: "", path: "", status: "skipped", reason: "malformed_line" });
    expect(fake.pendingCookies.has("p1")).toBe(false);
    const pending = await fake.importCookies("p1", jar);
    expect([pending.state, pending.summary.ready]).toEqual(["pending", 2]);
    const session = await fake.open("p1");
    expect(Object.fromEntries(session.cookies.map((cookie) => [cookie.name, cookie.httpOnly]))).toEqual({ sid: true, cart: false });
    expect(fake.pendingCookies.size).toBe(0);
  });

  it.skipIf(process.platform === "win32")("writes into a running profile and exports with mode 0600", async () => {
    const fake = new FakeClient();
    const session = await fake.open("p1");
    await session.addCookies([{ name: "old", value: "o", domain: "old.test" }]);
    const source = join(folder, "in.json");
    const partitionKey = { topLevelSite: "https://shop.test", hasCrossSiteAncestor: false };
    await writeFile(
      source,
      JSON.stringify({
        cookies: [
          { name: "sid", value: "s1", domain: ".example.com", sameSite: "lax", expirationDate: 4102444800, secure: true },
          { name: "chip", value: "c", domain: "w.example.com", secure: true, partitionKey },
          { value: "no name" },
        ],
      }),
    );
    const written = await fake.importCookies("p1", source, { mode: "replace" });
    expect(written.state).toBe("written");
    expect(written.entries.map((entry) => entry.status)).toEqual(["written", "written", "skipped"]);
    expect(session.cookies.map((cookie) => cookie.name).sort()).toEqual(["chip", "sid"]);

    const exported = await fake.exportCookies("p1", join(folder, "out.txt"), { format: "netscape" });
    expect(exported.count).toBe(1);
    expect(exported.leftOut).toEqual({ partitioned: 1, unrepresentable: 0, sameSiteLost: 1 });
    expect((await stat(join(folder, "out.txt"))).mode & 0o777).toBe(0o600);
    const asJson = await fake.exportCookies("p1", join(folder, "out.json"), { domains: ["example.com"] });
    const entries = JSON.parse(await readFile(join(folder, "out.json"), "utf8")) as Array<Record<string, unknown>>;
    expect(asJson.count).toBe(2);
    expect(entries[0]).toEqual({
      name: "sid", value: "s1", domain: ".example.com", path: "/", hostOnly: false, secure: true,
      httpOnly: false, sameSite: "lax", session: false, expirationDate: 4102444800,
    });
    expect(entries[1]?.partitionKey).toEqual(partitionKey);
  });

  it("refuses the export of a stopped profile with NotLaunched", async () => {
    const fake = new FakeClient();
    await (await fake.open("p1")).close();
    const out = join(folder, "out.json");
    await expect(fake.exportCookies("p1", out)).rejects.toBeInstanceOf(NotLaunched);
    expect(fake.calls.at(-1)).toEqual(["export_cookies", { profileId: "p1", path: out, format: "json", domains: undefined }]);
  });

  it("refuses an unknown format before it reads the file", async () => {
    const fake = new FakeClient();
    await expect(fake.importCookies("p1", join(folder, "missing.txt"), { format: "xml" as "json" })).rejects.toThrow(TypeError);
  });
});
