// The HTTP contract the UI reads (spec section 2.6). It drives buildHttpApi with
// app.inject (no socket) over real stores and an in-memory device database, so
// each route returns the DTO shape app/ui/src/api/client.ts expects. The engine
// and MCP layers are out of scope here; launch has its own end-to-end test.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { FastifyInstance } from "fastify";
import Database from "better-sqlite3";
import { defaultProfileOptions, type CdpEndpoint, type DeviceConfig, type IpIntel, type ProxyConfig } from "@antidetect/contracts";
import { sampleDesktopConfig, sampleMobileConfig } from "@antidetect/fake-engine";
import { openDatabase, SqliteProfileStore } from "@antidetect/profiles";
import { createInMemoryKeychain, type ProviderClient, type ProxyChecker } from "@antidetect/proxy";
import { createToolDispatcher } from "@antidetect/mcp";
import {
  CoreApi,
  IpIntelCache,
  ProfileOptionsStore,
  ProxyStore,
  SelfTestStore,
  SettingsStore,
  HttpError,
  buildHttpApi,
  createProxyControl,
  currentRequestActor,
  openDeviceDb,
  profileNameReader,
  resolveConfig,
  sessionResolver,
  settingsDefaults,
  withIpIntel,
  type CoreContext,
  type SessionManager,
} from "../src/index.ts";
import { fakeEngineList, staticEngineStore } from "../src/engineStore.ts";
import { postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";
import { withFakeCdp } from "./support/cdpDoubles.ts";

const requireFromHere = createRequire(import.meta.url);

function seedDevice(dbPath: string, id: string, deviceClass: string, os: string, config: DeviceConfig): void {
  const schema = readFileSync(requireFromHere.resolve("@antidetect/contracts/db/device-schema.sql"), "utf8");
  const db = new Database(dbPath);
  db.exec(schema);
  db.prepare(
    `INSERT INTO device_profiles
     (id, device_class, os, chrome_version, valid_version_min, valid_version_max, source, collected_at, config_json, needs_version_bump)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  ).run(id, deviceClass, os, config.chromeVersion, "141.0.0.0", "141.9999.0.0", "generator", new Date().toISOString(), JSON.stringify(config)); // publish-audit: allow version string
  db.close();
}

const stubSessions: SessionManager = {
  launch: () => Promise.reject(new Error("not launched in this test")),
  stop: () => Promise.resolve(),
  whileIdle: async (_profileId, work) => {
    await work();
    return true;
  },
  get: () => undefined,
  tileStatus: () => "idle",
  focus: () => {},
  focused: () => undefined,
  listActive: () => [],
  stopAll: () => Promise.resolve(),
};

// Each config the stub checker received, so a test reads the stored password
// a check used without the API ever returning it.
const checkedConfigs: Array<{ config: ProxyConfig; profileTimezone?: string }> = [];

const stubChecker: ProxyChecker = {
  check: async (config, profileTimezone) => {
    checkedConfigs.push({ config, profileTimezone });
    return {
    reachable: true,
    exitIp: "203.0.113.7",
    country: "US",
    timezone: "America/New_York",
    timezoneMismatch: false,
    latencyMs: 42,
    dnsThroughProxy: true,
    webrtcExitOnly: true,
    };
  },
};

// The merged intel the fake lookup returns for the stub exit IP (spec D42).
const stubIntel: IpIntel = {
  ip: "203.0.113.7",
  country: "US",
  region: "Virginia",
  city: "Ashburn",
  isp: "Example ISP",
  org: "Example Org",
  asn: "AS64500",
  connection: "datacenter",
  vpn: null,
  proxy: true,
  tor: null,
  hosting: true,
  geo: { lat: 39.03, lon: -77.5 },
  sources: [{ name: "ip-api.com", ok: true }],
  checkedAt: "2026-11-20T00:00:00.000Z",
};

const stubIdentity = async () => ({ userAgent: "Mozilla/5.0 (test)", acceptLanguage: "en-US" });

const stubProvider: ProviderClient = {
  listEndpoints: async () => [
    { provider: "webshare", type: "HTTP", host: "gw.example", port: 8080, username: "u1" },
  ],
};

describe("core HTTP API", () => {
  let dir: string;
  let app: FastifyInstance;

  beforeEach(async () => {
    checkedConfigs.length = 0;
    dir = await mkdtemp(join(tmpdir(), "antidetect-http-"));
    const deviceDbPath = join(dir, "devices.db");
    seedDevice(deviceDbPath, "dev-desktop", "windows-laptop", "Windows 11", sampleDesktopConfig());
    seedDevice(deviceDbPath, "dev-mobile", "android-phone", "Android 15", sampleMobileConfig());

    const config = resolveConfig({ dataDir: dir, deviceDbPath });
    const appDb = openDatabase(join(dir, "app.db"));
    const deviceDb = openDeviceDb(deviceDbPath);
    const keychain = createInMemoryKeychain();
    const profiles = new SqliteProfileStore({ db: appDb, dataRoot: dir });
    const proxyStore = new ProxyStore(appDb, keychain);
    const context: CoreContext = {
      profiles,
      profileOptions: new ProfileOptionsStore(appDb),
      deviceDb,
      proxyStore,
      settings: new SettingsStore(appDb, config, settingsDefaults),
      selfTest: new SelfTestStore(appDb, profiles, deviceDb),
      sessions: stubSessions,
      tools: createToolDispatcher(sessionResolver({ sessions: stubSessions, profileNames: profileNameReader(appDb), engine: "fake" })),
      proxyChecker: withIpIntel(stubChecker, (ip) =>
        new IpIntelCache(appDb, async () => ({ ...stubIntel, ip })).intelFor(ip),
      ),
      providerClient: stubProvider,
      keychain,
      ...createProxyControl({ db: appDb, keychain, proxyStore, checker: stubChecker, identityFor: stubIdentity }),
      engines: staticEngineStore(fakeEngineList([141, 152])),
      dataRoot: dir,
    };
    app = buildHttpApi(new CoreApi(context));
  });

  afterEach(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function createProfile(body: Record<string, unknown>): Promise<{ id: string }> {
    const res = await app.inject({ method: "POST", url: "/api/profiles", payload: body });
    expect(res.statusCode).toBe(200);
    return res.json() as { id: string };
  }

  it("answers degraded on the fake engine and ok only when an engine can launch (R6)", async () => {
    // The default app runs the fake engine, so health is degraded.
    const health = await app.inject({ method: "GET", url: "/api/health" });
    expect(health.statusCode).toBe(503);
    expect(health.json()).toMatchObject({ status: "degraded", engine: "fake" });

    const ready = buildHttpApi(new CoreApi({} as CoreContext), { engine: "real", engineReady: () => true });
    const readyRes = await ready.inject({ method: "GET", url: "/api/health" });
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.json()).toEqual({ status: "ok", engine: "real" });
    await ready.close();

    const notReady = buildHttpApi(new CoreApi({} as CoreContext), { engine: "real", engineReady: () => false });
    const notReadyRes = await notReady.inject({ method: "GET", url: "/api/health" });
    expect(notReadyRes.statusCode).toBe(503);
    expect(notReadyRes.json()).toMatchObject({ status: "degraded", engine: "real" });
    await notReady.close();
  });

  it("a core with no team gives every profile team null and serves no team route", async () => {
    const summary = await createProfile({ name: "Local", deviceProfileId: "dev-desktop" });
    expect((summary as { team?: unknown }).team).toBeNull();
    const share = await app.inject({ method: "POST", url: `/api/profiles/${summary.id}/share`, payload: { groupId: "g1" } });
    expect(share.statusCode).toBe(404);
  });

  it("runs the team auth hook before every route and keeps its actor for the request", async () => {
    let seen: unknown;
    const teamApp = buildHttpApi(new CoreApi({} as CoreContext), {
      team: {
        authHook: async (request) => {
          if (request.headers.authorization === "Bearer bad") throw new HttpError(401, "unknown token", { code: "unauthorized" });
          request.teamActor = { userId: "u1", tokenId: null, tokenName: null, via: "ui", subject: null };
        },
        routes: [(instance) => instance.get("/api/team-probe", async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          seen = currentRequestActor();
          return { ok: true };
        })],
      },
    });
    const refused = await teamApp.inject({ method: "GET", url: "/api/health", headers: { authorization: "Bearer bad" } });
    expect(refused.statusCode).toBe(401);
    expect(refused.json()).toMatchObject({ code: "unauthorized" });
    expect((await teamApp.inject({ method: "GET", url: "/api/team-probe" })).json()).toEqual({ ok: true });
    expect(seen).toMatchObject({ userId: "u1", via: "ui" });
    expect(currentRequestActor()).toBeUndefined();
    await teamApp.close();
  });

  it("creates a profile and reads it back with its device label", async () => {
    const summary = await createProfile({ name: "Shopper-US", deviceProfileId: "dev-desktop" });
    const list = await app.inject({ method: "GET", url: "/api/profiles" });
    expect((list.json() as unknown[]).length).toBe(1);

    const detail = await app.inject({ method: "GET", url: `/api/profiles/${summary.id}` });
    const body = detail.json() as { device: { formFactor: string; os: string }; proxy: unknown };
    expect(body.device.formFactor).toBe("desktop");
    expect(body.device.os).toBe("Windows 11");
    expect(body.proxy).toBeNull();
  });

  it("assigns a random complete device to a profile created with a name only", async () => {
    const refused = await app.inject({ method: "POST", url: "/api/profiles", payload: { name: "No-pool" } });
    expect(refused.statusCode).toBe(422);
    expect((refused.json() as { message: string }).message).toContain("measured GPU and OS data");
    const measured: DeviceConfig = {
      ...sampleDesktopConfig(),
      webgl2: { parameters: { MAX_TEXTURE_SIZE: 16384 }, extensions: [] },
      voices: [],
      emojiFamily: "Segoe UI Emoji",
      genericFonts: { sansSerif: "Arial", serif: "Times New Roman", monospace: "Consolas", systemUi: "Segoe UI" },
    };
    seedDevice(join(dir, "devices.db"), "dev-measured", "windows-laptop", "Windows 11", measured);

    const summary = await createProfile({ name: "Name-only" });
    const detail = await app.inject({ method: "GET", url: `/api/profiles/${summary.id}` });
    expect((detail.json() as { deviceProfileId: string }).deviceProfileId).toBe("dev-measured");
  });

  it("rejects a profile bound to an unknown device", async () => {
    const res = await app.inject({ method: "POST", url: "/api/profiles", payload: { name: "X", deviceProfileId: "missing" } });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { message: string }).message).toContain("missing");
  });

  it("stores a proxy secret in the keychain and reports only its presence", async () => {
    const summary = await createProfile({
      name: "With-Proxy",
      deviceProfileId: "dev-desktop",
      proxy: { type: "SOCKS5", host: "proxy.example", port: 1080, username: "u", password: "s3cret" },
    });
    const detail = await app.inject({ method: "GET", url: `/api/profiles/${summary.id}` });
    const proxy = (detail.json() as { proxy: { credentialSet: boolean; host: string } }).proxy;
    expect(proxy.host).toBe("proxy.example");
    expect(proxy.credentialSet).toBe(true);
    expect(JSON.stringify(detail.json())).not.toContain("s3cret");
  });

  async function patchProxy(id: string, proxy: Record<string, unknown>): Promise<void> {
    const res = await app.inject({ method: "PATCH", url: `/api/profiles/${id}`, payload: { proxy } });
    expect(res.statusCode).toBe(200);
  }

  async function checkProfile(id: string) {
    const res = await app.inject({ method: "POST", url: `/api/profiles/${id}/proxy/check` });
    return { status: res.statusCode, body: res.json() as Record<string, unknown> };
  }

  it("keeps the stored password when a proxy update omits it, and saves the username", async () => {
    const summary = await createProfile({
      name: "Keep-Secret",
      deviceProfileId: "dev-desktop",
      proxy: { type: "HTTP", host: "proxy.example", port: 8080, username: "u1", password: "s3cret" },
    });
    await patchProxy(summary.id, { type: "HTTP", host: "proxy2.example", port: 8081, username: "u2" });

    const detail = await app.inject({ method: "GET", url: `/api/profiles/${summary.id}` });
    const proxy = (detail.json() as { proxy: { username: string; host: string; credentialSet: boolean } }).proxy;
    expect(proxy).toMatchObject({ username: "u2", host: "proxy2.example", credentialSet: true });
    expect(JSON.stringify(detail.json())).not.toContain("s3cret");

    await checkProfile(summary.id);
    expect(checkedConfigs.at(-1)!.config).toEqual({
      type: "HTTP",
      host: "proxy2.example",
      port: 8081,
      username: "u2",
      password: "s3cret",
    });
  });

  it("replaces the stored password when a proxy update carries one", async () => {
    const summary = await createProfile({
      name: "New-Secret",
      deviceProfileId: "dev-desktop",
      proxy: { type: "SOCKS5", host: "proxy.example", port: 1080, username: "u1", password: "old" },
    });
    await patchProxy(summary.id, { type: "SOCKS5", host: "proxy.example", port: 1080, username: "u1", password: "new" });
    await checkProfile(summary.id);
    expect(checkedConfigs.at(-1)!.config.password).toBe("new");
  });

  it("checks a saved profile's proxy with its stored credentials and records the exit", async () => {
    const summary = await createProfile({
      name: "Check-Me",
      deviceProfileId: "dev-desktop",
      proxy: { type: "SOCKS5", host: "proxy.example", port: 1080, username: "u", password: "s3cret" },
      timezoneOverride: "Europe/Paris",
    });
    const { status, body } = await checkProfile(summary.id);
    expect(status).toBe(200);
    expect(body).toMatchObject({ reachable: true, exitIp: "203.0.113.7", country: "US", latencyMs: 42, error: null });
    expect((body as { intel: IpIntel }).intel).toEqual(stubIntel);
    expect(JSON.stringify(body)).not.toContain("s3cret");
    expect(checkedConfigs.at(-1)).toMatchObject({ config: { password: "s3cret" }, profileTimezone: "Europe/Paris" });

    const detail = await app.inject({ method: "GET", url: `/api/profiles/${summary.id}` });
    const proxy = (detail.json() as { proxy: { lastExitIp: string; lastExitCountry: string; lastLatencyMs: number } }).proxy;
    expect(proxy).toMatchObject({ lastExitIp: "203.0.113.7", lastExitCountry: "US", lastLatencyMs: 42, lastIntel: stubIntel });
  });

  it("answers 422 when the profile has no proxy to check", async () => {
    const summary = await createProfile({ name: "No-Proxy", deviceProfileId: "dev-desktop" });
    const { status, body } = await checkProfile(summary.id);
    expect(status).toBe(422);
    expect(body.message).toMatch(/has no proxy to check/);
  });

  it("updates, clones and deletes a profile", async () => {
    const summary = await createProfile({ name: "Edit-Me", deviceProfileId: "dev-desktop" });
    const updated = await app.inject({
      method: "PATCH",
      url: `/api/profiles/${summary.id}`,
      payload: { name: "Edited", status: "active" },
    });
    expect((updated.json() as { name: string; status: string }).name).toBe("Edited");
    expect((updated.json() as { status: string }).status).toBe("active");

    const clone = await app.inject({ method: "POST", url: `/api/profiles/${summary.id}/clone` });
    expect((clone.json() as { id: string }).id).not.toBe(summary.id);

    const removed = await app.inject({ method: "DELETE", url: `/api/profiles/${summary.id}` });
    expect(removed.statusCode).toBe(204);
    const list = await app.inject({ method: "GET", url: "/api/profiles" });
    expect((list.json() as unknown[]).length).toBe(1);
  });

  it("stops a profile and returns it with an idle tile status", async () => {
    const summary = await createProfile({ name: "Stop-Me", deviceProfileId: "dev-desktop" });
    const res = await app.inject({ method: "POST", url: `/api/profiles/${summary.id}/stop` });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { tileStatus: string }).tileStatus).toBe("idle");
  });

  it("answers 404 when stopping a missing profile", async () => {
    const res = await app.inject({ method: "POST", url: "/api/profiles/does-not-exist/stop" });
    expect(res.statusCode).toBe(404);
  });

  it("answers 404 with a message for a missing profile", async () => {
    const res = await app.inject({ method: "GET", url: "/api/profiles/does-not-exist" });
    expect(res.statusCode).toBe(404);
    expect((res.json() as { message: string }).message).toContain("does-not-exist");
  });

  it("answers 404 not_found, the code of a batch item, on launch, stop and read of a missing profile", async () => {
    const calls = [
      { method: "POST", url: "/api/profiles/does-not-exist/launch", payload: {} },
      { method: "POST", url: "/api/profiles/does-not-exist/stop" },
      { method: "GET", url: "/api/profiles/does-not-exist" },
    ] as const;
    for (const call of calls) {
      const res = await app.inject(call);
      expect(res.statusCode, call.url).toBe(404);
      expect(res.json(), call.url).toMatchObject({ code: "not_found" });
    }
  });

  it("lists devices, filters by form factor source and reads a device config", async () => {
    const all = await app.inject({ method: "GET", url: "/api/devices" });
    expect((all.json() as unknown[]).length).toBe(2);
    expect((all.json() as Array<{ complete: boolean }>).map((device) => device.complete)).toEqual([false, false]);

    const fresh = await app.inject({ method: "GET", url: "/api/devices?freshness=fresh" });
    expect((fresh.json() as unknown[]).length).toBe(2);

    const detail = await app.inject({ method: "GET", url: "/api/devices/dev-mobile" });
    const body = detail.json() as { formFactor: string; config: { navigator: { userAgentData: { mobile: boolean } } } };
    expect(body.formFactor).toBe("mobile");
    expect(body.config.navigator.userAgentData.mobile).toBe(true);
  });

  it("creates and lists a group", async () => {
    const created = await app.inject({ method: "POST", url: "/api/groups", payload: { name: "Warming" } });
    expect((created.json() as { name: string }).name).toBe("Warming");
    const list = await app.inject({ method: "GET", url: "/api/groups" });
    expect((list.json() as unknown[]).length).toBe(1);
  });

  it("checks a proxy and maps the result to the UI shape", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/proxy/check",
      payload: { type: "SOCKS5", host: "proxy.example", port: 1080 },
    });
    const body = res.json() as {
      reachable: boolean;
      exitIp: string;
      country: string;
      latencyMs: number;
      dnsThroughProxy: boolean;
      webrtcExitOnly: boolean;
    };
    expect(body.reachable).toBe(true);
    expect(body.exitIp).toBe("203.0.113.7");
    expect(body.country).toBe("US");
    expect(body.latencyMs).toBe(42);
    expect(body.dnsThroughProxy).toBe(true);
    expect(body.webrtcExitOnly).toBe(true);
    expect((body as unknown as { intel: IpIntel }).intel).toEqual(stubIntel);
  });

  it("stores a provider key and imports its endpoints", async () => {
    const key = await app.inject({
      method: "POST",
      url: "/api/proxy/providers/webshare/key",
      payload: { apiKey: "token-123" },
    });
    expect(key.statusCode).toBe(204);
    const imported = await app.inject({ method: "POST", url: "/api/proxy/providers/webshare/import" });
    const endpoints = imported.json() as Array<{ provider: string; host: string; username: string | null }>;
    expect(endpoints[0]?.provider).toBe("webshare");
    expect(endpoints[0]?.username).toBe("u1");

    const byCountry = await app.inject({
      method: "POST",
      url: "/api/proxy/providers/webshare/import?country=US",
    });
    expect(byCountry.statusCode).toBe(200);
  });

  it("runs the local self-test and reads the latest run", async () => {
    const summary = await createProfile({ name: "Tested", deviceProfileId: "dev-desktop" });
    const run = await app.inject({ method: "POST", url: `/api/profiles/${summary.id}/self-test` });
    const body = run.json() as { combinedScore: number; sites: Array<{ site: string; verdict: string }> };
    expect(body.combinedScore).toBe(100);
    expect(body.sites[0]?.site).toBe("local:config-consistency");
    expect(body.sites[0]?.verdict).toBe("pass");

    const latest = await app.inject({ method: "GET", url: `/api/profiles/${summary.id}/self-test` });
    expect((latest.json() as { combinedScore: number }).combinedScore).toBe(100);
  });

  it("reads and updates settings, with the Latest engine version and no update channel", async () => {
    const got = await app.inject({ method: "GET", url: "/api/settings" });
    const settings = got.json() as Record<string, unknown>;
    expect(settings.freshnessWindowDays).toBe(90);
    expect(settings.chromiumBaseVersion).toBe("152.0.7977.54");
    expect(settings.autostart).toBe(false);
    expect(settings).not.toHaveProperty("updateChannel");

    const patched = await app.inject({
      method: "PATCH",
      url: "/api/settings",
      payload: { freshnessWindowDays: 30, updateChannel: "beta" },
    });
    expect(patched.statusCode).toBe(200);
    expect((patched.json() as { freshnessWindowDays: number }).freshnessWindowDays).toBe(30);
    expect(patched.json()).not.toHaveProperty("updateChannel");

    const autostart = await app.inject({ method: "PATCH", url: "/api/settings", payload: { autostart: true } });
    expect((autostart.json() as { autostart: boolean }).autostart).toBe(true);
  });

  it("lists the hardware presets with a valid device config each", async () => {
    const res = await app.inject({ method: "GET", url: "/api/presets" });
    expect(res.statusCode).toBe(200);
    const presets = res.json() as Array<{ id: string; label: string; class: string; platform: string; deviceConfig: { chromeVersion: string } }>;
    const ids = presets.map((preset) => preset.id);
    expect(ids).toContain("dell-xps-15-9530-win11");
    expect(ids).toContain("macbook-pro-14-m3-2023-macos15");
    expect(ids).toContain("google-pixel-9-android15");
    expect(presets.length).toBeGreaterThanOrEqual(40);
    const mac = presets.find((preset) => preset.id === "macbook-pro-14-m3-2023-macos15");
    expect(mac?.platform).toBe("macOS");
    expect(mac?.deviceConfig.chromeVersion).toBeTruthy();
  });

  it("defaults profile options, then persists an edit and a clone", async () => {
    const summary = await createProfile({ name: "Options", deviceProfileId: "dev-desktop" });
    const list = await app.inject({ method: "GET", url: "/api/profiles" });
    const row = (list.json() as Array<{ id: string; tileStatus: string }>).find((item) => item.id === summary.id);
    expect(row?.tileStatus).toBe("idle");

    const created = await app.inject({ method: "GET", url: `/api/profiles/${summary.id}` });
    const defaults = (created.json() as { options: { googleServices: boolean; hideExtensions: boolean; tor: boolean; automation: { allowAgents: boolean; connectors: { playwright: boolean } }; advancedOverrides: unknown } }).options;
    expect(defaults.googleServices).toBe(false);
    expect(defaults.hideExtensions).toBe(true);
    expect(defaults.tor).toBe(false);
    expect(defaults.automation.allowAgents).toBe(false);
    expect(defaults.automation.connectors.playwright).toBe(true);
    expect(defaults.advancedOverrides).toBeNull();

    await app.inject({
      method: "PATCH",
      url: `/api/profiles/${summary.id}`,
      payload: {
        options: {
          googleServices: true,
          hideExtensions: false,
          hardwarePresetId: "dell-xps-15-9530-win11",
          exitCountry: "DE",
          tor: true,
          automation: { allowAgents: true, connectors: { playwright: false, google: true, customHttp: true } },
          advancedOverrides: { cpuArchitecture: "arm", hardwareConcurrency: 4 },
        },
      },
    });
    const edited = await app.inject({ method: "GET", url: `/api/profiles/${summary.id}` });
    const options = (edited.json() as { options: { googleServices: boolean; hideExtensions: boolean; hardwarePresetId: string; exitCountry: string; tor: boolean; automation: { connectors: { google: boolean } }; advancedOverrides: { cpuArchitecture: string; hardwareConcurrency: number } | null } }).options;
    expect(options.googleServices).toBe(true);
    expect(options.hideExtensions).toBe(false);
    expect(options.hardwarePresetId).toBe("dell-xps-15-9530-win11");
    expect(options.exitCountry).toBe("DE");
    expect(options.tor).toBe(true);
    expect(options.automation.connectors.google).toBe(true);
    expect(options.advancedOverrides?.cpuArchitecture).toBe("arm");
    expect(options.advancedOverrides?.hardwareConcurrency).toBe(4);

    const clone = await app.inject({ method: "POST", url: `/api/profiles/${summary.id}/clone` });
    const cloneId = (clone.json() as { id: string }).id;
    const cloneDetail = await app.inject({ method: "GET", url: `/api/profiles/${cloneId}` });
    expect((cloneDetail.json() as { options: { hardwarePresetId: string } }).options.hardwarePresetId).toBe("dell-xps-15-9530-win11");
  });

  it("keeps formFill on by default, through an edit and a clone, and refuses a value that is no boolean", async () => {
    const formFillOf = async (id: string): Promise<unknown> =>
      ((await app.inject({ method: "GET", url: `/api/profiles/${id}` })).json() as { options: { formFill: unknown } }).options.formFill;
    const summary = await createProfile({ name: "Form fill", deviceProfileId: "dev-desktop" });
    expect(await formFillOf(summary.id)).toBe(true);

    const edited = await app.inject({ method: "PATCH", url: `/api/profiles/${summary.id}`, payload: { options: { formFill: false } } });
    expect(edited.statusCode).toBe(200);
    expect(await formFillOf(summary.id)).toBe(false);

    const clone = await app.inject({ method: "POST", url: `/api/profiles/${summary.id}/clone` });
    expect(await formFillOf((clone.json() as { id: string }).id)).toBe(false);

    const badEdit = await app.inject({ method: "PATCH", url: `/api/profiles/${summary.id}`, payload: { options: { formFill: "off" } } });
    expect(badEdit.statusCode).toBe(422);
    expect(badEdit.json()).toMatchObject({ code: "invalid_form_fill" });
    expect(await formFillOf(summary.id)).toBe(false);

    const badCreate = await app.inject({
      method: "POST",
      url: "/api/profiles",
      payload: { name: "Form fill text", deviceProfileId: "dev-desktop", options: { formFill: "on" } },
    });
    expect(badCreate.statusCode).toBe(422);

    const createdOff = await app.inject({
      method: "POST",
      url: "/api/profiles",
      payload: { name: "Form fill off", deviceProfileId: "dev-desktop", options: { formFill: false } },
    });
    expect(await formFillOf((createdOff.json() as { id: string }).id)).toBe(false);
  });

  it("gives a new profile the UK English locale and shows the effective locale on the tile", async () => {
    const summary = await createProfile({ name: "Locale", deviceProfileId: "dev-desktop" });
    expect((summary as unknown as { locale: string }).locale).toBe("en-GB");
    const detail = (await app.inject({ method: "GET", url: `/api/profiles/${summary.id}` })).json() as {
      locale: string;
      options: { locale: string | null; regionSource: string };
    };
    expect(detail.options).toMatchObject({ locale: "en-GB", regionSource: "locale" });
    expect(detail.locale).toBe("en-GB");

    // An edit that sends no locale keeps it; a null locale shows the device locale.
    await app.inject({ method: "PATCH", url: `/api/profiles/${summary.id}`, payload: { options: { tor: false } } });
    const kept = (await app.inject({ method: "GET", url: `/api/profiles/${summary.id}` })).json() as {
      options: { locale: string };
    };
    expect(kept.options.locale).toBe("en-GB");
    await app.inject({
      method: "PATCH",
      url: `/api/profiles/${summary.id}`,
      payload: { options: { locale: null, regionSource: "proxy" } },
    });
    const list = (await app.inject({ method: "GET", url: "/api/profiles" })).json() as Array<{ id: string; locale: string }>;
    expect(list.find((row) => row.id === summary.id)?.locale).toBe(sampleDesktopConfig().locale);
  });

  it("saves the captcha solver mode, keeps it on an edit that omits it, and refuses an unknown mode (captcha-solvers D8)", async () => {
    async function solverMode(id: string): Promise<string> {
      const detail = await app.inject({ method: "GET", url: `/api/profiles/${id}` });
      return (detail.json() as { options: { solverMode: string } }).options.solverMode;
    }
    const plain = await createProfile({ name: "Solver-Default", deviceProfileId: "dev-desktop" });
    expect(await solverMode(plain.id)).toBe("inherit");
    const forced = await createProfile({ name: "Solver-On", deviceProfileId: "dev-desktop", options: { solverMode: "on" } });
    expect(await solverMode(forced.id)).toBe("on");

    await app.inject({ method: "PATCH", url: `/api/profiles/${forced.id}`, payload: { options: { tor: false } } });
    expect(await solverMode(forced.id)).toBe("on");
    await app.inject({ method: "PATCH", url: `/api/profiles/${forced.id}`, payload: { options: { solverMode: "off" } } });
    expect(await solverMode(forced.id)).toBe("off");

    const badEdit = await app.inject({ method: "PATCH", url: `/api/profiles/${forced.id}`, payload: { name: "Renamed", options: { solverMode: "always" } } });
    expect(badEdit.statusCode).toBe(422);
    expect(badEdit.json()).toMatchObject({ code: "invalid_solver_mode" });
    const after = (await app.inject({ method: "GET", url: `/api/profiles/${forced.id}` })).json() as { name: string };
    expect(after.name).toBe("Solver-On");
    expect(await solverMode(forced.id)).toBe("off");

    const badCreate = await app.inject({
      method: "POST",
      url: "/api/profiles",
      payload: { name: "Solver-Bad", deviceProfileId: "dev-desktop", options: { solverMode: "always" } },
    });
    expect(badCreate.statusCode).toBe(422);
    const names = ((await app.inject({ method: "GET", url: "/api/profiles" })).json() as Array<{ name: string }>).map((row) => row.name);
    expect(names).not.toContain("Solver-Bad");

    const clone = await app.inject({ method: "POST", url: `/api/profiles/${forced.id}/clone` });
    expect(await solverMode((clone.json() as { id: string }).id)).toBe("off");
  });

  it("takes the region from the proxy for a new profile with a proxy and no region source", async () => {
    const proxy = { type: "SOCKS5", host: "proxy.example", port: 1080 };
    async function regionSource(id: string): Promise<string> {
      const detail = await app.inject({ method: "GET", url: `/api/profiles/${id}` });
      return (detail.json() as { options: { regionSource: string } }).options.regionSource;
    }
    const withProxy = await createProfile({ name: "Region-Proxy", deviceProfileId: "dev-desktop", proxy });
    expect(await regionSource(withProxy.id)).toBe("proxy");
    const withLocale = await createProfile({ name: "Region-Locale", deviceProfileId: "dev-desktop", proxy: null });
    expect(await regionSource(withLocale.id)).toBe("locale");
    const explicit = await createProfile({
      name: "Region-Explicit",
      deviceProfileId: "dev-desktop",
      proxy,
      options: { locale: "de-DE", regionSource: "locale" },
    });
    expect(await regionSource(explicit.id)).toBe("locale");

    const clone = await app.inject({ method: "POST", url: `/api/profiles/${withProxy.id}/clone` });
    expect(await regionSource((clone.json() as { id: string }).id)).toBe("proxy");
  });

  it("answers 400 for an unknown locale or region source", async () => {
    const summary = await createProfile({ name: "Bad-Locale", deviceProfileId: "dev-desktop" });
    const badLocale = await app.inject({
      method: "PATCH",
      url: `/api/profiles/${summary.id}`,
      payload: { options: { locale: "xx-YY" } },
    });
    expect(badLocale.statusCode).toBe(400);
    expect((badLocale.json() as { message: string }).message).toMatch(/unknown locale "xx-YY"/);
    const badSource = await app.inject({
      method: "POST",
      url: "/api/profiles",
      payload: { name: "Bad-Source", deviceProfileId: "dev-desktop", options: { regionSource: "gps" } },
    });
    expect(badSource.statusCode).toBe(400);
    expect((badSource.json() as { message: string }).message).toMatch(/unknown region source "gps"/);
  });

  // This context has no transfer services; transferApi.test.ts covers the wired core.
  it("answers 501 on the transfer routes of a core with no transfer services", async () => {
    const summary = (await createProfile({ name: "No-Transfer", deviceProfileId: "dev-desktop" })) as { id: string; busyOperation: unknown };
    expect(summary.busyOperation).toBeNull();
    const exported = await app.inject({ method: "POST", url: `/api/profiles/${summary.id}/export`, payload: { passphrase: "x" } });
    expect(exported.statusCode).toBe(501);
    expect((await app.inject({ method: "GET", url: "/api/backups" })).statusCode).toBe(501);
  });

  it("answers 400 invalid_upload for an import body that is not multipart", async () => {
    const res = await app.inject({ method: "POST", url: "/api/profiles/import", payload: { passphrase: "x" } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: "invalid_upload" });
  });
});

// The cdp field of every surface that lists a profile (automation-port 2.9, D10,
// D12, R8, R16). A core over the fake engine; withFakeCdp gives a launch with the
// switch on the pipe a real engine host gives.
describe("cdp in the API surfaces", () => {
  let dir: string;
  let harness: CoreHarness | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-http-cdp-"));
  });

  afterEach(async () => {
    await harness?.service.stop();
    harness = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  function profileBody(enabled: boolean) {
    const defaults = defaultProfileOptions();
    return {
      name: `cdp-${String(enabled)}`,
      deviceProfileId: "dev-desktop",
      options: { ...defaults, automation: { ...defaults.automation, cdp: { enabled, humanInput: true } } },
    };
  }

  async function surfaces(h: CoreHarness, enabled: boolean) {
    const { id } = await postJson<{ id: string }>(h.base, "/api/profiles", profileBody(enabled));
    const launch = await postJson<{ cdp: CdpEndpoint | null }>(h.base, `/api/profiles/${id}/launch`);
    const list = (await (await fetch(`${h.base}/api/profiles`)).json()) as Array<{ id: string; cdp: unknown }>;
    const detail = (await (await fetch(`${h.base}/api/profiles/${id}`)).json()) as { cdp: unknown };
    const listed = (await h.resolver.list()).find((info) => info.id === id) as { cdp?: unknown } | undefined;
    return { launch: launch.cdp, summary: list.find((row) => row.id === id)!.cdp, detail: detail.cdp, mcp: listed?.cdp };
  }

  it("carries the same endpoint in the launch reply, the summary, the detail and list_profiles", async () => {
    harness = await startCoreHarness(dir, undefined, { wrapEngineHost: (host) => withFakeCdp(host) });
    const seen = await surfaces(harness, true);
    const port = harness.addresses.http.port;
    expect(seen.launch).toEqual({
      wsEndpoint: expect.stringMatching(new RegExp(`^ws://127\\.0\\.0\\.1:${port}/cdp/[^/]+/[A-Za-z0-9_-]{43}$`, "u")),
      httpEndpoint: seen.launch!.wsEndpoint.replace(/^ws:/u, "http:"),
      connected: false,
    });
    expect(seen.summary).toEqual(seen.launch);
    expect(seen.detail).toEqual(seen.launch);
    expect(seen.mcp).toEqual(seen.launch);
  });

  it("is null everywhere with the switch off", async () => {
    harness = await startCoreHarness(dir, undefined, { wrapEngineHost: (host) => withFakeCdp(host) });
    expect(await surfaces(harness, false)).toEqual({ launch: null, summary: null, detail: null, mcp: null });
  });

  it("is null everywhere on the fake engine, also with the switch on", async () => {
    harness = await startCoreHarness(dir);
    expect(await surfaces(harness, true)).toEqual({ launch: null, summary: null, detail: null, mcp: null });
  });

  it("is null for a profile that does not run", async () => {
    harness = await startCoreHarness(dir, undefined, { wrapEngineHost: (host) => withFakeCdp(host) });
    const { id } = await postJson<{ id: string }>(harness.base, "/api/profiles", profileBody(true));
    const detail = (await (await fetch(`${harness.base}/api/profiles/${id}`)).json()) as { cdp: unknown };
    expect(detail.cdp).toBeNull();
  });
});
